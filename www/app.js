// Kiln Fire: pick a model, a filled IFS slot and a few settings, slice in
// this browser with Kiri:Moto's engine, and send the file to the printer.
// Talks to the printer only through Moonraker's public API, proxied on this
// port by the plugin's nginx server (same origin, no CORS).
import { Engine } from '/lib/kiri/run/engine.js';
import { deviceFor, nozzleSet, QUALITY_LABEL, INFILL, process as makeProcess, material } from './profile.js';
import { parseSTL, transform, bounds, toBinarySTL, draw } from './model.js';
import { BED } from './profile.js';
import { loadTune, saveTune, openTune, isTuned } from './tune.js';
import { finishGcode, IDLE, webUi, readSlots, readNozzle, uploadGcode } from './finish.js';
import { MODELS, parseHandover, edgeValues, withEdge, edgeSlot, describe, readEdge } from './edge.js';
import { autoMap } from './colours.js';

const $ = id => document.getElementById(id);
const state = {
    name: '', raw: null, v: null, turns: { x: 0, y: 0, z: 0 }, scale: 1,
    nozzle: null, slots: [], slot: null, quality: 'normal', infill: 15, supports: false, brim: false,
    gcode: null, printer: 'unknown', busy: false, tune: {},
    edge: null,   // Kiln Edge hand-over: { slot, record } (edge.js)
    // a 3MF: the project (threemf.js), the plate shown, its parts in the
    // order of raw ({ name, filament, tris }) and file filament -> IFS slot
    proj: null, plate: 0, parts: null, fmap: {},
};

// ---------- printer (Moonraker) ----------
async function api(path, opts) {
    const r = await fetch(path, opts);
    if (!r.ok) throw new Error(`${path}: HTTP ${r.status}`);
    return r.json();
}

async function refreshPrinter() {
    const el = $('printer');
    try {
        const r = await api('/printer/objects/query?print_stats=state&webhooks=state');
        const ws = r.result.status.webhooks?.state;
        const ps = r.result.status.print_stats?.state;
        if (ws === 'ready' && state.klippy !== 'ready') loadNozzle();
        state.klippy = ws;
        state.printer = ws !== 'ready' ? ws : ps;
        const busy = ['printing', 'paused'].includes(state.printer);
        el.textContent = 'Printer: ' + ({ standby: 'ready', complete: 'ready', cancelled: 'ready', printing: 'printing', paused: 'paused' }[state.printer] || state.printer);
        el.className = 'pill ' + (busy ? 'busy' : ws === 'ready' ? 'ok' : 'busy');
    } catch (e) {
        state.printer = 'offline';
        el.textContent = 'Printer: offline';
        el.className = 'pill busy';
    }
    updateButtons();
}

// The nozzle size Kiln OS set (SET_NOZZLE_SIZE writes Klipper's
// [extruder] nozzle_diameter); read again whenever Klipper comes back.
async function loadNozzle() {
    try {
        const n = await readNozzle();
        if (n && n !== state.nozzle) { state.nozzle = n; renderQuality(); invalidate(); }
    } catch (e) { /* keep the last one */ }
}

async function loadSlots() {
    try {
        state.slots = await readSlots();
    } catch (e) {
        $('slots').innerHTML = `<p class="warn">Could not read the IFS slots (${e.message}).</p>`;
        return;
    }
    if (!state.slot || !state.slots[state.slot - 1].material) {
        const first = state.slots.find(s => s.material);
        state.slot = first ? first.n : null;
    }
    if (state.parts && usedFilaments().some(f => !state.slots[(state.fmap[f.index] || 0) - 1]?.material)) {
        mapColours();
        redraw();
        invalidate();
    }
    renderSlots();
}

