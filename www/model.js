// The model: read an STL (binary or text), turn and scale it, drop it on the
// bed, write it back as binary STL for Kiri:Moto, and draw a small shaded
// picture of it (the page's preview and the file's thumbnail).

export function parseSTL(buf) {
    const bytes = new Uint8Array(buf);
    const dv = new DataView(buf);
    if (bytes.length >= 84) {
        const n = dv.getUint32(80, true);
        if (84 + n * 50 === bytes.length) {
            const v = new Float32Array(n * 9);
            for (let i = 0; i < n; i++) {
                const o = 84 + i * 50 + 12;
                for (let j = 0; j < 9; j++) v[i * 9 + j] = dv.getFloat32(o + j * 4, true);
            }
            return v;
        }
    }
    const text = new TextDecoder().decode(bytes);
    if (!/^\s*solid/.test(text) || !/vertex/.test(text)) throw new Error('This is not an STL file');
    const out = [];
    const re = /vertex\s+(\S+)\s+(\S+)\s+(\S+)/g;
    let m;
    while ((m = re.exec(text))) out.push(+m[1], +m[2], +m[3]);
    if (!out.length || out.length % 9) throw new Error('The STL file has no complete triangles');
    return new Float32Array(out);
}

export function bounds(v) {
    const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
    for (let i = 0; i < v.length; i += 3) {
        for (let k = 0; k < 3; k++) {
            const a = v[i + k];
            if (a < min[k]) min[k] = a;
            if (a > max[k]) max[k] = a;
        }
    }
    return { min, max, size: [max[0] - min[0], max[1] - min[1], max[2] - min[2]] };
}

// Turn 90 degrees about one axis ('x', 'y' or 'z'), scale, then put the
// lowest point on z = 0 and the middle on x = y = 0.
export function transform(src, { turns = { x: 0, y: 0, z: 0 }, scale = 1 }) {
    const v = new Float32Array(src);
    for (const axis of ['x', 'y', 'z']) {
        for (let t = 0; t < ((turns[axis] % 4) + 4) % 4; t++) {
            for (let i = 0; i < v.length; i += 3) {
                const [x, y, z] = [v[i], v[i + 1], v[i + 2]];
                if (axis === 'x') { v[i + 1] = -z; v[i + 2] = y; }
                if (axis === 'y') { v[i] = z; v[i + 2] = -x; }
                if (axis === 'z') { v[i] = -y; v[i + 1] = x; }
            }
        }
    }
    const b = bounds(v);
    const cx = (b.min[0] + b.max[0]) / 2, cy = (b.min[1] + b.max[1]) / 2, z0 = b.min[2];
    for (let i = 0; i < v.length; i += 3) {
        v[i] = (v[i] - cx) * scale;
        v[i + 1] = (v[i + 1] - cy) * scale;
        v[i + 2] = (v[i + 2] - z0) * scale;
    }
    return v;
}

export function toBinarySTL(v) {
    const n = v.length / 9;
    const buf = new ArrayBuffer(84 + n * 50);
    const dv = new DataView(buf);
    dv.setUint32(80, n, true);
    for (let i = 0; i < n; i++) {
        const o = 84 + i * 50 + 12;
        for (let j = 0; j < 9; j++) dv.setFloat32(o + j * 4, v[i * 9 + j], true);
    }
    return buf;
}

