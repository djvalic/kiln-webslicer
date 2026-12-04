// Kiln Edge hand-over: the Kiln Edge plugin (filament tuning) links here
// after a tuning with ?model=edge-benchmark&slot=<1-4>&edge=<record key>.
// The page then opens with the bundled test model, the slot picked, and
// the tuned values for that filament on top of the Tune page's: flow
// (material), retraction and max flow (nozzle), and the nozzle
// temperature. Nothing is saved; Kiln Edge itself can write them into
// Tune. Kiln Edge's record is read with Moonraker's public database API
// (namespace kiln_edge), so this works without Kiln Edge's code.
import { materialKey, nozzleSet } from './profile.js';

// Only models bundled with Kiln Fire, never a path from the address.
export const MODELS = { 'edge-benchmark': { file: '/edge-benchmark.stl', name: 'kiln-edge-test' } };

export function parseHandover(search) {
    const q = new URLSearchParams(search || '');
    const model = q.get('model');
    const slot = Number(q.get('slot'));
    const key = q.get('edge') || '';
    if (!key && !model) return null;
    return {
        model: MODELS[model] ? model : null,
        slot: Number.isInteger(slot) && slot >= 1 && slot <= 4 ? slot : null,
        key: /^(id|name|type):[^.]{1,200}$/.test(key) ? key : null,
    };
}

// Kiln Edge keeps values per nozzle size ("0.4", "0.25", as Python's %g).
export function edgeValues(record, nozzle) {
    const noz = record?.nozzles || {};
    const k = String(Math.round(+nozzle * 100) / 100);
    return noz[k] || null;
}

// The Tune record with the tuned values on top, for this page only.
// Values outside the Tune page's ranges are left out (profile.js would
// ignore them anyway).
export function withEdge(tune, values, materialType, nozzle) {
    const t = structuredClone(tune || {});
    if (!values) return t;
    const mk = materialKey(materialType), nk = nozzleSet(nozzle).key;
    t.material = t.material || {};
    t.material[mk] = { ...(t.material[mk] || {}) };
    const flow = Math.round(+values.flow * 100);
    if (values.flow != null && flow >= 80 && flow <= 120) t.material[mk].flow = flow;
    t.nozzle = t.nozzle || {};
    t.nozzle[nk] = { ...(t.nozzle[nk] || {}) };
    t.nozzle[nk].machine = { ...(t.nozzle[nk].machine || {}) };
    if (values.retract != null && +values.retract >= 0 && +values.retract <= 6) t.nozzle[nk].machine.retract = +values.retract;
    if (values.max_flow != null && +values.max_flow >= 2 && +values.max_flow <= 40) t.nozzle[nk].machine.maxFlow = Math.round(+values.max_flow);
    return t;
}

// The slot as the slicer sees it, with the tuned nozzle temperature.
export function edgeSlot(slot, values) {
    if (!slot || !values || !(+values.temp >= 150 && +values.temp <= 350)) return slot;
    return { ...slot, nozzle_temp: Math.round(+values.temp) };
}

export function describe(values) {
    if (!values) return '';
    const out = [];
    if (values.temp != null) out.push(`${values.temp} °C`);
    if (values.flow != null) out.push(`flow ${(values.flow * 100).toFixed(1)} %`);
    if (values.retract != null) out.push(`retraction ${values.retract} mm`);
    if (values.max_flow != null) out.push(`max ${values.max_flow} mm³/s`);
    if (values.pa != null) out.push(`pressure advance ${values.pa} (set by the printer)`);
    return out.join(', ');
}

export async function readEdge(key) {
    const r = await fetch(`/server/database/item?namespace=kiln_edge&key=${encodeURIComponent(key)}`);
    if (!r.ok) throw new Error(`Kiln Edge's values: HTTP ${r.status}`);
    return (await r.json()).result?.value || null;
}
