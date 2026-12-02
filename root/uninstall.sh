#!/bin/sh
# Kiln Fire switched off or removed: its nginx server and its entry in
# Mainsail's menu go (navi_remove.py is root's own copy, not PLUGIN_DIR).
rm -f /data/ad5x/nginx/webslicer.conf
/usr/bin/python3 ./navi_remove.py
nginx -t && /etc/init.d/S63nginx restart
