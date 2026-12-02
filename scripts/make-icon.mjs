// Draws Multisurf's app icon: a pixel-art grass block floating in a dusk sea, with a
// surfboard planted on top. Everything is drawn here (no game artwork), on a 64×64
// pixel grid, then scaled up inside a macOS rounded square with a soft shadow.
//
//   node scripts/make-icon.mjs <out.png> [size]
//
// Then `npx tauri icon <out.png>` makes the app's icon files.

import { writeFileSync } from 'node:fs'
import { deflateSync } from 'node:zlib'

const out = process.argv[2] ?? 'icon.png'
const SIZE = Number(process.argv[3] ?? 1024)
const G = 64 // art grid

// ------------------------------------------------------------------ helpers

let seed = 7
const rand = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff)
const hex = (h) => [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)]
const mix = (a, b, t) => a.map((v, i) => v + (b[i] - v) * t)
const shade = (c, k) => c.map((v) => v * k)
const pick = (list) => list[Math.floor(rand() * list.length)]

// ------------------------------------------------------------------ the art grid

const art = Array.from({ length: G }, () => Array.from({ length: G }, () => [0, 0, 0]))
const put = (x, y, c) => {
  if (x >= 0 && y >= 0 && x < G && y < G) art[y][x] = c
}

// Sky: night blue to violet to coral, in dithered bands.
const sky = ['#141a46', '#262a6b', '#41348a', '#6a3f97', '#9a4c92', '#cf6383', '#f08a74', '#ffb77a'].map(hex)
const HORIZON = 46
for (let y = 0; y < HORIZON; y++) {
  for (let x = 0; x < G; x++) {
    const t = (y / HORIZON) * (sky.length - 1)
    const i = Math.floor(t)
    const f = t - i
    // 4×4 ordered dither between neighbouring bands
    const bayer = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5][(y % 4) * 4 + (x % 4)] / 16
    put(x, y, sky[Math.min(sky.length - 1, f > bayer ? i + 1 : i)])
  }
}
// Stars
for (const [x, y, b] of [[6, 5, 1], [14, 9, 0], [51, 4, 1], [58, 11, 0], [44, 8, 0], [9, 15, 0], [56, 19, 0], [3, 22, 0], [21, 3, 0]]) {
  put(x, y, hex(b ? '#ffffff' : '#c9c6ff'))
  if (b) for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) put(x + dx, y + dy, hex('#8f86e0'))
}
// Setting sun, half under the sea
const sun = [hex('#ffe9a8'), hex('#ffd36e'), hex('#ffb15c')]
for (let y = HORIZON - 10; y < HORIZON; y++) {
  for (let x = 40; x < 64; x++) {
    const d = Math.hypot(x - 55.5, y - (HORIZON + 0.5))
    if (d < 9) put(x, y, sun[d < 5 ? 0 : d < 8 ? 1 : 2])
  }
}

// Sea, with light catching the crests.
const sea = ['#2b78c9', '#2368b5', '#1c5aa0', '#174a88', '#123b70'].map(hex)
for (let y = HORIZON; y < G; y++) {
  const band = sea[Math.min(sea.length - 1, Math.floor((y - HORIZON) / 4))]
  for (let x = 0; x < G; x++) {
    let c = band
    const wave = Math.sin(x * 0.55 + y * 1.7) + Math.sin(x * 0.21 - y * 0.9)
    if (wave > 1.55) c = mix(band, hex('#9fdcff'), 0.55)
    else if (wave < -1.6) c = shade(band, 0.85)
    // Sun's reflection
    if (x > 49 && x < 62 && (x + y) % 3 === 0 && y < HORIZON + 8) c = mix(c, hex('#ffd36e'), 0.6)
    put(x, y, c)
  }
}

// ------------------------------------------------------------------ the block

// Isometric cube: top face is a diamond 2A wide and A tall per half, sides H tall.
const A = 9
const H = 19
const CX = 32
const TOP = 20
const T = 8 // texture size per face

const grassTex = Array.from({ length: T }, () => Array.from({ length: T }, () => pick(['#5fbf3f', '#55b03a', '#6ccb47', '#4a9e33', '#62c242'].map(hex))))
const dirt = ['#8a5a36', '#7a4e2e', '#9a6840', '#6c4429', '#83583a'].map(hex)
const sideTex = Array.from({ length: T }, (_, v) =>
  Array.from({ length: T }, () => {
    if (v === 0) return pick(['#5fbf3f', '#55b03a', '#6ccb47'].map(hex))
    if (v === 1 && rand() < 0.6) return pick(['#4a9e33', '#55b03a'].map(hex))
    if (rand() < 0.08) return hex('#a8a29a') // a pebble
    return pick(dirt)
  })
)

