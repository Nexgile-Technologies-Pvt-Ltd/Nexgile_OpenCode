/**
 * What a person chooses for the work items and tickets of one project (JSY-2): which side decides about each field
 * (`SyncOwners`), and (`SyncForm`) what its priorities mean, who its people are, which status a ticket gets, and which new
 * tickets become work items. Presentation only: `SyncPage.tsx` reads and saves. A person who may not change it reads the
 * same rows with the choice as words. Names come from the tracker: they are shown as text.
 */
import { useId, useMemo } from 'react'
import { trackerOwnersOf, WORK_ITEM_PRIORITIES, WORK_ITEM_STATUSES, WORK_ITEM_TICKET_FIELDS, type TrackerFieldOwner, type TrackerSync, type WorkItemPriority, type WorkItemTicketField } from '@nexgile/platform-client'
import { useMoreLines } from '@nexgile/ui/page-search'
import { formatList, formatNumber } from '../../format'
import { SecondaryButton } from '../../pages/page-parts'
import { SPECS_FIELD } from '../components/SpecsScreen'
import { FIELD_KEYS, PRIORITY_KEYS, STATUS_KEYS } from '../items/model'
import { Choice, Row, Section } from './parts'
import { isUsual, labelsProblem, nobodyYet, sameNames, sharedNames, USUAL_OWNERS, type Member, type SyncDraft } from './sync-model'
import { useTrackerWords } from './words'
import { compareNames } from '../by-name'

/** People shown at first, and with each press of the button below them. */
export const PEOPLE_STEP = 25

/** What is built first, then how far it is. */
const FIELDS = ['title', 'purpose', 'status', 'assignee', 'priority', 'dueDate', 'labels', 'phase'] as const satisfies readonly WorkItemTicketField[]
/** The sides in the order they stand in. */
const SIDES: readonly TrackerFieldOwner[] = ['nexgile', 'jira', 'none']
const OWNER_KEYS: Readonly<Record<TrackerFieldOwner, string>> = { jira: 'specs.trackers.sync.owner.jira', nexgile: 'specs.trackers.sync.owner.nexgile', none: 'specs.trackers.sync.owner.none' }
/** What a field needs to know of the tracker, under its name. */
const FIELD_HINTS: Partial<Record<(typeof WORK_ITEM_TICKET_FIELDS)[number], string>> = {
  status: 'specs.trackers.sync.hint.status',
  title: 'specs.trackers.sync.hint.title',
  purpose: 'specs.trackers.sync.hint.purpose',
  phase: 'specs.trackers.sync.hint.phase',
}
/** What a field needs to know where it is set here. */
const SENT_HINTS: typeof FIELD_HINTS = {
  title: 'specs.trackers.sync.hint.titleSent',
  purpose: 'specs.trackers.sync.hint.purpose',
  priority: 'specs.trackers.sync.hint.prioritySent',
}
/** What becomes of a label differs in each tracker. Linear alone has a priority for none, which is sent as every other. */
const LABELS_SENT: Readonly<Record<TrackerSync['tracker']['kind'], string>> = {
  jira_cloud: 'specs.trackers.sync.hint.labelsSent',
  jira_datacenter: 'specs.trackers.sync.hint.labelsSent',
  azure_devops: 'specs.trackers.sync.hint.labelsSentAzure',
  github_issues: 'specs.trackers.sync.hint.labelsSentGithub',
  gitlab_issues: 'specs.trackers.sync.hint.labelsSentGitlab',
  linear: 'specs.trackers.sync.hint.labelsSentLinear',
}

export interface SyncFormProps {
  view: TrackerSync
  draft: SyncDraft
  /** Who can be chosen: whoever may edit work items of the project, the organisation's Owners and Admins included. */
  members: readonly Member[]
  busy: boolean
  locale: string
  onChange(change: Partial<SyncDraft>): void
}

const isEditable = (view: TrackerSync): boolean => view.canManage && view.enabled && view.tracker.state !== 'disconnected'

