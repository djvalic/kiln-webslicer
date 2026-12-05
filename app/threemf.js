// Read a 3MF project for Kiln Fire: the plates, the parts on each plate
// (meshes placed as in the file), which filament each part uses and the
// filament colours. Only geometry and colour assignment are taken from the
// file; Kiln Fire's own printer, profile and temperatures are used to slice.
//
// Understands Bambu Studio and OrcaSlicer projects (Metadata/
// model_settings.config: plates, per object and per part filament, part
// types; Metadata/project_settings.config: filament colours), PrusaSlicer
// projects (Metadata/Slic3r_PE_model.config: volumes as triangle ranges,
// per volume extruder; Metadata/Slic3r_PE.config: colours) and plain 3MF
// (colours from basematerials / colorgroup on objects). Painted colours
// (per triangle: Bambu/Orca paint_color, PrusaSlicer mmu_segmentation, or
// per-triangle 3MF colours that differ inside one object) are reported, not
// split: such parts print in one colour.
//
// Runs in a page, a worker or Node (no DOM): the zip is read from a Blob,
// big model files are inflated and scanned as a stream.

const td = new TextDecoder();

// ---------- zip ----------
async function bytes(blob, start, end) {
    return new Uint8Array(await blob.slice(start, end).arrayBuffer());
}

