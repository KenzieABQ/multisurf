import { useEffect, useState } from 'react'
import type { AddonProvider, ServerKind, ServerStatus } from '@shared/types'
import { STATUS } from '@/lib/status'
import { assetUrl } from '@/lib/engine-bridge'
import { cn } from '@/lib/utils'

/**
 * The official icon for each server type: Minecraft's grass block from Mojang,
 * the PaperMC logo and the Fabric logo. The app downloads them from their owners
 * on first use. Offline, a drawn stand-in shows until they arrive.
 */
export function BrandIcon({ kind, size = 32, className }: { kind: ServerKind; size?: number; className?: string }) {
  const [failed, setFailed] = useState(false)
  if (failed) return <BlockIcon kind={kind} size={size} className={className} />
  return (
    <img
      src={window.api.brandIconUrl(kind)}
      alt=""
      width={size}
      height={size}
      draggable={false}
      onError={() => setFailed(true)}
      className={cn('shrink-0 object-contain', className)}
      // Fabric's logo is pixel art; keep its pixels sharp.
      style={{ width: size, height: size, imageRendering: kind === 'fabric' ? 'pixelated' : 'auto', padding: kind === 'fabric' ? size * 0.06 : 0 }}
    />
  )
}

// Drawn stand-ins: 4×4 pixel grids projected onto the faces of an isometric cube.

type Grid = string[][]

interface BlockStyle {
  top: Grid
  left: Grid
  right: Grid
}

const g = (rows: string): Grid => rows.trim().split('\n').map((r) => r.trim().split(/\s+/))

const solid = (top: string, left: string, right: string): BlockStyle => ({
  top: g(Array(4).fill(Array(4).fill(top).join(' ')).join('\n')),
  left: g(Array(4).fill(Array(4).fill(left).join(' ')).join('\n')),
  right: g(Array(4).fill(Array(4).fill(right).join(' ')).join('\n'))
})

const BLOCKS: Record<ServerKind, BlockStyle> = {
  forge: solid('#5b6472', '#454c57', '#33383f'),
  neoforge: solid('#e0793b', '#c4622b', '#9c4c20'),
  purpur: solid('#a77ee0', '#8c62c8', '#6f4aa3'),
  folia: solid('#6fbf73', '#57a35b', '#428446'),
  spigot: solid('#f2a33a', '#d4882a', '#ad6c1f'),
  quilt: solid('#9b6be0', '#7f52c4', '#653f9e'),
  // Grass on top, dirt underneath.
  vanilla: {
    top: g(`
      #5d9e3a #6db544 #5d9e3a #4f8a31
      #6db544 #5d9e3a #4f8a31 #5d9e3a
      #5d9e3a #4f8a31 #6db544 #6db544
      #4f8a31 #5d9e3a #5d9e3a #6db544`),
    left: g(`
      #5a9636 #66a83e #5a9636 #66a83e
      #8a5a33 #5a9636 #8a5a33 #7a4e2c
      #7a4e2c #8a5a33 #966640 #8a5a33
      #8a5a33 #7a4e2c #8a5a33 #966640`),
    right: g(`
      #47782b #528a31 #47782b #528a31
      #6b4528 #47782b #6b4528 #5e3c22
      #5e3c22 #6b4528 #75502f #6b4528
      #6b4528 #5e3c22 #6b4528 #75502f`)
  },
  // A stack of ruled paper.
  paper: {
    top: g(`
      #f4f4f5 #ececee #f4f4f5 #ececee
      #ececee #f4f4f5 #ececee #f4f4f5
      #f4f4f5 #ececee #f4f4f5 #ececee
      #ececee #f4f4f5 #ececee #f4f4f5`),
    left: g(`
      #d9d9de #d9d9de #d9d9de #d9d9de
      #7fb2f0 #7fb2f0 #7fb2f0 #7fb2f0
      #d9d9de #cfcfd4 #d9d9de #cfcfd4
      #7fb2f0 #7fb2f0 #7fb2f0 #7fb2f0`),
    right: g(`
      #a9a9b0 #a9a9b0 #a9a9b0 #a9a9b0
      #5b8fcc #5b8fcc #5b8fcc #5b8fcc
      #a9a9b0 #a0a0a7 #a9a9b0 #a0a0a7
      #5b8fcc #5b8fcc #5b8fcc #5b8fcc`)
  },
  // Woven cloth.
  fabric: {
    top: g(`
      #e3d3ad #d2bf94 #e3d3ad #d2bf94
      #d2bf94 #e3d3ad #d2bf94 #e3d3ad
      #e3d3ad #d2bf94 #e3d3ad #d2bf94
      #d2bf94 #e3d3ad #d2bf94 #e3d3ad`),
    left: g(`
      #cdb98d #bba77b #cdb98d #bba77b
      #bba77b #cdb98d #bba77b #cdb98d
      #cdb98d #bba77b #cdb98d #bba77b
      #bba77b #cdb98d #bba77b #cdb98d`),
    right: g(`
      #a08c62 #927e55 #a08c62 #927e55
      #927e55 #a08c62 #927e55 #a08c62
      #a08c62 #927e55 #a08c62 #927e55
      #927e55 #a08c62 #927e55 #a08c62`)
  }
}

