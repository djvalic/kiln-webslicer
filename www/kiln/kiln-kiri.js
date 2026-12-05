// Kiln Fire Full: a Kiri:Moto add-on (self.kiri.load) that makes the full
// Kiri:Moto page do what the phone page does, with every Kiri:Moto setting:
//   - the device "Flashforge AD5X (Kiln OS)" for the nozzle the printer
//     reports, four extruders T0-T3 for the IFS slots
//   - Kiln's process values per quality (Fine / Standard / Draft) with the
//     Tune values and the saved defaults of the phone page
//   - the IFS slots (Moonraker's lane_data) and a slot for every extruder
//   - "Send to printer" / "Send and print" in Kiri:Moto's export dialog,
//     with the phone page's last step (finish.js): thumbnails, the
//     web_slicer note, IFS_MAP_TOOL for every tool the file uses
// Only Moonraker's public API (same origin), Klipper's configfile object,
// lane_data, IFS_MAP_TOOL and GET /machine/kiln_os/webui. Nothing in
// Kiln OS or in Kiri:Moto's source was changed for it.
import { deviceFor, nozzleSet, QUALITY_LABEL, INFILL, process as makeProcess } from '../profile.js';
import { loadTune, isTuned } from '../tune.js';
import { draw } from '../model.js';
import { finishGcode, toolsUsed, IDLE, webUi, readSlots, readNozzle, uploadGcode } from '../finish.js';

const DEVICE = 'Flashforge AD5X (Kiln OS)';
const PROC = 'kilnFinish';          // device.gcodeProc: Kiri:Moto calls self[PROC](gcode) before its export dialog
const TOOLS = 4;
const MAP_KEY = 'kiln-fire-tool-map'; // this browser's extruder -> slot choice
const KILN_PROC = /^AD5X [\d.]+ (Fine|Standard|Draft)$/;

const st = {
    api: null, nozzle: null, reached: false, slots: [], tune: {}, map: loadMap(),
    printer: 'unknown', webui: null, gcode: null, error: null, busy: false, installed: false,
};

function loadMap() {
    try {
        const m = JSON.parse(localStorage.getItem(MAP_KEY) || 'null');
        if (Array.isArray(m) && m.length === TOOLS && m.every(n => Number.isInteger(n) && n >= 0 && n <= 4)) return m;
    } catch (e) { /* no storage */ }
    return [1, 2, 3, 4];
}
function saveMap() {
    try { localStorage.setItem(MAP_KEY, JSON.stringify(st.map)); } catch (e) { /* no storage */ }
}

// The slot extruder t prints from, or null when that slot has no filament.
function slotOf(t) {
    const s = st.slots[st.map[t] - 1];
    return s && s.material ? s : null;
}
const colourOf = s => (s && /^#[0-9a-f]{6}$/i.test(s.color)) ? s.color : '#c8c8c8';

const el = (tag, attrs = {}, ...kids) => {
    const e = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs)) {
        if (k === 'class') e.className = v;
        else if (k.startsWith('on')) e[k] = v;
        else if (v !== undefined && v !== null && v !== false) e.setAttribute(k, v === true ? '' : v);
    }
    e.append(...kids.flat().filter(k => k !== null && k !== undefined));
    return e;
};

const withTimeout = (p, ms) => Promise.race([p, new Promise((_, no) => setTimeout(() => no(new Error('timeout')), ms))]);

// ---------- the device and the Kiln process profiles ----------
function isKilnDevice(dev) { return dev?.gcodeProc === PROC; }

function chosen() {
    const d = st.tune?.defaults || {};
    return {
        quality: ['fine', 'normal', 'draft'].includes(d.quality) ? d.quality : 'normal',
        infill: INFILL.includes(d.infill) ? d.infill : 15,
        supports: typeof d.supports === 'boolean' ? d.supports : false,
        brim: typeof d.brim === 'boolean' ? d.brim : false,
    };
}

// Kiln's process values for every quality of this nozzle, Tune applied,
// temperatures and material values from T0's slot.
function kilnProcesses() {
    const nozzle = st.nozzle ?? 0.4;
    const set = nozzleSet(nozzle);
    const base = chosen();
    const slot = slotOf(0) || st.slots.find(s => s.material) || {};
    return Object.keys(QUALITY_LABEL).filter(q => set.quality[q]).map(quality =>
        makeProcess({ ...base, quality, nozzle, slot, tune: st.tune }));
}