export async function readZip(blob) {
    const size = blob.size;
    const tail = await bytes(blob, Math.max(0, size - 65558), size);
    const dv = new DataView(tail.buffer, tail.byteOffset, tail.byteLength);
    let eocd = -1;
    for (let i = tail.length - 22; i >= 0; i--) {
        if (dv.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
    }
    if (eocd < 0) throw new Error('This is not a 3MF file (no zip directory)');
    let count = dv.getUint16(eocd + 10, true);
    let cdSize = dv.getUint32(eocd + 12, true);
    let cdOff = dv.getUint32(eocd + 16, true);
    if (cdOff === 0xffffffff || count === 0xffff) {
        // zip64 end of central directory locator, just before the EOCD
        const loc = eocd - 20;
        if (loc >= 0 && dv.getUint32(loc, true) === 0x07064b50) {
            const z64 = Number(dv.getBigUint64(loc + 8, true));
            const rec = await bytes(blob, z64, z64 + 56);
            const rv = new DataView(rec.buffer);
            count = Number(rv.getBigUint64(32, true));
            cdSize = Number(rv.getBigUint64(40, true));
            cdOff = Number(rv.getBigUint64(48, true));
        }
    }
    const cd = await bytes(blob, cdOff, cdOff + cdSize);
    const cv = new DataView(cd.buffer);
    const entries = new Map();
    for (let p = 0, n = 0; n < count && p + 46 <= cd.length; n++) {
        if (cv.getUint32(p, true) !== 0x02014b50) break;
        const method = cv.getUint16(p + 10, true);
        let csize = cv.getUint32(p + 20, true), usize = cv.getUint32(p + 24, true);
        const nlen = cv.getUint16(p + 28, true), xlen = cv.getUint16(p + 30, true), clen = cv.getUint16(p + 32, true);
        let off = cv.getUint32(p + 42, true);
        const name = td.decode(cd.subarray(p + 46, p + 46 + nlen));
        // zip64 extra field: the 0xffffffff values follow in this order
        for (let x = p + 46 + nlen, xe = x + xlen; x + 4 <= xe;) {
            const id = cv.getUint16(x, true), len = cv.getUint16(x + 2, true);
            if (id === 1) {
                let q = x + 4;
                if (usize === 0xffffffff) { usize = Number(cv.getBigUint64(q, true)); q += 8; }
                if (csize === 0xffffffff) { csize = Number(cv.getBigUint64(q, true)); q += 8; }
                if (off === 0xffffffff) { off = Number(cv.getBigUint64(q, true)); q += 8; }
            }
            x += 4 + len;
        }
        entries.set(name.replace(/^\/+/, ''), { name, method, csize, usize, off });
        p += 46 + nlen + xlen + clen;
    }
    return { blob, entries };
}

function find(zip, path) {
    const p = path.replace(/^\/+/, '');
    if (zip.entries.has(p)) return zip.entries.get(p);
    const low = p.toLowerCase();
    for (const [k, v] of zip.entries) if (k.toLowerCase() === low) return v;
    return null;
}

async function entryStream(zip, entry) {
    const h = await bytes(zip.blob, entry.off, entry.off + 30);
    const hv = new DataView(h.buffer);
    if (hv.getUint32(0, true) !== 0x04034b50) throw new Error(`3MF: bad zip entry ${entry.name}`);
    const start = entry.off + 30 + hv.getUint16(26, true) + hv.getUint16(28, true);
    const raw = zip.blob.slice(start, start + entry.csize).stream();
    if (entry.method === 0) return raw;
    if (entry.method === 8) return raw.pipeThrough(new DecompressionStream('deflate-raw'));
    throw new Error(`3MF: ${entry.name} uses zip method ${entry.method}, which isn't supported`);
}

export async function entryBytes(zip, path) {
    const e = find(zip, path);
    if (!e) return null;
    const out = new Uint8Array(e.usize);
    let at = 0;
    const r = (await entryStream(zip, e)).getReader();
    for (;;) {
        const { done, value } = await r.read();
        if (done) break;
        if (at + value.length > out.length) throw new Error(`3MF: ${e.name} is longer than its zip entry says`);
        out.set(value, at);
        at += value.length;
    }
    return out.subarray(0, at);
}

async function entryText(zip, path) {
    const b = await entryBytes(zip, path);
    return b ? td.decode(b) : null;
}

// ---------- small XML helpers (attributes, entities) ----------
const ENT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
function unescape(s) {
    return s.replace(/&(#x[0-9a-f]+|#\d+|\w+);/gi, (m, e) =>
        e[0] === '#' ? String.fromCodePoint(e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : +e.slice(1)) : (ENT[e] ?? m));
}
// attributes by local name (p:path and path both read as "path")
export function attrs(s) {
    const o = {};
    const re = /([\w:.-]+)\s*=\s*("([^"]*)"|'([^']*)')/g;
    let m;
    while ((m = re.exec(s))) {
        const v = unescape(m[3] ?? m[4]);
        o[m[1]] = v;
        const i = m[1].indexOf(':');
        if (i >= 0 && !(m[1].slice(i + 1) in o)) o[m[1].slice(i + 1)] = v;
    }
    return o;
}
const local = name => name.slice(name.indexOf(':') + 1);

// ---------- model files (streamed) ----------
// Calls back per tag; text between tags isn't needed for 3MF models.
async function scanTags(stream, onTag, onBytes) {
    const reader = stream.pipeThrough(new TextDecoderStream()).getReader();
    let buf = '';
    const re = /<(\/?)([A-Za-z_][\w:.-]*)([^>]*?)(\/?)>/g;
    for (;;) {
        const { done, value } = await reader.read();
        if (value) { buf += value; onBytes?.(value.length); }
        const end = done ? buf.length : buf.lastIndexOf('>') + 1;
        if (end > 0) {
            re.lastIndex = 0;
            const part = buf.slice(0, end);
            let m;
            while ((m = re.exec(part))) onTag(local(m[2]), m[3], m[1] === '/');
            buf = buf.slice(end);
        }
        if (done) break;
    }
}

class Grow {
    constructor(Type, n = 1 << 16) { this.a = new Type(n); this.n = 0; this.Type = Type; }
    push3(x, y, z) {
        if (this.n + 3 > this.a.length) { const b = new this.Type(this.a.length * 2); b.set(this.a); this.a = b; }
        this.a[this.n++] = x; this.a[this.n++] = y; this.a[this.n++] = z;
    }
    done() { return this.a.slice(0, this.n); }
}

const VERT = /\bx="([^"]*)"\s+y="([^"]*)"\s+z="([^"]*)"/;
const TRI = /\bv1="(\d+)"\s+v2="(\d+)"\s+v3="(\d+)"/;

