// Matching a file's filament colours to the IFS slots: perceptual distance
// (CIELAB, delta E 1976) plus a penalty when the material differs.

function rgb(hex) {
    const m = /^#?([0-9a-f]{6})/i.exec(hex || '');
    if (!m) return null;
    const n = parseInt(m[1], 16);
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function lab(hex) {
    const c = rgb(hex);
    if (!c) return null;
    const lin = c.map(v => { v /= 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; });
    const x = (lin[0] * 0.4124 + lin[1] * 0.3576 + lin[2] * 0.1805) / 0.95047;
    const y = lin[0] * 0.2126 + lin[1] * 0.7152 + lin[2] * 0.0722;
    const z = (lin[0] * 0.0193 + lin[1] * 0.1192 + lin[2] * 0.9505) / 1.08883;
    const f = t => t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116;
    return [116 * f(y) - 16, 500 * (f(x) - f(y)), 200 * (f(y) - f(z))];
}

export function colourDistance(a, b) {
    const p = lab(a), q = lab(b);
    if (!p || !q) return 100;
    return Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]);
}

// "PLA Matte" and "PLA" are the same base material for the slot choice
function base(type) {
    return (type || '').toUpperCase().replace(/[^A-Z]/g, ' ').trim().split(/\s+/)[0] || '';
}

function cost(fil, slot) {
    const d = colourDistance(fil.color, slot.color);
    const a = base(fil.type), b = base(slot.material);
    return d + (a && b && a !== b ? 60 : 0);
}

// used: [{ index, color, type }] (the file's filaments a plate uses)
// slots: [{ n, color, material }] (only slots with filament count)
// Returns { index: slot n }. Each file colour gets its own slot while
// there are enough loaded slots, the best matches first; past that,
// colours share the nearest slot.
export function autoMap(used, slots) {
    const loaded = slots.filter(s => s.material);
    const map = {};
    if (!loaded.length) return map;
    const pairs = [];
    for (const f of used) for (const s of loaded) pairs.push([cost(f, s), f.index, s.n]);
    pairs.sort((a, b) => a[0] - b[0]);
    const taken = new Set();
    for (const [, fi, sn] of pairs) {
        if (fi in map || taken.has(sn)) continue;
        map[fi] = sn;
        taken.add(sn);
    }
    for (const f of used) {
        if (f.index in map) continue;
        let best = loaded[0];
        for (const s of loaded) if (cost(f, s) < cost(f, best)) best = s;
        map[f.index] = best.n;
    }
    return map;
}
