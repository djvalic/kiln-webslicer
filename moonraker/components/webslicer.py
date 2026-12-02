# Kiln Fire (plugin webslicer): its Moonraker part. Only the ways into the
# page from Fluidd and Mainsail; the slicer page itself is served by the
# plugin's own nginx server (root/install.sh), not by Moonraker.
#
#   GET /server/webslicer/open   a tiny page that forwards the browser to
#                                Kiln Fire on the same address, port from
#                                settings.cfg (Mainsail's menu entry and the
#                                console link point here, so they work on
#                                any address the printer is reached at)
#   Remote method webslicer_link (the WEBSLICER macro): Kiln Fire's links
#                                in the console, one per printer address
#   Mainsail: an entry "Kiln Fire" in .theme/navi.json (config folder),
#   added when this part starts, taken out when the plugin is switched off
#   (here, and by root/uninstall.sh, which always runs then).
#   Fluidd has no custom menu entries; its macro panel has WEBSLICER.
#
# Option in [webslicer]: mainsail_menu: False leaves Mainsail's menu alone.
# No login of its own: the endpoint is a static forward and says nothing
# about the printer.
#
# This file may be distributed under the terms of the GNU GPLv3 license.

from __future__ import annotations
import json
import logging
import os
import re
import tempfile
from typing import TYPE_CHECKING, Any, List, Optional

if TYPE_CHECKING:
    from ..confighelper import ConfigHelper
    from ..common import WebRequest

PLUGIN_DIR = os.path.dirname(os.path.dirname(os.path.dirname(
    os.path.abspath(__file__))))
PLUGIN_NAME = "webslicer"
DEFAULT_PORT = 8484
HREF = "/server/webslicer/open"
TITLE = "Kiln Fire"
# Material Design Icons "printer-3d-nozzle" (Apache 2.0)
ICON = ("M7,2H17V8H19V13H16.5L13,17H11L7.5,13H5V8H7V2M10,22H2V20H10A1,1 0 0,0 "
        "11,19V18H13V19A3,3 0 0,1 10,22Z")
POSITION = 86

OPEN_PAGE = """<!doctype html>
<html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Kiln Fire</title>
<style>body{margin:0;min-height:100vh;display:flex;align-items:center;
justify-content:center;background:#2E3440;color:#ECEFF4;
font:16px system-ui,sans-serif}a{color:#88C0D0}</style></head>
<body><p>Opening <a id="go" href="#">Kiln Fire</a>…</p>
<script>
var u = location.protocol + '//' + location.hostname + ':%d/';
document.getElementById('go').href = u;
location.replace(u);
</script></body></html>
"""


def read_port(plugin_dir: str = PLUGIN_DIR) -> int:
    """settings.cfg's port, as root/install.sh reads it (digits only, a
    plain range), else the default."""
    try:
        with open(os.path.join(plugin_dir, "settings.cfg")) as f:
            text = f.read()
    except OSError:
        return DEFAULT_PORT
    m = re.search(r"^port *= *([0-9]{2,5})$", text, re.M)
    port = int(m.group(1)) if m else DEFAULT_PORT
    if not 1024 <= port <= 65535 or port in (7125, 8090, 8091, 8092):
        port = DEFAULT_PORT
    return port


# --- Mainsail's navigation file ---------------------------------------
def navi_path(config_dir: str) -> str:
    return os.path.join(config_dir, ".theme", "navi.json")


def _read_navi(path: str) -> Optional[List[Any]]:
    try:
        with open(path) as f:
            data = json.load(f)
    except FileNotFoundError:
        return []
    except (ValueError, OSError):
        return None
    return data if isinstance(data, list) else None


def _write_atomic(path: str, text: str) -> None:
    d = os.path.dirname(path)
    os.makedirs(d, exist_ok=True)
    fd, tmp = tempfile.mkstemp(dir=d, prefix=".navi-")
    try:
        with os.fdopen(fd, "w") as f:
            f.write(text)
        os.chmod(tmp, 0o644)
        os.replace(tmp, path)
    except BaseException:
        try:
            os.unlink(tmp)
        except OSError:
            pass
        raise