function renderSlots() {
    renderColourMap();
    const box = $('slots');
    box.hidden = multi();
    box.innerHTML = '';
    for (const s of state.slots) {
        const b = document.createElement('button');
        b.className = 'slot';
        b.disabled = !s.material;
        b.setAttribute('aria-pressed', String(state.slot === s.n));
        const sw = document.createElement('span');
        sw.className = 'sw';
        sw.style.background = s.color || 'transparent';
        const t = document.createElement('span');
        const title = document.createElement('b');
        title.textContent = `Slot ${s.n}` + (s.material ? ` · ${s.material}` : '');
        const sub = document.createElement('small');
        sub.textContent = s.material ? (s.name || s.color) + (s.nozzle_temp ? ` · ${s.nozzle_temp} °C` : '') : 'empty';
        t.append(title, sub);
        b.append(sw, t);
        b.onclick = () => {
            state.slot = s.n;
            // a one-colour 3MF follows the slot picked here
            for (const f of usedFilaments()) state.fmap[f.index] = s.n;
            renderSlots(); redraw(); invalidate();
        };
        box.append(b);
    }
    if (!state.slots.some(s => s.material)) {
        const p = document.createElement('p');
        p.className = 'warn';
        p.textContent = 'No slot has filament with a material set. Load filament first.';
        box.append(p);
    }
    updateButtons();
}

