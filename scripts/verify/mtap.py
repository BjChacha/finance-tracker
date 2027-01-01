"""Inject taps via monkey script (works on HyperOS where input/sendevent are blocked)."""
import subprocess, sys, time, os

def _find_adb():
    if os.environ.get("ADB"):
        return os.environ["ADB"]
    sdk = os.environ.get("ANDROID_HOME") or os.environ.get("ANDROID_SDK_ROOT")
    candidates = []
    if sdk:
        candidates.append(os.path.join(sdk, "platform-tools", "adb.exe"))
    candidates.append(os.path.join(os.path.expanduser("~"), "AppData", "Local", "Android", "Sdk", "platform-tools", "adb.exe"))
    for candidate in candidates:
        if os.path.exists(candidate):
            return candidate
    return "adb"

ADB = _find_adb()
MSYS_ENV = dict(os.environ, MSYS_NO_PATHCONV="1")

def adb(*args, **kw):
    return subprocess.run([ADB, *args], capture_output=True, text=True,
                          env=MSYS_ENV, timeout=kw.get("timeout", 30))

def tap(x, y, hold_ms=120, timeout=30):
    script = (
        "# Start of Script\ntype= raw events\ncount= 1\nspeed= 1.0\nstart data >>\n"
        f"DispatchPointer(0,0,0,{x},{y},1,1,0,1,1,0,0)\n"
        f"UserWait({hold_ms})\n"
        f"DispatchPointer(0,{hold_ms},1,{x},{y},1,1,0,1,1,0,0)\n"
    )
    local = os.path.join(os.environ.get("TEMP", "/tmp"), "tap.mks")
    with open(local, "w") as f:
        f.write(script)
    adb("push", local, "/data/local/tmp/tap.mks")
    r = adb("shell", "monkey", "-f", "/data/local/tmp/tap.mks", "1")
    inj = [l for l in r.stdout.splitlines() if "injected" in l]
    return inj[0] if inj else r.stdout

if __name__ == "__main__":
    x, y = int(sys.argv[1]), int(sys.argv[2])
    print(tap(x, y))