// Maps a 4×4 grid onto each face of the cube in a 32×32 box.
const FACES: Record<keyof BlockStyle, string> = {
  top: 'matrix(3.25 1.875 -3.25 1.875 16 2)',
  left: 'matrix(3.25 1.875 0 3.5 3 9.5)',
  right: 'matrix(3.25 -1.875 0 3.5 16 17)'
}

function Face({ grid, transform }: { grid: Grid; transform: string }) {
  return (
    <g transform={transform}>
      {grid.flatMap((row, y) =>
        row.map((fill, x) => <rect key={`${x}-${y}`} x={x} y={y} width={1.02} height={1.02} fill={fill} shapeRendering="crispEdges" />)
      )}
    </g>
  )
}

/** Modrinth's mark, shown where add-ons come from Modrinth. Hidden if it can't load. */
export function ModrinthLogo({ size = 16, className }: { size?: number; className?: string }) {
  return <ProviderLogo provider="modrinth" size={size} className={className} />
}

/** An add-on catalog's mark: Modrinth, CurseForge, Hangar or SpigotMC. Hidden if it can't load. */
export function ProviderLogo({ provider, size = 16, className }: { provider: AddonProvider; size?: number; className?: string }) {
  const [failed, setFailed] = useState(false)
  useEffect(() => setFailed(false), [provider])
  if (failed) return null
  return (
    <img
      src={window.api.brandIconUrl(provider)}
      alt=""
      width={size}
      height={size}
      draggable={false}
      onError={() => setFailed(true)}
      className={cn('shrink-0 rounded-[4px]', className)}
    />
  )
}

export function BlockIcon({ kind, size = 32, className }: { kind: ServerKind; size?: number; className?: string }) {
  const block = BLOCKS[kind]
  return (
    <svg width={size} height={size} viewBox="0 0 32 32" className={cn('shrink-0', className)} aria-hidden="true">
      <Face grid={block.left} transform={FACES.left} />
      <Face grid={block.right} transform={FACES.right} />
      <Face grid={block.top} transform={FACES.top} />
    </svg>
  )
}

interface AvatarProps {
  id: string
  kind: ServerKind
  iconVersion: number | null
  size?: number
  status?: ServerStatus
  className?: string
}

