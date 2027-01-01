"""Inject swipe via monkey script (HyperOS-safe)."""
import subprocess, sys, os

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
ENV = dict(os.environ, MSYS_NO_PATHCONV="1")

def adb(*args):
    return subprocess.run([ADB, *args], capture_output=True, text=True, env=ENV, timeout=30)

def swipe(x1, y1, x2, y2, steps=14, step_ms=12):
    lines = [
        "# Start of Script", "type= raw events", "count= 1", "speed= 1.0",
        "start data >>",
        f"DispatchPointer(0,0,0,{x1},{y1},1,1,0,1,1,0,0)",
    ]
    t = 0
    for i in range(1, steps + 1):
        t += step_ms
        xi = x1 + (x2 - x1) * i // steps
        yi = y1 + (y2 - y1) * i // steps
        lines.append(f"UserWait({step_ms})")
        lines.append(f"DispatchPointer(0,{t},2,{xi},{yi},1,1,0,1,1,0,0)")
    t += 60
    lines.append(f"UserWait(60)")
    lines.append(f"DispatchPointer(0,{t},1,{x2},{y2},1,1,0,1,1,0,0)")
    local = os.path.join(os.environ.get("TEMP", "/tmp"), "swipe.mks")
    with open(local, "w") as f:
        f.write("\n".join(lines) + "\n")
    adb("push", local, "/data/local/tmp/swipe.mks")
    r = adb("shell", "monkey", "-f", "/data/local/tmp/swipe.mks", "1")
    inj = [l for l in r.stdout.splitlines() if "injected" in l]
    return inj[0] if inj else r.stdout

if __name__ == "__main__":
    print(swipe(int(sys.argv[1]), int(sys.argv[2]), int(sys.argv[3]), int(sys.argv[4])))

