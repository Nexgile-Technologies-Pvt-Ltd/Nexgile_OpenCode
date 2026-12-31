/** The bar and the mark of a budget (CTL-1), on the page of the organisation and on the person's own. */
import { useTranslation } from 'react-i18next'
import type { Budget } from '@nexgile/platform-client'
import { STATE_TONES, usedPercent } from './model'

/** The bar beside numbers that say the same. */
export function Bar({ used, amount, state, warn }: { used: number; amount: number | null; state: Budget['state']; warn?: number }) {
  return (
    <div aria-hidden="true" className="relative h-2 w-full rounded-full bg-fill-selected">
      <div className={`h-2 rounded-full ${STATE_TONES[state].bar}`} style={{ width: `${usedPercent(used, amount)}%` }} />
      {warn !== undefined && warn < 100 && <span className="absolute -top-0.5 h-3 w-px bg-foreground/60" style={{ left: `${warn}%` }} />}
    </div>
  )
}

export function StateChip({ state }: { state: Budget['state'] }) {
  const { t } = useTranslation()
  const tone = STATE_TONES[state]
  return tone.key ? <span className={`rounded px-1.5 whitespace-nowrap ${tone.chip}`} data-budget-state-chip={state}>{t(tone.key)}</span> : null
}