// The fields that follow the filament (T0's slot), copied into the current
// Kiln process when the slot or the map changes.
const MATERIAL_FIELDS = ['outputTemp', 'firstLayerNozzleTemp', 'outputBedTemp', 'firstLayerBedTemp',
    'outputFanSpeed', 'outputFillMult', 'outputShellMult', 'outputSparseMult'];

function install() {
    const { api } = st;
    const s = api.conf.get();
    const nozzle = st.nozzle ?? 0.4;
    const dev = Object.assign(deviceFor(nozzle, TOOLS), {
        mode: 'FDM', internal: 0, deviceName: DEVICE, gcodeProc: PROC, new: false,
    });
    // our device and the "AD5X <nozzle> <quality>" processes are rewritten
    // at every visit from Kiln's values and Tune (Kiri:Moto's "copy" keeps a
    // hand-edited device, which still gets the Kiln export step; a process
    // saved under another name is kept and stays selected)
    s.devices[DEVICE] = dev;
    const procs = kilnProcesses();
    for (const p of procs) s.sproc.FDM[p.processName] = p;
    const want = procs.find(p => p.processName.endsWith(QUALITY_LABEL[chosen().quality])) || procs[0];
    const last = s.devproc[DEVICE];
    if (!last || KILN_PROC.test(last) || !s.sproc.FDM[last]) s.devproc[DEVICE] = want.processName;
    // Kiri:Moto saves the open process under its name (put() does too), so
    // an open Kiln process must be the new one, or the old values come back
    if (KILN_PROC.test(s.process?.processName || '')) {
        s.process = structuredClone(s.sproc.FDM[s.process.processName] || want);
    }
    // Kiri:Moto's threaded slicing (on by default) loses whole wall loops on
    // some models: a curled-up slug at 0.6 mm had 131 of 176 paths in one
    // layer. One core gives the full walls, so it stays off at every visit.
    s.controller.threaded = false;
    // put() runs Kiri:Moto's normalize (fills every field the Kiln values
    // leave out with Kiri:Moto's defaults) and saves
    api.conf.put(s);
    if (api.mode.get() !== 'FDM') api.mode.set('FDM');
    api.device.set(DEVICE);
    api.devices.refresh?.();
    st.installed = true;
    render();
}

// T0's slot changed: Kiln profiles get the new temperatures; so does the
// current process when it is a Kiln one.
function followSlot() {
    if (!st.installed) return;
    const { api } = st;
    const s = api.conf.get();
    const procs = kilnProcesses();
    for (const p of procs) {
        const have = s.sproc.FDM[p.processName];
        if (have) for (const k of MATERIAL_FIELDS) have[k] = p[k];
    }
    const cur = s.process;
    const p = procs.find(p => p.processName === cur.processName);
    if (p && isKilnDevice(s.device)) {
        for (const k of MATERIAL_FIELDS) cur[k] = p[k];
        api.conf.update_fields();
        api.conf.save();
    }
}

// ---------- the export step ----------
function widgetVertices() {
    const parts = [], arrays = [];
    let total = 0;
    for (const w of st.api.widgets.all()) {
        const v = w.getGeoVertices({ unroll: true, translate: true });
        const pos = w.track?.pos || { x: 0, y: 0, z: 0 };
        const a = new Float32Array(v.length);
        for (let i = 0; i < v.length; i += 3) { a[i] = v[i] + pos.x; a[i + 1] = v[i + 1] + pos.y; a[i + 2] = v[i + 2] + pos.z; }
        arrays.push(a);
        parts.push([a.length / 9, colourOf(slotOf(w.anno?.extruder || 0))]);
        total += a.length;
    }
    const all = new Float32Array(total);
    let o = 0;
    for (const a of arrays) { all.set(a, o); o += a.length; }
    return { v: all, parts };
}

