/** What people of the project have refused, with why. None of it is proposed again, until somebody allows it. */
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { PackageModel } from '@nexgile/agent-spec/files'
import { EditsSchema } from '@nexgile/agent-spec/improve'
import { written } from '@nexgile/agent-spec/signs'
import type { StudioImproveDecision } from '@nexgile/platform-client'
import { usePageSearch } from '@nexgile/ui/page-search'
import { formatDateTime, formatNumber } from '../../format'
import { SecondaryButton } from '../../pages/page-parts'
import { SUMMARY } from '../layout'
import { nameOr } from '../release/words'
import { titlesOf } from './Dialogs'
import { editWords } from './words'

export function Refusals({ decisions, model, mayEdit, busy, onAllow }: { decisions: readonly StudioImproveDecision[]; model: PackageModel; mayEdit: boolean; busy: boolean; onAllow(id: string): void }) {
  const { t } = useTranslation()
  // up to 300 of them: they are on the page once somebody wants to read them
  const [isOpen, setOpen] = useState(false)
  // the browser opens a fold by itself when its search finds something in it
  const isSearched = usePageSearch()
  const refused = decisions.filter(({ decision }) => decision === 'refused')
  if (refused.length === 0) return null
  const wordsOf = ({ edits, missing }: StudioImproveDecision): string[] => {
    if (missing) return [missing.what]
    const read = EditsSchema.safeParse(edits)
    return read.success ? read.data.map((edit) => editWords(t, edit, titlesOf(model))) : []
  }
  return (
    <details className="min-w-0" data-improve-part="refused" onToggle={(event) => setOpen(event.currentTarget.open)}>
      <summary className={SUMMARY} data-refused={refused.length}>{t('studio.improve.refusals', { count: refused.length, number: formatNumber(refused.length) })}</summary>
      {(isOpen || isSearched) && (
        <ul role="list" className="mt-2 flex max-h-[32rem] min-w-0 flex-col gap-2.5 overflow-y-auto text-label-sm" tabIndex={0} aria-label={t('studio.improve.refusalsLabel')}>
          {refused.map((one) => (
            <li key={one.id} className="flex min-w-0 flex-col items-start gap-1.5 rounded-lg border border-border bg-raised p-3" data-refusal={one.id}>
              <p dir="auto" className="font-medium wrap-anywhere">{written(one.group.name)}</p>
              {wordsOf(one).map((words, index) => <p key={index} dir="auto" className="min-w-0 text-secondary wrap-anywhere">{written(words)}</p>)}
              <p dir="auto" className="min-w-0 wrap-anywhere">{t('studio.improve.saidNo', { name: nameOr(t, one.by), time: formatDateTime(one.at) })} {one.reason && t('studio.improve.quoted', { text: written(one.reason) })}</p>
              {mayEdit && <SecondaryButton onClick={() => onAllow(one.id)} disabled={busy} className="h-8 px-2.5" aria-label={t('studio.improve.allowOf', { name: one.group.name })} data-allow={one.id}>{t('studio.improve.allowAgain')}</SecondaryButton>}
            </li>
          ))}
        </ul>
      )}
    </details>
  )
}
