import { useState } from 'react'
import type { Instance, VersionKind } from '@/lib/api'
import { cn, nextImageSource } from '@/lib/utils'
import { PlayerAvatar } from './icons'

// Drawn blocks, the same isometric 4×4 cubes Multisurf uses as server stand-ins.
// Each version type gets its own block: grass for releases, a crafting-table
// orange for snapshots, cobblestone for the old betas and alphas.

type Grid = string[][]
interface BlockStyle {
  top: Grid
  left: Grid
  right: Grid
}

const g = (rows: string): Grid =>
  rows
    .trim()
    .split('\n')
    .map((r) => r.trim().split(/\s+/))

const GRASS: BlockStyle = {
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
}

const SNAPSHOT: BlockStyle = {
  top: g(`
    #b5864f #9c6d3c #b5864f #9c6d3c
    #9c6d3c #6e4a26 #6e4a26 #b5864f
    #b5864f #6e4a26 #6e4a26 #9c6d3c
    #9c6d3c #b5864f #9c6d3c #b5864f`),
  left: g(`
    #a87a45 #a87a45 #a87a45 #a87a45
    #8a5f32 #c9c9c9 #8a5f32 #8a5f32
    #8a5f32 #8a5f32 #8a5f32 #5f5f5f
    #6e4a26 #6e4a26 #6e4a26 #6e4a26`),
  right: g(`
    #82592d #82592d #82592d #82592d
    #6a4723 #6a4723 #9a9a9a #6a4723
    #6a4723 #4a4a4a #6a4723 #6a4723
    #55391c #55391c #55391c #55391c`)
}

const COBBLE: BlockStyle = {
  top: g(`
    #8a8a8a #6f6f6f #9a9a9a #7a7a7a
    #6f6f6f #9a9a9a #7a7a7a #8a8a8a
    #9a9a9a #7a7a7a #6f6f6f #9a9a9a
    #7a7a7a #8a8a8a #9a9a9a #6f6f6f`),
  left: g(`
    #7c7c7c #636363 #8a8a8a #6d6d6d
    #636363 #8a8a8a #6d6d6d #7c7c7c
    #8a8a8a #6d6d6d #636363 #8a8a8a
    #6d6d6d #7c7c7c #8a8a8a #636363`),
  right: g(`
    #5d5d5d #4a4a4a #686868 #525252
    #4a4a4a #686868 #525252 #5d5d5d
    #686868 #525252 #4a4a4a #686868
    #525252 #5d5d5d #686868 #4a4a4a`)
}

function blockFor(kind: VersionKind | undefined): BlockStyle {
  if (kind === 'snapshot') return SNAPSHOT
  if (kind === 'old_beta' || kind === 'old_alpha') return COBBLE
  return GRASS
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

export function VersionBlock({ kind, size = 32, className }: { kind?: VersionKind; size?: number; className?: string }) {
  const block = blockFor(kind)
  return (
    <svg width={size} height={size} viewBox="0 0 32 32" className={cn('shrink-0', className)} aria-hidden="true">
      <Face grid={block.left} transform={FACES.left} />
      <Face grid={block.right} transform={FACES.right} />
      <Face grid={block.top} transform={FACES.top} />
    </svg>
  )
}

export type GameStatus = 'ready' | 'launching' | 'running'

export const GAME_STATUS: Record<GameStatus, { label: string; dot: string; text: string; pulse?: boolean }> = {
  ready: { label: 'Ready', dot: 'bg-fg-3', text: 'text-fg-2' },
  launching: { label: 'Launching', dot: 'bg-warning', text: 'text-warning', pulse: true },
  running: { label: 'Running', dot: 'bg-success', text: 'text-success' }
}

/** The official icon for a version: Minecraft's grass block for releases, the crafting
 * table for snapshots (both from Mojang's asset server), a drawn block for old betas and
 * alphas, or while offline. */
export function VersionIcon({ kind, size = 32 }: { kind?: VersionKind; size?: number }) {
  const [failed, setFailed] = useState(false)
  const brand = kind === 'snapshot' ? 'snapshot' : kind === 'old_beta' || kind === 'old_alpha' ? null : 'vanilla'
  if (!brand || failed) return <VersionBlock kind={kind} size={size} />
  return (
    <img
      src={window.api.brandIconUrl(brand)}
      alt=""
      width={size}
      height={size}
      draggable={false}
      onError={() => setFailed(true)}
      className="shrink-0 object-contain"
      style={{ width: size, height: size }}
    />
  )
}

function StatusDot({ status, size }: { status?: GameStatus; size: number }) {
  if (!status) return null
  const dot = Math.max(8, Math.round(size * 0.28))
  return (
    <span
      className={cn('absolute -bottom-0.5 -right-0.5 rounded-full ring-2 ring-canvas', GAME_STATUS[status].dot, GAME_STATUS[status].pulse && 'animate-pulse')}
      style={{ width: dot, height: dot }}
      aria-hidden="true"
    />
  )
}

/** A version's icon with an optional status dot in the corner, like Multisurf's server avatar. */
export function VersionAvatar({ kind, size = 32, status }: { kind?: VersionKind; size?: number; status?: GameStatus }) {
  return (
    <span className="relative inline-flex shrink-0" style={{ width: size, height: size }}>
      <VersionIcon kind={kind} size={size} />
      <StatusDot status={status} size={size} />
    </span>
  )
}

/** An instance: its modpack's icon, else its loader's logo (Fabric, Quilt), else the grass block. */
export function InstanceAvatar({ instance, size = 32, status }: { instance: Pick<Instance, 'iconUrl' | 'loader'>; size?: number; status?: GameStatus }) {
  const [failed, setFailed] = useState(false)
  const src = instance.iconUrl && !failed ? instance.iconUrl : instance.loader !== 'vanilla' && !failed ? window.api.brandIconUrl(instance.loader) : null
  return (
    <span className="relative inline-flex shrink-0" style={{ width: size, height: size }}>
      {src ? (
        <img
          src={src}
          alt=""
          width={size}
          height={size}
          draggable={false}
          onError={(e) => {
            // A blocked catalog host: try the mirror and the relay before the loader's logo.
            const next = instance.iconUrl && !failed ? nextImageSource(e.currentTarget.getAttribute('src') ?? '') : null
            if (next) e.currentTarget.src = next
            else setFailed(true)
          }}
          className="shrink-0 rounded-[22%] object-cover shadow-[0_0_0_0.5px_rgb(var(--tint-rgb)/0.1)]"
          style={{ width: size, height: size, imageRendering: size >= 48 ? 'auto' : 'pixelated' }}
        />
      ) : (
        <VersionIcon kind="release" size={size} />
      )}
      <StatusDot status={status} size={size} />
    </span>
  )
}

/**
 * An offline account's initial on a colour from its name. Unlike PlayerAvatar
 * (icons.tsx), it never fetches a skin: an offline name may belong to someone else.
 */
/**
 * An account's face: the skin of the Minecraft player with that name, when there is
 * one, or its initial.
 */
export function AccountAvatar({ name, size = 24 }: { name: string; size?: number }) {
  return <PlayerAvatar name={name} size={size} />
}
