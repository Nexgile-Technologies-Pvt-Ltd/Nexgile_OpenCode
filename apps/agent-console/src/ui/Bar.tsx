/** So much of so many, as a bar in the color of the page. The one of the browser (`progress`) is green and grey as soon as it has a height of its own. */
export function Bar({ label, text, value, max, className = '' }: { label: string; text?: string; value: number; max: number; className?: string }) {
  const [all, done] = [Math.max(max, 1), Math.min(Math.max(value, 0), Math.max(max, 1))]
  return (
    <div role="progressbar" aria-label={label} aria-valuemin={0} aria-valuemax={all} aria-valuenow={done} aria-valuetext={text} className={`h-2 overflow-hidden rounded-full bg-fill-selected forced-colors:border ${className}`}>
      <div className="h-full rounded-full bg-accent-solid forced-colors:bg-[Highlight]" style={{ width: `${(done / all) * 100}%` }} />
    </div>
  )
}