// objects: Map id -> { id, type, pid, pindex, verts, tris, triProps, components, painted }
async function parseModel(zip, path, onBytes) {
    const e = find(zip, path);
    if (!e) throw new Error(`3MF: ${path} is missing`);
    const objects = new Map(), items = [], materials = new Map();
    let obj = null, verts = null, tris = null, props = null, propSame = true, firstProp = null;
    let group = null, unit = 'millimeter';
    await scanTags(await entryStream(zip, e), (tag, a, closing) => {
        if (closing) {
            if (tag === 'object' && obj) {
                if (verts) { obj.verts = verts.done(); obj.tris = tris.done(); }
                if (props && !propSame) obj.triProps = props.done();
                else if (firstProp) obj.triProp = firstProp;
                objects.set(obj.id, obj);
                obj = verts = tris = props = null; propSame = true; firstProp = null;
            } else if (tag === 'basematerials' || tag === 'colorgroup') group = null;
            return;
        }
        switch (tag) {
        case 'vertex': {
            let m = VERT.exec(a);
            if (!m) { const t = attrs(a); m = [0, t.x, t.y, t.z]; }
            verts.push3(+m[1], +m[2], +m[3]);
            break;
        }
        case 'triangle': {
            let m = TRI.exec(a);
            if (!m) { const t = attrs(a); m = [0, t.v1, t.v2, t.v3]; }
            tris.push3(+m[1], +m[2], +m[3]);
            if (a.includes('paint_color') || a.includes('mmu_segmentation')) obj.painted = true;
            if (a.includes('p1=') || a.includes('pid=')) {
                const t = attrs(a);
                const key = `${t.pid ?? obj.pid ?? ''}:${t.p1 ?? obj.pindex ?? ''}`;
                if (firstProp == null) firstProp = key;
                else if (key !== firstProp) propSame = false;
                if (!props) { props = []; props.done = () => props; }
                props.push(key);
            }
            break;
        }
        case 'object': {
            const t = attrs(a);
            obj = { id: t.id, type: t.type || 'model', pid: t.pid, pindex: t.pindex, components: [], name: t.name };
            break;
        }
        case 'mesh':
            verts = new Grow(Float32Array); tris = new Grow(Uint32Array);
            break;
        case 'component': {
            const t = attrs(a);
            obj.components.push({ objectid: t.objectid, path: t.path || null, transform: t.transform || null });
            break;
        }
        case 'item': {
            const t = attrs(a);
            items.push({ objectid: t.objectid, transform: t.transform || null, printable: t.printable });
            break;
        }
        case 'model':
            unit = attrs(a).unit || unit;
            break;
        case 'basematerials': case 'colorgroup':
            group = { id: attrs(a).id, colors: [] };
            materials.set(group.id, group);
            break;
        case 'base': if (group) group.colors.push(attrs(a).displaycolor || ''); break;
        case 'color': if (group) group.colors.push(attrs(a).color || ''); break;
        }
    }, onBytes);
    return { objects, items, materials, unit };
}

// ---------- transforms ----------
// 3MF: "m00 m01 m02 m10 m11 m12 m20 m21 m22 m30 m31 m32", p' = p * M
function mat(s) {
    if (!s) return null;
    const v = s.trim().split(/\s+/).map(Number);
    return v.length === 12 && v.every(Number.isFinite) ? v : null;
}
// a then b
function mul(a, b) {
    if (!a) return b; if (!b) return a;
    const r = new Array(12);
    for (let i = 0; i < 4; i++) {
        const ax = a[i * 3], ay = a[i * 3 + 1], az = a[i * 3 + 2], w = i === 3 ? 1 : 0;
        for (let j = 0; j < 3; j++) r[i * 3 + j] = ax * b[j] + ay * b[3 + j] + az * b[6 + j] + w * b[9 + j];
    }
    return r;
}

// unrolled triangles (9 floats each), optionally only triangle range [t0, t1]
function unroll(o, m, scale, t0 = 0, t1 = o.tris.length / 3 - 1) {
    const { verts, tris } = o;
    const n = t1 - t0 + 1;
    const out = new Float32Array(n * 9);
    const M = m || [1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0];
    for (let t = 0; t < n; t++) {
        for (let k = 0; k < 3; k++) {
            const vi = tris[(t0 + t) * 3 + k] * 3;
            const x = verts[vi], y = verts[vi + 1], z = verts[vi + 2];
            const o9 = t * 9 + k * 3;
            out[o9] = (x * M[0] + y * M[3] + z * M[6] + M[9]) * scale;
            out[o9 + 1] = (x * M[1] + y * M[4] + z * M[7] + M[10]) * scale;
            out[o9 + 2] = (x * M[2] + y * M[5] + z * M[8] + M[11]) * scale;
        }
    }
    return out;
}

const UNITS = { micron: 0.001, millimeter: 1, centimeter: 10, inch: 25.4, foot: 304.8, meter: 1000 };

