#!/usr/bin/env python3
"""Laptop test server: serves www/ and forwards Moonraker GETs to a printer.

    tools/dev_server.py PRINTER_HOST [--port 8765] [--bind 127.0.0.1]

Uploads (POST /server/files/upload) are NOT sent on: they are saved in
dev-uploads/ and answered like Moonraker would, so a test never starts a
print. The plugin's own database namespace (webslicer) is kept in
dev-uploads/db.json, never on the printer. Every other non-GET request is
refused.
"""
import argparse, email.parser, email.policy, http.server, json, os, pathlib, urllib.error, urllib.request

ROOT = pathlib.Path(__file__).resolve().parent.parent
WWW, OUT = ROOT / "www", ROOT / "dev-uploads"


def handler(printer):
    class H(http.server.SimpleHTTPRequestHandler):
        def __init__(self, *a, **k):
            super().__init__(*a, directory=str(WWW), **k)

        def _json(self, code, obj):
            body = json.dumps(obj).encode()
            self.send_response(code)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)

        def do_GET(self):
            if self.path.startswith("/server/database/item?namespace=webslicer"):
                db = json.loads((OUT / "db.json").read_text()) if (OUT / "db.json").exists() else {}
                key = self.path.split("key=")[-1]
                if key in db:
                    self._json(200, {"result": {"namespace": "webslicer", "key": key, "value": db[key]}})
                else:
                    self._json(404, {"error": {"code": 404, "message": "Key not found"}})
                return
            if self.path.startswith(("/server/", "/printer/", "/machine/")):
                try:
                    with urllib.request.urlopen(f"http://{printer}{self.path}", timeout=10) as r:
                        body, code = r.read(), r.status
                except urllib.error.HTTPError as e:
                    body, code = e.read(), e.code
                self.send_response(code)
                self.send_header("Content-Type", "application/json")
                self.send_header("Content-Length", str(len(body)))
                self.end_headers()
                self.wfile.write(body)
                return
            super().do_GET()

        def do_POST(self):
            if self.path == "/server/database/item":
                req = json.loads(self.rfile.read(int(self.headers.get("Content-Length", 0))))
                if req.get("namespace") != "webslicer":
                    self.send_error(403, "dev server: only the webslicer namespace")
                    return
                OUT.mkdir(exist_ok=True)
                db = json.loads((OUT / "db.json").read_text()) if (OUT / "db.json").exists() else {}
                db[req["key"]] = req["value"]
                (OUT / "db.json").write_text(json.dumps(db, indent=1))
                self._json(200, {"result": {"namespace": "webslicer", "key": req["key"], "value": req["value"]}})
                return
            if self.path != "/server/files/upload":
                self.send_error(403, "dev server: only uploads, and those stay on the laptop")
                return
            n = int(self.headers.get("Content-Length", 0))
            raw = b"Content-Type: " + self.headers["Content-Type"].encode() + b"\r\n\r\n" + self.rfile.read(n)
            msg = email.parser.BytesParser(policy=email.policy.HTTP).parsebytes(raw)
            parts = {p.get_param("name", header="content-disposition"): p for p in msg.iter_parts()}
            f = parts["file"]
            OUT.mkdir(exist_ok=True)
            name = os.path.basename(f.get_filename())
            (OUT / name).write_bytes(f.get_payload(decode=True))
            meta = {k: parts[k].get_payload(decode=True).decode() for k in ("root", "print") if k in parts}
            (OUT / (name + ".json")).write_text(json.dumps(meta))
            body = json.dumps({"item": {"path": name, "root": "gcodes"},
                               "print_started": False, "action": "create_file"}).encode()
            self.send_response(201)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)

        def log_message(self, fmt, *args):
            if " 200 " not in (fmt % args) and " 304 " not in (fmt % args):
                super().log_message(fmt, *args)

    return H


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("printer")
    ap.add_argument("--port", type=int, default=8765)
    ap.add_argument("--bind", default="127.0.0.1")
    a = ap.parse_args()
    http.server.ThreadingHTTPServer((a.bind, a.port), handler(a.printer)).serve_forever()
