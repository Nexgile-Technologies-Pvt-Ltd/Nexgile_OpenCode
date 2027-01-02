/** Workstreams that live in a channel (AUT-8, docs/cloud/workstreams-in-chat.md): which one lives where, when its summary comes, and what holds it. */
import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Plus, Waypoints } from 'lucide-react'
import { isFocusLost } from '@nexgile/ui/focus-soon'
import type { ChatHome, ChatHomeList, ChatProgram, ChatRoom, ChatWorkstreams, Workspace } from '@nexgile/platform-client'
import { formatDate, formatNumber, formatRelative, timeZones, zoneName } from '../../format'
import { PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { ConfirmDialog } from '../../settings/components/ConfirmDialog'
import { Choice } from '../../settings/components/form-fields'
import { LoadFailed } from '../../settings/components/LoadFailed'
import { ProblemNotice } from '../../settings/components/ProblemNotice'
import { SettingsCard } from '../../settings/components/SettingsCard'
import { SettingsDialog } from '../../settings/components/SettingsDialog'
import { ListEmpty, ListSearch } from '../../settings/components/SettingsList'
import { SettingsLoading } from '../../settings/components/SettingsLoading'
import { useLoaded } from '../../settings/components/use-loaded'
import { usePeriodicRefresh } from '../../settings/components/use-periodic-refresh'
import { useSettled } from '../../settings/components/use-settled'
import { shortName } from '../../shell/display'
import { platform } from '../../shell/platform'
import { mayInWorkspace } from '../agents/agents-model'
import { dayName } from '../data/kept'
import { useStep } from '../use-step'
import { type ChatProblemSaid, programShort } from './model'
import { canHost, FIRST_WHEN, foundHomes, heldKey, homeProblem, homeRoom, isTime, sameWhen, waitsForSomebody, type When, whenText } from './workstreams-model'
import { holdsWords } from '../../shell/find-words'
import { useDrawnEachMinute } from '../../shell/use-now'

const REREAD_MS = 30_000
const SEARCH_MS = 300
/** From so many on they can be searched. */
const SEARCHED = 8
/** So many stand in one list at once; the search finds the others. */
const LISTED = 100
const WORKSPACE_PAGES = 10
const SMALL = 'min-h-9 !px-3 !text-label-sm max-sm:min-h-11'
const FIELD = 'h-9 w-full min-w-0 rounded-md border border-[color:var(--border-control)] bg-background px-3 text-label-sm outline-none focus-visible:ring-2 focus-visible:ring-accent max-sm:h-11'

export function Workstreams({ orgId, programs, onTold }: { orgId: string; programs: readonly ChatProgram[]; onTold(words: string): void }) {
  const { t } = useTranslation()
  const { state, reload, refresh, set } = useLoaded<ChatHomeList>(`chat-homes:${orgId}`, () => platform.call('chatPrograms.homes', { params: { orgId } }))
  usePeriodicRefresh(refresh, REREAD_MS)
  const [typed, setTyped] = useState('')
  const [open, setOpen] = useState<{ what: 'connect' } | { what: 'when' | 'remove'; home: ChatHome } | null>(null)
  const items = useMemo(() => (state.status === 'ready' ? state.data.items : []), [state])
  const found = useMemo(() => foundHomes(items, typed), [items, typed])
  const put = (home: ChatHome) => set({ items: items.some((one) => one.id === home.id) ? items.map((one) => (one.id === home.id ? home : one)) : [...items, home] })
  const saidOf = ({ workstream, room }: ChatHome) => ({ name: shortName(workstream.name), room: shortName(homeRoom(room, t)) })
  return (
    <SettingsCard
      id="chat-workstreams" icon={Waypoints} title={t('web.chatPrograms.homes.title')} subtitle={t('web.chatPrograms.homes.hint')}
      toolbar={
        <div className="flex min-w-0 flex-wrap justify-end gap-2">
          {items.length > SEARCHED && <ListSearch label={t('web.chatPrograms.homes.search')} value={typed} onChange={setTyped} />}
          <SecondaryButton className="min-h-9 gap-2 max-sm:min-h-11 max-sm:w-full" aria-haspopup="dialog" onClick={() => setOpen({ what: 'connect' })} data-chat-home-connect=""><Plus aria-hidden="true" className="size-4" />{t('web.chatPrograms.homes.connect')}</SecondaryButton>
        </div>
      }
    >
      {state.status === 'loading' && <SettingsLoading />}
      {state.status === 'error' && <LoadFailed error={state.error} onRetry={reload} />}
      {state.status === 'ready' && items.length === 0 && <ListEmpty icon={Waypoints} title={t('web.chatPrograms.homes.empty')}>{t('web.chatPrograms.homes.emptyHint')}</ListEmpty>}
      {items.length > 0 && found.length === 0 && <p role="status" className="text-label-sm text-secondary">{t('web.settings.table.noMatch')}</p>}
      {found.length > 0 && (
        <ul className="flex min-w-0 flex-col divide-y divide-border rounded-md border border-border text-label-sm" aria-labelledby="chat-workstreams" data-chat-homes={items.length}>
          {found.map((home) => (
            <Home key={home.id} home={home} orgId={orgId} program={programs.length > 1 ? programs.find((one) => one.id === home.programId) : undefined} programs={programs} onChanged={put} onStale={refresh} onTold={onTold} onOpen={(what) => setOpen({ what, home })} />
          ))}
        </ul>
      )}
      {open?.what === 'connect' && (
        <ConnectWorkstream
          orgId={orgId} programs={programs} onClose={() => setOpen(null)}
          onConnected={(home) => { setOpen(null); put(home); onTold(t('web.chatPrograms.homes.told.connected', saidOf(home))) }}
        />
      )}
      {open?.what === 'when' && (
        <WhenDialog orgId={orgId} home={items.find((one) => one.id === open.home.id) ?? open.home} onClose={() => setOpen(null)} onStale={refresh} onSaved={(home) => { setOpen(null); put(home); onTold(t('web.chatPrograms.homes.told.when', saidOf(home))) }} />
      )}
      {open?.what === 'remove' && (
        <ConfirmDialog
          danger name="chat-home-remove" title={t('web.chatPrograms.homes.remove.title', saidOf(open.home))} description={<p>{t('web.chatPrograms.homes.remove.body')}</p>} confirmLabel={t('web.chatPrograms.homes.remove.confirm')} busyLabel={t('web.chatPrograms.remove.busy')}
          describe={homeProblem} onClose={() => setOpen(null)}
          onConfirm={async () => {
            // somebody else was faster: it is taken out, and nothing else was wanted
            await platform.call('chatPrograms.removeHome', { params: { orgId, homeId: open.home.id } }).catch((error: unknown) => { if (!homeProblem(error, true).stale) throw error })
            setOpen(null)
            set({ items: items.filter((one) => one.id !== open.home.id) })
            onTold(t('web.chatPrograms.homes.told.removed', saidOf(open.home)))
          }}
        />
      )}
    </SettingsCard>
  )
}

function Home({ home, orgId, program, programs, onChanged, onStale, onTold, onOpen }: {
  home: ChatHome; orgId: string; program: ChatProgram | undefined; programs: readonly ChatProgram[]; onChanged(home: ChatHome): void; onStale(): void; onTold(words: string): void; onOpen(what: 'when' | 'remove'): void
}) {
  useDrawnEachMinute()
  const { t } = useTranslation()
  const { busy, error, run } = useStep()
  const { workstream, room, held, owner, lastAt, nextAt } = home
  // the button that was pressed is gone with what held it: the one beside it has the focus then
  const change = useRef<HTMLButtonElement>(null)
  const before = useRef(held)
  useEffect(() => {
    if (before.current !== held && isFocusLost()) change.current?.focus()
    before.current = held
  }, [held])
  const of = { name: shortName(workstream.name), room: shortName(homeRoom(room, t)) }
  const takeOver = () => run(async () => {
    try {
      onChanged((await platform.call('chatPrograms.updateHome', { params: { orgId, homeId: home.id }, body: { takeOver: true, version: home.version } })).item)
      onTold(t('web.chatPrograms.homes.told.takenOver', of))
    } catch (refused) {
      if (homeProblem(refused, true).stale) onStale()
      throw refused
    }
  })
  return (
    <li className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-2 px-3 py-2.5" data-chat-home={workstream.name} data-held={held ?? ''}>
      <div className="flex min-w-0 flex-1 basis-72 flex-col gap-0.5 wrap-anywhere">
        <p data-chat-home-line="">
          <bdi className="font-medium">{workstream.name}</bdi> <span aria-hidden="true">→</span><span className="sr-only">{t('web.chatPrograms.homes.livesIn')}</span>{' '}
          <bdi>{room.name !== null && !room.isPrivate && '# '}{homeRoom(room, t)}</bdi>{program && ` (${programShort(program, programs)})`} <span className="text-secondary">· {whenText(home, t)}</span>
        </p>
        {held ? <p className="text-info" data-chat-home-held={held}>{t(heldKey(held))}</p> : (
          <p className="text-secondary">
            {[
              workstream.isPaused && t('web.chatPrograms.homes.paused'), owner?.displayName && t('web.chatPrograms.homes.owner', { name: shortName(owner.displayName) }),
              lastAt && t('web.chatPrograms.homes.last', { when: formatRelative(lastAt) }), t('web.chatPrograms.homes.next', { date: formatDate(nextAt) }),
            ].filter(Boolean).join(' · ')}
          </p>
        )}
        {error !== null && <ProblemNotice problem={homeProblem(error, true)} />}
      </div>
      <div className="flex min-w-0 flex-wrap gap-2">
        {waitsForSomebody(home) && <SecondaryButton className={SMALL} disabled={busy} aria-label={t(held === 'public' ? 'web.chatPrograms.homes.goOnOf' : 'web.chatPrograms.homes.takeOverOf', of)} onClick={() => void takeOver()} data-chat-home-take-over="">{t(held === 'public' ? 'web.chatPrograms.homes.goOn' : 'web.chatPrograms.homes.takeOver')}</SecondaryButton>}
        <SecondaryButton ref={change} className={SMALL} disabled={busy} aria-haspopup="dialog" aria-label={t('web.chatPrograms.homes.changeOf', of)} onClick={() => onOpen('when')} data-chat-home-change="">{t('web.chatPrograms.change')}</SecondaryButton>
        <SecondaryButton className={`${SMALL} !text-destructive`} disabled={busy} aria-haspopup="dialog" aria-label={t('web.chatPrograms.homes.removeOf', of)} onClick={() => onOpen('remove')} data-chat-home-remove="">{t('web.chatPrograms.homes.removeIt')}</SecondaryButton>
      </div>
    </li>
  )
}

// ── when its summary comes ──────────────────────────────────────────────────────────

function WhenFields({ when, busy, onChange }: { when: When; busy: boolean; onChange(patch: Partial<When>): void }) {
  const { t } = useTranslation()
  const id = useId()
  const zones = useMemo(() => timeZones(when.timeZone), [when.timeZone])
  return (
    <div className="flex min-w-0 flex-col gap-4">
      <Choice legend={t('web.chatPrograms.homes.when.title')} name="every" value={when.every} busy={busy} options={[{ value: 'week', label: t('web.chatPrograms.homes.when.week') }, { value: 'day', label: t('web.chatPrograms.homes.when.day') }]} onPick={(every) => onChange({ every })} />
      <div className={`grid min-w-0 gap-3 ${when.every === 'week' ? 'sm:grid-cols-[minmax(0,1fr)_8.75rem_minmax(0,1.4fr)]' : 'sm:grid-cols-[8.75rem_minmax(0,1fr)]'}`}>
        {when.every === 'week' && (
          <Labelled id={`${id}-day`} label={t('web.chatPrograms.homes.when.dayOf')}>
            <select id={`${id}-day`} value={when.day} disabled={busy} onChange={(event) => onChange({ day: Number(event.target.value) })} className={FIELD} data-chat-home-day="">
              {[1, 2, 3, 4, 5, 6, 0].map((day) => <option key={day} value={day}>{dayName(day)}</option>)}
            </select>
          </Labelled>
        )}
        <Labelled id={`${id}-at`} label={t('web.chatPrograms.homes.when.at')}>
          <input id={`${id}-at`} type="time" required value={when.at} disabled={busy} onChange={(event) => onChange({ at: event.target.value.slice(0, 5) })} className={FIELD} data-chat-home-at="" />
        </Labelled>
        <Labelled id={`${id}-zone`} label={t('web.chatPrograms.homes.when.zone')}>
          <select id={`${id}-zone`} value={when.timeZone} disabled={busy} onChange={(event) => onChange({ timeZone: event.target.value })} className={FIELD} data-chat-home-zone="">
            {zones.map((zone) => <option key={zone} value={zone}>{zoneName(zone)}</option>)}
          </select>
        </Labelled>
      </div>
      <p className="text-label-sm text-secondary">{t('web.chatPrograms.homes.when.hint')}</p>
    </div>
  )
}
const Labelled = ({ id, label, children }: { id: string; label: string; children: ReactNode }) => (
  <div className="flex min-w-0 flex-col gap-1.5"><label htmlFor={id} className="text-label-sm font-medium">{label}</label>{children}</div>
)

function WhenDialog({ orgId, home, onClose, onStale, onSaved }: { orgId: string; home: ChatHome; onClose(): void; onStale(): void; onSaved(home: ChatHome): void }) {
  const { t } = useTranslation()
  const [when, setWhen] = useState<When>({ every: home.every, day: home.day, at: home.at, timeZone: home.timeZone })
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<ChatProblemSaid | null>(null)
  const isReady = isTime(when.at) && !sameWhen(when, home)
  const save = async () => {
    if (busy || !isReady) return
    setBusy(true)
    setProblem(null)
    try {
      onSaved((await platform.call('chatPrograms.updateHome', { params: { orgId, homeId: home.id }, body: { ...when, version: home.version } })).item)
    } catch (error) {
      const found = homeProblem(error, true)
      setProblem(found)
      setBusy(false)
      if (found.stale) onStale()
    }
  }
  return (
    <SettingsDialog
      name="chat-home-when" title={t('web.chatPrograms.homes.when.dialog', { name: shortName(home.workstream.name) })} busy={busy} onClose={onClose} onSubmit={() => void save()}
      actions={
        <>
          <SecondaryButton disabled={busy} onClick={onClose}>{t('cloud.common.cancel')}</SecondaryButton>
          <PrimaryButton type="submit" disabled={busy || !isReady} data-chat-home-save="">{t(busy ? 'web.chatPrograms.saving' : 'web.chatPrograms.save')}</PrimaryButton>
        </>
      }
    >
      <WhenFields when={when} busy={busy} onChange={(patch) => { setProblem(null); setWhen({ ...when, ...patch }) }} />
      <ProblemNotice problem={problem} />
    </SettingsDialog>
  )
}

// ── a new one ──────────────────────────────────────────────────────────

interface Option { id: string; name: string }
/** One of a list. Many can be searched, here or where they come from (`onSearch`). */
function Pick({ name, label, hint, choose, items, value, busy, isMore = false, typed, onSearch, onPick }: {
  name: string; label: string; hint?: string; choose: string; items: readonly Option[]; value: string; busy: boolean; isMore?: boolean; typed?: string; onSearch?(typed: string): void; onPick(id: string): void
}) {
  const { t } = useTranslation()
  const id = useId()
  const [own, setOwn] = useState('')
  const words = typed ?? own
  const shown = onSearch ? items : items.filter((one) => holdsWords(own, one.name))
  const listed = shown.slice(0, LISTED)
  const kept = items.find((one) => one.id === value)
  const isLong = isMore || words !== '' || items.length > 20
  const rest = isMore || shown.length > LISTED
  return (
    <div className="flex min-w-0 flex-col gap-1.5" data-chat-home-pick={name}>
      <label htmlFor={id} className="text-label-sm font-medium">{label}</label>
      {isLong && <ListSearch label={t('web.chatPrograms.homes.searchIn', { what: label })} value={words} onChange={onSearch ?? setOwn} />}
      <select id={id} value={value} disabled={busy} onChange={(event) => onPick(event.target.value)} className={FIELD} aria-describedby={`${id}-hint`}>
        <option value="">{shown.length === 0 && words.trim() ? t('web.settings.table.noMatch') : choose}</option>
        {kept && !listed.includes(kept) && <option value={kept.id}>{shortName(kept.name, 80)}</option>}
        {listed.map((one) => <option key={one.id} value={one.id}>{shortName(one.name, 80)}</option>)}
      </select>
      <p id={`${id}-hint`} className="text-label-sm text-secondary empty:hidden">{[hint, rest && t('web.chatPrograms.homes.more', { number: formatNumber(LISTED) })].filter(Boolean).join(' ')}</p>
    </div>
  )
}

async function workspacesOf(orgId: string): Promise<Workspace[]> {
  const found: Workspace[] = []
  let cursor: string | undefined
  for (let page = 0; page < WORKSPACE_PAGES; page++) {
    const { items, nextCursor } = await platform.call('workspaces.list', { params: { orgId }, query: { kind: 'interactive', limit: 100, ...(cursor && { cursor }) } })
    found.push(...items)
    if (!nextCursor) break
    cursor = nextCursor
  }
  return found.filter((one) => mayInWorkspace(one, 'cowork.threads.start'))
}

function ConnectWorkstream({ orgId, programs, onClose, onConnected }: { orgId: string; programs: readonly ChatProgram[]; onClose(): void; onConnected(home: ChatHome): void }) {
  const { t } = useTranslation()
  const { state, reload } = useLoaded(`chat-home-workspaces:${orgId}`, () => workspacesOf(orgId))
  const [workspaceId, setWorkspaceId] = useState('')
  const [projectId, setProjectId] = useState('')
  const [room, setRoom] = useState<Option | null>(null)
  const [when, setWhen] = useState(FIRST_WHEN)
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<ChatProblemSaid | null>(null)
  const workspaces = state.status === 'ready' ? state.data : null
  // the only one needs no choice
  const only = workspaces?.length === 1 ? workspaces[0]!.id : ''
  const of = workspaceId || only
  const isReady = of !== '' && projectId !== '' && room !== null && isTime(when.at)
  const change = (work: () => void) => { setProblem(null); work() }
  const connect = async () => {
    if (busy || !isReady) return
    setBusy(true)
    setProblem(null)
    try {
      onConnected((await platform.call('chatPrograms.connectHome', { params: { orgId }, body: { roomId: room.id, workspaceId: of, projectId, ...when } })).item)
    } catch (error) {
      setProblem(homeProblem(error))
      setBusy(false)
    }
  }
  return (
    <SettingsDialog
      name="chat-home" wide scrollBody title={t('web.chatPrograms.homes.connect')} description={<p>{t('web.chatPrograms.homes.connectHint')}</p>} busy={busy} onClose={onClose} onSubmit={() => void connect()}
      actions={
        <>
          <SecondaryButton disabled={busy} onClick={onClose}>{t('cloud.common.cancel')}</SecondaryButton>
          <PrimaryButton type="submit" disabled={busy || !isReady} data-chat-home-save="">{t(busy ? 'web.chatPrograms.homes.connecting' : 'web.chatPrograms.homes.connectIt')}</PrimaryButton>
        </>
      }
    >
      {state.status === 'loading' && <SettingsLoading />}
      {state.status === 'error' && <LoadFailed error={state.error} onRetry={reload} />}
      {workspaces?.length === 0 && <p className="text-label-sm text-secondary" data-chat-home-none="">{t('web.chatPrograms.homes.noWorkspace')}</p>}
      {workspaces && workspaces.length > 0 && (
        <div className="flex min-w-0 flex-col gap-5">
          <Pick name="workspace" label={t('web.chatPrograms.homes.workspace')} choose={t('web.chatPrograms.homes.chooseWorkspace')} items={workspaces} value={of} busy={busy} onPick={(id) => change(() => { setWorkspaceId(id); setProjectId('') })} />
          {of && <WorkstreamPick key={of} orgId={orgId} workspaceId={of} value={projectId} busy={busy} onPick={(id) => change(() => setProjectId(id))} />}
          <RoomPick orgId={orgId} programs={programs} value={room} busy={busy} onPick={(one) => change(() => setRoom(one))} />
          <WhenFields when={when} busy={busy} onChange={(patch) => change(() => setWhen({ ...when, ...patch }))} />
          <p className="text-label-sm text-secondary">{t('web.chatPrograms.homes.owned')}</p>
          <ProblemNotice problem={problem} />
        </div>
      )}
    </SettingsDialog>
  )
}

function WorkstreamPick({ orgId, workspaceId, value, busy, onPick }: { orgId: string; workspaceId: string; value: string; busy: boolean; onPick(id: string): void }) {
  const { t } = useTranslation()
  const { state, reload } = useLoaded<ChatWorkstreams>(`chat-workstreams:${workspaceId}`, () => platform.call('chatPrograms.workstreams', { params: { orgId, workspaceId } }))
  // a workspace that sleeps has to start first
  const [isSlow, setSlow] = useState(false)
  useEffect(() => {
    const timer = setTimeout(() => setSlow(true), 2_000)
    return () => clearTimeout(timer)
  }, [])
  if (state.status === 'loading') return <div role="status" className="flex flex-col gap-1.5"><SettingsLoading />{isSlow && <p className="text-label-sm text-secondary" data-chat-home-starting="">{t('web.chatPrograms.homes.starting')}</p>}</div>
  if (state.status === 'error') {
    return (
      <div className="flex min-w-0 flex-col items-start gap-2">
        <ProblemNotice problem={homeProblem(state.error)} />
        <SecondaryButton className={SMALL} onClick={reload}>{t('web.chatPrograms.homes.again')}</SecondaryButton>
      </div>
    )
  }
  if (state.data.items.length === 0) return <p className="text-label-sm text-secondary" data-chat-home-none="">{t('web.chatPrograms.homes.noWorkstream')}</p>
  return <Pick name="workstream" label={t('web.chatPrograms.homes.workstream')} choose={t('web.chatPrograms.homes.chooseWorkstream')} items={state.data.items.map(({ projectId, name, goal }) => ({ id: projectId, name: goal ? `${name} · ${goal}` : name }))} value={value} busy={busy} onPick={onPick} />
}

function RoomPick({ orgId, programs, value, busy, onPick }: { orgId: string; programs: readonly ChatProgram[]; value: Option | null; busy: boolean; onPick(room: Option | null): void }) {
  const { t } = useTranslation()
  const [typed, setTyped] = useState('')
  const search = useSettled(typed.trim(), SEARCH_MS)
  const [found, setFound] = useState<{ items: Option[]; isMore: boolean } | null>(null)
  const { state, reload } = useLoaded(`chat-home-rooms:${orgId}:${search}`, () => platform.call('chatPrograms.rooms', { params: { orgId }, query: { limit: LISTED, ...(search && { q: search }) } }))
  useEffect(() => {
    if (state.status !== 'ready') return
    const nameOf = (one: ChatRoom) => {
      const program = programs.length > 1 ? programs.find(({ id }) => id === one.programId) : undefined
      return `${one.isPrivate ? '' : '# '}${homeRoom(one, t)}${program ? ` (${programShort(program, programs)})` : ''}`
    }
    setFound({ items: state.data.items.filter(canHost).map((one) => ({ id: one.id, name: nameOf(one) })), isMore: state.data.nextCursor !== null })
  }, [state, programs, t])
  if (state.status === 'error') return <LoadFailed error={state.error} onRetry={reload} />
  if (!found) return <SettingsLoading />
  if (found.items.length === 0 && !typed && !search) return <p className="text-label-sm text-secondary" data-chat-home-none="">{t('web.chatPrograms.homes.noRoom')}</p>
  // the one that was chosen stays, whatever is searched for next
  const items = value && !found.items.some((one) => one.id === value.id) ? [...found.items, value] : found.items
  return <Pick name="room" label={t('web.chatPrograms.column.room')} hint={t('web.chatPrograms.homes.roomHint')} choose={t('web.chatPrograms.homes.chooseRoom')} items={items} value={value?.id ?? ''} busy={busy} isMore={found.isMore} typed={typed} onSearch={setTyped} onPick={(id) => onPick(items.find((one) => one.id === id) ?? null)} />
}