/** Who decides: one side for each field, so that the two never overwrite each other. */
export function SyncOwners({ view, draft, busy, onChange }: Pick<SyncFormProps, 'view' | 'draft' | 'busy' | 'onChange'>) {
  const { t } = useTrackerWords(view.tracker.kind)
  const { kind } = view.tracker
  const sentHints = { ...SENT_HINTS, labels: LABELS_SENT[kind], ...(kind === 'linear' ? { priority: undefined } : {}) }
  const editable = isEditable(view)
  return (
    <Section name="owners" title={t('specs.trackers.sync.owners')} help={t('specs.trackers.sync.ownersHelp')}>
      {editable && !view.on && !isUsual(draft.owners) && (
        <div className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-2 text-label-sm" data-sync-usual="">
          <p className="min-w-0 flex-1 basis-60">{t('specs.trackers.sync.usual')}</p>
          <SecondaryButton className="min-h-9" disabled={busy} onClick={() => onChange({ owners: USUAL_OWNERS })} data-sync-usual-use="">{t('specs.trackers.sync.useUsual')}</SecondaryButton>
        </div>
      )}
      <ul className="flex min-w-0 flex-col divide-y divide-border rounded-md border border-border bg-background">
        {FIELDS.map((field) => {
          const name = t(FIELD_KEYS[field] as string)
          const owner = draft.owners[field]
          const hint = (owner === 'nexgile' ? sentHints : FIELD_HINTS)[field]
          return (
            <Row key={field} id={field} name={name} facts={[hint ? t(hint) : null]}>
              {editable
                ? <Choice label={t('specs.trackers.sync.ownerOf', { field: name })} value={owner} options={SIDES.filter((side) => trackerOwnersOf(field).includes(side)).map((side) => [side, t(OWNER_KEYS[side])] as const)} disabled={busy} onChange={(side) => onChange({ owners: { ...draft.owners, [field]: side } })} />
                : <span className="wrap-anywhere">{t(OWNER_KEYS[owner])}</span>}
            </Row>
          )
        })}
      </ul>
    </Section>
  )
}