/** The server's own icon (the one players see in their server list), or its type's block. */
export function ServerAvatar({ id, kind, iconVersion, size = 32, status, className }: AvatarProps) {
  const dot = Math.max(8, Math.round(size * 0.28))
  return (
    <span className={cn('relative inline-flex shrink-0', className)} style={{ width: size, height: size }}>
      {iconVersion ? (
        <img
          src={`${assetUrl('icon', id)}?v=${iconVersion}` /* Tauri custom-scheme URL */}
          alt=""
          width={size}
          height={size}
          className="rounded-[22%] shadow-[0_0_0_0.5px_rgb(var(--tint-rgb)/0.1)]"
          style={{ imageRendering: size >= 64 ? 'auto' : 'pixelated' }}
          draggable={false}
        />
      ) : (
        <BrandIcon kind={kind} size={size} />
      )}
      {status && (
        <span
          className={cn('absolute -bottom-0.5 -right-0.5 rounded-full ring-2 ring-canvas', STATUS[status].dot, STATUS[status].pulse && 'animate-pulse')}
          style={{ width: dot, height: dot }}
          aria-hidden="true"
        />
      )}
    </span>
  )
}

const faces = new Map<string, Promise<string | null>>()

/**
 * Crops the 8×8 face from a skin and draws the hat layer over it, as the game does.
 * Old 64×32 skins often fill the hat area with solid colour; the game ignores that, so this does too.
 */
function useFace(src: string | null): string | null {
  const [face, setFace] = useState<string | null>(null)
  useEffect(() => {
    if (!src) return
    let alive = true
    let job = faces.get(src)
    if (!job) {
      job = new Promise<string | null>((resolve) => {
        const img = new Image()
        img.crossOrigin = 'anonymous'
        img.onerror = () => resolve(null)
        img.onload = () => {
          const canvas = document.createElement('canvas')
          canvas.width = 8
          canvas.height = 8
          const ctx = canvas.getContext('2d')!
          ctx.imageSmoothingEnabled = false
          ctx.drawImage(img, 8, 8, 8, 8, 0, 0, 8, 8)
          const hat = document.createElement('canvas').getContext('2d')!
          hat.canvas.width = 8
          hat.canvas.height = 8
          hat.drawImage(img, 40, 8, 8, 8, 0, 0, 8, 8)
          const alpha = hat.getImageData(0, 0, 8, 8).data.filter((_, i) => i % 4 === 3)
          const solid = alpha.every((a) => a === 255)
          if (!(solid && img.naturalHeight === 32)) ctx.drawImage(hat.canvas, 0, 0)
          resolve(canvas.toDataURL())
        }
        img.src = src
      })
      faces.set(src, job)
    }
    void job.then((url) => alive && setFace(url))
    return () => {
      alive = false
    }
  }, [src])
  return face
}

/**
 * A player's face from their skin on Mojang's servers. Falls back to an initial
 * while loading, offline, or for accounts that use a default skin.
 */
export function PlayerAvatar({ name, uuid, size = 24 }: { name: string; uuid?: string; size?: number }) {
  const face = useFace(window.api.skinUrl?.(uuid || name) ?? null)
  if (face) {
    return (
      <img
        src={face}
        alt=""
        width={size}
        height={size}
        draggable={false}
        className="shrink-0 rounded-[5px] shadow-[0_0_0_0.5px_rgb(var(--tint-rgb)/0.12)]"
        style={{ imageRendering: 'pixelated' }}
      />
    )
  }

  let hash = 0
  for (const ch of name.toLowerCase()) hash = (hash * 31 + ch.charCodeAt(0)) % 360
  return (
    <span
      className="inline-flex shrink-0 items-center justify-center rounded-[5px] font-semibold uppercase"
      style={{ width: size, height: size, fontSize: Math.round(size * 0.46), background: `hsl(${hash} 28% 20%)`, color: `hsl(${hash} 60% 78%)` }}
      aria-hidden="true"
    >
      {name[0]}
    </span>
  )
}

const bodies = new Map<string, Promise<{ url: string; slim: boolean } | null>>()

/**
 * The front of a player's skin, drawn flat like the game's inventory preview: head,
 * body, arms and legs with their outer layer. Null while loading, or when the name
 * isn't a Minecraft player with a custom skin.
 */
