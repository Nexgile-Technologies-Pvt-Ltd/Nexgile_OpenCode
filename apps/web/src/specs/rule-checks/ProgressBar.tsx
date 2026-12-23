/** RUL-3.2: how much of something is done, as a bar that looks like the one of the project's first steps. */
export function ProgressBar({ done, of, label, text }: { done: number; of: number; label: string; text: string }) {
  return (
    <div className="h-2 w-full overflow-hidden rounded-full bg-foreground/10" role="progressbar" aria-label={label} aria-valuemin={0} aria-valuemax={of} aria-valuenow={done} aria-valuetext={text}>
      <div className="h-full rounded-full bg-accent" style={{ width: `${of === 0 ? 0 : Math.min(100, (done / of) * 100)}%` }} />
    </div>
  )
}
