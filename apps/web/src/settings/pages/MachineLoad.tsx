import { BUSY_PERCENT } from './machines-model'

/** How much of something is used. An empty one stands for a machine of which nothing is known now. */
export function LoadBar({ label, text, percent, wide = false }: { label: string; text: string; percent: number | null; wide?: boolean }) {
  const track = `h-1.5 overflow-hidden rounded-full bg-fill-selected ${wide ? 'w-full' : 'w-20'}`
  if (percent === null) return <span><span aria-hidden="true" className={`block ${track}`} /><span className="sr-only">{text}</span></span>
  return (
    <div role="meter" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={percent} aria-valuetext={text} title={text} className={track} data-load={percent}>
      <div className={`h-full rounded-full ${percent >= BUSY_PERCENT ? 'bg-info-solid' : 'bg-accent'}`} style={{ width: `${percent}%` }} />
    </div>
  )
}
