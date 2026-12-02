# Third-party parts in Kiln Fire

`www/` ships a build of Kiri:Moto and what it bundles. Their licences:

| Part | Licence | Where |
|---|---|---|
| [Kiri:Moto](https://github.com/GridSpace/grid-apps) 4.7.3 (Grid.Space, Stewart Allen), with the two fixes in `patches/` | MIT | `www/KIRI-LICENSE.md` |
| [three.js](https://threejs.org), three-mesh-bvh, tween.js, quickjs-emscripten | MIT | `www/licenses/three.txt` |
| [Manifold](https://github.com/elalish/manifold) (`manifold.wasm`) | Apache-2.0 | `www/licenses/manifold.txt` |
| [Font Awesome Free](https://fontawesome.com) (icons in the full page) | Icons CC BY 4.0, fonts SIL OFL 1.1, code MIT | `www/licenses/font-awesome.txt` |
| JSZip | MIT (or GPL-3.0, our choice: MIT) | in Kiri:Moto's bundle |
| earcut | ISC | in Kiri:Moto's bundle |

The Kiln Fire parts (`app/`, `tools/`, `root/`, the page) are MIT, see
`LICENSE`. The per-nozzle values in `app/presets.js` come from Kiln's own
OrcaSlicer profiles (kiln-orca).
