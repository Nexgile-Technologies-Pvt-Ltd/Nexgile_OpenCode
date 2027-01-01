/**
 * **Starts from a ticket** on the organisation's page Automations (DOR-7, docs/cloud/agents-in-tickets.md): for each project of a tracker that
 * Specs follows, whether a label, the assignee or a mention lets the agent begin, and who may do that; and what the agent writes into a ticket.
 *
 * Every member reads the lines of the projects that they see. Owners and Admins of the organisation change them: a switch is saved when it is
 * pressed, who may start and the repository in a dialog. The label is the automation "Build it" of the project (`specs.automations.switchLine`).
 */
import { useCallback, useId, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { MessageSquareText, Ticket } from 'lucide-react'
import { AUTOMATION_LABEL_STARTER_ROLES, AUTOMATION_LIMITS, createIdempotencyKey, type TicketStartsList, type TicketStartsProject, type TicketWritingSettings } from '@nexgile/platform-client'
import { formatList } from '../../format'
import { guidePath } from '../../guides/guides'
import { Notice, PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { LoadFailed } from '../../settings/components/LoadFailed'
import { ProblemNotice } from '../../settings/components/ProblemNotice'
import { SettingsCard } from '../../settings/components/SettingsCard'
import { SettingsDialog } from '../../settings/components/SettingsDialog'
import { ListEmpty, ListSearch } from '../../settings/components/SettingsList'
import { SettingsLoading } from '../../settings/components/SettingsLoading'
import { SettingsSwitch } from '../../settings/components/SettingsSwitch'
import { SettingsTable, type SettingsColumn as Column } from '../../settings/components/SettingsTable'
import { useLoaded } from '../../settings/components/use-loaded'
import { usePagedList, useSaidBeside } from '../../settings/components/use-paged-list'
import { useSettled } from '../../settings/components/use-settled'
import { KIND_KEYS } from '../../settings/pages/connection-model'
import type { SettingsProblem } from '../../settings/settings-errors'
import { ShellLink } from '../../shell/ShellLink'
import { ROLE_KEYS } from '../components/parts'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { automationsPath } from '../paths'
import { syncPath } from '../trackers/sync-model'
import { canSwitch, changeOf, draftOf, labelProblem, namesNobody, startersText, stateOf, SWITCH_KEYS, ticketStartsProblem, whoMayStart, WRITES, type TicketStartsDraft, type TicketSwitch } from './ticket-starts-model'

const SEARCH_MS = 300
const PAGE = 50
const LINK = 'font-medium text-accent underline-offset-2 hover:underline'
const FIELD = 'h-9 w-full min-w-0 rounded-md border border-border bg-background px-3 text-label-sm max-sm:h-11'

// Below 1280 px a row is a small form of its own: the switches keep their words, which the head says otherwise
const LAYOUT = [
  '[&_thead]:bg-sunken [&_tbody_tr:hover]:bg-fill-hover [&_td]:align-top xl:[&_td]:py-3',
  'max-xl:[&_thead]:sr-only max-xl:[&_tbody_tr]:grid max-xl:[&_tbody_tr]:grid-cols-[minmax(0,1fr)_auto] max-xl:[&_tbody_tr]:gap-x-3 max-xl:[&_tbody_tr]:p-3',
  'max-xl:[&_td]:col-span-full max-xl:[&_td]:px-0 max-xl:[&_td]:py-1 max-xl:[&_td:first-child]:col-span-1 max-xl:[&_td:last-child]:col-start-2 max-xl:[&_td:last-child]:row-start-1',
].join(' ')

type Pressed = { row: TicketStartsProject; what: TicketSwitch; on: boolean }

export function TicketStarts({ orgId, orgSlug, client }: { orgId: string; orgSlug: string; client: SpecsClient }) {
  const { t, i18n } = useTranslation()
  const locale = i18n.language || 'en'
  const [text, setText] = useState('')
  const search = useSettled(text.trim(), SEARCH_MS)
  const [snapshot, list] = usePagedList<TicketStartsProject, TicketStartsList>(`ticket-starts:${orgId}:${search}`, (cursor) =>
    client.call('ticketStarts.list', { params: { orgId }, query: { limit: PAGE, ...(search && { q: search }), ...(cursor && { cursor }) } }), { keyOf: (row) => row.trackerId })
  const said = useSaidBeside(snapshot)
  const mayChange = said?.mayChange ?? false
  const [busy, setBusy] = useState<string | null>(null)
  const isBusy = useRef(false)
  const [problem, setProblem] = useState<(SettingsProblem & { of: string }) | null>(null)
  const [told, setTold] = useState('')
  const [changing, setChanging] = useState<TicketStartsProject | null>(null)

  const press = useCallback(async ({ row, what, on }: Pressed) => {
    if (isBusy.current) return
    isBusy.current = true
    setBusy(`${row.trackerId}:${what}`)
    setProblem(null)
    setTold('')
    try {
      if (what === 'label') {
        await client.call('specs.automations.switchLine', { params: { orgId, projectId: row.project.id, lineId: 'build' }, body: { on } }, { idempotencyKey: createIdempotencyKey() })
        // the automation is of the whole project of Specs, which can follow several of a tracker
        await list.refresh()
      } else {
        const { item } = await client.call('ticketStarts.update', { params: { orgId, trackerId: row.trackerId }, body: { [what]: on, version: row.version } })
        list.update((rows) => rows.map((r) => (r.trackerId === item.trackerId ? item : r)))
      }
      setTold(t(on ? 'specs.automations.tickets.said.on' : 'specs.automations.tickets.said.off', { what: t(SWITCH_KEYS[what].column), name: row.name }))
    } catch (error) {
      const found = what === 'label' ? labelProblem(error) : ticketStartsProblem(error)
      setProblem({ ...found, of: row.name })
      if ('stale' in found || what === 'label') await list.refresh()
    } finally {
      isBusy.current = false
      setBusy(null)
    }
  }, [client, list, orgId, t])

  const columns = useMemo<Column<TicketStartsProject>[]>(() => {
    const words = (items: string[]) => formatList(items, { locale })
    const switchCell = (row: TicketStartsProject, what: TicketSwitch, on: boolean, beside?: string) => (
      <label className="flex min-h-6 w-fit min-w-0 cursor-pointer items-center gap-2 max-xl:min-h-9">
        <SettingsSwitch
          checked={on}
          disabled={!canSwitch(row, what, mayChange)}
          aria-busy={busy === `${row.trackerId}:${what}` || undefined}
          aria-label={t(SWITCH_KEYS[what].name, { name: row.name })}
          onChange={(event) => void press({ row, what, on: event.target.checked })}
          data-ticket-switch={what}
        />
        <span className="xl:hidden">{t(SWITCH_KEYS[what].column)}</span>
        {beside && <span className="min-w-0 font-mono text-caption text-secondary wrap-anywhere">{beside}</span>}
      </label>
    )
    return [
      { key: 'system', header: t('specs.automations.tickets.column.system'), className: 'font-medium', cell: (row) => t(KIND_KEYS[row.kind]) },
      {
        key: 'project',
        header: t('specs.automations.tickets.column.project'),
        className: 'min-w-0 xl:min-w-48 xl:max-w-72',
        cell: (row) => {
          const state = stateOf(row)
          return (
            <div className="flex min-w-0 flex-col gap-0.5">
              <span className="wrap-anywhere"><bdi>{row.name}</bdi>{row.key !== row.name && <span className="text-secondary"> · {row.key}</span>}</span>
              <bdi className="text-secondary wrap-anywhere">{t('specs.automations.tickets.inProject', { name: row.project.name })}</bdi>
              {state && (
                <span className={state.tone === 'bad' ? 'text-destructive' : 'text-secondary'} data-ticket-state={row.missing ?? row.problem ?? ''}>
                  {t(state.key, state.values)}
                  {state.setUp && <> <ShellLink href={syncPath(orgSlug, row.project.key, row.trackerId)} className={LINK} aria-label={t('specs.automations.tickets.setUpOf', { name: row.name })}>{t('specs.automations.tickets.setUp')}</ShellLink></>}
                </span>
              )}
            </div>
          )
        },
      },
      { key: 'label', header: t(SWITCH_KEYS.label.column), cell: (row) => switchCell(row, 'label', row.label.on, row.label.name) },
      { key: 'assigned', header: t(SWITCH_KEYS.assigned.column), cell: (row) => switchCell(row, 'assigned', row.assigned) },
      { key: 'mentioned', header: t(SWITCH_KEYS.mentioned.column), cell: (row) => switchCell(row, 'mentioned', row.mentioned) },
      {
        key: 'who',
        header: t('specs.automations.tickets.column.who'),
        className: 'wrap-anywhere',
        cell: (row) => {
          const { who, label } = whoMayStart(row)
          return (
            <div className="flex min-w-0 flex-col gap-0.5" data-ticket-who="">
              <span><span className="text-secondary xl:hidden">{t('specs.automations.tickets.column.who')}: </span>{who ? startersText(who, t, words) : t('specs.automations.tickets.who.nobody')}</span>
              {label && <span className="text-secondary">{t('specs.automations.tickets.who.withLabel', { who: startersText(label, t, words) })}</span>}
            </div>
          )
        },
      },
      ...(mayChange ? [{
        key: 'change',
        header: <span className="sr-only">{t('specs.automations.tickets.change')}</span>,
        className: 'text-end',
        cell: (row: TicketStartsProject) => <SecondaryButton aria-label={t('specs.automations.tickets.changeOf', { name: row.name })} onClick={() => setChanging(row)} data-ticket-change={row.key}>{t('specs.automations.tickets.change')}</SecondaryButton>,
      }] : []),
    ]
  }, [busy, locale, mayChange, orgSlug, press, t])

  const isEmpty = snapshot.status === 'ready' && snapshot.items.length === 0
  return (
    <>
      <SettingsCard
        id="settings-ticket-starts"
        icon={Ticket}
        title={t('specs.automations.tickets.title')}
        subtitle={<p>{t('specs.automations.tickets.hint')} <a href={guidePath('ticket-agents')} target="_blank" rel="noreferrer noopener" className={LINK} data-ticket-guide="">{t('specs.automations.tickets.guide')}</a></p>}
        toolbar={isEmpty && text === '' ? undefined : <ListSearch label={t('specs.automations.tickets.search')} value={text} onChange={setText} />}
      >
        {problem && !problem.silent && (
          <div data-ticket-problem="">
            <Notice>{t('specs.automations.tickets.refused', { name: problem.of })} {t(problem.key, problem.values)}</Notice>
          </div>
        )}
        <span role="status" className="sr-only" data-ticket-said="">{told}</span>
        <SettingsTable
          name="ticket-starts"
          className={LAYOUT}
          caption={t('specs.automations.tickets.title')}
          columns={columns}
          snapshot={snapshot}
          rowKey={(row: TicketStartsProject) => row.trackerId}
          rowLabel={(row) => `${t(KIND_KEYS[row.kind])}, ${row.name}`}
          emptyText={search ? t('web.settings.table.noMatch') : <ListEmpty icon={Ticket} title={t('specs.automations.tickets.empty')}>{t('specs.automations.tickets.emptyHint')}</ListEmpty>}
          onLoadMore={() => void list.loadMore()}
          onRetry={() => void (snapshot.status === 'error' ? list.load() : list.loadMore())}
        />
        {said && !mayChange && !isEmpty && <p className="text-label-sm text-secondary" data-ticket-readonly="">{t('specs.automations.tickets.adminsOnly')}</p>}
      </SettingsCard>
      {said && <WritesCard key={said.writes.version} orgId={orgId} client={client} saved={said.writes} mayChange={mayChange} onSaved={(writes) => list.change((page) => ({ ...page, writes }))} onStale={() => void list.refresh()} />}
      {changing && (
        <ChangeDialog
          orgId={orgId}
          orgSlug={orgSlug}
          client={client}
          row={changing}
          onClose={() => setChanging(null)}
          onSaved={(item) => {
            setChanging(null)
            setProblem(null)
            list.update((rows) => rows.map((r) => (r.trackerId === item.trackerId ? item : r)))
            setTold(t('specs.automations.tickets.said.saved', { name: item.name }))
          }}
        />
      )}
    </>
  )
}

// ── what the agent writes ────────────────────────────────────────────────────

function WritesCard({ orgId, client, saved, mayChange, onSaved, onStale }: { orgId: string; client: SpecsClient; saved: TicketWritingSettings; mayChange: boolean; onSaved(writes: TicketWritingSettings): void; onStale(): void }) {
  const { t } = useTranslation()
  const [busy, setBusy] = useState<string | null>(null)
  const [problem, setProblem] = useState<SettingsProblem | null>(null)
  const press = async (what: (typeof WRITES)[number]['what'], on: boolean) => {
    if (busy) return
    setBusy(what)
    setProblem(null)
    try {
      const { writes } = await client.call('ticketStarts.updateWriting', { params: { orgId }, body: { [what]: on, version: saved.version } })
      onSaved(writes)
    } catch (error) {
      const found = ticketStartsProblem(error)
      setProblem(found)
      setBusy(null)
      if (found.stale) onStale()
    }
  }
  return (
    <SettingsCard id="settings-ticket-writes" icon={MessageSquareText} title={t('specs.automations.tickets.writes.title')}>
      <div className="flex flex-col gap-2" data-ticket-writes={saved.version}>
        {WRITES.map(({ what, key }) => (
          <label key={what} className="flex min-h-9 w-fit cursor-pointer items-center gap-3 text-label-sm max-sm:min-h-11">
            <SettingsSwitch checked={saved[what]} disabled={!mayChange} aria-busy={busy === what || undefined} onChange={(event) => void press(what, event.target.checked)} data-ticket-writes-switch={what} />
            <span>{t(key)}</span>
          </label>
        ))}
      </div>
      <ProblemNotice problem={problem} />
      <p className="text-label-sm text-secondary">{t('specs.automations.tickets.writes.most')}</p>
    </SettingsCard>
  )
}

// ── who may start, and where the work is done ───────────────────────────────

function ChangeDialog({ orgId, orgSlug, client, row, onClose, onSaved }: { orgId: string; orgSlug: string; client: SpecsClient; row: TicketStartsProject; onClose(): void; onSaved(item: TicketStartsProject): void }) {
  const { t } = useTranslation()
  const id = useId()
  const { state, reload } = useLoaded(`ticket-starts:${row.trackerId}`, () => client.call('ticketStarts.read', { params: { orgId, trackerId: row.trackerId } }))
  const [draft, setDraft] = useState<TicketStartsDraft | null>(null)
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<SettingsProblem | null>(null)
  const add = useRef<HTMLSelectElement>(null)
  const details = state.status === 'ready' ? state.data : null
  const now = draft ?? (details ? draftOf(details.item) : null)
  const change = (patch: Partial<TicketStartsDraft>) => {
    if (!now) return
    setProblem(null)
    setDraft({ ...now, ...patch })
  }
  const body = details && now ? changeOf(details.item, now) : null
  const isNobody = now !== null && namesNobody(now)
  const save = async () => {
    if (busy || !body || isNobody) return
    setBusy(true)
    setProblem(null)
    try {
      onSaved((await client.call('ticketStarts.update', { params: { orgId, trackerId: row.trackerId }, body })).item)
    } catch (error) {
      const found = ticketStartsProblem(error)
      setProblem(found)
      setBusy(false)
      // what somebody else saved is shown, and nothing of it is overwritten
      if (found.stale) {
        setDraft(null)
        reload()
      }
    }
  }
  const nameOf = (userId: string) => {
    const known = details && [...details.people, ...details.item.startedBy.people].find((p) => p.userId === userId)
    return known?.displayName ?? t('specs.automations.person.deleted')
  }
  return (
    <SettingsDialog
      name="ticket-starts"
      wide
      scrollBody
      title={t('specs.automations.tickets.dialog.title', { name: row.name })}
      description={<p>{t('specs.automations.tickets.dialog.text')}</p>}
      busy={busy}
      onClose={onClose}
      onSubmit={() => void save()}
      actions={
        <>
          <SecondaryButton disabled={busy} onClick={onClose}>{t('common.cancel')}</SecondaryButton>
          <PrimaryButton type="submit" disabled={busy || !body || isNobody} data-ticket-save="">{t(busy ? 'specs.automations.tickets.dialog.saving' : 'specs.automations.tickets.dialog.save')}</PrimaryButton>
        </>
      }
    >
      {state.status === 'loading' && <SettingsLoading />}
      {state.status === 'error' && <LoadFailed error={state.error} onRetry={reload} />}
      {details && now && (
        <div className="flex min-w-0 flex-col gap-4">
          {details.item.missing === 'not_supported' && <Notice tone="info">{t('specs.automations.tickets.missing.notSupported')}</Notice>}
          <fieldset className="flex min-w-0 flex-col gap-1.5" aria-describedby={isNobody ? `${id}-nobody` : undefined} data-ticket-roles="">
            <legend className="pb-1.5 text-label-sm font-medium">{t('specs.automations.tickets.column.who')}</legend>
            {AUTOMATION_LABEL_STARTER_ROLES.map((role) => (
              <label key={role} className="flex min-h-6 w-fit items-center gap-2 text-label-sm max-sm:min-h-9">
                <input type="checkbox" className="size-4 shrink-0" checked={now.roles.includes(role)} disabled={busy} onChange={(event) => change({ roles: event.target.checked ? [...now.roles, role] : now.roles.filter((r) => r !== role) })} data-ticket-role={role} />
                {t(ROLE_KEYS[role])}
              </label>
            ))}
            {now.people.length > 0 && (
              <ul className="flex flex-col gap-1" aria-label={t('specs.automations.tickets.dialog.people')} data-ticket-people="">
                {now.people.map((userId) => (
                  <li key={userId} className="flex min-w-0 flex-wrap items-center gap-2 text-label-sm">
                    <span className="min-w-0 wrap-anywhere">{nameOf(userId)}</span>
                    <SecondaryButton
                      disabled={busy}
                      aria-label={t('specs.automations.tickets.dialog.removePerson', { name: nameOf(userId) })}
                      onClick={() => {
                        change({ people: now.people.filter((x) => x !== userId) })
                        // the button goes with its person
                        add.current?.focus()
                      }}
                    >
                      {t('specs.automations.editor.remove')}
                    </SecondaryButton>
                  </li>
                ))}
              </ul>
            )}
            <label htmlFor={`${id}-add`} className="pt-1 text-label-sm">{t('specs.automations.tickets.dialog.addPerson')}</label>
            <select ref={add} id={`${id}-add`} value="" disabled={busy || now.people.length >= AUTOMATION_LIMITS.labelStarters} onChange={(event) => event.target.value && change({ people: [...now.people, event.target.value] })} className={FIELD} data-ticket-add-person="">
              <option value="">{t('specs.automations.editor.choose')}</option>
              {details.people.filter((p) => !now.people.includes(p.userId)).map((p) => <option key={p.userId} value={p.userId}>{p.displayName ?? t('specs.automations.person.deleted')}</option>)}
            </select>
            {isNobody && <p id={`${id}-nobody`} role="alert" className="text-label-sm text-destructive">{t('specs.automations.tickets.dialog.nobody')}</p>}
          </fieldset>
          <p className="text-label-sm text-secondary">
            {t('specs.automations.tickets.dialog.labelToo')} <ShellLink href={automationsPath(orgSlug, details.item.project.key)} className={LINK}>{t('specs.automations.tickets.dialog.labelLink', { name: details.item.project.name })}</ShellLink>
          </p>
          <div className="flex min-w-0 flex-col gap-1.5">
            <label htmlFor={`${id}-repository`} className="text-label-sm font-medium">{t('specs.automations.tickets.dialog.repository')}</label>
            <select id={`${id}-repository`} value={now.repositoryId ?? ''} disabled={busy} onChange={(event) => change({ repositoryId: event.target.value || null })} className={FIELD} aria-describedby={`${id}-repository-hint`} data-ticket-repository="">
              <option value="">{t('specs.automations.tickets.dialog.usual')}</option>
              {details.repositories.map((r) => <option key={r.id} value={r.id}>{r.fullName}</option>)}
            </select>
            <p id={`${id}-repository-hint`} className="text-label-sm text-secondary">{t(details.repositories.length === 0 ? 'specs.automations.tickets.dialog.noRepository' : 'specs.automations.tickets.dialog.repositoryHint')}</p>
          </div>
          {details.item.account && <p className="text-label-sm text-secondary wrap-anywhere">{t('specs.automations.tickets.dialog.account', { account: details.item.account })}</p>}
          <ProblemNotice problem={problem} />
        </div>
      )}
    </SettingsDialog>
  )
}
