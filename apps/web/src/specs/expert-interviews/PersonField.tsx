/** RUL-5: one person of the project who can answer, chosen from a list. */
import { useId } from 'react'
import { useTranslation } from 'react-i18next'
import type { RuleCheckAreas } from '@nexgile/platform-client'
import { byName } from '../by-name'
import { PEOPLE_SELECT } from '../rule-checks/people-parts'

export function PersonField({ label, people, value, busy, onChange }: { label: string; people: RuleCheckAreas['people']; value: string; busy: boolean; onChange(id: string): void }) {
  const { t } = useTranslation()
  const id = useId()
  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      <label htmlFor={id} className="text-label-sm font-medium">{label}</label>
      <select id={id} className={PEOPLE_SELECT} value={value} disabled={busy} onChange={(event) => onChange(event.target.value)} data-expert-person="">
        <option value="" disabled>{t('specs.ruleChecks.passOn.choose')}</option>
        {byName(people, (p) => p.name).map((p) => <option key={p.id} value={p.id}>{p.name ?? t('specs.members.unnamed')}</option>)}
      </select>
    </div>
  )
}
