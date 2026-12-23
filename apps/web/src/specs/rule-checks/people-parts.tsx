/** RUL-3.2: the people who can be asked, as options of a list: by name, with how many rules wait for them already. */
import { useTranslation } from 'react-i18next'
import type { RuleCheckAreas } from '@nexgile/platform-client'

export type AskablePerson = RuleCheckAreas['people'][number]

export const PEOPLE_SELECT = 'h-9 w-full min-w-0 rounded-md border border-[color:var(--border-control)] bg-background px-2 text-label-sm outline-none focus-visible:ring-2 focus-visible:ring-accent'

export function PersonOptions({ people }: { people: readonly AskablePerson[] }) {
  const { t } = useTranslation()
  return (
    <>
      {people.map((p) => {
        const name = p.name ?? t('specs.members.unnamed')
        return <option key={p.id} value={p.id}>{p.waiting > 0 ? t('specs.ruleChecks.send.personWaiting', { name, count: p.waiting }) : name}</option>
      })}
    </>
  )
}
