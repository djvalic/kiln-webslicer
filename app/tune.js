// Tune page: change the slicing profile per nozzle, quality and material.
// Saved on the printer in Moonraker's database (namespace "webslicer", key
// "tune"), so every phone and computer slices with the same values. Only
// the changed values are stored; an empty field means the Kiln default.
import { FIELDS, MATERIALS, QUALITY_LABEL, defaults, overrides, nozzleSet, materialKey } from './profile.js';
import { NOZZLES } from './presets.js';

const NS = 'webslicer', KEY = 'tune';
const $ = id => document.getElementById(id);

export async function loadTune() {
    const r = await fetch(`/server/database/item?namespace=${NS}&key=${KEY}`);
    if (r.status === 404) return {};
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    const v = (await r.json()).result?.value;
    return v && typeof v === 'object' ? v : {};
}

export async function saveTune(tune) {
    const r = await fetch('/server/database/item', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ namespace: NS, key: KEY, value: tune }),
    });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
}

// Is anything changed for this job?
export function isTuned(tune, nozzle, quality, materialType) {
    const o = overrides(tune, nozzle, quality, materialType);
    return Object.keys(o.quality).length + Object.keys(o.nozzle).length + Object.keys(o.material).length > 0;
}

// open({ tune, nozzle, quality, material, onSaved(tune) })
export function openTune(ctx) {
    const tune = structuredClone(ctx.tune || {});
    const sel = { nozzle: nozzleSet(ctx.nozzle ?? 0.4).key, quality: ctx.quality || 'normal', material: materialKey(ctx.material) };
    $('main').hidden = true;
    $('tune-page').hidden = false;
    window.scrollTo(0, 0);

    const fillSelect = (el, items, value) => {
        el.innerHTML = '';
        for (const [v, label] of items) {
            const o = document.createElement('option');
            o.value = v; o.textContent = label; o.selected = v === value;
            el.append(o);
        }
    };

    function render() {
        const set = NOZZLES[sel.nozzle];
        if (!set.quality[sel.quality]) sel.quality = 'normal';
        fillSelect($('t-sel-nozzle'), Object.keys(NOZZLES).map(k => [k, `${k} mm` + (Math.abs(+k - ctx.nozzle) < 0.001 ? ' (on the printer)' : '')]), sel.nozzle);
        fillSelect($('t-sel-quality'), Object.keys(QUALITY_LABEL).filter(k => set.quality[k]).map(k => [k, `${QUALITY_LABEL[k]} (${set.quality[k].note})`]), sel.quality);
        fillSelect($('t-sel-material'), MATERIALS.map(m => [m, m]), sel.material);
        const d = defaults(+sel.nozzle, sel.quality, sel.material);
        const o = overrides(tune, +sel.nozzle, sel.quality, sel.material);
        const c = { set: d.set };
        for (const group of ['quality', 'nozzle', 'material']) {
            const box = $('t-' + group);
            box.innerHTML = '';
            for (const f of FIELDS.filter(f => f.group === group)) {
                const row = document.createElement('label');
                row.className = 'field';
                const name = document.createElement('span');
                name.textContent = f.label;
                const inp = document.createElement('input');
                inp.type = 'number'; inp.inputMode = 'decimal'; inp.step = f.step;
                inp.min = f.min(c); inp.max = f.max(c);
                inp.placeholder = String(d[group][f.key]);
                inp.value = o[group][f.key] ?? '';
                inp.dataset.group = group; inp.dataset.key = f.key;
                const hint = document.createElement('small');
                hint.textContent = `${f.unit ? f.unit + ' · ' : ''}Kiln: ${d[group][f.key]} · ${f.min(c)}–${f.max(c)}`;
                inp.oninput = () => {
                    const v = inp.value.trim();
                    const ok = v === '' || (+v >= f.min(c) && +v <= f.max(c));
                    inp.classList.toggle('bad', !ok);
                    inp.classList.toggle('changed', v !== '' && ok);
                    updateSave();
                };
                inp.oninput();
                row.append(name, inp, hint);
                box.append(row);
            }
        }
        $('t-quality-title').textContent = `${sel.nozzle} mm nozzle, ${QUALITY_LABEL[sel.quality]}`;
        $('t-nozzle-title').textContent = `${sel.nozzle} mm nozzle`;
        $('t-material-title').textContent = sel.material;
        $('t-status').textContent = '';
    }

    function updateSave() {
        $('t-save').disabled = !!document.querySelector('#tune-page input.bad');
    }

    // the form's values into the tune object for the selected nozzle, quality, material
    function collect() {
        const n = (tune.nozzle ||= {})[sel.nozzle] ||= {};
        const q = ((n.quality ||= {})[sel.quality] = {});
        const m = (n.machine = {});
        const mat = ((tune.material ||= {})[sel.material] = {});
        for (const inp of document.querySelectorAll('#tune-page input[data-key]')) {
            if (inp.value.trim() === '') continue;
            const target = { quality: q, nozzle: m, material: mat }[inp.dataset.group];
            target[inp.dataset.key] = +inp.value;
        }
        // keep the stored object small: drop empty parts
        if (!Object.keys(q).length) delete n.quality[sel.quality];
        if (!Object.keys(n.quality).length) delete n.quality;
        if (!Object.keys(m).length) delete n.machine;
        if (!Object.keys(n).length) delete tune.nozzle[sel.nozzle];
        if (!Object.keys(mat).length) delete tune.material[sel.material];
        tune.version = 1;
    }

    const status = (t, warn) => { $('t-status').textContent = t; $('t-status').className = warn ? 'warn' : 'muted'; };

    $('t-sel-nozzle').onchange = e => { sel.nozzle = e.target.value; render(); };
    $('t-sel-quality').onchange = e => { sel.quality = e.target.value; render(); };
    $('t-sel-material').onchange = e => { sel.material = e.target.value; render(); };
    for (const group of ['quality', 'nozzle', 'material']) {
        $('t-reset-' + group).onclick = () => {
            document.querySelectorAll(`#t-${group} input`).forEach(i => { i.value = ''; i.oninput(); });
            status('Back to the Kiln values here. Press Save to keep it.');
        };
    }
    $('t-save').onclick = async () => {
        collect();
        try {
            await saveTune(tune);
            ctx.onSaved(structuredClone(tune));
            status('Saved on the printer. The next slice uses it, on every device.');
        } catch (e) {
            status('Could not save on the printer: ' + e.message, true);
        }
    };
    $('t-close').onclick = () => {
        $('tune-page').hidden = true;
        $('main').hidden = false;
    };
    render();
}
