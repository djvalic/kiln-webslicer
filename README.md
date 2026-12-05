# Kiln Fire

<img src="docs/images/icon.png" width="96" align="right" alt="Kiln Fire icon">

**Slice and print from your phone.** No slicer on your computer, no app to
install: open a page on the printer, pick an STL or 3MF and a filament slot, and
press **Send and print**.

Kiln Fire is a [Kiln OS](https://github.com/djvalic/kiln-os) plugin for the
Flashforge AD5X. Slicing runs **in your browser** with
[Kiri:Moto](https://grid.space/kiri) (Grid.Space, MIT); the printer only
serves the page and receives the finished file through Moonraker's normal
upload, like any slicer.

<p align="center">
  <img src="docs/images/phone-model.png" width="260" alt="Model and IFS slots">
  <img src="docs/images/phone-settings.png" width="260" alt="Settings">
  <img src="docs/images/phone-sent.png" width="260" alt="Sliced and sent">
</p>

## Highlights

- **Your IFS slots, live.** The four slots with their real colours,
  materials and temperatures. Tap one and the print comes from that slot.
- **Knows your nozzle.** Layer heights, line width, walls, speeds and
  retraction follow the nozzle size set in Kiln OS (0.2 to 1.0 mm), with the
  same values as the Kiln OrcaSlicer profiles.
- **Preview before you print.** A shaded picture of the model in the slot's
  colour, its size, and a warning when it doesn't fit the bed.
- **Files Kiln OS understands.** `PRINT_START` / `PRINT_END`, the slot map
  (`IFS_MAP_TOOL`), layer numbers for the touch screen, print time and
  filament for Fluidd and Mainsail, and a thumbnail everywhere.
- **Tune it once, for every device.** The Tune page changes the profile per
  nozzle, quality and material; **Save as default** keeps your usual
  quality, infill, supports and brim. Saved on the printer, so every phone
  and computer slices the same.
- **On your home screen.** Add it to the home screen and it opens like an
  app.
- **Kiln Fire Full** for every setting: the whole Kiri:Moto slicer, set up
  for your AD5X, with multicolour from the IFS.

## Install

**From the Kiln OS plugin catalog** (from Kiln OS v1.2.0-rc5): on the touch
screen, Settings > Plugins, Install; or in the console (Fluidd, Mainsail):

```
INSTALL_PLUGIN NAME=webslicer ENABLE=1 ROOT=1
```

**On an older Kiln OS** (v1.0.0 and later), clone it once by hand over
SSH, as user `klipper` so Fluidd and Mainsail can update it:

```
cd /data/ad5x/plugins
su klipper -s /bin/sh -c 'git clone https://github.com/djvalic/kiln-webslicer.git webslicer'
```

then `ENABLE_PLUGIN NAME=webslicer ROOT=1` in the console.

It asks for root once (`ROOT=1`): its root script adds an nginx server for
the page on port **8484** (another port: `settings.cfg`). Then open
`http://<printer address>:8484/` on your phone, on the same network.

**From Fluidd or Mainsail:**
- **Mainsail:** **Kiln Fire** in the menu on the left opens it in a new tab.
- **Fluidd** (no custom menu entries): the **WEBSLICER** button in the
  macro panel, or `WEBSLICER` in the console, prints the links with your
  printer's address.

Updates come through Fluidd's and Mainsail's update panel.

## Using it

1. **Model:** pick an STL (binary or text) or a 3MF project (Bambu Studio,
   OrcaSlicer, MakerWorld downloads, PrusaSlicer or plain 3MF). Turn it by
   90° and scale it until it sits the way you want. A 3MF with several
   plates shows the file's plate pictures: tap one to load it.
2. **Filament:** tap a slot. Empty slots can't be picked. A plate with
   several colours lists each file colour instead, each matched to the IFS
   slot with the nearest colour (same material first); tap another slot to
   change it. The preview shows the slot colours you picked.

   From a 3MF only the parts, where they sit and which colour each one
   uses are taken. The printer profile, speeds and temperatures are Kiln
   Fire's own: each slot prints at its own nozzle temperature, the bed at
   the warmest of the slots used. Colours painted on with a brush (per
   triangle) are not split yet: such a part prints in one colour, and the
   page says so. Kiln Edge values apply to one-colour prints only.
3. **Settings:** Fine, Standard or Draft for your nozzle, infill, supports,
   brim.
4. **Slice**, check the print time and filament, then **Send only** (to the
   printer's files) or **Send and print**. **Open Fluidd** (or Mainsail)
   takes you to the printer's page afterwards.

The printer must be idle for **Send and print**; Send only works any time.

### Tune

<img src="docs/images/phone-tune.png" width="260" align="right" alt="Tune page">

**Tune** (top right) changes what the slicer uses:

- per nozzle and quality: layer height, first layer, walls, top and bottom
  layers, wall, fill and first-layer speeds;
- per nozzle: retraction, Z-hop, maximum flow;
- per material: flow %, part fan %, bed temperature (when the slot names
  none).

An empty field uses Kiln's value (shown in it). Values outside the safe
range are refused. **Reset** puts a group back to Kiln's values.

### From Kiln Edge

The Kiln Edge plugin (filament tuning) links here after a tuning, with
`?model=edge-benchmark&slot=<1-4>&edge=<key>`. Kiln Fire then opens with
its own small test model (a bridge, a 45° overhang and sharp corners;
`tools/make-edge-benchmark.py` draws it), the tuned slot picked, and Kiln
Edge's values for that filament and nozzle size on top of Tune's: nozzle
temperature, flow, retraction and maximum flow. A line under the nozzle
size says so. Nothing is saved by this; Kiln Edge can write the values
into Tune itself. Without Kiln Edge, Kiln Fire works as before.

### Add it to the home screen

- **iPhone (Safari):** Share, **Add to Home Screen**.
- **Android (Chrome):** ⋮, **Add to Home screen**. (Chrome opens pages from
  the printer, which are plain http, as a shortcut in a browser tab.)

## Kiln Fire Full

<p align="center"><img src="docs/images/full-slots.png" width="720" alt="Kiln Fire Full"></p>

**Kiln Fire Full (every setting)** at the bottom of the page, or
`http://<printer address>:8484/kilnfire/`, is the whole Kiri:Moto slicer
with a Kiln add-on. Best on a tablet or computer. On top of every Kiri:Moto
setting it:

- selects **Flashforge AD5X (Kiln OS)** for your nozzle, with Kiln's start
  and end G-code and four extruders T0-T3;
- adds the profiles **AD5X &lt;nozzle&gt; Fine / Standard / Draft** with
  Kiln's values, your Tune values and your saved defaults (they are written
  again at every visit; save a changed one under your own name to keep it);
- shows the **IFS slots** and lets you pick a slot for every extruder. Give
  each model its own extruder and the print changes slot between them:
  **multicolour**. A slot with another temperature is heated before the
  change;
- adds **Send to printer** and **Send and print** to the export dialog,
  with the same file finishing as the phone page.

<p align="center">
  <img src="docs/images/full-send.png" width="560" alt="Send to the printer">
</p>

## How it is built

Kiln Fire uses only what any Kiln OS plugin can use: Moonraker's public
API (its file upload, database and `lane_data`), the public `IFS_MAP_TOOL`
macro, a small Moonraker component (plugin API 1.3:
`moonraker/components/webslicer.py`, the Mainsail menu entry and the
`WEBSLICER` links) and a root script (plugin API 1.6) for its nginx server. Nothing in
Kiln OS was added for it.

`www/` is built from Kiri:Moto (tag in `tools/KIRI_VERSION`, with the
small fixes in `patches/`) and `app/`:

```
git clone --branch $(cat tools/KIRI_VERSION) https://github.com/GridSpace/grid-apps.git kiri
git -C kiri apply ../patches/*.patch
(cd kiri && npm install --allow-git=all --ignore-scripts && npm run webpack-ext && npm run webpack-src prod)
tools/gen-presets.py ../kiln-orca      # per-nozzle values from the Kiln OrcaSlicer profiles
tools/make-icons.sh
tools/build-www.sh kiri
```

`tools/dev_server.py PRINTER` serves `www/` on your computer and forwards
Moonraker reads to a printer; uploads and saved settings stay on the
computer (`dev-uploads/`), so testing never touches the printer.

The four Kiri:Moto patches: start on plain http (no service worker there),
apply the solid-fill flow setting once (it was applied twice),
subtract layer outlines without Clipper's StrictlySimple pass, which could
loop forever on some models (the slice stopped at "layer deltas", seen with
a 0.6 mm nozzle), and let the slicing engine take several parts, each on
its own tool, for multicolour 3MF plates.

The 3MF reader has its own tests: `tools/make-test-3mf.py DIR` writes small
Bambu, PrusaSlicer, plain and painted projects and `node
tools/test_threemf.mjs DIR` checks them (test_webslicer.py runs both when
Node is there).

## Licence

Kiln Fire: MIT (`LICENSE`). Kiri:Moto and the parts it bundles: see
`THIRD-PARTY.md`.
