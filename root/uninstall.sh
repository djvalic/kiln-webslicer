#!/bin/sh
rm -f /data/ad5x/nginx/webslicer.conf
nginx -t && /etc/init.d/S63nginx restart