export function SyncForm({ view, draft, members, busy, locale, onChange }: SyncFormProps) {
  const { t } = useTrackerWords(view.tracker.kind)
  const [shown, setShown] = useMoreLines(PEOPLE_STEP)
  const editable = isEditable(view)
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
    return [...byId].map(([id, name]) => [id, name ?? t('specs.workItems.formerMember')] as const).sort((a, b) => compareNames(a[1], b[1]) || a[0].localeCompare(b[0]))
  }, [members, t, view.people])
  const nobody = nobodyYet(view, draft)
  const same = editable ? sameNames(view, draft, members) : {}
  const sameCount = Object.keys(same).length
  const shared = sharedNames(view)

  return (
    <>
      {draft.owners.status === 'nexgile' && (
        <Section name="statuses" title={t('specs.trackers.sync.statuses')} help={t('specs.trackers.sync.statusesHelp')}>
          <ul className="flex min-w-0 flex-col divide-y divide-border rounded-md border border-border bg-background">
            {WORK_ITEM_STATUSES.map((status) => {
              const name = t(STATUS_KEYS[status])
              const proposed = view.sending.statuses.find((s) => s.from === status)
              const own = proposed && !proposed.decided && proposed.to ? t('specs.trackers.sync.statusProposed', { name: proposed.to.name }) : t('specs.trackers.sync.statusByNexgile')
              return (
                <Row key={status} id={status} name={name} facts={[proposed && proposed.to === null && draft.statuses[status] === null ? t('specs.trackers.sync.statusNone') : null]}>
                  {choice(t('specs.trackers.sync.statusOf', { name }), draft.statuses[status] ?? '', [['', own] as const, ...view.statuses.map((s) => [s.id, s.name] as const)], (picked) => onChange({ statuses: { ...draft.statuses, [status]: picked || null } }))}
                </Row>
              )
            })}
          </ul>
        </Section>
      )}

      {draft.owners.priority !== 'none' && view.priorities.length > 0 && (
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

      {draft.owners.assignee !== 'none' && (
        <Section name="people" title={t('specs.trackers.sync.people')} help={t('specs.trackers.sync.peopleHelp')}>
          {view.people.length === 0 ? <p className="text-label-sm" data-sync-people-none="">{t('specs.trackers.sync.peopleNone')}</p> : (
            <>
              {nobody.accounts > 0 && <p className="text-label-sm" data-sync-nobody={nobody.accounts}>{t('specs.trackers.sync.nobody', { count: nobody.accounts, number: formatNumber(nobody.accounts, { locale }), tickets: tickets(nobody.tickets) })}</p>}
              {sameCount > 0 && <SecondaryButton className="min-h-9 w-fit" disabled={busy} onClick={() => onChange({ people: { ...draft.people, ...same } })} data-sync-same-names={sameCount}>{t('specs.trackers.sync.sameNames', { count: sameCount, number: formatNumber(sameCount, { locale }) })}</SecondaryButton>}
              <ul className="flex min-w-0 flex-col divide-y divide-border rounded-md border border-border bg-background" data-sync-people={view.people.length}>
                {view.people.slice(0, shown).map((account) => (
                  <Row key={account.accountId} id={account.accountId} name={account.name} facts={[shared(account.name) && account.ticket ? t('specs.trackers.sync.ticketsSuchAs', { tickets: tickets(account.tickets), key: account.ticket }) : tickets(account.tickets)]}>
                    {choice(t('specs.trackers.sync.personOf', { name: account.name }), draft.people[account.accountId] ?? '', [['', t('specs.trackers.sync.nobodyYet')], ...names], (picked) => onChange({ people: { ...draft.people, [account.accountId]: picked || null } }))}
                  </Row>
                ))}
              </ul>
              {view.people.length > shown && <SecondaryButton className="min-h-9 w-fit" onClick={() => setShown((n) => n + PEOPLE_STEP)} data-sync-people-more="">{t('specs.trackers.sync.morePeople', { number: formatNumber(view.people.length - shown, { locale }), count: view.people.length - shown })}</SecondaryButton>}
            </>
          )}
        </Section>
      )}

      <NewTickets view={view} rule={draft.newTickets} editable={editable} busy={busy} locale={locale} onChange={(newTickets) => onChange({ newTickets })} />
    </>
  )
}

/** The rule by which tickets that are made in the tracker become work items. */
function NewTickets({ view, rule, editable, busy, locale, onChange }: { view: TrackerSync; rule: SyncDraft['newTickets']; editable: boolean; busy: boolean; locale: string; onChange(rule: SyncDraft['newTickets']): void }) {
  const { t } = useTrackerWords(view.tracker.kind)
  const id = useId()
  const types = view.types.filter((type) => type.level === 'item' || rule.types.includes(type.id))
  const problem = labelsProblem(rule.labels)
  if (!editable) {
    const named = rule.types.map((x) => types.find((type) => type.id === x)?.name ?? x)
    return (
      <Section name="new" title={t('specs.trackers.sync.new.title')} help={t('specs.trackers.sync.new.help')}>
        <p className="text-label-sm" data-sync-new={rule.on ? 'yes' : 'no'}>{t(rule.on ? 'specs.trackers.sync.new.isOn' : 'specs.trackers.sync.new.isOff')}</p>
        {rule.on && named.length > 0 && <p className="text-label-sm wrap-anywhere">{t('specs.trackers.sync.new.onlyTypes', { types: formatList(named, { locale }) })}</p>}
        {rule.on && rule.labels.trim() !== '' && <p className="text-label-sm wrap-anywhere">{t('specs.trackers.sync.new.onlyLabels', { labels: rule.labels })}</p>}
      </Section>
    )
  }
  const box = (label: string, checked: boolean, change: (checked: boolean) => void, data: Record<string, string>) => (
    <label className="flex min-h-6 min-w-0 items-start gap-2 text-label-sm">
      <input type="checkbox" checked={checked} disabled={busy} onChange={(event) => change(event.target.checked)} className="mt-1 size-4 shrink-0" {...data} />
      <span className="min-w-0 wrap-anywhere">{label}</span>
    </label>
  )
  return (
    <Section name="new" title={t('specs.trackers.sync.new.title')} help={t('specs.trackers.sync.new.help')}>
      {box(t('specs.trackers.sync.new.on'), rule.on, (on) => onChange({ ...rule, on }), { 'data-sync-new': '' })}
      {rule.on && (
        <div className="flex min-w-0 flex-col gap-4 ps-6">
          <fieldset className="flex min-w-0 flex-col gap-1.5">
            <legend className="pb-1 text-label-sm font-medium">{t('specs.trackers.sync.new.types')}</legend>
            {types.map((type) => <div key={type.id}>{box(type.name, rule.types.includes(type.id), (on) => onChange({ ...rule, types: on ? [...rule.types, type.id] : rule.types.filter((x) => x !== type.id) }), { 'data-sync-new-type': type.name })}</div>)}
            {types.length === 0 && <p className="text-label-sm">{t('specs.trackers.sync.new.noTypes')}</p>}
          </fieldset>
          <div className="flex min-w-0 flex-col gap-1">
            <label htmlFor={`${id}-labels`} className="text-label-sm font-medium">{t('specs.trackers.sync.new.labels')}</label>
            <input id={`${id}-labels`} value={rule.labels} disabled={busy} aria-invalid={problem !== null} aria-describedby={`${id}-labels-hint`} onChange={(event) => onChange({ ...rule, labels: event.target.value })} className={`${SPECS_FIELD} h-9 w-full @lg:w-96`} data-sync-new-labels="" />
            <p id={`${id}-labels-hint`} className={`text-caption ${problem ? 'text-destructive' : 'text-foreground/70'}`}>{problem ? t(problem.key, problem.values) : t('specs.trackers.sync.new.labelsHint')}</p>
          </div>
        </div>
      )}
    </Section>
  )
}
