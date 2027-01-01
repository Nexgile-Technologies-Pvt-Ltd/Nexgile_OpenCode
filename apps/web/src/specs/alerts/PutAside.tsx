/** PGE-6: the alerts of this page that somebody put aside, in its history: who, why and until when, and **Show again** for whoever may. */
import { useEffect, useId, useRef } from 'react'
import { useTranslation } from 'react-i18next'
import { ChevronRight } from 'lucide-react'
import type { HiddenPageAlert, PageAlertKind } from '@nexgile/platform-client'
import { isFocusLost } from '@nexgile/ui/focus-soon'
import { useKeptOpen } from '../../shell/kept-place'
import { PieceButton, usePiecePresses } from '../components/piece-actions'
import { openTab } from '../editor/DocumentAlerts'
import { InFrame } from '../editor/DocumentFrame'
import type { AlertProblem } from './PageAlerts'
import { hiddenWords } from './words'

export interface PutAsideProps {
  rows: readonly HiddenPageAlert[]
  problem: AlertProblem | null
  onShowAgain(kind: PageAlertKind): Promise<void>
}

export function PutAside({ onShowAgain, ...props }: PutAsideProps) {
  const isEmpty = props.rows.length === 0
  const wasPressed = useRef(false)
  useEffect(() => {
    // the last one goes with the press, and the list with it
    if (isEmpty && wasPressed.current && isFocusLost()) openTab()?.focus({ preventScroll: true })
    wasPressed.current = false
  }, [isEmpty])
  const press = (kind: PageAlertKind) => {
    wasPressed.current = true
    return onShowAgain(kind)
  }
  return isEmpty ? null : <InFrame part="aside" isLazy><PutAsideList {...props} onShowAgain={press} /></InFrame>
}

export function PutAsideList({ rows, problem, onShowAgain }: PutAsideProps) {
  const { t } = useTranslation()
  const id = useId()
  const [isOpen, setOpen] = useKeptOpen('put-aside')
  const presses = usePiecePresses()
  const heading = useRef<HTMLButtonElement>(null)
  const now = rows.filter((row) => row.shownAgain === null).length
  return (
    <section className="side-section" aria-labelledby={`${id}-title`} data-put-aside={rows.length}>
      <h2 id={`${id}-title`}>
        <button ref={heading} type="button" aria-expanded={isOpen} aria-controls={`${id}-list`} onClick={() => setOpen(!isOpen)} data-side-section-fold="">
          <ChevronRight aria-hidden="true" />
          {t('specs.alerts.history.title')}
          {now > 0 && <span className="frame-mark-count">{now}</span>}
        </button>
      </h2>
      <ul id={`${id}-list`} hidden={!isOpen} className="flex min-w-0 flex-col gap-3 text-label-sm">
        {rows.map((row) => {
          const { what, who, until } = hiddenWords(row, t)
          const showAgain = t('specs.alerts.history.showAgain')
          const press = async () => {
            await onShowAgain(row.kind)
            // its button is gone with the press
            heading.current?.focus({ preventScroll: true })
          }
          return (
            <li key={row.id} className="flex min-w-0 flex-col items-start gap-1 wrap-anywhere" data-put-aside-row={row.kind}>
              <span className="font-medium">{what}</span>
              <span>{who}</span>
              <span className="text-foreground/70">{until}</span>
              {row.shownAgain === null && row.mayShowAgain && (
                <PieceButton action={{ label: showAgain, says: t('specs.comments.kinds.of', { action: showAgain, name: what }), onPress: press, data: { 'data-show-again': row.kind } }} presses={presses} />
              )}
              {problem?.kind === row.kind && row.shownAgain === null && <span role="alert" className="text-destructive">{t(problem.key, problem.values)}</span>}
            </li>
          )
        })}
      </ul>
    </section>
  )
}
