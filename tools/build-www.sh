#!/bin/bash
# Assemble www/ (what nginx serves) from a Kiri:Moto build and app/.
#   tools/build-www.sh KIRI_DIR
# KIRI_DIR: a grid-apps checkout at the tag in tools/KIRI_VERSION with
# patches/*.patch applied and built (npm run webpack-ext; npm run
# webpack-src prod). Only the FDM slicer parts are copied; every file also
# gets a .gz next to it for nginx's gzip_static.
set -eo pipefail
here=$(cd "$(dirname "$0")/.." && pwd)
K=${1:?usage: build-www.sh KIRI_DIR}
W=$here/www
want=$(cat "$here/tools/KIRI_VERSION")
have=$(node -p "require('$K/package.json').version")
[ "$want" = "$have" ] || { echo "Kiri:Moto is $have, tools/KIRI_VERSION says $want" >&2; exit 1; }
grep -q 'serviceWorker?.controller' "$K/src/main/kiri.js" || { echo "patches/ not applied to $K" >&2; exit 1; }

rm -rf "$W"; mkdir -p "$W"/{lib/main,lib/kiri/run,lib/kiri/wasm,lib/ext,lib/moto,wasm,font/css,font/js,font/webfonts,icon,obj}
# Kiri:Moto itself (full app at /kiri/, the engine for our page)
cp -rL "$K/web/kiri" "$K/web/moto" "$W/"
cp "$K/src/pack/kiri-main.js" "$W/lib/main/kiri.js"
cp "$K/src/pack/kiri-work.js" "$W/lib/kiri/run/worker.js"
cp "$K/src/pack/kiri-pool.js" "$W/lib/kiri/run/minion.js"
cp "$K/src/pack/kiri-eng.js" "$W/lib/kiri/run/engine.js"
cp "$K/src/ext/tween.js" "$W/lib/ext/"
cp "$K/src/moto/license.js" "$W/lib/moto/"
cp -L "$K"/src/wasm/*.wasm "$W/lib/kiri/wasm/"
cp -L "$K"/src/wasm/*.wasm "$W/wasm/"
cp "$K/web/font/css/all.min.css" "$W/font/css/"
cp "$K/web/font/js/all.min.js" "$W/font/js/"
cp "$K"/web/font/webfonts/*.woff2 "$W/font/webfonts/"
cp "$K/web/icon/kirimoto.png" "$W/icon/"
cp "$K/web/obj/cube.stl" "$W/obj/"
cp "$K/license.md" "$W/KIRI-LICENSE.md"
# licences of the parts Kiri:Moto bundles that we ship (THIRD-PARTY.md)
mkdir -p "$W/licenses"
cp "$K/node_modules/@fortawesome/fontawesome-free/LICENSE.txt" "$W/licenses/font-awesome.txt"
cp "$K/node_modules/manifold-3d/LICENSE" "$W/licenses/manifold.txt"
cp "$K/node_modules/three/LICENSE" "$W/licenses/three.txt"
# test pages we don't need
rm -f "$W/kiri/gyroid-test.html" "$W/kiri/cxdlp.html"
# our page
cp "$here"/app/*.{html,js,css,svg,json,png,stl} "$W/"
# Kiln Fire Full: our Kiri:Moto add-on (self.kiri.load) and colours in the
# full page. Our module goes after Kiri:Moto's main script (module scripts
# run in document order, and kiri.load must exist), our stylesheet after
# Kiri:Moto's; Kiri:Moto's source is not changed.
mkdir -p "$W/kiln"
cp "$here"/app/kiri/*.{js,css} "$W/kiln/"
K_HTML=$W/kiri/index.html
grep -q '<script src="/lib/main/kiri.js" type="module"></script>' "$K_HTML" || { echo "Kiri:Moto's index.html changed: no main script line" >&2; exit 1; }
sed -i \
	-e 's|<script src="/lib/main/kiri.js" type="module"></script>|&\n    <script src="/kiln/kiln-kiri.js" type="module"></script>|' \
	-e 's|<link rel="stylesheet" type="text/css" href="index.css">|&\n    <link rel="stylesheet" type="text/css" href="/kiln/kiln-kiri.css">|' \
	-e 's|<title>Kiri:Moto</title>|<title>Kiln Fire · Full</title>|' \
	-e 's|<link rel="icon" href="/icon/kirimoto.png">|<link rel="icon" href="/icon.svg" type="image/svg+xml">|' \
	-e 's|<link rel="apple-touch-icon" href="/icon/kirimoto.png">|<link rel="apple-touch-icon" href="/icon-180.png">|' \
	-e 's|<img id="loading">Kiri:Moto is Loading|<div class="kf-splash"><img class="kf-logo" src="/icon.svg" alt=""><div class="kf-name">Kiln Fire <span>Full</span></div><div class="kf-load">Loading the slicer…</div><div class="kf-by">Powered by Kiri:Moto</div></div><img id="loading">|' \
	"$K_HTML"
grep -q '/kiln/kiln-kiri.js' "$K_HTML" && grep -q '/kiln/kiln-kiri.css' "$K_HTML" && grep -q 'kf-splash' "$K_HTML" || { echo "could not add Kiln Fire to $K_HTML" >&2; exit 1; }
# Kiln Fire Full lives at /kilnfire/. Kiri:Moto still loads its language
# files from /kiri/lang/, so /kiri/ stays; its index.html only forwards
# (old links and Kiri:Moto's own share links point there).
cp -r "$W/kiri" "$W/kilnfire"
cat > "$K_HTML" <<'HTML'
<!doctype html>
<meta charset="utf-8">
<title>Kiln Fire · Full</title>
<meta http-equiv="refresh" content="0; url=/kilnfire/">
<script>location.replace('/kilnfire/' + location.search + location.hash);</script>
<a href="/kilnfire/">Kiln Fire Full</a>
HTML

# .gz copies for gzip_static (originals stay for clients without gzip)
find "$W" -type f ! -name '*.gz' ! -name '*.png' ! -name '*.woff2' -size +1k -print0 |
	xargs -0 -n 50 gzip -9 -k -n -f
echo "www: $(du -sh "$W" | cut -f1) on disk, first visit $(find "$W/lib" "$W/wasm" "$W"/*.js "$W"/*.html "$W"/*.css -name '*.gz' -print0 | du -ch --files0-from=- | tail -1 | cut -f1) compressed (slicer page)"