function finish(raw) {
    const s = st.api.conf.get();
    const proc = s.process;
    const used = toolsUsed(raw.split(/\r?\n/));
    const slots = {}, temps = {};
    for (const t of used) {
        const slot = slotOf(t);
        if (slot) { slots[t] = slot.n; temps[t] = slot.nozzle_temp; }
    }
    // the first tool keeps Kiri:Moto's own temperature (its Heating panel)
    temps[used[0] ?? 0] = proc.outputTemp;
    const { v, parts } = widgetVertices();
    const thumbs = [48, 300].map(px => {
        const c = document.createElement('canvas');
        c.width = c.height = px;
        draw(c, v, parts);
        return c;
    });
    const q = (/(Fine|Standard|Draft)$/.exec(proc.processName) || [])[1];
    const quality = Object.keys(QUALITY_LABEL).find(k => QUALITY_LABEL[k] === q);
    const t0 = slotOf(used[0] ?? 0);
    const tuned = quality && st.nozzle && isTuned(st.tune, st.nozzle, quality, t0?.material);
    const comment = `full page, nozzle ${s.device.extruders[0].extNozzle} mm${tuned ? ' (tuned)' : ''}, ${proc.processName}, ` +
        used.map(t => `T${t} slot ${slots[t] ?? '?'} ${slotOf(t)?.material ?? ''} ${slotOf(t)?.color ?? ''}`.trim()).join(', ') +
        `, layer ${proc.sliceHeight} mm, infill ${Math.round(proc.sliceFillSparse * 100)}%` +
        `${proc.sliceSupportType && proc.sliceSupportType !== 'disabled' ? ', supports' : ''}`;
    return finishGcode(raw, { thumbs, comment, slots, temps });
}

// Kiri:Moto runs the device's gcodeProc on the file before its export dialog.
self[PROC] = raw => {
    st.gcode = null; st.error = null;
    try {
        st.gcode = finish(raw);
        return st.gcode;
    } catch (e) {
        console.error('kiln', e);
        st.error = e.message;
        return raw;
    }
};

// ---------- printer ----------
async function refreshPrinter() {
    try {
        const r = await fetch('/printer/objects/query?print_stats=state&webhooks=state');
        if (!r.ok) throw new Error(r.status);
        const j = await r.json();
        const ws = j.result.status.webhooks?.state, ps = j.result.status.print_stats?.state;
        st.printer = ws !== 'ready' ? ws : ps;
    } catch (e) {
        st.printer = 'offline';
    }
    renderPrinter();
}

async function refreshSlots() {
    try {
        const before = JSON.stringify(slotOf(0));
        st.slots = await readSlots();
        renderSlots();
        if (before !== JSON.stringify(slotOf(0))) followSlot();
    } catch (e) { /* keep the last reading */ }
}

// ---------- page ----------
const $ = id => document.getElementById(id);
const PRINTER_LABEL = { standby: 'ready', complete: 'ready', cancelled: 'ready', error: 'ready (last print failed)', printing: 'printing', paused: 'paused', offline: 'offline', unknown: '…' };

function renderPrinter() {
    const p = $('kiln-printer');
    if (!p) return;
    p.textContent = 'Printer: ' + (PRINTER_LABEL[st.printer] || st.printer);
    p.className = 'kiln-pill ' + (IDLE.includes(st.printer) ? 'ok' : 'busy');
    renderExport();
}

function renderSlots() {
    const box = $('kiln-slots');
    if (!box) return;
    box.replaceChildren(...st.slots.map(s => el('div', { class: 'kiln-slot' + (s.material ? '' : ' empty') },
        el('span', { class: 'kiln-sw', style: `background:${s.material ? colourOf(s) : 'transparent'}` }),
        el('span', {}, el('b', {}, String(s.n)), ' ', s.material ? `${s.material} · ${s.nozzle_temp || '?'} °C` : 'empty'),
    )));
    if (!st.slots.length) box.append(el('div', { class: 'kiln-note' }, 'IFS slots not read'));
    const map = $('kiln-map');
    map.replaceChildren(...Array.from({ length: TOOLS }, (_, t) => {
        const sel = el('select', { 'aria-label': `Slot for extruder ${t}`, onchange: e => {
            const before = JSON.stringify(slotOf(0));
            st.map[t] = +e.target.value; saveMap(); renderSlots(); labelExtruders();
            if (t === 0 && before !== JSON.stringify(slotOf(0))) followSlot();
        } },
            el('option', { value: 0, selected: !slotOf(t) }, '— no slot'),
            st.slots.map(s => el('option', { value: s.n, disabled: !s.material, selected: slotOf(t)?.n === s.n },
                `Slot ${s.n}${s.material ? ' · ' + s.material : ' · empty'}`)));
        return el('label', { class: 'kiln-maprow' }, el('span', { class: 'kiln-sw', style: `background:${slotOf(t) ? colourOf(slotOf(t)) : 'transparent'}` }), `T${t}`, sel);
    }));
    labelExtruders();
    renderExport();
}

