// Reads a 3MF off the page's thread (threemf.js), so the page stays
// responsive while a large project is inflated and parsed.
import { read3mf } from './threemf.js';

self.onmessage = async e => {
    let last = 0;
    try {
        const result = await read3mf(e.data.file, {
            onProgress: f => {
                const now = Date.now();
                if (now - last > 150) { last = now; self.postMessage({ progress: f }); }
            },
        });
        const transfer = new Set();
        for (const p of result.plates) {
            for (const part of p.parts) transfer.add(part.vertices.buffer);
            if (p.thumbBytes) transfer.add(p.thumbBytes.buffer);
        }
        self.postMessage({ result }, [...transfer]);
    } catch (err) {
        self.postMessage({ error: err?.message || String(err) });
    }
};
