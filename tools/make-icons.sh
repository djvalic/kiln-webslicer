#!/bin/sh
# app/icon.svg -> the PNG sizes phones use for the home screen icon.
set -e
cd "$(dirname "$0")/../app"
for s in 180 192 512; do rsvg-convert -w $s -h $s icon.svg -o icon-$s.png; done
ls -la icon-*.png
