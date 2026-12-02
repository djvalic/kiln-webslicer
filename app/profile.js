// AD5X on Kiln OS: the printer for Kiri:Moto's engine, and the presets the
// phone page offers. Machine G-code as in kiln-orca's "(Kiln)" profiles:
// Kiln OS's own PRINT_START / PRINT_END macros, the layer count for the
// touch screen. Only public Kiln OS macros, nothing added to the OS.
// Per nozzle size values come from kiln-orca's profiles (presets.js).
import { NOZZLES } from './presets.js';

export const BED = { x: 220, y: 220, z: 220 };

// The printer for one job; extNozzle is the nozzle Kiln OS reports.
// tools > 1: that many extruders (T0-T3 are the IFS tools, all through the
// one nozzle), for the full Kiri:Moto page.
export function deviceFor(nozzle, tools = 1) {
    const d = structuredClone(device);
    d.extruders[0].extNozzle = +nozzleSet(nozzle).key;
    while (d.extruders.length < tools) d.extruders.push({ ...d.extruders[0] });
    return d;
}

const device = {
    deviceName: 'Flashforge.AD5X.KilnOS',
    bedWidth: BED.x,
    bedDepth: BED.y,
    maxHeight: BED.z,
    originCenter: false,
    bedRound: false,
    bedBelt: false,
    fwRetract: false,
    gcodeFExt: 'gcode',
    extruders: [{ extFilament: 1.75, extNozzle: 0.4, extOffsetX: 0, extOffsetY: 0 }],
    gcodePre: [
        'SAVE_VARIABLE VARIABLE=use_trash_on_print VALUE=1',
        'PRINT_START BED={bed_temp} EXTRUDER={temp} TOOL={tool}',
        'SET_PRINT_STATS_INFO TOTAL_LAYER={layers}',
        'G90',
        'M83',
    ],
    gcodePost: ['PRINT_END'],
    gcodeLayer: ['SET_PRINT_STATS_INFO CURRENT_LAYER={layer + 1}'],
    gcodeChange: ['T{tool}'],
    gcodeFan: ['M106 S{fan_speed}'],
    gcodeTrack: [],
    gcodeFeature: [],
};

// The presets for a nozzle size: the nearest one we have profiles for.
export function nozzleSet(size) {
    const keys = Object.keys(NOZZLES);
    const key = keys.reduce((a, b) => Math.abs(+b - size) < Math.abs(+a - size) ? b : a, '0.4');
    return { key, exact: Math.abs(+key - size) < 0.001, ...NOZZLES[key] };
}

export const QUALITY_LABEL = { fine: 'Fine', normal: 'Standard', draft: 'Draft' };

// The hot end's melt limit (mm3/s) the speeds are capped to, by nozzle.
function maxFlow(n) { return n <= 0.25 ? 10 : n <= 0.4 ? 20 : 24; }

export const INFILL = [10, 15, 20, 40, 100];

// Per material: bed temperature when the slot names none, part fan (0-255),
// grams per cm3 for the weight estimate.
const MATERIAL = {
    PLA:  { bed: 60, fan: 255, density: 1.24 },
    SILK: { bed: 60, fan: 255, density: 1.24 },
    'PLA-CF': { bed: 60, fan: 255, density: 1.3 },
    PETG: { bed: 80, fan: 128, density: 1.27 },
    'PETG-CF': { bed: 80, fan: 128, density: 1.3 },
    ABS:  { bed: 100, fan: 40, density: 1.04 },
    ASA:  { bed: 100, fan: 40, density: 1.07 },
    TPU:  { bed: 50, fan: 200, density: 1.21 },
};

export function material(type) {
    const t = String(type || '').toUpperCase();
    return MATERIAL[t] || (t.startsWith('PLA') ? MATERIAL.PLA : t.startsWith('PETG') ? MATERIAL.PETG : { bed: 60, fan: 255, density: 1.24 });
}

export const MATERIALS = Object.keys(MATERIAL);

// ---------- what the Tune page can change ----------
// Three groups, each saved per key: 'quality' per nozzle and quality,
// 'nozzle' per nozzle, 'material' per material type. A value left out uses
// the Kiln default (from kiln-orca's profiles).
export const FIELDS = [
    { group: 'quality', key: 'layer', label: 'Layer height', unit: 'mm', step: 0.01, min: c => c.set.machine.minLayer, max: c => c.set.machine.maxLayer },
    { group: 'quality', key: 'first', label: 'First layer height', unit: 'mm', step: 0.01, min: c => c.set.machine.minLayer, max: c => Math.round(+c.set.key * 0.75 * 100) / 100 },
    { group: 'quality', key: 'walls', label: 'Walls', unit: '', step: 1, min: () => 1, max: () => 10 },
    { group: 'quality', key: 'top', label: 'Top layers', unit: '', step: 1, min: () => 0, max: () => 20 },
    { group: 'quality', key: 'bottom', label: 'Bottom layers', unit: '', step: 1, min: () => 0, max: () => 20 },
    { group: 'quality', key: 'outerSpeed', label: 'Outer wall speed', unit: 'mm/s', step: 5, min: () => 10, max: () => 400 },
    { group: 'quality', key: 'innerSpeed', label: 'Inner wall and fill speed', unit: 'mm/s', step: 5, min: () => 10, max: () => 500 },
    { group: 'quality', key: 'firstSpeed', label: 'First layer speed', unit: 'mm/s', step: 5, min: () => 5, max: () => 100 },
    { group: 'nozzle', key: 'retract', label: 'Retraction length', unit: 'mm', step: 0.1, min: () => 0, max: () => 6 },
    { group: 'nozzle', key: 'retractSpeed', label: 'Retraction speed', unit: 'mm/s', step: 5, min: () => 10, max: () => 80 },
    { group: 'nozzle', key: 'zhop', label: 'Z-hop', unit: 'mm', step: 0.05, min: () => 0, max: () => 2 },
    { group: 'nozzle', key: 'maxFlow', label: 'Max flow (melt limit)', unit: 'mm³/s', step: 1, min: () => 2, max: () => 40 },
    { group: 'material', key: 'flow', label: 'Flow', unit: '%', step: 1, min: () => 80, max: () => 120 },
    { group: 'material', key: 'fan', label: 'Part fan', unit: '%', step: 5, min: () => 0, max: () => 100 },
    { group: 'material', key: 'bed', label: 'Bed temperature (when the slot sets none)', unit: '°C', step: 5, min: () => 0, max: () => 110 },
];

