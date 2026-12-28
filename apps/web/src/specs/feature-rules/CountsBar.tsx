/**
 * RUL-2: the line above a feature document that says how far its rules can be relied on: "42 rules: 30 read, 9
 * concluded, 3 confirmed". It opens the Rules tab. Nothing is shown for a feature of which nobody said anything. On the new screens
 * the facts under the name say it (`features/FeatureFacts.tsx`), and this line goes with the switch (#1883).
 */
import { useTranslation } from 'react-i18next'
import type { RuleCertaintyCounts } from '@nexgile/platform-client'
import { useDocumentFrame } from '../editor/DocumentFrame'
import { showSpecSidePanel, type SpecDocumentContext } from '../editor/registries'
import { countsWords, markedCounts } from './certainty'
import { useRules } from './rule-list'

export function CountsLine({ counts, onOpen }: { counts: RuleCertaintyCounts; onOpen(): void }) {
  const { t } = useTranslation()
  const words = countsWords(counts)
  return (
    <div className="flex min-w-0 flex-wrap items-baseline gap-x-3 gap-y-1 text-label-sm" data-rule-counts="">
      <p className="min-w-0 break-words" data-rule-counts-text="">{t(words.key, words.values)}</p>
      <button type="button" className="rounded-sm underline underline-offset-2 outline-none focus-visible:ring-2 focus-visible:ring-accent" onClick={onOpen} data-rule-counts-open="">
        {t('specs.rules.certainty.open')}
      </button>
    </div>
  )
}

export function CountsBar({ ctx, panel }: { ctx: Pick<SpecDocumentContext, 'documentId'>; panel: string }) {
  const isInFrame = useDocumentFrame() !== null
  const list = useRules(ctx.documentId)
  const counts = list && markedCounts(list)
  return counts && !isInFrame ? <CountsLine counts={counts} onOpen={() => showSpecSidePanel(panel)} /> : null
}