function renderNozzle() {
    const n = $('kiln-nozzle');
    if (!n) return;
    if (!st.installed) { n.textContent = 'Reading the printer…'; return; }
    const set = nozzleSet(st.nozzle ?? 0.4);
    n.textContent = st.reached
        ? `Nozzle ${st.nozzle} mm (set on the printer)` + (set.exact ? '' : `, ${set.key} mm values`)
        : 'Printer not reached: 0.4 mm nozzle';
    n.className = 'kiln-note' + (st.reached && set.exact ? '' : ' warn');
}

function render() {
    renderNozzle();
    renderSlots();
    renderPrinter();
    document.body.classList.toggle('kiln-device', isKilnDevice(st.api.conf.get().device));
}

// Kiri:Moto's extruder buttons (widget menu): say which slot each one is.
function labelExtruders() {
    const box = $('ft-nozzle');
    if (!box || !isKilnDevice(st.api?.conf.get().device)) return;
    box.querySelectorAll('button').forEach((b, i) => {
        const s = slotOf(i);
        const label = `T${i} · ${s ? `slot ${s.n} ${s.material}` : 'no slot'}`;
        if (b.textContent !== label) b.textContent = label;
    });
}

function panel() {
    const back = el('a', { class: 'kiln-link', href: '/' }, '← Kiln Fire (simple)');
    const g = el('div', { id: 'kiln-panel', class: 'set2-group f-col' },
        el('details', { open: true },
            el('summary', { class: 'set-header' }, el('a', {}, 'Kiln · IFS Slots')),
            el('div', { class: 'kiln-body' },
                el('div', { class: 'kiln-row' }, el('span', { id: 'kiln-printer', class: 'kiln-pill' }, 'Printer: …')),
                el('div', { id: 'kiln-nozzle', class: 'kiln-note' }, 'Reading the printer…'),
                el('div', { id: 'kiln-slots', class: 'kiln-slots' }),
                el('div', { class: 'kiln-sub' }, 'Extruder → slot'),
                el('div', { id: 'kiln-map', class: 'kiln-map' }),
                el('button', { id: 'kiln-go', class: 'kiln-primary', title: 'Slice, then send from the export dialog', onclick: () => st.api.function.export() }, 'Send to printer…'),
                back,
                el('div', { class: 'kiln-credit' }, 'Powered by ',
                    el('a', { href: 'https://grid.space/kiri', target: '_blank', rel: 'noopener' }, 'Kiri:Moto'), ' (',
                    el('a', { href: '/KIRI-LICENSE.md', target: '_blank' }, 'MIT'), ')'),
            )));
    // under 800 px Kiri:Moto slides its settings (and this panel) out of
    // view; the send button stays on screen there
    document.body.append(el('button', { id: 'kiln-fab', class: 'kiln-primary', title: 'Slice, then send from the export dialog',
        onclick: () => st.api.function.export() }, 'Send to printer…'));
    const left = $('panel-slide');
    const devpro = $('all-devpro');
    if (devpro?.parentNode === left) devpro.after(g); else left?.prepend(g);
}

function exportSection() {
    const dl = $('print-download')?.parentElement;
    if (!dl || $('kiln-output')) return;
    const sec = el('div', { id: 'kiln-output', class: 'f-col' },
        el('div', { class: 'header' }, el('label', {}, 'send to the printer (kiln os)')),
        el('div', { class: 'f-col box gap4 kiln-box' },
            el('div', { id: 'kiln-x-map', class: 'kiln-note' }),
            el('div', { class: 'f-row gap4' },
                el('button', { id: 'kiln-send', class: 'grow', onclick: () => send(false) }, 'Send to printer'),
                el('button', { id: 'kiln-print', class: 'grow kiln-primary', onclick: () => send(true) }, 'Send and print')),
            el('div', { id: 'kiln-x-status', class: 'kiln-note' }),
            el('a', { id: 'kiln-x-webui', class: 'kiln-webui', href: st.webui?.href || '/', hidden: true }, st.webui?.label || 'Open the printer page')));
    dl.previousElementSibling.before(sec);
}

function renderExport() {
    const box = $('kiln-x-map');
    if (!box) return;
    const ok = !!st.gcode && !st.busy;
    if (st.error && !st.slots.length) box.textContent = 'The IFS slots could not be read (printer not reached). The file can still be downloaded.';
    else if (st.error) box.textContent = st.error + '. Pick a filled slot for it in "Kiln · IFS Slots", then export again.';
    else if (st.gcode) {
        const used = toolsUsed(st.gcode.split('\n'));
        box.textContent = used.map(t => `T${t} → slot ${st.map[t]} ${slotOf(t)?.material ?? ''}`).join(' · ');
    } else box.textContent = '';
    $('kiln-send').disabled = !ok || st.printer === 'offline';
    $('kiln-print').disabled = !ok || !IDLE.includes(st.printer);
    $('kiln-print').title = IDLE.includes(st.printer) ? '' : `The printer is ${PRINTER_LABEL[st.printer] || st.printer}`;
}

