#!/usr/bin/env python3
"""Offline checks for Kiln Fire (run by Kiln OS's tools/test_plugin_repos.sh).

The plugin files, the root scripts, the served page and the per-nozzle
presets. Python only: the builder has no browser; the page itself is
tested in a browser by the plugin's own flow (README, tools/dev_server.py).
"""
import json, os, re, subprocess, sys

HERE = os.path.dirname(os.path.abspath(__file__))
fails = 0


def check(ok, what):
    global fails
    print(("ok   " if ok else "FAIL ") + what)
    fails += 0 if ok else 1


def read(*p):
    with open(os.path.join(HERE, *p), encoding="utf-8") as f:
        return f.read()


meta = json.loads(read("plugin.json"))
check(meta["name"] == "webslicer", "plugin.json name is webslicer")
check(tuple(map(int, meta["requires_os"].split("."))) >= (1, 6), "requires_os >= 1.6 (root scripts)")
check(re.fullmatch(r"\d+\.\d+\.\d+", meta["version"]) is not None, "version is x.y.z")

for s in ("install.sh", "update.sh", "uninstall.sh"):
    path = os.path.join(HERE, "root", s)
    check(os.access(path, os.X_OK), f"root/{s} is executable")
    check(subprocess.run(["sh", "-n", path]).returncode == 0, f"root/{s} parses")
inst = read("root", "install.sh")
check("$PLUGIN_DIR/settings.cfg" in inst and "nginx -t" in inst, "install.sh reads settings.cfg as data and tests nginx")
check(not re.search(r"(\.|source)\s+\"?\$PLUGIN_DIR", inst), "install.sh never runs files from PLUGIN_DIR")
for proxied in ("/server/", "/printer/", "/machine/", "/access/"):
    check(f"location {proxied} {{ include moonraker_proxy.conf; }}" in inst, f"nginx proxies {proxied} to Moonraker")

port = re.search(r"^port *= *(\d+)$", read("settings.cfg"), re.M)
check(port is not None and 1024 <= int(port.group(1)) <= 65535, "settings.cfg port is a plain number")

for f in ("index.html", "app.js", "profile.js", "presets.js", "model.js", "tune.js", "finish.js",
          "manifest.json", "icon.svg", "icon-180.png", "icon-192.png", "icon-512.png",
          "lib/kiri/run/engine.js", "lib/kiri/run/worker.js", "lib/kiri/run/minion.js",
          "kilnfire/index.html", "kiln/kiln-kiri.js", "kiri/lang/en.js", "KIRI-LICENSE.md",
          "licenses/font-awesome.txt", "licenses/manifold.txt", "licenses/three.txt"):
    check(os.path.isfile(os.path.join(HERE, "www", f)), f"www/{f} is there")
check(".gz" not in read("www", "index.html"), "page links plain names (nginx picks the .gz)")
check(os.path.isfile(os.path.join(HERE, "www", "lib", "kiri", "run", "worker.js.gz")), "gzip copies built")
check("serviceWorker" not in read("www", "index.html"), "phone page needs no service worker")

src = read("app", "presets.js")
presets = json.loads(src[src.index("{"):src.rindex("}") + 1])
check(set(presets) >= {"0.2", "0.25", "0.4", "0.6", "0.8", "1.0"}, "presets for every Kiln nozzle size")
for n, v in presets.items():
    m = v["machine"]
    check("normal" in v["quality"], f"{n} mm has Standard")
    for k, q in v["quality"].items():
        check(m["minLayer"] <= q["sliceHeight"] <= m["maxLayer"], f"{n} mm {k}: layer {q['sliceHeight']} in {m['minLayer']}..{m['maxLayer']}")
        check(abs(q["sliceLineWidth"] / float(n) - 1.05) < 0.06, f"{n} mm {k}: line width {q['sliceLineWidth']} fits the nozzle")

prof = read("app", "profile.js")
check("PRINT_START BED={bed_temp} EXTRUDER={temp} TOOL={tool}" in prof and "'PRINT_END'" in prof, "Kiln PRINT_START / PRINT_END")
check("outputFillMult: mult" in prof and "1.15" in prof, "flow multiplier set once (Kiri double fill flow)")
check("IFS_MAP_TOOL TOOL=" in read("app", "finish.js"), "files get the IFS slot map")

# Moonraker part: Mainsail menu entry, port, link page
import importlib.util, tempfile
spec = importlib.util.spec_from_file_location("ws", os.path.join(HERE, "moonraker", "components", "webslicer.py"))
ws = importlib.util.module_from_spec(spec); spec.loader.exec_module(ws)
check(ws.read_port(HERE) == int(port.group(1)), "component reads settings.cfg's port")
with tempfile.TemporaryDirectory() as d:
    open(os.path.join(d, "settings.cfg"), "w").write("port = 7125\n")
    check(ws.read_port(d) == 8484, "a taken port falls back to 8484")
    open(os.path.join(d, "settings.cfg"), "w").write("port = 99; rm -rf /\n")
    check(ws.read_port(d) == 8484, "a non-number port falls back to 8484")
with tempfile.TemporaryDirectory() as d:
    check(ws.navi_add(d) == "added" and ws.navi_add(d) == "present", "Mainsail entry added once")
    nav = json.load(open(ws.navi_path(d)))
    check(len(nav) == 1 and nav[0]["href"] == "/server/webslicer/open", "entry opens /server/webslicer/open")
    other = {"title": "Mine", "href": "/x"}
    json.dump([other] + nav, open(ws.navi_path(d), "w"))
    check(ws.navi_remove(d) == "removed" and json.load(open(ws.navi_path(d))) == [other], "removal keeps other entries")
    open(ws.navi_path(d), "w").write("{not a list")
    check(ws.navi_add(d).startswith("skipped"), "a broken navi.json is left alone")
