/**
 * What nobody looks after since somebody left, or gave it to nobody (SGN-9): a line for each person with how many
 * things it is, and **Pass on** for those who may. It shows on the home page of a project (everybody with a role there
 * sees that something has nobody), in the project's Members settings and on the organisation's Members page; where there
 * is nothing it does not show.
 */
import { useId, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { UserRoundX } from 'lucide-react'
import type { HandoverPerson, SpecProjectDetail } from '@nexgile/platform-client'
import { SecondaryButton } from '../../pages/page-parts'
import { useLoaded } from '../../settings/components/use-loaded'
import { formatDate } from '../../settings/format'
import { useFlag } from '../../shell/flags'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { fromOf, HANDOVER_FLAG, whoKey } from './model'
import { PassOnDialog } from './PassOnDialog'

export interface LeftBehind {
  people: readonly HandoverPerson[]
  isLoading?: boolean
  refresh(): void
}

/** Who left something: read again with `refresh`; a failed read shows nothing, as the page is about something else. */
export function useLeftBehind(client: SpecsClient, orgId: string, projectId: string | null, may = true): LeftBehind {
  const on = useFlag(HANDOVER_FLAG, orgId) && may
  const { state, refresh } = useLoaded(`left:${orgId}:${projectId ?? ''}:${on}`, async (): Promise<HandoverPerson[]> => {
    if (!on) return []
    const answer = projectId === null
      ? await client.call('handover.org.people', { params: { orgId } })
      : await client.call('handover.project.people', { params: { orgId, projectId } })
    return answer.items
  })
  return { people: state.status === 'ready' ? state.data : [], isLoading: on && state.status === 'loading', refresh }
}

export function LeftBehindList({ people, mayPassOn, onPassOn }: { people: readonly HandoverPerson[]; mayPassOn: boolean; onPassOn(person: HandoverPerson): void }) {
  const { t, i18n } = useTranslation()
  return (
    <ul role="list" className="flex min-w-0 flex-col divide-y divide-border" data-left-behind-list="">
      {people.map((person) => {
        const name = person.name ?? t(whoKey(person))
        return (
          <li key={fromOf(person)} className="flex min-w-0 flex-wrap items-center justify-between gap-x-4 gap-y-2 py-2 first:pt-0 last:pb-0" data-left-behind={fromOf(person)} data-left-count={person.count}>
            <span className="min-w-0 flex-1 basis-48 text-label-sm wrap-anywhere">
              <span className="block font-medium">{t('specs.handover.left.things', { count: person.count, name })}</span>
              <span className="text-foreground/70">{t('specs.handover.left.since', { date: formatDate(person.since, i18n.language || 'en') ?? '' })}</span>
            </span>
            {mayPassOn && <SecondaryButton onClick={() => onPassOn(person)} aria-label={t('specs.handover.left.passOnOf', { name })}>{t('specs.handover.passOn')}</SecondaryButton>}
          </li>
        )
      })}
    </ul>
  )
}

/** The list inside a page's own frame (`frame`), with its dialog. Nothing while nobody left anything. */
export function LeftBehindBlock({ client, orgId, project, left, mayPassOn, frame, onChanged }: { client: SpecsClient; orgId: string; project: Pick<SpecProjectDetail, 'id' | 'name'> | null; left: LeftBehind; mayPassOn: boolean; frame(content: ReactNode): ReactNode; onChanged?(): void }) {
  const { t } = useTranslation()
  const [passing, setPassing] = useState<HandoverPerson | null>(null)
  if (left.people.length === 0 && !passing) return left.isLoading ? <div data-answer-waits="" /> : null
  return (
    <>
      {left.people.length > 0 && frame(<LeftBehindList people={left.people} mayPassOn={mayPassOn} onPassOn={setPassing} />)}
      {passing && (
        <PassOnDialog
          client={client}
          orgId={orgId}
          project={project}
          from={fromOf(passing)}
          name={passing.name ?? t(whoKey(passing))}
          mode="left"
          onClose={() => setPassing(null)}
          onDone={() => {
            left.refresh()
            onChanged?.()
          }}
        />
      )}
    </>
  )
}

/** The panel of the project's home and its Members settings. */
export function LeftBehindPanel({ className, children }: { className: string; children: ReactNode }) {
  const { t } = useTranslation()
  const id = useId()
  return (
    <section aria-labelledby={id} className={`${className} flex min-w-0 flex-col gap-3 p-4 sm:p-5`} data-left-behind-panel="">
      <div className="flex min-w-0 items-center gap-2">
        <UserRoundX aria-hidden="true" className="size-5 shrink-0 text-accent" />
        <h2 id={id} className="min-w-0 text-label-lg font-semibold">{t('specs.handover.left.title')}</h2>
      </div>
      <p className="text-label-sm text-foreground/70">{t('specs.handover.left.description')}</p>
      {children}
    </section>
  )
}
