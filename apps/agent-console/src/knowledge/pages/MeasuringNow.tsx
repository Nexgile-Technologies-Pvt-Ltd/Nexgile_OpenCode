/** How far a measurement is, and the way to end it (KBS-5, KNW-8). */
import { useTexts } from '../../state/console.tsx'
import { Button } from '../../ui/Button.tsx'
import { Notice } from '../../ui/Notice.tsx'

export function MeasuringNow({ name, text, done, total, more = '', isBusy, onStop }: { name: string; /** `12 of 60 questions are done.` */ text: string; done: number; total: number; more?: string; isBusy: boolean; onStop(): void }) {
  const { t } = useTexts()
  return (
    <Notice title={name}>
      <div role="progressbar" aria-label={name} aria-valuemin={0} aria-valuemax={total} aria-valuenow={done} aria-valuetext={text} className="my-2 h-1.5 overflow-hidden rounded-full bg-fill-selected">
        <div className="h-full bg-accent-solid motion-safe:transition-[width]" style={{ width: `${total === 0 ? 0 : Math.round((done / total) * 100)}%` }} />
      </div>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p>
          {text} {more}
        </p>
        <Button disabled={isBusy} onClick={onStop}>
          {t('bases.known.stop')}
        </Button>
      </div>
    </Notice>
  )
}