// ---------- project settings ----------
function parseConfigXml(text) {
    // Bambu/Orca model_settings.config and PrusaSlicer Slic3r_PE_model.config
    const objects = new Map(), plates = [];
    if (!text) return { objects, plates };
    let obj = null, part = null, plate = null, inst = null;
    const re = /<(\/?)([\w:]+)([^>]*?)(\/?)>/g;
    let m;
    while ((m = re.exec(text))) {
        const [, close, tag, a, self] = m;
        if (close) {
            if (tag === 'object') obj = null;
            else if (tag === 'part' || tag === 'volume') part = null;
            else if (tag === 'plate') { plates.push(plate); plate = null; }
            else if (tag === 'model_instance') { plate?.instances.push(inst); inst = null; }
            continue;
        }
        const t = attrs(a);
        if (tag === 'object') {
            obj = { id: t.id, meta: {}, parts: [] };
            objects.set(t.id, obj);
            if (self) obj = null;
        } else if ((tag === 'part' || tag === 'volume') && obj) {
            part = { id: t.id, subtype: t.subtype, firstid: t.firstid, lastid: t.lastid, meta: {} };
            obj.parts.push(part);
            if (self) part = null;
        } else if (tag === 'plate') {
            plate = { meta: {}, instances: [] };
        } else if (tag === 'model_instance' && plate) {
            inst = {};
        } else if (tag === 'metadata' && t.key != null) {
            const target = inst || (part ? part.meta : obj ? obj.meta : plate ? plate.meta : null);
            if (target) target[t.key] = t.value;
        }
    }
    return { objects, plates };
}

function colourList(v) {
    if (Array.isArray(v)) return v;
    if (typeof v === 'string') return v.split(/[;,]/).map(s => s.trim().replace(/^"|"$/g, ''));
    return [];
}