// The Kiln defaults for one nozzle size, quality and material.
export function defaults(nozzle, quality, materialType) {
    const set = nozzleSet(nozzle);
    const q = set.quality[quality] || set.quality.normal;
    const m = material(materialType);
    return {
        set,
        quality: { layer: q.sliceHeight, first: q.firstSliceHeight, walls: q.sliceShells, top: q.sliceTopLayers,
                   bottom: q.sliceBottomLayers, outerSpeed: q.outputFinishrate, innerSpeed: q.outputFeedrate, firstSpeed: q.firstLayerRate },
        nozzle: { retract: set.machine.retract, retractSpeed: 35, zhop: set.machine.zhop, maxFlow: maxFlow(+set.key) },
        material: { flow: 100, fan: Math.round(m.fan / 255 * 100), bed: m.bed },
    };
}

export function materialKey(type) {
    const t = String(type || '').toUpperCase();
    return MATERIAL[t] ? t : t.startsWith('PETG') ? 'PETG' : 'PLA';
}

// The saved changes that apply to this job (each group may be missing).
export function overrides(tune, nozzle, quality, materialType) {
    const key = nozzleSet(nozzle).key;
    const n = tune?.nozzle?.[key] || {};
    return { quality: n.quality?.[quality] || {}, nozzle: n.machine || {}, material: tune?.material?.[materialKey(materialType)] || {} };
}

// Defaults with the saved changes on top; a saved value outside its range
// (an older page, a hand edit) is ignored.
export function effective(tune, nozzle, quality, materialType) {
    const d = defaults(nozzle, quality, materialType);
    const o = overrides(tune, nozzle, quality, materialType);
    const ctx = { set: d.set };
    for (const f of FIELDS) {
        const v = o[f.group][f.key];
        if (typeof v === 'number' && isFinite(v) && v >= f.min(ctx) && v <= f.max(ctx)) d[f.group][f.key] = v;
    }
    return d;
}

// Kiri:Moto process settings for one job.
export function process({ nozzle, quality, infill, supports, brim, slot, tune }) {
    const e = effective(tune, nozzle, quality, slot.material);
    const set = e.set, q = set.quality[quality] || set.quality.normal;
    const { layer, first, walls, top, bottom, outerSpeed, innerSpeed, firstSpeed } = e.quality;
    const nozzleTemp = slot.nozzle_temp || 210;
    const bed = slot.bed_temp || e.material.bed;
    // Kiri:Moto models a line as an oval (pi/4 of width x height); 1.15
    // brings it to the line OrcaSlicer's Kiln profiles extrude. Its own
    // default 1.25 was applied twice to solid fill (patches/0002): the first
    // print (0.6 nozzle) built ridges and the nozzle-hit guard paused it at
    // layer 3. The material's flow % scales all three.
    const mult = 1.15 * e.material.flow / 100;
    return {
        processName: `AD5X ${set.key} ${QUALITY_LABEL[quality]}`,
        sliceHeight: layer,
        firstSliceHeight: first,
        sliceShells: walls,
        sliceTopLayers: top,
        sliceBottomLayers: bottom,
        sliceFillSparse: infill / 100,
        sliceFillType: infill >= 100 ? 'hex' : 'grid',
        sliceSupportType: supports ? 'automatic' : 'disabled',
        sliceSupportAngle: 50,
        sliceLineWidth: q.sliceLineWidth,
        outputFillMult: mult,
        outputShellMult: mult,
        outputSparseMult: mult,
        outputFeedrate: innerSpeed,
        outputFinishrate: outerSpeed,
        outputSeekrate: 300,
        firstLayerRate: firstSpeed,
        firstLayerFillRate: firstSpeed,
        outputMaxFlowrate: e.nozzle.maxFlow,
        outputMinLayerTime: 6,
        outputRetractDist: e.nozzle.retract,
        outputRetractSpeed: e.nozzle.retractSpeed,
        outputRetractDwell: 0,
        zHopDistance: e.nozzle.zhop,
        outputTemp: nozzleTemp,
        firstLayerNozzleTemp: nozzleTemp,
        outputBedTemp: bed,
        firstLayerBedTemp: bed,
        outputFanSpeed: Math.round(e.material.fan / 100 * 255),
        firstLayerFanSpeed: 0,
        // a skirt 3 mm out, or a 5-line brim against the part
        outputBrimCount: brim ? 5 : 1,
        outputBrimOffset: brim ? 0 : 3,
    };
}