// ---------- 3MF colours ----------
// The file's filaments the current plate uses: [{ index, color, type, tris }]
function usedFilaments() {
    if (!state.parts) return [];
    const by = new Map();
    for (const p of state.parts) {
        const f = state.proj.filaments[p.filament - 1] || {};
        const u = by.get(p.filament) || { index: p.filament, color: f.color || '#C8C8C8', type: f.type || '', tris: 0 };
        u.tris += p.tris;
        by.set(p.filament, u);
    }
    return [...by.values()].sort((a, b) => a.index - b.index);
}
// more than one colour on this plate: one IFS slot per file colour
function multi() {
    return usedFilaments().length > 1;
}
function mapColours() {
    state.fmap = autoMap(usedFilaments(), state.slots);
    const used = usedFilaments();
    if (used.length === 1 && state.fmap[used[0].index]) state.slot = state.fmap[used[0].index];
}
function colourOfSlot(n) {
    const s = state.slots[n - 1];
    return (s && /^#[0-9a-f]{6}$/i.test(s.color)) ? s.color : '#c8c8c8';
}
// the IFS slots this job uses, in tool order (tool = slot - 1)
function slotsUsed() {
    if (!multi()) return state.slot ? [state.slot] : [];
    return [...new Set(usedFilaments().map(f => state.fmap[f.index]).filter(Boolean))].sort((a, b) => a - b);
}
// the slot that sets the profile's material values: the biggest colour
function mainSlot() {
    if (!multi()) return state.slots[state.slot - 1];
    const big = usedFilaments().reduce((a, b) => b.tris > a.tris ? b : a);
    return state.slots[state.fmap[big.index] - 1];
}
function renderColourMap() {
    const box = $('fmap');
    box.hidden = !multi();
    if (box.hidden) { box.replaceChildren(); return; }
    const loaded = state.slots.filter(s => s.material);
    box.replaceChildren(...usedFilaments().map(f => {
        const row = document.createElement('div');
        row.className = 'fmap-row';
        const sw = document.createElement('span');
        sw.className = 'sw';
        sw.style.background = f.color;
        const what = document.createElement('span');
        what.className = 'what';
        const b = document.createElement('b');
        b.textContent = `File colour ${f.index}`;
        what.append(b, ` · ${f.type || 'filament'} ${f.color} → IFS slot`);
        const seg = document.createElement('div');
        seg.className = 'seg';
        for (const s of loaded) {
            const btn = document.createElement('button');
            btn.setAttribute('aria-pressed', String(state.fmap[f.index] === s.n));
            btn.title = `Slot ${s.n}: ${s.material} ${s.color}`;
            const dot = document.createElement('i');
            dot.style.background = colourOfSlot(s.n);
            btn.append(dot, `${s.n} ${s.material}`);
            btn.onclick = () => { state.fmap[f.index] = s.n; renderSlots(); redraw(); invalidate(); };
            seg.append(btn);
        }
        row.append(sw, what, seg);
        return row;
    }));
    if (!loaded.length) {
        const p = document.createElement('p');
        p.className = 'warn';
        p.textContent = 'No slot has filament with a material set. Load filament first.';
        box.append(p);
    }
}

// ---------- model ----------
// preview colours: one slot colour, or per part the colour of its slot
function previewColours() {
    if (!state.parts || !multi()) return slotColour();
    return state.parts.map(p => [p.tris, colourOfSlot(state.fmap[p.filament])]);
}
function slotColour() {
    const s = state.slots[state.slot - 1];
    return (s && /^#[0-9a-f]{6}$/i.test(s.color)) ? s.color : '#c8c8c8';
}

function redraw() {
    if (!state.raw) return;
    state.v = transform(state.raw, { turns: state.turns, scale: state.scale });
    const b = bounds(state.v);
    const [x, y, z] = b.size.map(n => n.toFixed(1));
    $('dims').textContent = `${state.name} · ${x} × ${y} × ${z} mm · ${(state.v.length / 9).toLocaleString()} triangles`;
    const fits = b.size[0] <= BED.x - 4 && b.size[1] <= BED.y - 4 && b.size[2] <= BED.z;
    $('fit').hidden = fits;
    $('fit').textContent = fits ? '' : `Too big for the bed (${BED.x} × ${BED.y} × ${BED.z} mm). Make it smaller or turn it.`;
    draw($('preview'), state.v, previewColours());
    updateButtons();
}

$('file').onchange = async e => {
    const f = e.target.files[0];
    if (!f) return;
    $('file-label').textContent = 'Reading…';
    try {
        const head = new Uint8Array(await f.slice(0, 4).arrayBuffer());
        if (/\.3mf$/i.test(f.name) || (head[0] === 0x50 && head[1] === 0x4b)) {
            await open3mf(f);
        } else {
            clear3mf();
            showModel(parseSTL(await f.arrayBuffer()), f.name);
        }
    } catch (err) {
        state.raw = null;
        clear3mf();
        $('model').hidden = true;
        $('file-label').textContent = 'Choose an STL or 3MF file';
        status(err.message, true);
    }
};

// ---------- 3MF ----------
function clear3mf() {
    state.proj = null; state.parts = null; state.fmap = {};
    $('plates').hidden = true;
    $('plates').replaceChildren();
    renderSlots();
}
// read in a worker (threemf-worker.js); progress on the bar
function read3mfInWorker(file) {
    return new Promise((resolve, reject) => {
        const w = new Worker(new URL('./threemf-worker.js', import.meta.url), { type: 'module' });
        w.onmessage = e => {
            const d = e.data;
            if (d.progress != null) { progress(d.progress); return; }
            w.terminate();
            progress(null);
            d.error ? reject(new Error(d.error)) : resolve(d.result);
        };
        w.onerror = e => { w.terminate(); progress(null); reject(new Error(e.message || 'Could not read the 3MF file')); };
        w.postMessage({ file });
    });
}
async function open3mf(file) {
    status('Reading the 3MF file…');
    progress(0);
    const proj = await read3mfInWorker(file);
    if (!proj.plates.length) throw new Error('This 3MF file has no printable parts');
    for (const p of proj.plates) {
        p.thumbUrl = p.thumbBytes ? URL.createObjectURL(new Blob([p.thumbBytes], { type: 'image/png' })) : null;
    }
    state.proj = proj;
    state.fileName = file.name;
    status(proj.painted.length
        ? `Painted colours aren't supported yet: ${proj.painted.slice(0, 3).join(', ')}${proj.painted.length > 3 ? '…' : ''} will print in one colour.`
        : '', proj.painted.length > 0);
    renderPlates();
    showPlate(0);
}
function renderPlates() {
    const box = $('plates');
    const plates = state.proj?.plates || [];
    box.hidden = plates.length < 2;
    box.replaceChildren(...plates.map((p, i) => {
        const b = document.createElement('button');
        b.className = 'plate';
        b.setAttribute('aria-pressed', String(state.plate === i));
        if (p.thumbUrl) { const img = document.createElement('img'); img.src = p.thumbUrl; img.alt = ''; b.append(img); }
        const t = document.createElement('span');
        t.textContent = p.name;
        b.append(t);
        b.onclick = () => showPlate(i);
        return b;
    }));
}
function showPlate(i) {
    const plate = state.proj.plates[i];
    state.plate = i;
    state.parts = plate.parts.map(p => ({ name: p.name, filament: p.filament, tris: p.vertices.length / 9 }));
    const raw = new Float32Array(plate.parts.reduce((n, p) => n + p.vertices.length, 0));
    let at = 0;
    for (const p of plate.parts) { raw.set(p.vertices, at); at += p.vertices.length; }
    mapColours();
    renderPlates();
    renderSlots();
    const base = state.fileName.replace(/\.[^.]*$/, '');
    showModel(raw, state.proj.plates.length > 1 ? `${base} - ${plate.name}.3mf` : state.fileName);
}

function showModel(raw, fileName) {
    state.raw = raw;
    state.name = fileName.replace(/\.[^.]*$/, '');
    state.turns = { x: 0, y: 0, z: 0 };
    state.scale = 1;
    $('scale').value = 100;
    $('model').hidden = false;
    $('file-label').textContent = fileName + ' (tap to change)';
    invalidate();
    redraw();
}

document.querySelectorAll('[data-turn]').forEach(b => b.onclick = () => {
    state.turns[b.dataset.turn]++;
    invalidate(); redraw();
});
$('reset').onclick = () => { state.turns = { x: 0, y: 0, z: 0 }; setScale(100); };
document.querySelectorAll('[data-scale]').forEach(b => b.onclick = () => setScale(+$('scale').value + +b.dataset.scale));
$('scale').onchange = () => setScale(+$('scale').value);
function setScale(pct) {
    pct = Math.min(1000, Math.max(5, Math.round(pct) || 100));
    $('scale').value = pct;
    state.scale = pct / 100;
    invalidate(); redraw();
}

// ---------- settings ----------
function segment(el, items, key) {
    el.innerHTML = '';
    for (const [value, label, note] of items) {
        const b = document.createElement('button');
        b.setAttribute('aria-pressed', String(state[key] === value));
        b.innerHTML = '';
        b.append(label);
        if (note) { const s = document.createElement('small'); s.textContent = note; b.append(s); }
        b.onclick = () => { state[key] = value; segment(el, items, key); invalidate(); };
        el.append(b);
    }
}
function renderQuality() {
    const el = $('nozzle');
    if (state.nozzle == null) { el.textContent = 'Nozzle: reading from the printer…'; return; }
    const set = nozzleSet(state.nozzle);
    el.textContent = `Nozzle ${state.nozzle} mm (set on the printer)` + (set.exact ? '' : `: using the ${set.key} mm settings`);
    el.className = set.exact ? 'muted' : 'warn';
    if (!set.quality[state.quality]) state.quality = 'normal';
    segment($('quality'), Object.keys(QUALITY_LABEL).filter(k => set.quality[k]).map(k => [k, QUALITY_LABEL[k], set.quality[k].note]), 'quality');
}
function renderSettings() {
    renderQuality();
    segment($('infill'), INFILL.map(n => [n, n + ' %']), 'infill');
    $('supports').checked = state.supports;
    $('brim').checked = state.brim;
    showDefaults();
}
renderSettings();
$('supports').onchange = e => { state.supports = e.target.checked; invalidate(); };
$('brim').onchange = e => { state.brim = e.target.checked; invalidate(); };

// The main page's choices as everyone's starting point (saved with the
// tuned values on the printer, key "tune", field "defaults").
function currentChoices() {
    return { quality: state.quality, infill: state.infill, supports: state.supports, brim: state.brim };
}
function applyDefaults(d) {
    if (!d || typeof d !== 'object') return;
    if (['fine', 'normal', 'draft'].includes(d.quality)) state.quality = d.quality;
    if (INFILL.includes(d.infill)) state.infill = d.infill;
    if (typeof d.supports === 'boolean') state.supports = d.supports;
    if (typeof d.brim === 'boolean') state.brim = d.brim;
    renderSettings();
}
function showDefaults() {
    const d = state.tune?.defaults;
    const same = d && JSON.stringify(d) === JSON.stringify(currentChoices());
    $('defaults-save').disabled = !!same;
    $('defaults-note').textContent = same ? 'These are the saved defaults.' : d ? 'Changed from the saved defaults.' : 'Kiln defaults: Standard, 15 %, no supports, no brim.';
}
$('defaults-save').onclick = async () => {
    const t = structuredClone(state.tune || {});
    t.defaults = currentChoices();
    t.version = 1;
    try {
        await saveTune(t);
        state.tune = t;
        showDefaults();
        $('defaults-note').textContent = 'Saved on the printer: every device starts with these.';
    } catch (e) {
        $('defaults-note').textContent = 'Could not save on the printer: ' + e.message;
    }
};

// ---------- slice ----------
function status(text, warn) {
    $('status').textContent = text || '';
    $('status').className = warn ? 'warn' : 'muted';
}
function progress(frac) {
    $('progress').hidden = frac == null;
    $('progress').firstElementChild.style.width = Math.round((frac || 0) * 100) + '%';
}
// Kiln Edge's values for this job: only for the slot it tuned, and only
// for the nozzle size it tuned with.
function edgeNow() {
    if (!state.edge || multi() || state.slot !== state.edge.slot || !state.nozzle) return null;
    return edgeValues(state.edge.record, state.nozzle);
}
function showTuned() {
    const s = mainSlot();
    $('tuned').hidden = !(state.nozzle && isTuned(state.tune, state.nozzle, state.quality, s?.material));
    const v = edgeNow();
    $('edge-note').hidden = !v;
    $('edge-note').textContent = v ? `Using Kiln Edge's values for this filament: ${describe(v)}.` : '';
}
function invalidate() {
    showTuned();
    showDefaults();
    state.gcode = null;
    $('result').hidden = true;
    status('');
    updateButtons();
}
function updateButtons() {
    const fits = !$('fit').hidden ? false : true;
    const mapped = multi() ? usedFilaments().every(f => state.slots[(state.fmap[f.index] || 0) - 1]?.material) : !!state.slot;
    $('slice').disabled = state.busy || !state.v || !mapped || !fits || state.nozzle == null;
    const canPrint = IDLE.includes(state.printer);
    $('print').disabled = state.busy || !state.gcode || !canPrint;
    $('send').disabled = state.busy || !state.gcode || state.printer === 'offline';
}

let engine = null;
// one slot's nozzle and bed temperature (ours, never the file's)
function slotTemps(slot) {
    return { nozzle: slot.nozzle_temp || 210, bed: slot.bed_temp || material(slot.material).bed };
}
// the parts of state.v, each with its tool (slot - 1)
function partsForEngine() {
    const out = [];
    let at = 0;
    for (const p of state.parts) {
        const n = p.tris * 9;
        out.push({ vertices: state.v.slice(at, at + n), extruder: state.fmap[p.filament] - 1 });
        at += n;
    }
    return out;
}
$('slice').onclick = async () => {
    const slot = mainSlot();
    const many = multi();
    state.busy = true; updateButtons();
    status('Slicing…'); progress(0.02);
    const t0 = performance.now();
    try {
        engine = engine || new Engine({ workURL: '/lib/kiri/run/worker.js', poolURL: '/lib/kiri/run/minion.js' });
        let phase = 'slice';
        engine.setListener(msg => {
            const u = msg.slice?.update ?? msg.prepare?.update;
            if (typeof u === 'number') progress(phase === 'slice' ? 0.05 + u * 0.55 : 0.6 + u * 0.35);
        });
        const ev = edgeNow();
        engine.setMode('FDM').setDevice(deviceFor(state.nozzle, many ? 4 : 1))
              .setProcess(makeProcess({ tune: withEdge(state.tune, ev, slot.material, state.nozzle), nozzle: state.nozzle,
                                        quality: state.quality, infill: state.infill, supports: state.supports, brim: state.brim,
                                        slot: edgeSlot(slot, ev) }));
        if (many) {
            // the bed for the warmest-bed filament in the job
            const bed = Math.max(...slotsUsed().map(n => slotTemps(state.slots[n - 1]).bed));
            engine.setProcess({ outputBedTemp: bed, firstLayerBedTemp: bed });
            engine.parseParts(partsForEngine());
        } else {
            await engine.parse(toBinarySTL(state.v));
        }
        await engine.slice();
        phase = 'prepare'; status('Planning the paths…');
        await engine.prepare();
        status('Writing G-code…');
        const raw = await engine.export();
        state.gcode = finish(raw, slot);
        showResult(state.gcode, slot, performance.now() - t0);
        const changes = many ? toolChanges(state.gcode) : 0;
        status(`Sliced in ${((performance.now() - t0) / 1000).toFixed(1)} s.` +
            (many ? ` ${changes} colour change${changes === 1 ? '' : 's'} (each is an IFS swap and purge).` : ''));
    } catch (e) {
        console.error(e);
        status('Slicing failed: ' + (e.message || e), true);
    } finally {
        progress(null);
        state.busy = false; updateButtons();
    }
};

// Thumbnails, the web_slicer note and the IFS tool map (finish.js, shared
// with the full Kiri:Moto page).
function finish(raw, slot) {
    const thumbs = [48, 300].map(px => {
        const c = document.createElement('canvas');
        c.width = c.height = px;
        draw(c, state.v, previewColours());
        return c;
    });
    const settings = `${QUALITY_LABEL[state.quality]}, infill ${state.infill}%${state.supports ? ', supports' : ''}${state.brim ? ', brim' : ''}`;
    const tuned = isTuned(state.tune, state.nozzle, state.quality, slot.material) ? ' (tuned)' : '';
    if (!multi()) {
        return finishGcode(raw, {
            thumbs, slots: { 0: slot.n },
            comment: `nozzle ${state.nozzle} mm${tuned}${edgeNow() ? ' (Kiln Edge)' : ''}, slot ${slot.n} ${slot.material} ${slot.color}, ${settings}`,
        });
    }
    // tool t is slot t + 1; each tool its slot's temperature; PRINT_START
    // heats for the first tool the file uses
    const slots = {}, temps = {};
    for (const n of slotsUsed()) { slots[n - 1] = n; temps[n - 1] = slotTemps(state.slots[n - 1]).nozzle; }
    raw = raw.replace(/^(PRINT_START\b.*\bEXTRUDER=)\d+(.*\bTOOL=(\d+).*)$/m, (m, a, b, t) => `${a}${temps[+t] ?? ''}${b}`);
    const list = slotsUsed().map(n => { const s = state.slots[n - 1]; return `slot ${n} ${s.material} ${s.color}`; }).join(' + ');
    return finishGcode(raw, { thumbs, slots, temps, comment: `nozzle ${state.nozzle} mm${tuned}, ${list}, ${settings}` });
}
// tool changes after PRINT_START
function toolChanges(gcode) {
    const tools = (gcode.slice(gcode.indexOf('\nPRINT_START')).match(/^T\d+\s*$/gm) || []);
    let n = 0, cur = +(/^PRINT_START\b.*\bTOOL=(\d+)/m.exec(gcode) || [])[1];
    for (const t of tools) { const k = +t.slice(1); if (k !== cur) { n++; cur = k; } }
    return n;
}

function showResult(gcode, slot) {
    // Kiri:Moto's own totals at the end of the file
    const mm = +(gcode.match(/^; --- filament used: ([\d.]+) mm ---$/m) || [])[1] || 0;
    const secs = +(gcode.match(/^; --- print time: (\d+)s ---$/m) || [])[1] || 0;
    const layers = (gcode.match(/^SET_PRINT_STATS_INFO CURRENT_LAYER=/gm) || []).length;
    const grams = mm * Math.PI * 0.875 * 0.875 / 1000 * material(slot.material).density;
    const minutes = Math.round(secs / 60);
    $('r-time').textContent = secs ? (minutes >= 60 ? `${Math.floor(minutes / 60)} h ${minutes % 60} min` : `${Math.max(1, minutes)} min`) : '?';
    $('r-fil').textContent = `${(mm / 1000).toFixed(2)}\u00a0m · ${grams.toFixed(0)}\u00a0g`;
    $('r-layers').textContent = String(layers);
    $('result').hidden = false;
}

// ---------- send ----------
function fileName(slot) {
    const base = (state.name || 'model').replace(/[^A-Za-z0-9._-]+/g, '_').slice(0, 60) || 'model';
    const mats = [...new Set(slotsUsed().map(n => state.slots[n - 1]?.material || 'fil'))].join('-');
    const tail = multi() ? `${mats}_${slotsUsed().length}col` : (slot.material || 'fil');
    return `${base}_${state.nozzle}n_${state.quality}_${tail.replace(/[^A-Za-z0-9-_]/g, '')}.gcode`;
}

async function upload(printNow) {
    const slot = mainSlot();
    const name = fileName(slot);
    state.busy = true; updateButtons();
    progress(0);
    status(`Sending ${name}…`);
    try {
        await uploadGcode(state.gcode, name, printNow, progress);
        const where = multi() ? `slots ${slotsUsed().join(', ')}` : `slot ${slot.n}`;
        status(printNow ? `Sent. The print of ${name} is starting on ${where}.` : `Sent: ${name} is in the printer's files.`);
        $('webui').hidden = false;
    } catch (e) {
        status(e.message, true);
    } finally {
        progress(null);
        state.busy = false;
        refreshPrinter();
    }
}
$('send').onclick = () => upload(false);
$('print').onclick = async () => {
    await refreshPrinter();
    if (!IDLE.includes(state.printer)) {
        status('The printer is busy; the file was not sent.', true);
        return;
    }
    upload(true);
};

// ---------- back to Fluidd / Mainsail ----------
// The printer's own web interface is on port 80 of the same address. Kiln
// OS says which one it serves (GET /machine/kiln_os/webui, a documented
// public call); without an answer the button just says "printer page".
webUi().then(w => { $('webui').href = w.href; $('webui').textContent = w.label; });

// ---------- start ----------
$('tune-open').onclick = () => {
    const s = state.slots[state.slot - 1];
    openTune({ tune: state.tune, nozzle: state.nozzle, quality: state.quality, material: s?.material,
               onSaved: t => { state.tune = { ...t, defaults: state.tune?.defaults ?? t.defaults }; invalidate(); } });
};
// Opened from Kiln Edge: its slot, its test model, its values (edge.js).
async function handover() {
    const h = parseHandover(location.search);
    if (!h) return;
    if (h.slot) state.slot = h.slot;
    if (h.key && h.slot) {
        try {
            const record = await readEdge(h.key);
            if (record) state.edge = { slot: h.slot, record };
        } catch (e) { status(e.message, true); }
    }
    if (h.model) {
        const m = MODELS[h.model];
        clear3mf();
        try {
            const r = await fetch(m.file);
            if (!r.ok) throw new Error(`${m.file}: HTTP ${r.status}`);
            showModel(parseSTL(await r.arrayBuffer()), m.name + '.stl');
        } catch (e) { status('Could not open the test model: ' + e.message, true); }
    }
    showTuned();
}
handover();
loadTune().then(t => { state.tune = t; applyDefaults(t.defaults); showTuned(); }).catch(e => status('Could not read the tuned values: ' + e.message, true));
refreshPrinter();
loadNozzle();
loadSlots();
setInterval(refreshPrinter, 5000);
setInterval(loadSlots, 15000);
