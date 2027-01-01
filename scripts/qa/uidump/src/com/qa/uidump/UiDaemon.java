// Persistent on-device UI tree dumper for scripts/qa/run.mjs.
//
// It reuses the exact classes shipped in /system/framework/uiautomator.jar
// (UiAutomationShellWrapper + AccessibilityNodeInfoDumper) but keeps the
// UiAutomation connection alive across dumps and skips the 1s quiet window the
// one-shot `uiautomator dump` CLI forces on every invocation. The XML format is
// identical to `uiautomator dump`; the host falls back to the CLI whenever this
// helper is unavailable.
//
// Protocol over abstract local socket "qa_ui_dump" (one request per line):
//   dump <quietMs> <timeoutMs>  -> "OK <xmlByteLength> <idleState>\n<xml>"
//   quit                        -> "OK 0\n" then exit
//   error                       -> "ERR <message>\n"
package com.qa.uidump;

import android.app.UiAutomation;
import android.graphics.Point;
import android.net.LocalServerSocket;
import android.net.LocalSocket;
import android.view.Display;
import android.view.accessibility.AccessibilityNodeInfo;
import java.io.File;
import java.io.InputStream;
import java.io.OutputStream;
import java.io.PrintWriter;
import java.io.StringWriter;
import java.lang.reflect.Method;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.util.concurrent.TimeoutException;

public class UiDaemon {
    private static final String SOCKET_NAME = "qa_ui_dump";
    private static final File DUMP_FILE = new File("/data/local/tmp/qa_ui_daemon.xml");

    private static int[] displayGeometryOf(Object display) {
        try {
            Display d = (Display) display;
            Point p = new Point();
            d.getRealSize(p);
            return new int[] { d.getRotation(), p.x, p.y };
        } catch (Throwable t) {
            return new int[] { 0, 1200, 2608 };
        }
    }

    private static Object realDisplay() {
        try {
            Class<?> dmgClass = Class.forName("android.hardware.display.DisplayManagerGlobal");
            Object dmg = dmgClass.getMethod("getInstance").invoke(null);
            return dmgClass.getMethod("getRealDisplay", int.class).invoke(dmg, Display.DEFAULT_DISPLAY);
        } catch (Throwable t) {
            return null;
        }
    }

    private static String stackTrace(Throwable t) {
        StringWriter sw = new StringWriter();
        t.printStackTrace(new PrintWriter(sw));
        return sw.toString();
    }

    public static void main(String[] args) {
        Object wrapper;
        UiAutomation automation;
        Method dumpWindow;
        try {
            Class<?> wrapperClass = Class.forName("com.android.uiautomator.core.UiAutomationShellWrapper");
            wrapper = wrapperClass.getDeclaredConstructor().newInstance();
            wrapperClass.getMethod("connect").invoke(wrapper);
            automation = (UiAutomation) wrapperClass.getMethod("getUiAutomation").invoke(wrapper);
            Class<?> dumperClass = Class.forName("com.android.uiautomator.core.AccessibilityNodeInfoDumper");
            dumpWindow = dumperClass.getMethod(
                "dumpWindowToFile",
                AccessibilityNodeInfo.class, File.class, int.class, int.class, int.class);
            displayGeometryOf(realDisplay());
        } catch (Throwable t) {
            System.err.println("startup failed: " + stackTrace(t));
            System.exit(2);
            return;
        }

        LocalServerSocket server;
        try {
            server = new LocalServerSocket(SOCKET_NAME);
            System.out.println("ready");
            System.out.flush();
        } catch (Throwable t) {
            System.err.println("socket failed: " + stackTrace(t));
            System.exit(3);
            return;
        }

        try {
            while (true) {
                LocalSocket socket = server.accept();
                try {
                    InputStream in = socket.getInputStream();
                    OutputStream out = socket.getOutputStream();
                    StringBuilder lineBuf = new StringBuilder();
                    int b;
                    while ((b = in.read()) != -1) {
                        if (b != '\n') {
                            lineBuf.append((char) b);
                            continue;
                        }
                        String cmd = lineBuf.toString().trim();
                        lineBuf.setLength(0);
                        if (cmd.startsWith("quit")) {
                            out.write("OK 0\n".getBytes(StandardCharsets.UTF_8));
                            out.flush();
                            try { socket.close(); } catch (Throwable ignored) {}
                            try { wrapper.getClass().getMethod("disconnect").invoke(wrapper); } catch (Throwable ignored) {}
                            return;
                        }

                        long quiet = 40;
                        long timeout = 1200;
                        String[] parts = cmd.split("\\s+");
                        if (parts.length >= 3) {
                            try { quiet = Long.parseLong(parts[1]); } catch (Throwable ignored) {}
                            try { timeout = Long.parseLong(parts[2]); } catch (Throwable ignored) {}
                        }

                        String failure = null;
                        try {
                            String idle = "ok";
                            try {
                                automation.waitForIdle(quiet, timeout);
                            } catch (TimeoutException te) {
                                // Continuous animations (spinners/sheets) never go idle; dump the
                                // live tree instead of aborting like the stock CLI does.
                                idle = "idle-timeout";
                            }
                            AccessibilityNodeInfo root = automation.getRootInActiveWindow();
                            if (root == null) {
                                failure = "ERR null-root\n";
                            } else {
                                int[] geom = displayGeometryOf(realDisplay());
                                if (DUMP_FILE.exists()) DUMP_FILE.delete();
                                dumpWindow.invoke(null, root, DUMP_FILE, geom[0], geom[1], geom[2]);
                                byte[] xml = Files.readAllBytes(DUMP_FILE.toPath());
                                out.write(("OK " + xml.length + " " + idle + "\n").getBytes(StandardCharsets.UTF_8));
                                out.write(xml);
                                out.flush();
                            }
                        } catch (Throwable t) {
                            System.err.println(stackTrace(t));
                            failure = "ERR " + t.getClass().getName() + ": " + String.valueOf(t.getMessage()) + "\n";
                        }
                        if (failure != null) {
                            out.write(failure.getBytes(StandardCharsets.UTF_8));
                            out.flush();
                        }
                    }
                } catch (Throwable t) {
                    t.printStackTrace();
                } finally {
                    try { socket.close(); } catch (Throwable ignored) {}
                }
            }
        } catch (Throwable t) {
            t.printStackTrace();
            System.exit(4);
        }
    }
}