def _ours(entry: Any) -> bool:
    return isinstance(entry, dict) and \
        str(entry.get("href", "")).rstrip("/") == HREF


def navi_add(config_dir: str) -> str:
    """Our entry in navi.json: 'added', 'present' or 'skipped: why'. A
    navi.json that isn't a JSON list is never touched; other entries stay."""
    path = navi_path(config_dir)
    data = _read_navi(path)
    if data is None:
        return "skipped: %s is not a JSON list" % path
    want = {"title": TITLE, "href": HREF, "target": "_blank", "icon": ICON,
            "position": POSITION}
    if [e for e in data if _ours(e)] == [want]:
        return "present"
    data = [e for e in data if not _ours(e)] + [want]
    _write_atomic(path, json.dumps(data, indent=2) + "\n")
    return "added"


def navi_remove(config_dir: str) -> str:
    path = navi_path(config_dir)
    data = _read_navi(path)
    if not data:
        return "absent"
    rest = [e for e in data if not _ours(e)]
    if len(rest) == len(data):
        return "absent"
    if not rest:
        os.unlink(path)
        try:
            os.rmdir(os.path.dirname(path))
        except OSError:
            pass
        return "removed file"
    _write_atomic(path, json.dumps(rest, indent=2) + "\n")
    return "removed"


def plugin_enabled(config_dir: str) -> Optional[bool]:
    """plugins.cfg includes this plugin's plugin.cfg (not commented out)."""
    try:
        with open(os.path.join(config_dir, "plugins.cfg")) as f:
            lines = f.read().splitlines()
    except OSError:
        return None
    needle = "/%s/plugi" % PLUGIN_NAME
    return any(ln.strip().startswith("[include") and needle in ln
               for ln in lines)


class WebSlicer:
    def __init__(self, config: ConfigHelper) -> None:
        self.server = config.get_server()
        self.menu = config.getboolean("mainsail_menu", True)
        fm = self.server.lookup_component("file_manager")
        self.config_dir = fm.get_directory("config")
        self.server.register_endpoint(
            HREF, ["GET"], self._open, wrap_result=False,
            content_type="text/html; charset=UTF-8", auth_required=False)
        self.server.register_remote_method("webslicer_link", self._link)

    async def component_init(self) -> None:
        if self.menu:
            try:
                logging.info("webslicer: Mainsail menu %s",
                             navi_add(self.config_dir))
            except OSError as e:
                logging.info("webslicer: Mainsail menu: %s", e)

    async def close(self) -> None:
        # Switched off (DISABLE_PLUGIN edits plugins.cfg, then Moonraker
        # restarts): the Mainsail entry goes with it. A restart keeps it.
        # Kiln OS may stop Moonraker without calling close(); then
        # root/uninstall.sh (navi_remove.py) takes the entry out.
        try:
            if plugin_enabled(self.config_dir) is False:
                logging.info("webslicer: plugin off, Mainsail menu %s",
                             navi_remove(self.config_dir))
        except OSError:
            logging.exception("webslicer: Mainsail menu")

    async def _open(self, web_request: WebRequest) -> str:
        return OPEN_PAGE % read_port()

    def _addresses(self) -> List[str]:
        addrs: List[str] = []
        try:
            machine = self.server.lookup_component("machine")
            net = machine.get_system_info().get("network", {})
            for d in net.values():
                for a in d.get("ip_addresses", []):
                    ip = a.get("address", "")
                    if a.get("family") == "ipv4" and not a.get(
                            "is_link_local") and not ip.startswith("127."):
                        addrs.append(ip)
        except Exception:
            pass
        return list(dict.fromkeys(addrs))

    async def _link(self) -> None:
        port = read_port()
        links = ["http://%s:%d/" % (a, port) for a in self._addresses()]
        where = " or ".join(links) if links else \
            "http://<printer address>:%d/" % port
        kapis = self.server.lookup_component("klippy_apis")
        await kapis.run_gcode(
            'RESPOND MSG="Kiln Fire: open %s on your phone or computer '
            '(Mainsail: Kiln Fire in the menu)"' % where)


def load_component(config: ConfigHelper) -> WebSlicer:
    return WebSlicer(config)