function useBody(src: string | null): { url: string; slim: boolean } | null {
  const [body, setBody] = useState<{ url: string; slim: boolean } | null>(null)
  useEffect(() => {
    setBody(null)
    if (!src) return
    let alive = true
    let job = bodies.get(src)
    if (!job) {
      job = new Promise((resolve) => {
        const img = new Image()
        img.crossOrigin = 'anonymous'
        img.onerror = () => resolve(null)
        img.onload = () => {
          const modern = img.naturalHeight === 64
          const probe = document.createElement('canvas').getContext('2d', { willReadFrequently: true })!
          probe.canvas.width = 64
          probe.canvas.height = img.naturalHeight
          probe.drawImage(img, 0, 0)
          // Slim ("Alex") arms are 3 pixels wide, leaving this column empty.
          const slim = modern && probe.getImageData(54, 20, 1, 1).data[3] === 0
          const arm = slim ? 3 : 4
          const c = document.createElement('canvas')
          c.width = 16
          c.height = 32
          const ctx = c.getContext('2d')!
          ctx.imageSmoothingEnabled = false
          const part = (sx: number, sy: number, w: number, h: number, dx: number, dy: number, mirror = false) => {
            if (!mirror) return ctx.drawImage(img, sx, sy, w, h, dx, dy, w, h)
            ctx.save()
            ctx.translate(dx + w, dy)
            ctx.scale(-1, 1)
            ctx.drawImage(img, sx, sy, w, h, 0, 0, w, h)
            ctx.restore()
          }
          // Inner layer.
          part(8, 8, 8, 8, 4, 0)
          part(20, 20, 8, 12, 4, 8)
          part(44, 20, arm, 12, 4 - arm, 8)
          if (modern) part(36, 52, arm, 12, 12, 8)
          else part(44, 20, arm, 12, 12, 8, true)
          part(4, 20, 4, 12, 4, 20)
          if (modern) part(20, 52, 4, 12, 8, 20)
          else part(4, 20, 4, 12, 8, 20, true)
          // Outer layer. Old 64×32 skins often fill the hat with solid colour; the game ignores that.
          const hat = probe.getImageData(40, 8, 8, 8).data.filter((_, i) => i % 4 === 3)
          if (modern || !hat.every((a) => a === 255)) part(40, 8, 8, 8, 4, 0)
          if (modern) {
            part(20, 36, 8, 12, 4, 8)
            part(44, 36, arm, 12, 4 - arm, 8)
            part(52, 52, arm, 12, 12, 8)
            part(4, 36, 4, 12, 4, 20)
            part(4, 52, 4, 12, 8, 20)
          }
          resolve({ url: c.toDataURL(), slim })
        }
        img.src = src
      })
      bodies.set(src, job)
    }
    void job.then((b) => alive && setBody(b))
    return () => {
      alive = false
    }
  }, [src])
  return body
}

/** A player's whole skin from the front, or nothing when they have none. */
export function SkinBody({ name, height = 128, className }: { name: string; height?: number; className?: string }) {
  const body = useBody(name ? (window.api.skinUrl?.(name) ?? null) : null)
  if (!body) return null
  return (
    <img
      src={body.url}
      alt={`${name}’s skin`}
      width={height / 2}
      height={height}
      draggable={false}
      className={cn('shrink-0 drop-shadow-[0_6px_12px_rgb(0_0_0/0.35)]', className)}
      style={{ imageRendering: 'pixelated' }}
    />
  )
}

/** Whether the name has a Minecraft skin, once known. */
export function useHasSkin(name: string): boolean | null {
  const src = name ? (window.api.skinUrl?.(name) ?? null) : null
  const face = useFace(src)
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    setFailed(false)
    if (!src) return
    let alive = true
    const img = new Image()
    img.onerror = () => alive && setFailed(true)
    img.src = src
    return () => {
      alive = false
    }
  }, [src])
  return face ? true : failed ? false : null
}