// Shaded view from the front-right, above. colour: '#RRGGBB', or for
// several parts a list of [triangles, '#RRGGBB'] in the order of v.
// A small software renderer with a depth buffer: every triangle, only the
// nearest surface per pixel, flat shading from the face normal (both sides
// lit, STL normals are often wrong), 2x2 supersampling for smooth edges.
export function draw(canvas, v, colour = '#d0d0d0', { background = null } = {}) {
    const ctx = canvas.getContext('2d');
    const W = canvas.width, H = canvas.height;
    ctx.clearRect(0, 0, W, H);
    if (background) { ctx.fillStyle = background; ctx.fillRect(0, 0, W, H); }
    if (!v || !v.length) return;
    const SS = 2, w = W * SS, h = H * SS;
    const n = v.length / 9;
    const yaw = -Math.PI / 4, pitch = Math.PI / 5.5;
    const cy = Math.cos(yaw), sy = Math.sin(yaw), cp = Math.cos(pitch), sp = Math.sin(pitch);
    // view space: x right, y down, z toward the viewer
    const P = new Float32Array(v.length);
    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
    for (let i = 0; i < v.length; i += 3) {
        const x = v[i], y = v[i + 1], z = v[i + 2];
        const x1 = x * cy - y * sy, y1 = x * sy + y * cy;
        const px = x1, py = -(z * cp - y1 * sp), pz = y1 * cp + z * sp;
        P[i] = px; P[i + 1] = py; P[i + 2] = pz;
        if (px < minX) minX = px; if (px > maxX) maxX = px;
        if (py < minY) minY = py; if (py > maxY) maxY = py;
    }
    const sc = 0.88 * Math.min(w / (maxX - minX || 1), h / (maxY - minY || 1));
    const ox = w / 2 - sc * (minX + maxX) / 2, oy = h / 2 - sc * (minY + maxY) / 2;
    for (let i = 0; i < P.length; i += 3) { P[i] = ox + sc * P[i]; P[i + 1] = oy + sc * P[i + 1]; }
    const depth = new Float32Array(w * h).fill(-Infinity);
    const shade = new Float32Array(w * h).fill(-1);
    const parts = typeof colour === 'string' ? [[n, colour]] : colour;
    const rgb = parts.map(([, c]) => /^#[0-9a-f]{6}$/i.test(c) ? [1, 3, 5].map(i => parseInt(c.slice(i, i + 2), 16)) : [208, 208, 208]);
    const pick = new Uint8Array(w * h);
    let part = 0, partEnd = parts[0]?.[0] ?? n;
    // light from the upper left front (view space)
    const lx = -0.45, ly = -0.65, lz = 0.6, ll = Math.hypot(lx, ly, lz);
    for (let t = 0; t < n; t++) {
        while (t >= partEnd && part < parts.length - 1) partEnd += parts[++part][0];
        const o = t * 9;
        const ax = P[o], ay = P[o + 1], az = P[o + 2];
        const bx = P[o + 3], by = P[o + 4], bz = P[o + 5];
        const cx = P[o + 6], cy2 = P[o + 7], cz = P[o + 8];
        const area = (bx - ax) * (cy2 - ay) - (by - ay) * (cx - ax);
        if (area === 0) continue;
        // face normal in view space (screen scale is uniform, so this works)
        const ux = bx - ax, uy = by - ay, uz = (bz - az) * sc, wx = cx - ax, wy = cy2 - ay, wz = (cz - az) * sc;
        let nx = uy * wz - uz * wy, ny = uz * wx - ux * wz, nz = ux * wy - uy * wx;
        const nl = Math.hypot(nx, ny, nz) || 1;
        const lit = Math.abs((nx * lx + ny * ly + nz * lz) / (nl * ll));
        const x0 = Math.max(0, Math.floor(Math.min(ax, bx, cx))), x1 = Math.min(w - 1, Math.ceil(Math.max(ax, bx, cx)));
        const y0 = Math.max(0, Math.floor(Math.min(ay, by, cy2))), y1 = Math.min(h - 1, Math.ceil(Math.max(ay, by, cy2)));
        const inv = 1 / area;
        for (let py = y0; py <= y1; py++) {
            const yy = py + 0.5;
            for (let px = x0; px <= x1; px++) {
                const xx = px + 0.5;
                const w0 = ((bx - xx) * (cy2 - yy) - (by - yy) * (cx - xx)) * inv;
                const w1 = ((cx - xx) * (ay - yy) - (cy2 - yy) * (ax - xx)) * inv;
                const w2 = 1 - w0 - w1;
                if (w0 < 0 || w1 < 0 || w2 < 0) continue;
                const z = w0 * az + w1 * bz + w2 * cz;
                const k = py * w + px;
                if (z > depth[k]) { depth[k] = z; shade[k] = lit; pick[k] = part; }
            }
        }
    }
    const img = ctx.getImageData(0, 0, W, H), d = img.data;
    for (let y = 0; y < H; y++) {
        for (let x = 0; x < W; x++) {
            let sr = 0, sg = 0, sb = 0, cov = 0;
            for (let j = 0; j < SS; j++) for (let i = 0; i < SS; i++) {
                const p = (y * SS + j) * w + x * SS + i, s = shade[p];
                if (s < 0) continue;
                const k = 0.32 + 0.68 * s, [r, g, bl] = rgb[pick[p]];
                sr += r * k; sg += g * k; sb += bl * k; cov++;
            }
            if (!cov) continue;
            const q = (y * W + x) * 4, a = cov / (SS * SS);
            // blend over what is there (background or transparent)
            const da = d[q + 3] / 255, oa = a + da * (1 - a);
            d[q] = (sr / cov * a + d[q] * da * (1 - a)) / oa;
            d[q + 1] = (sg / cov * a + d[q + 1] * da * (1 - a)) / oa;
            d[q + 2] = (sb / cov * a + d[q + 2] * da * (1 - a)) / oa;
            d[q + 3] = oa * 255;
        }
    }
    ctx.putImageData(img, 0, 0);
}

// PrusaSlicer-style thumbnail block (Moonraker and Kiln read these).
export function thumbnailBlock(canvas) {
    const data = canvas.toDataURL('image/png').split(',')[1];
    const lines = [`; thumbnail begin ${canvas.width}x${canvas.height} ${data.length}`];
    for (let i = 0; i < data.length; i += 78) lines.push('; ' + data.slice(i, i + 78));
    lines.push('; thumbnail end', ';');
    return lines.join('\n');
}
