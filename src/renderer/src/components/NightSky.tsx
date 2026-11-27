import { useMemo } from 'react'
import { cn } from '@/lib/utils'
import { resolvedTheme, useAppearance } from '@/lib/appearance'

// A Minecraft-style landscape, drawn once as pixel art: stars (or a clear day sky),
// flat clouds, blocky mountains and hills with trees. Original artwork, so it can
// ship with the app; it fades into the sidebar like the header in the reference.
// The light theme gets the same place by day.

const W = 130
const H = 80

function rng(seed: number) {
  return () => {
    seed = (seed * 1664525 + 1013904223) % 4294967296
    return seed / 4294967296
  }
}

type Palette = {
  sky: string[]
  stars: boolean
  cloud: [string, string]
  ridges: [string, string, string]
  trunk: string
  crown: string
  crownLight: string
  ground: string
  grass: string
}

const NIGHT: Palette = {
  sky: ['#07051a', '#0b0724', '#10092f', '#160c3b', '#1d1047', '#251552', '#2e1b5c', '#382266'],
  stars: true,
  cloud: ['rgba(160,150,220,0.10)', 'rgba(160,150,220,0.08)'],
  ridges: ['#1c1240', '#140d31', '#0d0922'],
  trunk: '#120c22',
  crown: '#0f1a1d',
  crownLight: 'rgba(120,170,160,0.10)',
  ground: '#060410',
  grass: 'rgba(70,110,90,0.35)'
}

const DAY: Palette = {
  sky: ['#6f9fe8', '#7aa8ec', '#86b1ef', '#93baf2', '#a0c3f4', '#aecdf6', '#bcd6f8', '#cadffa'],
  stars: false,
  cloud: ['rgba(255,255,255,0.95)', 'rgba(255,255,255,0.8)'],
  ridges: ['#9db4d4', '#7fa58a', '#5d9a4c'],
  trunk: '#6b4a2b',
  crown: '#3f7d34',
  crownLight: 'rgba(160,220,120,0.6)',
  ground: '#4f8a3e',
  grass: 'rgba(120,190,90,0.8)'
}

function draw(p: Palette): string {
  const canvas = document.createElement('canvas')
  canvas.width = W
  canvas.height = H
  const c = canvas.getContext('2d')!
  const rand = rng(7)
  const px = (x: number, y: number, w: number, h: number, color: string) => {
    c.fillStyle = color
    c.fillRect(x, y, w, h)
  }

  // Sky in banded steps, the way Minecraft's sky blends.
  p.sky.forEach((color, i) => px(0, i * 7, W, 8, color))

  // Stars: mostly single pixels, a few brighter crosses.
  for (let i = 0; i < (p.stars ? 70 : 0); i++) {
    const x = Math.floor(rand() * W)
    const y = Math.floor(rand() * 42)
    const a = 0.35 + rand() * 0.65
    px(x, y, 1, 1, `rgba(255,255,255,${a.toFixed(2)})`)
    if (rand() > 0.93) {
      px(x - 1, y, 3, 1, `rgba(220,225,255,${(a * 0.5).toFixed(2)})`)
      px(x, y - 1, 1, 3, `rgba(220,225,255,${(a * 0.5).toFixed(2)})`)
    }
  }

  // Flat, blocky clouds.
  const cloud = (x: number, y: number, w: number) => {
    px(x, y, w, 2, p.cloud[0])
    px(x + 3, y - 1, w - 7, 1, p.cloud[1])
  }
  cloud(12, 20, 22)
  cloud(58, 15, 18)
  cloud(84, 27, 26)

  // A blocky ridge: height steps by whole blocks, never smooth.
  const ridge = (base: number, rough: number, step: number, color: string, seed: number) => {
    const r = rng(seed)
    let h = base
    const heights: number[] = []
    for (let x = 0; x < W; x += step) {
      h = Math.max(base - rough, Math.min(base + rough, h + Math.round((r() - 0.5) * 3) * 2))
      for (let i = 0; i < step; i++) heights.push(h)
      px(x, H - h, step, h, color)
    }
    return heights
  }
  ridge(36, 10, 4, p.ridges[0], 11)
  ridge(28, 6, 3, p.ridges[1], 23)
  const hills = ridge(18, 4, 3, p.ridges[2], 37)

  // Trees on the near hills: a trunk and a square crown.
  for (let x = 4; x < W - 6; x += 9 + Math.floor(rand() * 7)) {
    const ground = H - hills[x]
    px(x + 2, ground - 4, 1, 4, p.trunk)
    px(x, ground - 8, 5, 4, p.crown)
    px(x + 1, ground - 9, 3, 1, p.crown)
    px(x, ground - 8, 1, 1, p.crownLight)
  }

  // The foreground, with a hint of grass along its top.
  px(0, H - 7, W, 7, p.ground)
  for (let x = 0; x < W; x++) if (rand() > 0.55) px(x, H - 7, 1, 1, p.grass)

  return canvas.toDataURL('image/png')
}

export function NightSky({ className }: { className?: string }) {
  const appearance = useAppearance()
  const day = resolvedTheme(appearance) === 'light'
  const src = useMemo(() => draw(day ? DAY : NIGHT), [day])
  if (!appearance.sidebarArt) return null
  return (
    <div
      aria-hidden="true"
      className={cn('pointer-events-none overflow-hidden', className)}
      style={{ maskImage: 'linear-gradient(to bottom, black 0%, rgba(0,0,0,0.6) 35%, rgba(0,0,0,0.2) 65%, transparent 90%)' }}
    >
      <img src={src} alt="" className={cn('h-full w-full object-cover object-bottom', day ? 'opacity-45' : 'opacity-55')} style={{ imageRendering: 'pixelated' }} />
    </div>
  )
}
