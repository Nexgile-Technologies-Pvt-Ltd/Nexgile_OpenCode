/** Who is responsible for the drafts of a file, and from when they hold: said once for all of them (#1480), because no program can know it. */
import { useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { StudioMapDrafts } from '@nexgile/platform-client'
import { formatNumber } from '../../format'
import type { StudioClient } from '../home-store'
import { NOBODY, OwnerChoice, ownerOf } from './OwnerChoice'
import { FIELD, LABEL } from './parts'

/** How many of them do not say who is responsible, and how many do not say when they hold. No program can know either. */
export function missingIn({ entries }: StudioMapDrafts): { owner: number; days: number } {
  const without = (field: string) => entries.filter(({ content }) => content[field] === undefined).length
  return { owner: without('owner'), days: without('valid') }
}

type Days = { from: string; until: string }
/** What is wrong with the days that the person typed, as the key of a text. Nothing typed is right. */
export function daysProblem({ from, until }: Days): 'studio.map.drafts.standing.firstMissing' | 'studio.map.drafts.standing.lastBeforeFirst' | null {
  if (until !== '' && from === '') return 'studio.map.drafts.standing.firstMissing'
  return until !== '' && until < from ? 'studio.map.drafts.standing.lastBeforeFirst' : null
}

/** What the person says. It stays when they choose another file. `onChange`: other words are another request, also when the one before did not come through. */
export function useStanding(onChange: () => void) {
  const { t } = useTranslation()
  const [to, setTo] = useState(NOBODY)
  const [days, setDays] = useState<Days>({ from: '', until: '' })
  const [wrong, setWrong] = useState<{ owner: string | null; days: string | null }>({ owner: null, days: null })
  const say = (change: () => void) => {
    change()
    setWrong({ owner: null, days: null })
    onChange()
  }
  return {
    to, days, wrong,
    setTo: (value: typeof to) => say(() => setTo(value)),
    setDay: (name: keyof Days, value: string) => say(() => setDays({ ...days, [name]: value })),
    /** For the request, or null when something is wrong, which then stands beside its field. */
    read(): Pick<StudioMapDrafts, 'owner' | 'valid'> | null {
      const chosen = ownerOf(to)
      const problem = daysProblem(days)
      const problems = {
        owner: chosen === 'wrong' ? t('studio.map.give.roleWrong') : chosen === 'missing' && to.to === 'person' ? t('studio.map.give.personMissing') : null,
        days: problem && t(problem),
      }
      setWrong(problems)
      if (problems.owner !== null || problems.days !== null) return null
      return { ...(typeof chosen === 'object' && chosen), ...(days.from !== '' && { valid: { from: days.from, until: days.until || null } }) }
    },
  }
}

export interface DraftsStandingProps {
  drafts: StudioMapDrafts
  standing: ReturnType<typeof useStanding>
  client: StudioClient
  orgId: string
  /** Roles that entries of this map belong to. */
  roles: readonly string[]
  busy: boolean
}

export function DraftsStanding({ drafts, standing: { to, days, wrong, setTo, setDay }, client, orgId, roles, busy }: DraftsStandingProps) {
  const { t } = useTranslation()
  const id = useId()
  const missing = missingIn(drafts)
  if (missing.owner === 0 && missing.days === 0) return null
  return (
    <section aria-labelledby={`${id}-title`} className="flex min-w-0 flex-col gap-3 rounded-md border border-border p-3" data-drafts-standing="">
      <h3 id={`${id}-title`} className="text-label font-semibold">{t('studio.map.drafts.standing.title')}</h3>
      <ul className="flex list-disc flex-col gap-1 ps-5">
        {missing.owner > 0 && <li data-drafts-without="owner">{t('studio.map.drafts.standing.noOwner', { count: missing.owner, number: formatNumber(missing.owner) })}</li>}
        {missing.days > 0 && <li data-drafts-without="days">{t('studio.map.drafts.standing.noDays', { count: missing.days, number: formatNumber(missing.days) })}</li>}
      </ul>
      <p>{t('studio.map.drafts.standing.about')}</p>
      <OwnerChoice legend={t('studio.map.drafts.standing.who')} value={to} onChange={setTo} problem={wrong.owner} client={client} orgId={orgId} roles={roles} busy={busy} />
      <div className="grid min-w-0 gap-4 sm:grid-cols-2">
        {(['from', 'until'] as const).map((name) => (
          <div key={name} className="flex min-w-0 flex-col gap-1">
            <label htmlFor={`${id}-${name}`} className={LABEL}>{t(`studio.map.change.${name}`)}</label>
            <input id={`${id}-${name}`} type="date" value={days[name]} disabled={busy} aria-invalid={wrong.days !== null || undefined} aria-describedby={[name === 'until' ? `${id}-until-hint` : '', wrong.days ? `${id}-days-problem` : ''].filter(Boolean).join(' ') || undefined} onChange={({ target }) => setDay(name, target.value)} className={`${FIELD} h-9 w-full`} data-drafts-day={name} />
            {name === 'until' && <p id={`${id}-until-hint`} className="text-label-sm text-secondary">{t('studio.map.change.untilHint')}</p>}
          </div>
        ))}
      </div>
      {wrong.days && <p id={`${id}-days-problem`} role="alert" className="text-label-sm text-destructive">{wrong.days}</p>}
    </section>
  )
}