const OUTLINE = hex('#1b1230')
for (let y = 0; y < G; y++) {
  for (let x = 0; x < G; x++) {
    const dx = x + 0.5 - CX
    const yy = y + 0.5
    // Top face: |dx|/2 + |yy-(TOP+A)| <= A
    const ty = yy - (TOP + A)
    if (Math.abs(dx) / 2 + Math.abs(ty) <= A) {
      // face coords: u along the right edge, v along the left edge
      const u = (ty + dx / 2 + A) / (2 * A)
      const v = (ty - dx / 2 + A) / (2 * A)
      const c = grassTex[Math.min(T - 1, Math.floor(v * T))][Math.min(T - 1, Math.floor(u * T))]
      put(x, y, shade(c, 1.08 - 0.12 * v))
      continue
    }
    if (Math.abs(dx) > 2 * A) continue
    // Sides: below the top diamond's lower edges, down by H
    const edgeY = TOP + 2 * A - Math.abs(dx) / 2
    if (yy >= edgeY && yy <= edgeY + H) {
      const u = Math.abs(dx) / (2 * A)
      const v = (yy - edgeY) / H
      const c = sideTex[Math.min(T - 1, Math.floor(v * T))][Math.min(T - 1, Math.floor((dx < 0 ? 1 - u : u) * T))]
      let side = shade(c, dx < 0 ? 0.86 : 0.64)
      // The bottom sits in the sea: tint it with the water in front.
      if (v > 0.74) side = mix(side, art[y][x], 0.72)
      put(x, y, side)
    }
  }
}
// Outline the silhouette so it reads at 16 px.
const inside = (x, y) => {
  const dx = x + 0.5 - CX
  const yy = y + 0.5
  if (Math.abs(dx) > 2 * A) return false
  const top = TOP + Math.abs(dx) / 2
  return yy >= top && yy <= TOP + 2 * A - Math.abs(dx) / 2 + H
}
const edges = []
for (let y = 0; y < G; y++) for (let x = 0; x < G; x++) if (!inside(x, y) && [[1, 0], [-1, 0], [0, 1], [0, -1]].some(([a, b]) => inside(x + a, y + b))) edges.push([x, y])
for (const [x, y] of edges) put(x, y, OUTLINE)
// Foam where the block meets the sea, a little wider than the block.
for (let x = CX - 2 * A; x < CX + 2 * A; x++) {
  const dx = Math.min(2 * A, Math.abs(x + 0.5 - CX))
  const y = Math.round(TOP + 2 * A - dx / 2 + H * 0.74)
  put(x, y, hex('#f2fbff'))
  if ((x * 7) % 5 < 2) put(x, y - 1, hex('#cdeeff'))
  if ((x * 3) % 4 === 0) put(x, y + 1, hex('#9bd6f7'))
}
// Bottom outline is under water; soften it.
for (const [x, y] of edges) {
  const dx = Math.abs(x + 0.5 - CX)
  if (y > TOP + 2 * A - dx / 2 + H * 0.74 + 1) put(x, y, mix(OUTLINE, sea[2], 0.6))
}

// ------------------------------------------------------------------ the surfboard

// A longboard planted in the grass, left of centre, leaning slightly.
const BX = CX - 6
const BY0 = 5
const BY1 = TOP + A + 3
const board = []
for (let y = BY0; y <= BY1; y++) {
  const t = (y - BY0) / (BY1 - BY0)
  // Pointed nose at the top, rounder tail below.
  const half = 3.4 * Math.pow(Math.sin(Math.PI * Math.min(1, t * 1.05 + 0.02)), t < 0.5 ? 0.9 : 0.45)
  if (half < 0.5) continue
  const lean = (1 - t) * 2.5
  for (let x = Math.round(BX + lean - half); x <= Math.round(BX + lean + half); x++) board.push([x, y, x - (BX + lean), half])
}
const boardSet = new Set(board.map(([x, y]) => `${x},${y}`))
for (const [x, y] of board)
  for (const [a, b] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) if (!boardSet.has(`${x + a},${y + b}`) && y + b < BY1) put(x + a, y + b, OUTLINE)
for (const [x, y, off, half] of board) {
  let c = hex('#4fd6e8') // aqua deck
  if (off > half - 1.2) c = hex('#2aa6c4')
  else if (off < -half + 1.4) c = hex('#a8f2fa')
  if (Math.abs(off) < 0.7) c = hex('#ffffff') // stringer
  const t = (y - BY0) / (BY1 - BY0)
  if (t > 0.32 && t < 0.42) c = Math.abs(off) < 0.7 ? hex('#ffe1a1') : hex('#ff7a45') // stripe
  put(x, y, c)
}
// Its shadow on the grass
for (let x = BX + 2; x <= BX + 6; x++) put(x, BY1 + 1, shade(grassTex[4][4], 0.68))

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
