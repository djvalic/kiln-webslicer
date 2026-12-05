// Tests for the 3MF reader and the colour matching (app/threemf.js,
// app/colours.js) on the projects tools/make-test-3mf.py writes.
//   node tools/test_threemf.mjs DIR
import { openAsBlob } from 'node:fs';
import { join } from 'node:path';
import { read3mf } from '../app/threemf.js';
import { autoMap, colourDistance } from '../app/colours.js';

const dir = process.argv[2];
let bad = 0;
const check = (ok, what) => { console.log(`${ok ? 'ok  ' : 'FAIL'} ${what}`); if (!ok) bad++; };
const bbox = v => {
    const mn = [Infinity, Infinity, Infinity], mx = [-Infinity, -Infinity, -Infinity];
    for (let i = 0; i < v.length; i += 3) for (let k = 0; k < 3; k++) { mn[k] = Math.min(mn[k], v[i + k]); mx[k] = Math.max(mx[k], v[i + k]); }
    return [...mn, ...mx].map(n => Math.round(n * 100) / 100);
};
const read = async name => read3mf(await openAsBlob(join(dir, name)));

{
    const r = await read('bambu.3mf');
    check(r.plates.length === 2, 'bambu: two plates');
    check(r.plates[0].name === 'Two colours' && r.plates[1].name === 'One colour', 'bambu: plate names');
    const p = r.plates[0].parts;
    check(p.length === 2, 'bambu: the modifier part is skipped');
    check(p[0].name === 'Base' && p[0].filament === 1, 'bambu: part without its own filament takes the object\'s');
    check(p[1].name === 'Top' && p[1].filament === 2, 'bambu: part filament overrides the object\'s');
    check(JSON.stringify(bbox(p[0].vertices)) === JSON.stringify([100, 100, 0, 110, 110, 10]), 'bambu: item transform applied');
    check(JSON.stringify(bbox(p[1].vertices)) === JSON.stringify([100, 100, 10, 110, 110, 20]), 'bambu: part kept in place');
    check(r.plates[1].parts.length === 1 && r.plates[1].parts[0].filament === 3, 'bambu: plate 2 object filament');
    check(r.filaments.map(f => f.color).join() === '#FF0000,#00FF00,#0000FF', 'bambu: filament colours, upper case');
    check(r.filaments[1].type === 'PETG', 'bambu: filament types');
    check(r.plates[0].thumbBytes?.length > 0, 'bambu: plate picture');
    check(r.painted.length === 0, 'bambu: not painted');
}
{
    const r = await read('prusa.3mf');
    const p = r.plates[0].parts;
    check(p.length === 2 && p[0].name === 'Left' && p[1].name === 'Right', 'prusa: volumes as parts');
    check(p[0].filament === 1 && p[1].filament === 2, 'prusa: volume extruders');
    check(p[0].vertices.length === 12 * 9 && p[1].vertices.length === 12 * 9, 'prusa: triangle ranges');
    check(JSON.stringify(bbox(p[1].vertices)) === JSON.stringify([70, 50, 0, 80, 60, 10]), 'prusa: second volume placed');
    check(r.filaments.map(f => f.color).join() === '#112233,#445566', 'prusa: extruder colours');
}
{
    const r = await read('plain.3mf');
    const p = r.plates[0].parts;
    check(p.length === 2 && p[0].filament !== p[1].filament, 'plain: two colours from the colorgroup');
    check(r.filaments[p[0].filament - 1].color === '#FFAA00' && r.filaments[p[1].filament - 1].color === '#0055FF', 'plain: colours');
}
{
    const r = await read('painted.3mf');
    check(r.painted.length === 1, 'painted: reported');
    check(r.plates[0].parts.length === 1, 'painted: still loads, one part');
}
{
    const slots = [
        { n: 1, color: '#FF00FF', material: 'PETG' }, { n: 2, color: '#800080', material: 'PETG' },
        { n: 3, color: '#E53935', material: 'PLA' }, { n: 4, color: '#FFFFFF', material: 'PLA' }];
    const m = autoMap([{ index: 1, color: '#C12E1F', type: 'PLA' }, { index: 2, color: '#FFFFFF', type: 'PLA' }], slots);
    check(m[1] === 3 && m[2] === 4, 'colours: red to the red slot, white to the white slot');
    const m2 = autoMap([{ index: 1, color: '#000000', type: 'PLA' }, { index: 2, color: '#010101', type: 'PLA' }], slots.slice(2));
    check(m2[1] !== m2[2], 'colours: two file colours get two slots while there are enough');
    const m3 = autoMap([1, 2, 3, 4, 5].map(i => ({ index: i, color: '#FFFFFF', type: 'PLA' })), slots);
    check(Object.keys(m3).length === 5 && Object.values(m3).every(n => n >= 1 && n <= 4), 'colours: more colours than slots share slots');
    check(colourDistance('#000000', '#FFFFFF') > 90 && colourDistance('#123456', '#123456') === 0, 'colours: distance');
    check(Object.keys(autoMap([{ index: 1, color: '#FF0000' }], [{ n: 1, color: '#FF0000', material: '' }])).length === 0, 'colours: empty slots are never used');
}
console.log(bad ? `${bad} FAILED` : 'all ok');
process.exit(bad ? 1 : 0);