function xstatus(text, warn) {
    const s = $('kiln-x-status');
    s.textContent = text;
    s.className = 'kiln-note' + (warn ? ' warn' : '');
}

async function send(printNow) {
    const { api } = st;
    if (!st.gcode) return;
    const base = ($('print-filename').value || 'print').replace(/[^A-Za-z0-9._-]+/g, '_').slice(0, 80) || 'print';
    const name = `${base}.${api.conf.get().device.gcodeFExt || 'gcode'}`;
    if (printNow) {
        await refreshPrinter();
        if (!IDLE.includes(st.printer)) { xstatus(`The printer is ${PRINTER_LABEL[st.printer] || st.printer}; nothing was sent.`, true); return; }
    }
    st.busy = true; renderExport();
    $('kiln-x-webui').hidden = true;
    xstatus(`Sending ${name}…`);
    try {
        await uploadGcode(st.gcode, name, printNow, f => { xstatus(`Sending ${name}… ${Math.round(f * 100)} %`); api.show.progress(f, 'sending'); });
        xstatus(printNow ? `Sent. The print of ${name} is starting.` : `Sent: ${name} is in the printer's files.`);
        $('kiln-x-webui').hidden = false;
    } catch (e) {
        xstatus(e.message, true);
    } finally {
        api.show.progress(0);
        st.busy = false;
        refreshPrinter();
    }
}

// The page's name and icon (the owner's: "Kiln Fire", small "Full" tag).
function brand() {
    const want = 'Kiln Fire · Full';
    const fix = () => { if (document.title !== want) document.title = want; };
    fix();
    new MutationObserver(fix).observe(document.querySelector('title'), { childList: true, characterData: true, subtree: true });
    const name = document.querySelector('.menubar-appname');
    if (name) {
        name.replaceChildren(el('img', { src: '/icon.svg', alt: '' }), 'Kiln Fire', el('small', { class: 'kiln-tag' }, 'Full'));
        name.classList.add('kiln-brand');
        name.title = 'Kiln Fire, full page (Kiri:Moto). Click for the simple page.';
        name.style.cursor = 'pointer';
        name.onclick = () => { location.href = '/'; };
    }
}

// ---------- start ----------
function start(api) {
    st.api = api;
    brand();
    panel();
    exportSection();
    api.event.on('device.selected', dev => {
        document.body.classList.toggle('kiln-device', isKilnDevice(dev));
        setTimeout(labelExtruders, 0);
    });
    api.event.on('modal.show', which => {
        if (which !== 'xany') return;
        exportSection();
        $('kiln-output').style.display = isKilnDevice(api.conf.get().device) ? '' : 'none';
        $('kiln-x-webui').hidden = true;
        xstatus(st.error ? '' : st.printer === 'offline' ? 'The printer is not reached.' : '');
        renderExport();
    });
    const ft = $('ft-nozzle');
    if (ft) new MutationObserver(labelExtruders).observe(ft, { childList: true, subtree: true });
    webUi().then(w => {
        st.webui = w;
        const a = $('kiln-x-webui');
        if (a) { a.href = w.href; a.textContent = w.label; }
    });
    Promise.allSettled([
        withTimeout(readNozzle(), 8000),
        withTimeout(readSlots(), 8000),
        withTimeout(loadTune(), 8000),
    ]).then(([n, s, t]) => {
        st.reached = n.status === 'fulfilled' && !!n.value;
        st.nozzle = st.reached ? n.value : null;
        if (s.status === 'fulfilled') st.slots = s.value;
        if (t.status === 'fulfilled') st.tune = t.value || {};
        try { install(); } catch (e) { console.error('kiln install', e); api.show.alert('Kiln Fire: could not add the AD5X device: ' + e.message, 8); }
        render();
    });
    refreshPrinter();
    setInterval(refreshPrinter, 5000);
    setInterval(refreshSlots, 15000);
}

// Kiri:Moto's main module sets self.kiri; when it finished loading first
// it runs our start at once, else after its own start.
(function register() {
    if (self.kiri?.load) self.kiri.load(start, 'Kiln Fire');
    else setTimeout(register, 20);
})();