check("%d" in ws.OPEN_PAGE and "location.hostname" in ws.OPEN_PAGE, "link page forwards to the same host")
check('action_call_remote_method("webslicer_link")' in read("plugin.cfg"), "WEBSLICER asks for the links")
check("[webslicer]" in read("moonraker.conf"), "moonraker.conf loads the component")
check("navi_remove.py" in read("root", "uninstall.sh") and os.access(os.path.join(HERE, "root", "navi_remove.py"), os.X_OK), "uninstall.sh takes the Mainsail entry out")

# Kiln Edge hand-over (app/edge.js): the bundled test model only, the
# tuned values read from Moonraker's database, used for the tuned slot
import struct
for f in ("edge.js", "edge-benchmark.stl"):
    check(os.path.isfile(os.path.join(HERE, "www", f)), f"www/{f} is there")
edge = read("app", "edge.js")
check("'edge-benchmark': { file: '/edge-benchmark.stl'" in edge and "MODELS[model] ? model : null" in edge,
      "hand-over opens only the bundled model, never a path from the address")
check("namespace=kiln_edge&key=${encodeURIComponent(key)}" in edge, "Kiln Edge's record read from Moonraker's database")
check("[^.]{1,200}" in edge, "a record key with a dot is refused (Moonraker reads it as a nesting)")
app = read("app", "app.js")
check("withEdge(state.tune, ev, slot.material, state.nozzle)" in app and "edgeSlot(slot, ev)" in app,
      "sliced with Kiln Edge's values on top of Tune's")
check("state.slot !== state.edge.slot" in app, "Kiln Edge's values only for the slot it tuned")
check('cp "$here"/app/*.{html,js,css,svg,json,png,stl}' in read("tools", "build-www.sh"), "build-www.sh copies the test model")
stl = open(os.path.join(HERE, "app", "edge-benchmark.stl"), "rb").read()
n = struct.unpack("<I", stl[80:84])[0]
check(len(stl) == 84 + 50 * n, "test model is a binary STL")
tris = [struct.unpack("<9f", stl[84 + i * 50 + 12:84 + i * 50 + 48]) for i in range(n)]
edges = {}
for t in tris:
    pts = [t[0:3], t[3:6], t[6:9]]
    for i in range(3):
        edges[(pts[i], pts[(i + 1) % 3])] = edges.get((pts[i], pts[(i + 1) % 3]), 0) + 1
check(all(edges.get((b, a)) == c for (a, b), c in edges.items()), "test model is closed")
vol = sum(a[0] * (b[1] * c[2] - b[2] * c[1]) - a[1] * (b[0] * c[2] - b[2] * c[0]) + a[2] * (b[0] * c[1] - b[1] * c[0])
          for a, b, c in ([t[0:3], t[3:6], t[6:9]] for t in tris)) / 6
check(vol > 0, "test model faces outwards")
xs = [v for t in tris for v in t[0::3]]; zs = [v for t in tris for v in t[2::3]]
check(min(zs) == 0 and max(xs) - min(xs) < 60 and max(zs) < 60, "test model sits on the bed and is small")
gen = subprocess.run([sys.executable, os.path.join(HERE, "tools", "make-edge-benchmark.py"), "/dev/stdout"],
                     capture_output=True).stdout
check(gen.startswith(stl), "test model is what tools/make-edge-benchmark.py makes")

# the 3MF reader and colour matching (JavaScript): needs Node, which the
# builder doesn't have; there this says so instead of passing
import shutil, tempfile
node = shutil.which("node")
if node:
    with tempfile.TemporaryDirectory() as d:
        subprocess.run([sys.executable, os.path.join(HERE, "tools", "make-test-3mf.py"), d], check=True)
        r = subprocess.run([node, os.path.join(HERE, "tools", "test_threemf.mjs"), d], capture_output=True, text=True)
        check(r.returncode == 0, "3MF reader tests (tools/test_threemf.mjs)" + ("" if r.returncode == 0 else "\n" + r.stdout + r.stderr))
else:
    print("NOT RUN 3MF reader tests: no node here; run tools/test_threemf.mjs on a computer with Node")

# nothing private in what gets published
private = re.compile(r"\b(192\.168|10\.\d+\.\d+|172\.(1[6-9]|2\d|3[01]))\.\d+\.\d+|gmail\.com")
bad = []
for root, dirs, files in os.walk(HERE):
    dirs[:] = [d for d in dirs if d not in (".git", "dev-uploads", "node_modules", "lib", "font", "wasm")]
    for f in files:
        if f.endswith((".png", ".gz", ".ico", ".woff2", ".wasm")) or f == os.path.basename(__file__):
            continue
        try:
            if private.search(open(os.path.join(root, f), encoding="utf-8", errors="ignore").read()):
                bad.append(os.path.relpath(os.path.join(root, f), HERE))
        except OSError:
            pass
check(not bad, "no home addresses or e-mail in the files" + (f" ({', '.join(bad)})" if bad else ""))

print(f"{'all ok' if not fails else str(fails) + ' failed'}")
sys.exit(1 if fails else 0)