async function filaments(zip) {
    const ps = await entryText(zip, 'Metadata/project_settings.config');
    if (ps) {
        try {
            const j = JSON.parse(ps);
            const c = colourList(j.filament_colour), t = colourList(j.filament_type);
            return c.map((color, i) => ({ color: normColour(color), type: t[i] || '' }));
        } catch (e) { /* not JSON: fall through */ }
    }
    const pe = await entryText(zip, 'Metadata/Slic3r_PE.config');
    if (pe) {
        const get = k => (new RegExp(`^;\\s*${k}\\s*=\\s*(.*)$`, 'm').exec(pe) || [])[1];
        const ext = colourList(get('extruder_colour') || ''), fil = colourList(get('filament_colour') || '');
        const types = colourList(get('filament_type') || '');
        const n = Math.max(ext.length, fil.length);
        return Array.from({ length: n }, (_, i) => ({
            color: normColour(/^#[0-9a-f]{6}/i.test(ext[i] || '') ? ext[i] : fil[i]), type: types[i] || '' }));
    }
    return [];
}

function normColour(c) {
    const m = /^#?([0-9a-f]{6})/i.exec(c || '');
    return m ? '#' + m[1].toUpperCase() : '';
}

// ---------- the project ----------
// onProgress(fraction) while the model files are read.
export async function read3mf(blob, { onProgress } = {}) {
    const zip = await readZip(blob);
    let root = '3D/3dmodel.model';
    const rels = await entryText(zip, '_rels/.rels');
    const target = rels && /Target="([^"]+)"[^>]*Type="[^"]*3dmodel"|Type="[^"]*3dmodel"[^>]*Target="([^"]+)"/.exec(rels);
    if (target) root = (target[1] || target[2]).replace(/^\/+/, '');
    if (!find(zip, root)) throw new Error('This 3MF has no 3D model in it');

    // the model files to read: the root and the component files it names
    const models = new Map();
    const total = [...zip.entries.values()].filter(e => /\.model$/i.test(e.name)).reduce((s, e) => s + e.usize, 0) || 1;
    let done = 0;
    const tick = n => { done += n; onProgress?.(Math.min(1, done / total)); };
    const rootModel = await parseModel(zip, root, tick);
    models.set(root, rootModel);
    const scale = UNITS[rootModel.unit] ?? 1;
    const paths = new Set();
    for (const o of rootModel.objects.values()) for (const c of o.components) if (c.path) paths.add(c.path.replace(/^\/+/, ''));
    for (const p of paths) if (!models.has(p)) models.set(p, await parseModel(zip, p, tick));

    const bambu = parseConfigXml(await entryText(zip, 'Metadata/model_settings.config'));
    const prusa = parseConfigXml(await entryText(zip, 'Metadata/Slic3r_PE_model.config'));
    const fils = await filaments(zip);
    const painted = new Set();
    const materials = rootModel.materials;
    const colourOf = (pid, pindex) => {
        const g = materials.get(pid);
        return g ? normColour(g.colors[+pindex || 0]) : '';
    };
    // plain 3MF colours become "filaments" in order of first use
    const extraColour = c => {
        let i = fils.findIndex(f => f.color === c && f.fromModel);
        if (i < 0) { fils.push({ color: c, type: '', fromModel: true }); i = fils.length - 1; }
        return i + 1;
    };

    // parts of one build item
    function partsOf(itemObjId, itemMatrix) {
        const out = [];
        const conf = bambu.objects.get(itemObjId);
        const pconf = prusa.objects.get(itemObjId);
        const objFil = +(conf?.meta.extruder || pconf?.meta.extruder) || 0;
        const objName = conf?.meta.name || pconf?.meta.name || rootModel.objects.get(itemObjId)?.name || `Object ${itemObjId}`;
        const walk = (model, id, m, depth, partId) => {
            const o = model.objects.get(id);
            if (!o || depth > 8) return;
            if (o.verts && o.tris.length) {
                const pc = conf?.parts.find(p => p.id === (partId ?? id));
                const subtype = pc?.subtype || 'normal_part';
                if (subtype !== 'normal_part') return;
                const name = pc?.meta.name || objName;
                if (o.painted) painted.add(name);
                if (o.triProps) painted.add(name);
                // PrusaSlicer: volumes are triangle ranges of one mesh
                if (pconf?.parts.length) {
                    for (const v of pconf.parts) {
                        if (v.meta.modifier === '1' || (v.meta.volume_type && v.meta.volume_type !== 'ModelPart')) continue;
                        const t0 = +v.firstid || 0, t1 = Math.min(+v.lastid, o.tris.length / 3 - 1);
                        if (!(t1 >= t0)) continue;
                        out.push({ name: v.meta.name || name, filament: +v.meta.extruder || objFil || 1, vertices: unroll(o, m, scale, t0, t1) });
                    }
                    return;
                }
                let fil = +(pc?.meta.extruder) || objFil;
                if (!fil) {
                    const key = o.triProp || (o.pid != null ? `${o.pid}:${o.pindex ?? ''}` : null);
                    const c = key ? colourOf(...key.split(':')) : '';
                    fil = c ? extraColour(c) : 1;
                }
                out.push({ name, filament: fil, vertices: unroll(o, m, scale) });
            }
            for (const c of o.components) {
                const sub = c.path ? models.get(c.path.replace(/^\/+/, '')) : model;
                walk(sub, c.objectid, mul(mat(c.transform), m), depth + 1, c.objectid);
            }
        };
        walk(rootModel, itemObjId, itemMatrix, 0, null);
        return out;
    }

    // build items, with the instance number per object (Bambu plates name
    // object_id + instance_id)
    const seen = {};
    const items = rootModel.items.filter(it => it.printable !== '0').map(it => {
        const instance = seen[it.objectid] = (seen[it.objectid] ?? -1) + 1;
        return { ...it, instance };
    });
    const plates = [];
    if (bambu.plates.length) {
        for (const p of bambu.plates) {
            const id = +p.meta.plater_id || plates.length + 1;
            const its = p.instances.map(inst => items.find(it => it.objectid === inst.object_id && it.instance === (+inst.instance_id || 0))).filter(Boolean);
            if (!its.length) continue;
            plates.push({ id, name: p.meta.plater_name || `Plate ${id}`, thumb: p.meta.thumbnail_file || `Metadata/plate_${id}.png`, items: its });
        }
    }
    if (!plates.length) plates.push({ id: 1, name: 'Plate 1', thumb: 'Metadata/plate_1.png', items });
    for (const p of plates) {
        p.parts = p.items.flatMap(it => partsOf(it.objectid, mat(it.transform)));
        delete p.items;
        p.thumbBytes = await entryBytes(zip, p.thumb) || await entryBytes(zip, 'Metadata/thumbnail.png');
    }
    return {
        plates: plates.filter(p => p.parts.length),
        filaments: fils.map(({ color, type }) => ({ color, type })),
        painted: [...painted],
    };
}
