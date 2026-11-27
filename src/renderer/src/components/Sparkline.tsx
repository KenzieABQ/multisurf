import { useId } from 'react'

interface Props {
  values: number[]
  /** Fixed top of the scale, such as allocated memory. Defaults to the largest value. */
  max?: number
  height?: number
  className?: string
  label: string
}

/** A small live line chart with no axes, for trends at a glance. */
export function Sparkline({ values, max, height = 36, className, label }: Props) {
  const gradient = useId()
  const width = 200
  if (values.length < 2) {
    return <div className={className} style={{ height }} aria-hidden="true" />
  }
  const top = Math.max(max ?? 0, ...values, 1)
  const step = width / (values.length - 1)
  const points = values.map((v, i) => [i * step, height - 2 - (Math.min(v, top) / top) * (height - 4)] as const)
  const line = points.map(([x, y], i) => `${i ? 'L' : 'M'}${x.toFixed(1)},${y.toFixed(1)}`).join(' ')
  return (
    <svg viewBox={`0 0 ${width} ${height}`} preserveAspectRatio="none" className={className} style={{ height, width: '100%' }} role="img" aria-label={label}>
      <defs>
        <linearGradient id={gradient} x1="0" x2="0" y1="0" y2="1">
          <stop offset="0" stopColor="currentColor" stopOpacity="0.22" />
          <stop offset="1" stopColor="currentColor" stopOpacity="0" />
        </linearGradient>
      </defs>
      <path d={`${line} L${width},${height} L0,${height} Z`} fill={`url(#${gradient})`} />
      <path d={line} fill="none" stroke="currentColor" strokeWidth="1.5" vectorEffect="non-scaling-stroke" strokeLinejoin="round" />
    </svg>
  )
}
