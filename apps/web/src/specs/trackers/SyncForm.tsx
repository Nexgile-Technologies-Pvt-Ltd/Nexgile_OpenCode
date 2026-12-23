/**
 * Which side sets each field of the work items that follow the tickets of one Jira project, what its priorities mean, and
 * who its people are (JSY-2). Presentation only: `SyncPage.tsx` reads and saves. A person who may not change it reads the
 * same rows with the choice as words. Names come from Jira: they are shown as text.
 */
import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { TRACKER_FIELD_OWNERS, WORK_ITEM_PRIORITIES, WORK_ITEM_TICKET_FIELDS, type TrackerFieldOwner, type TrackerSync, type WorkItemPriority } from '@nexgile/platform-client'
import { formatNumber } from '../../format'
import { SecondaryButton } from '../../pages/page-parts'
import { SPECS_FIELD } from '../components/SpecsScreen'
import { FIELD_KEYS, PRIORITY_KEYS } from '../items/model'
import { Row, Section } from './parts'
import { nobodyYet, sameNames, type Member, type SyncDraft } from './sync-model'

/** People shown at first, and with each press of the button below them. */
export const PEOPLE_STEP = 25

const OWNER_KEYS: Readonly<Record<TrackerFieldOwner, string>> = { jira: 'specs.trackers.sync.owner.jira', none: 'specs.trackers.sync.owner.none' }
/** What a field needs to know of Jira, under its name. */
const FIELD_HINTS: Partial<Record<(typeof WORK_ITEM_TICKET_FIELDS)[number], string>> = {
  status: 'specs.trackers.sync.hint.status',
  title: 'specs.trackers.sync.hint.title',
  phase: 'specs.trackers.sync.hint.phase',
}

export interface SyncFormProps {
  view: TrackerSync
  draft: SyncDraft
  /** Who can be chosen: members of the project who may edit work items. */
  members: readonly Member[]
  busy: boolean
  locale: string
  onChange(change: Partial<SyncDraft>): void
}

export function SyncForm({ view, draft, members, busy, locale, onChange }: SyncFormProps) {
  const { t } = useTranslation()
  const [shown, setShown] = useState(PEOPLE_STEP)
  const editable = view.canManage && view.enabled && view.tracker.state !== 'disconnected'
  const tickets = (count: number) => t('specs.trackers.tickets', { count, number: formatNumber(count, { locale }) })
  const choice = (label: string, value: string, options: ReadonlyArray<readonly [value: string, label: string]>, pick: (value: string) => void) =>
    editable ? (
      <select value={value} disabled={busy} aria-label={label} onChange={(event) => pick(event.target.value)} className={`${SPECS_FIELD} h-9 @lg:w-72`}>
        {options.map(([option, words]) => <option key={option} value={option}>{words}</option>)}
      </select>
    ) : (
      <span className="wrap-anywhere">{options.find(([option]) => option === value)?.[1]}</span>
    )

  const names = useMemo(() => {
    const byId = new Map(members.map((m) => [m.userId, m.displayName]))
    // somebody who was chosen and is not in the list any more stays readable
    for (const { user } of view.people) if (user && !byId.has(user.userId)) byId.set(user.userId, user.displayName)
    return [...byId].map(([id, name]) => [id, name ?? t('specs.workItems.formerMember')] as const).sort((a, b) => a[1].localeCompare(b[1], locale) || a[0].localeCompare(b[0]))
  }, [locale, members, t, view.people])
  const nobody = nobodyYet(view, draft)
  const same = editable ? sameNames(view, draft, members) : {}
  const sameCount = Object.keys(same).length

  return (
    <>
      <Section name="owners" title={t('specs.trackers.sync.owners')} help={t('specs.trackers.sync.ownersHelp')}>
        <ul className="flex min-w-0 flex-col divide-y divide-border rounded-md border border-border bg-background">
          {WORK_ITEM_TICKET_FIELDS.map((field) => {
            const name = t(FIELD_KEYS[field] as string)
            return (
              <Row key={field} id={field} name={name} facts={[FIELD_HINTS[field] ? t(FIELD_HINTS[field]) : null]}>
                {choice(t('specs.trackers.sync.ownerOf', { field: name }), draft.owners[field], TRACKER_FIELD_OWNERS.map((owner) => [owner, t(OWNER_KEYS[owner])] as const), (owner) => onChange({ owners: { ...draft.owners, [field]: owner as TrackerFieldOwner } }))}
              </Row>
            )
          })}
        </ul>
      </Section>

      {draft.owners.priority === 'jira' && view.priorities.length > 0 && (
        <Section name="priorities" title={t('specs.trackers.sync.priorities')} help={t('specs.trackers.sync.prioritiesHelp')}>
          <ul className="flex min-w-0 flex-col divide-y divide-border rounded-md border border-border bg-background">
            {view.priorities.map(({ name, tickets: count, decided }) => {
              const to = draft.priorities[name] ?? null
              return (
                <Row key={name} id={name} name={name} facts={[tickets(count), to === null ? t('specs.trackers.sync.priorityUnknown') : decided ? null : t('specs.trackers.sync.suggested')]}>
                  {choice(t('specs.trackers.mapping.meansOf', { name }), to ?? '', [...(to === null ? [['', t('specs.trackers.sync.choose')] as const] : []), ...WORK_ITEM_PRIORITIES.map((p) => [p, t(PRIORITY_KEYS[p])] as const)], (picked) => onChange({ priorities: { ...draft.priorities, [name]: (picked || null) as WorkItemPriority | null } }))}
                </Row>
              )
            })}
          </ul>
        </Section>
      )}

      {draft.owners.assignee === 'jira' && (
        <Section name="people" title={t('specs.trackers.sync.people')} help={t('specs.trackers.sync.peopleHelp')}>
          {view.people.length === 0 ? <p className="text-label-sm" data-sync-people-none="">{t('specs.trackers.sync.peopleNone')}</p> : (
            <>
              {nobody.accounts > 0 && <p className="text-label-sm" data-sync-nobody={nobody.accounts}>{t('specs.trackers.sync.nobody', { count: nobody.accounts, number: formatNumber(nobody.accounts, { locale }), tickets: tickets(nobody.tickets) })}</p>}
              {sameCount > 0 && <SecondaryButton className="min-h-9 w-fit" disabled={busy} onClick={() => onChange({ people: { ...draft.people, ...same } })} data-sync-same-names={sameCount}>{t('specs.trackers.sync.sameNames', { count: sameCount, number: formatNumber(sameCount, { locale }) })}</SecondaryButton>}
              <ul className="flex min-w-0 flex-col divide-y divide-border rounded-md border border-border bg-background" data-sync-people={view.people.length}>
                {view.people.slice(0, shown).map((account) => (
                  <Row key={account.accountId} id={account.accountId} name={account.name} facts={[tickets(account.tickets)]}>
                    {choice(t('specs.trackers.sync.personOf', { name: account.name }), draft.people[account.accountId] ?? '', [['', t('specs.trackers.sync.nobodyYet')], ...names], (picked) => onChange({ people: { ...draft.people, [account.accountId]: picked || null } }))}
                  </Row>
                ))}
              </ul>
              {view.people.length > shown && <SecondaryButton className="min-h-9 w-fit" onClick={() => setShown((n) => n + PEOPLE_STEP)} data-sync-people-more="">{t('specs.trackers.sync.morePeople', { number: formatNumber(view.people.length - shown, { locale }), count: view.people.length - shown })}</SecondaryButton>}
            </>
          )}
        </Section>
      )}
    </>
  )
}
