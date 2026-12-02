#!/bin/sh
# Web Slicer: an nginx server on its own port for the page in
# $PLUGIN_DIR/www (served as files, never run) and Moonraker's API on the
# same port, so the page needs no CORS. Reads one value from settings.cfg.
CONF=/data/ad5x/nginx/webslicer.conf
port=$(sed -n 's/^port *= *\([0-9]\{2,5\}\)$/\1/p' "$PLUGIN_DIR/settings.cfg" | head -n 1)
[ -n "$port" ] && [ "$port" -ge 1024 ] && [ "$port" -le 65535 ] || port=8484
case "$port" in 7125|8090|8091|8092) echo "webslicer: port $port is taken, using 8484"; port=8484;; esac
www=/data/ad5x/plugins/webslicer/www
mkdir -p /data/ad5x/nginx
rm -f /run/webslicer-old.conf
[ -f "$CONF" ] && cp "$CONF" /run/webslicer-old.conf
cat > "$CONF.new" <<CONFEOF
# Web Slicer plugin (root/install.sh); removed when the plugin is disabled
server {
    listen $port;
    server_name _;
    root $www;
    index index.html;
    gzip_static on;
    client_max_body_size 512m;
    # check for a newer file at every visit (cheap 304s), so updates show
    add_header Cache-Control "no-cache";
    location / { try_files \$uri \$uri/ =404; }
    location /server/ { include moonraker_proxy.conf; }
    location /printer/ { include moonraker_proxy.conf; }
    location /machine/ { include moonraker_proxy.conf; }
    location /access/ { include moonraker_proxy.conf; }
}
CONFEOF
mv "$CONF.new" "$CONF"
if nginx -t; then
	/etc/init.d/S63nginx restart
	echo "webslicer: page on port $port"
else
	echo "webslicer: nginx refused the config, the old one is back"
	if [ -f /run/webslicer-old.conf ]; then mv /run/webslicer-old.conf "$CONF"; else rm -f "$CONF"; fi
	nginx -t && /etc/init.d/S63nginx restart
	exit 1
fi
