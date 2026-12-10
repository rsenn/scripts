#!/usr/bin/env qjsm
/* extract_scumm_midi.js: extract the Roland (ROL), General MIDI (GMD) and
 * AdLib (ADL) MIDI sequences from
 * SCUMM v5 data files (MONKEY.000/.001, MONKEY2.000/.001).
 *
 * ```sh
 * qjsm extract_scumm_midi.js MONKEY.000 MONKEY.001 out/mi1 mi1
 * ```
 *
 * writes <prefix>-<sound id>[-gm|-adl][-pN].mid; format 1, track 0 is the
 * setup (timbre sysex, tempo) and each further track one section, written
 * as its own file "-pN" (the first section has no suffix). The Roland (ROL)
 * version has no device suffix, the General MIDI (GMD) one gets "-gm" and
 * the AdLib (ADL) one "-adl".
 */
import { readFileSync, writeFileSync, mkdirSync } from 'fs';
import { join } from 'path';

const [idxPath, datPath, outDir, prefix = 'sound'] = process.argv.slice(2);

if(!datPath) {
  console.error('usage: extract_scumm_midi.js <.000> <.001> <outdir> [prefix]');
  process.exit(1);
}

/* load: a SCUMM file, XOR 0x69 undone */
function load(path) {
  const d = new Uint8Array(readFileSync(path));
  for(let i = 0; i < d.length; i++) d[i] ^= 0x69;
  return d;
}

const idx = load(idxPath);
const dat = load(datPath);
const idv = new DataView(idx.buffer, idx.byteOffset, idx.byteLength);
const dv = new DataView(dat.buffer, dat.byteOffset, dat.byteLength);
const tag = (d, o) => String.fromCharCode(d[o], d[o + 1], d[o + 2], d[o + 3]);

/* chunks: the chunks between o and end as [tag, offset, size] */
function* chunks(d, v, o, end) {
  while(o + 8 <= end) {
    const s = v.getUint32(o + 4);
    if(s < 8) return;
    yield [tag(d, o), o, s];
    o += s;
  }
}

/* midiTrim: cut at the end of the last MTrk the header announces */
function midiTrim(b) {
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
  let o = 14;
  for(let n = v.getUint16(10); n > 0; n--) o += 8 + v.getUint32(o + 4);
  return b.subarray(0, o);
}

/* find: offset of the 4-byte tag in b, or -1 */
function find(b, t) {
  for(let i = 0; i + 4 <= b.length; i++) if(tag(b, i) == t) return i;
  return -1;
}

/* room offsets from LOFF */
const loff = new Map();
for(const [t, o, s] of chunks(dat, dv, 0, dat.length))
  if(t == 'LECF')
    for(const [t2, o2] of chunks(dat, dv, o + 8, o + s))
      if(t2 == 'LOFF')
        for(let i = 0, n = dat[o2 + 8]; i < n; i++) loff.set(dat[o2 + 9 + i * 5], dv.getUint32(o2 + 10 + i * 5, true));

/* DSOU: sound id -> [room, offset] */
const sounds = [];
for(const [t, o] of chunks(idx, idv, 0, idx.length)) {
  if(t != 'DSOU') continue;
  const n = idv.getUint16(o + 8, true);
  for(let i = 0; i < n; i++) {
    const room = idx[o + 10 + i];
    const off = idv.getUint32(o + 10 + n + i * 4, true);
    if(loff.has(room) && off != 0xffffffff) sounds.push([i, room, off]);
  }
}

mkdirSync(outDir, { recursive: true });

/* device sub-chunks of SOU -> filename suffix */
const devices = { 'ROL ': '', 'GMD ': '-gm', 'ADL ': '-adl' };

let count = 0;
for(const [sid, room, off] of sounds) {
  const base = loff.get(room) + off;
  /* the offset points at the SOUN header, or 8 bytes before the payload */
  const p = [base, base - 8].find(q => q >= 0 && tag(dat, q) == 'SOUN');
  if(p === undefined) continue;

  for(const [t, o, s] of chunks(dat, dv, p + 8, p + 8 + dv.getUint32(p + 4) - 8)) {
    if(t != 'SOU ') continue;
    /* the sub-chunk sizes exclude their own 8-byte header */
    for(let o2 = o + 8; o2 + 8 <= o + 8 + s; ) {
      const t2 = tag(dat, o2);
      const s2 = dv.getUint32(o2 + 4);
      const dev = devices[t2];
      const body = dat.subarray(o2 + 8, o2 + 8 + s2);
      o2 += 8 + s2;
      if(dev === undefined) continue;
      const m = find(body, 'MThd');
      if(m < 0) continue;

      const mid = midiTrim(body.subarray(m));
      const mv = new DataView(mid.buffer, mid.byteOffset, mid.byteLength);
      const trk = [];
      let q = 14;
      for(let n = mv.getUint16(10); n > 0; n--) {
        const l = 8 + mv.getUint32(q + 4);
        trk.push(mid.subarray(q, q + l));
        q += l;
      }

      /* format 2 is not playable by aplaymidi: write format 1 (Qtractor
       * splits format 0 by channel); track 0 is the setup, tracks 1.. the sections */
      const outs = trk.length == 1 ? [['', [trk[0]]]] : trk.slice(1).map((x, k) => [k ? `-p${k + 1}` : '', [trk[0], x]]);

      for(const [sfx, ts] of outs) {
        const name = `${prefix}-${String(sid).padStart(3, '0')}${dev}${sfx}.mid`;
        const size = 14 + ts.reduce((a, x) => a + x.length, 0);
        const out = new Uint8Array(size);
        const ov = new DataView(out.buffer);

        out.set([0x4d, 0x54, 0x68, 0x64], 0);
        ov.setUint32(4, 6);
        ov.setUint16(8, 1);
        ov.setUint16(10, ts.length);
        out.set(mid.subarray(12, 14), 12);
        let w = 14;
        for(const x of ts) {
          out.set(x, w);
          w += x.length;
        }
        writeFileSync(join(outDir, name), out);
        console.log(name, size, 'bytes, room', room);
      }
      count++;
    }
  }
}
console.log(count, 'sequences');
