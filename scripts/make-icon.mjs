// Draws Multisurf's app icon: a spruce sapling drawn like a 12-pixel item sprite from a voxel
// game (tiered outline, noisy texture, no smooth shading) on a dark background. Drawn
// from scratch here (no game artwork), then scaled up inside a macOS rounded square.
//
//   node scripts/make-icon.mjs <out.png> [size]
//
// Then `npx tauri icon <out.png>` makes the app's icon files.

import { writeFileSync } from 'node:fs'
import { deflateSync } from 'node:zlib'

const out = process.argv[2] ?? 'icon.png'
const SIZE = Number(process.argv[3] ?? 1024)
const G = 14 // art grid: a 12-pixel sprite with a pixel of margin

// ------------------------------------------------------------------ helpers

const hex = (h) => [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)]
const mix = (a, b, t) => a.map((v, i) => v + (b[i] - v) * t)

// ------------------------------------------------------------------ the art grid

const art = Array.from({ length: G }, () => Array.from({ length: G }, () => [0, 0, 0]))
const put = (x, y, c) => {
  if (x >= 0 && y >= 0 && x < G && y < G) art[y][x] = typeof c === 'string' ? hex(c) : c
}
const BAYER = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5]

// Background
for (let y = 0; y < G; y++) for (let x = 0; x < G; x++) put(x, y, '#000000')

// The sprite, 12×12: a lit edge (a), needles (b), shade (c), deep shade (d), stem (t, u).
// A young spruce: a thin stem with tufts of needles that droop at the tips.
const SPRITE = [
  '     ab     ',
  '    abbc    ',
  '   a bcc d  ',
  '  aabbbccdd ',
  '     bcc    ',
  '   aabbccd  ',
  ' aabbbbcccdd',
  'a  a bcc d d',
  '    abccd   ',
  '  aabbbccdd ',
  ' a   tu   d ',
  '     tu     '
]
// Every pixel picks one of a few close colours, for the grainy look of game textures.
const PALETTE = {
  a: ['#6a9a52', '#5f8f4a', '#76a65c'],
  b: ['#4b7a40', '#447238', '#538146'],
  c: ['#36603a', '#305734', '#3c673f'],
  d: ['#24442c', '#1f3c27', '#2a4b31'],
  t: ['#7a5531', '#6e4a2a'],
  u: ['#4a311b', '#553a20']
}
let seed = 11
const rand = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff)
SPRITE.forEach((row, y) => {
  ;[...row].forEach((ch, x) => {
    const options = PALETTE[ch]
    if (options) put(x + 1, y + 1, options[Math.floor(rand() * options.length)])
  })
})

// ------------------------------------------------------------------ render

// macOS icon grid: an 824 rounded square centred on 1024, radius ~185, soft shadow.
const S = SIZE / 1024
const BOX = 824 * S
const OFF = (SIZE - BOX) / 2
const R = 185 * S

function roundRectDist(px, py) {
  const cx = OFF + BOX / 2
  const cy = OFF + BOX / 2
  const qx = Math.abs(px - cx) - (BOX / 2 - R)
  const qy = Math.abs(py - cy) - (BOX / 2 - R)
  return Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - R
}

const px = Buffer.alloc(SIZE * SIZE * 4)
const SS = 4
for (let y = 0; y < SIZE; y++) {
  for (let x = 0; x < SIZE; x++) {
    // Coverage of the rounded square, 4×4 supersampled near the edge.
    const d = roundRectDist(x + 0.5, y + 0.5)
    let cover
    if (d < -2) cover = 1
    else if (d > 2) cover = 0
    else {
      let n = 0
      for (let i = 0; i < SS; i++) for (let j = 0; j < SS; j++) if (roundRectDist(x + (i + 0.5) / SS, y + (j + 0.5) / SS) <= 0) n++
      cover = n / (SS * SS)
    }
    const gx = Math.min(G - 1, Math.max(0, Math.floor(((x - OFF) / BOX) * G)))
    const gy = Math.min(G - 1, Math.max(0, Math.floor(((y - OFF) / BOX) * G)))
    let [r, g, b] = art[gy][gx]
    // A faint top highlight and inner rim, like Apple's icons.
    const rim = Math.max(0, 1 - Math.abs(d + 3 * S) / (3 * S))
    r = r + (255 - r) * rim * 0.12
    g = g + (255 - g) * rim * 0.12
    b = b + (255 - b) * rim * 0.12
    // Shadow under the square
    const sd = roundRectDist(x + 0.5, y + 0.5 - 12 * S)
    const shadow = sd > 0 ? 0.42 * Math.exp(-sd / (16 * S)) : 0.42
    const a = cover + shadow * (1 - cover)
    const k = a > 0 ? cover / a : 0
    const o = (y * SIZE + x) * 4
    px[o] = Math.round(r * k)
    px[o + 1] = Math.round(g * k)
    px[o + 2] = Math.round(b * k)
    px[o + 3] = Math.round(a * 255)
  }
}

// ------------------------------------------------------------------ PNG

const crcTable = Array.from({ length: 256 }, (_, n) => {
  let c = n
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
  return c >>> 0
})
const crc32 = (buf) => {
  let c = 0xffffffff
  for (const byte of buf) c = crcTable[(c ^ byte) & 0xff] ^ (c >>> 8)
  return (c ^ 0xffffffff) >>> 0
}
const chunk = (type, data) => {
  const len = Buffer.alloc(4)
  len.writeUInt32BE(data.length)
  const td = Buffer.concat([Buffer.from(type), data])
  const crc = Buffer.alloc(4)
  crc.writeUInt32BE(crc32(td))
  return Buffer.concat([len, td, crc])
}
const ihdr = Buffer.alloc(13)
ihdr.writeUInt32BE(SIZE, 0)
ihdr.writeUInt32BE(SIZE, 4)
ihdr[8] = 8
ihdr[9] = 6
const raw = Buffer.alloc((SIZE * 4 + 1) * SIZE)
for (let y = 0; y < SIZE; y++) px.copy(raw, y * (SIZE * 4 + 1) + 1, y * SIZE * 4, (y + 1) * SIZE * 4)
writeFileSync(out, Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw, { level: 9 })), chunk('IEND', Buffer.alloc(0))]))
console.log(`Wrote ${out} (${SIZE}×${SIZE})`)
