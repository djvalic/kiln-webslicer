// The last step for every file Kiln Fire sends (the phone page and the full
// Kiri:Moto page): thumbnails after Kiri's "; Target:" header line (Moonraker
// finds the slicer name at the top), a "; web_slicer:" note, and the IFS
// tool map (IFS_MAP_TOOL, a public Kiln OS macro) just before PRINT_START.
import { thumbnailBlock } from './model.js';

// The tools a file uses: PRINT_START's TOOL= and every "T<n>" line.
export function toolsUsed(lines) {
    const used = new Set();
    for (const l of lines) {
        let m = /^PRINT_START\b.*\bTOOL=(\d+)/.exec(l);
        if (m) used.add(+m[1]);
        m = /^T(\d+)\s*$/.exec(l);
        if (m) used.add(+m[1]);
    }
    return [...used].sort((a, b) => a - b);
}

// raw:      Kiri:Moto's G-code (string)
// thumbs:   canvases to embed (small first)
// comment:  text after "; web_slicer: "
// slots:    { tool: slot number } for every tool the file uses
// temps:    optional { tool: nozzle °C }; a tool change to a tool with
//           another temperature gets "M109 S<t>" first, so the swap and
//           purge run hot enough for the new filament
export function finishGcode(raw, { thumbs = [], comment = '', slots = {}, temps = null }) {
    let lines = raw.split(/\r?\n/);
    // Kiri:Moto's own thumbnail (a preference) would be a second, older-format one
    const out = [];
    for (let i = 0, skip = false; i < lines.length; i++) {
        if (lines[i].startsWith('; thumbnail begin')) skip = true;
        if (!skip) out.push(lines[i]);
        if (skip && lines[i].startsWith('; thumbnail end')) skip = false;
    }
    lines = out;
    const used = toolsUsed(lines);
    const missing = used.filter(t => !(slots[t] >= 1));
    if (missing.length) throw new Error(`No IFS slot for ${missing.map(t => 'T' + t).join(', ')}`);

    if (temps) {
        const ps = lines.findIndex(l => l.startsWith('PRINT_START'));
        let cur = +((ps >= 0 && /\bEXTRUDER=(\d+)/.exec(lines[ps])) || [])[1] || 0;
        for (let i = ps + 1; i > 0 && i < lines.length; i++) {
            const m = /^T(\d+)\s*$/.exec(lines[i]);
            if (!m) continue;
            const t = temps[+m[1]];
            if (t > 0 && t !== cur) { lines.splice(i, 0, `M109 S${t}`); cur = t; i++; }
        }
    }

    const head = lines.findIndex(l => l.startsWith('; Target:'));
    const at = head >= 0 ? head + 1 : 0;
    lines.splice(at, 0, ...thumbs.map(thumbnailBlock), `; web_slicer: ${comment}`);
    const ps = lines.findIndex(l => l.startsWith('PRINT_START'));
    lines.splice(ps >= 0 ? ps : at, 0, ...used.map(t => `IFS_MAP_TOOL TOOL=${t} SLOT=${slots[t]}`));
    return lines.join('\n') + '\n';
}

// Can a print start now? Moonraker's print_stats state (or "offline").
export const IDLE = ['standby', 'complete', 'cancelled', 'error'];

// The printer's own web interface (port 80 of this address) and its name
// from the documented GET /machine/kiln_os/webui.
export async function webUi() {
    const href = `${location.protocol}//${location.hostname}/`;
    try {
        const r = await fetch('/machine/kiln_os/webui');
        const ui = r.ok ? (await r.json())?.result?.served : null;
        const name = { fluidd: 'Fluidd', mainsail: 'Mainsail' }[ui];
        return { href, label: name ? `Open ${name}` : 'Open the printer page' };
    } catch (e) {
        return { href, label: 'Open the printer page' };
    }
}

// The IFS slots as Moonraker's lane_data namespace has them.
export async function readSlots() {
    const r = await fetch('/server/database/item?namespace=lane_data');
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    const val = (await r.json()).result?.value || {};
    return [1, 2, 3, 4].map(n => {
        const l = val['lane' + n] || {};
        return { n, material: l.material || '', color: l.color || '', nozzle_temp: +l.nozzle_temp || 0,
                 bed_temp: +l.bed_temp || 0, name: l.name || '' };
    });
}

// The nozzle size Kiln OS set (SET_NOZZLE_SIZE writes Klipper's
// [extruder] nozzle_diameter).
export async function readNozzle() {
    const r = await fetch('/printer/objects/query?configfile=settings');
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    const n = +(await r.json()).result.status.configfile.settings.extruder?.nozzle_diameter;
    return n > 0 ? n : null;
}

// Upload to the printer's gcodes root; print=true starts it.
// onProgress(fraction); resolves with Moonraker's answer, rejects with a message.
export function uploadGcode(gcode, name, printNow, onProgress) {
    return new Promise((resolve, reject) => {
        const form = new FormData();
        form.append('root', 'gcodes');
        form.append('print', printNow ? 'true' : 'false');
        form.append('file', new Blob([gcode], { type: 'text/plain' }), name);
        const xhr = new XMLHttpRequest();
        xhr.open('POST', '/server/files/upload');
        xhr.upload.onprogress = e => e.lengthComputable && onProgress?.(e.loaded / e.total);
        xhr.onload = () => {
            if (xhr.status >= 200 && xhr.status < 300) {
                try { resolve(JSON.parse(xhr.responseText)); } catch (e) { resolve({}); }
                return;
            }
            let msg = xhr.statusText;
            try { msg = JSON.parse(xhr.responseText).error.message; } catch (e) { /* keep statusText */ }
            reject(new Error(`The printer refused the file: ${msg}`));
        };
        xhr.onerror = () => reject(new Error('Could not reach the printer.'));
        xhr.send(form);
    });
}
