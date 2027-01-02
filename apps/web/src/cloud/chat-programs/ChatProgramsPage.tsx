/**
 * `/o/<slug>/settings/chat-programs` (DOR-4, docs/cloud/chat-programs.md): the chat programs from which people start and follow threads, the channels in which the bot
 * is and what holds there, and whose account is whose. Owners and Admins change it; every member sees the programs, the open channels and their own account.
 */
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { ExternalLink, Hash, Lock, MessagesSquare, Plus, UserRound, Users } from 'lucide-react'
import type { ChatAccount, ChatPeopleList, ChatPerson, ChatProgram, ChatProgramList, ChatRoom, ChatRoomList } from '@nexgile/platform-client'
import { formatDate, formatNumber, formatRelative, listFormat } from '../../format'
import { Notice, PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { ConfirmDialog } from '../../settings/components/ConfirmDialog'
import { LoadFailed } from '../../settings/components/LoadFailed'
import { ProblemNotice } from '../../settings/components/ProblemNotice'
import { SettingsCard } from '../../settings/components/SettingsCard'
import { ListEmpty, ListSearch } from '../../settings/components/SettingsList'
import { SettingsLoading } from '../../settings/components/SettingsLoading'
import { SaidUnderHeading, SettingsColumn, SettingsPageHeading } from '../../settings/components/SettingsPageHeading'
import { SettingsTable, type SettingsColumn as Column } from '../../settings/components/SettingsTable'
import { ToldValue, ToldValues } from '../../settings/components/ToldValues'
import { useLoaded } from '../../settings/components/use-loaded'
import { usePagedList, useSaidBeside } from '../../settings/components/use-paged-list'
import { usePeriodicRefresh } from '../../settings/components/use-periodic-refresh'
import { useSettled } from '../../settings/components/use-settled'
import { shortName } from '../../shell/display'
import { useFlag } from '../../shell/flags'
import { useCurrentOrg } from '../../shell/OrgRoute'
import { platform } from '../../shell/platform'
import { useStep } from '../use-step'
import { AppFile } from './AppFile'
import { ConnectDialog, OUTSIDE, Rights } from './ConnectDialog'
import { accountSaid, appPlaceOf, chatProblem, installedSaid, lastMessageOf, nameOf, numberOf, problemKeyOf, programName, programNote, programShort, programState, roomNote, rowOf, showsText, whoText, withoutInstalled, type Said, type Tone } from './model'
import { RoomDialog } from './RoomDialog'
import { Workstreams } from './Workstreams'
import { WORKSTREAMS_FLAG } from './workstreams-model'
import { useDrawnEachMinute } from '../../shell/use-now'

const REREAD_MS = 30_000
const SEARCH_MS = 300
const PAGE = 50
/** So many programs have a column each in the list of people; more share one. */
const COLUMNS = 3

// Below 1024 px a row is a small card of its own, and each value says what it is
const LAYOUT = [
  '[&_thead]:bg-sunken [&_tbody_tr:hover]:bg-fill-hover lg:[&_td]:py-3',
  'max-lg:[&_thead]:sr-only max-lg:[&_tbody_tr]:grid max-lg:[&_tbody_tr]:grid-cols-[minmax(0,1fr)_auto] max-lg:[&_tbody_tr]:gap-x-3 max-lg:[&_tbody_tr]:p-3',
  'max-lg:[&_td]:col-span-full max-lg:[&_td]:px-0 max-lg:[&_td]:py-1 max-lg:[&_td:first-child]:col-span-1 max-lg:[&_td[data-end]]:col-start-2',
].join(' ')

const TONES: Readonly<Record<Tone, string>> = { good: 'bg-success-tint text-success', bad: 'bg-destructive-tint text-destructive', warn: 'bg-info-tint text-info', quiet: 'bg-fill-selected text-secondary' }
function Pill({ said: { key, tone, values }, name }: { said: Said; name?: string }) {
  const { t } = useTranslation()
  return <span className={`inline-block max-w-full shrink-0 rounded-full px-2.5 py-0.5 text-caption font-medium wrap-anywhere ${TONES[tone]}`} data-said={name ?? key.split('.').at(-1)} data-tone={tone}>{t(key, values)}</span>
}
/** What a value is, where the head of the table does not say it. */
const Label = ({ children }: { children: ReactNode }) => <span className="text-secondary lg:hidden">{children}: </span>

export default function ChatProgramsPage() {
  const { orgId } = useCurrentOrg()
  return <SettingsColumn><Programs key={orgId} /></SettingsColumn>
}

function Programs() {
  const { t } = useTranslation()
  const { orgId, personal } = useCurrentOrg()
  const hasWorkstreams = useFlag(WORKSTREAMS_FLAG, orgId)
  const { state, reload, refresh, set } = useLoaded(`chat-programs:${orgId}`, () => platform.call('chatPrograms.list', { params: { orgId } }))
  usePeriodicRefresh(refresh, REREAD_MS)
  const [connecting, setConnecting] = useState<{ again: ChatProgram | null } | null>(null)
  // the channels and people of a program come and go with it
  const [round, setRound] = useState(0)
  const [told, setTold] = useState('')
  // back from the page of a chat program: said once, and not again by a reload
  const [installed, setInstalled] = useState(() => installedSaid(window.location.search))
  useEffect(() => {
    if (installedSaid(window.location.search)) window.history.replaceState(window.history.state, '', withoutInstalled(window.location.href))
  }, [])
  const connect = (again: ChatProgram | null) => {
    setInstalled(null)
    setConnecting({ again })
  }
  const all = state.status === 'ready' ? state.data : null
  const programs = all?.items ?? []
  const mayConnect = all !== null && all.mayChange && all.kinds.length > 0
  const changed = useCallback((program: ChatProgram) => {
    if (all) set({ ...all, items: all.items.some((one) => one.id === program.id) ? all.items.map((one) => (one.id === program.id ? program : one)) : [...all.items, program] })
  }, [all, set])
  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <SettingsPageHeading title={t('web.settings.chatPrograms.title')}>{t('web.chatPrograms.about')}</SettingsPageHeading>
        {mayConnect && <PrimaryButton className="min-h-9 gap-2 max-sm:min-h-11 max-sm:w-full" aria-haspopup="dialog" onClick={() => connect(null)} data-chat-connect=""><Plus aria-hidden="true" className="size-4" />{t('web.chatPrograms.connect.title')}</PrimaryButton>}
      </div>
      <SaidUnderHeading />
      <span role="status" className="sr-only" data-chat-told="">{told}</span>
      {installed && <div data-chat-installed={installed.isGood ? 'ok' : 'no'}><Notice tone={installed.isGood ? 'info' : 'error'}>{t(installed.key, installed.values)}</Notice></div>}
      {state.status === 'loading' && <SettingsLoading />}
      {state.status === 'error' && <LoadFailed error={state.error} onRetry={reload} />}
      {all && programs.length === 0 && (
        <ListEmpty icon={MessagesSquare} title={t('web.chatPrograms.empty')}>{t(all.kinds.length === 0 ? 'web.chatPrograms.emptyNoKind' : all.mayChange ? 'web.chatPrograms.emptyHint' : 'web.chatPrograms.emptyAsk')}</ListEmpty>
      )}
      {all && programs.length > 0 && (
        <>
          <ul className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-4 xl:grid-cols-[repeat(2,minmax(0,1fr))] xl:[&>li:only-child]:col-span-full" data-chat-programs={programs.length}>
            {programs.map((program) => (
              <li key={program.id} className="flex min-w-0">
                <ProgramCard
                  program={program} mayChange={all.mayChange} kind={all.kinds.find((one) => one.kind === program.kind) ?? null} onChanged={changed} onStale={refresh} onTold={setTold} onLogin={() => connect(program)}
                  onLooked={() => setRound((n) => n + 1)}
                  onRemoved={() => {
                    set({ ...all, items: all.items.filter((one) => one.id !== program.id), mine: all.mine.filter((one) => one.programId !== program.id) })
                    setRound((n) => n + 1)
                    setTold(t('web.chatPrograms.told.removed', { name: programName(program) }))
                  }}
                />
              </li>
            ))}
          </ul>
          <Rooms key={`rooms:${round}`} orgId={orgId} personal={personal} programs={programs} mayChange={all.mayChange} onTold={setTold} />
          {hasWorkstreams && all.mayChange && <Workstreams key={`homes:${round}`} orgId={orgId} programs={programs} onTold={setTold} />}
          <Mine all={all} onUnlinked={(accountId) => { set({ ...all, mine: all.mine.filter((one) => one.accountId !== accountId) }); setRound((n) => n + 1) }} />
          {all.mayChange && !personal && <People key={`people:${round}`} orgId={orgId} programs={programs} onUnlinked={refresh} />}
        </>
      )}
      {connecting && all && (
        <ConnectDialog
          orgId={orgId} kinds={connecting.again ? all.kinds.filter((one) => one.kind === connecting.again!.kind) : all.kinds} again={connecting.again}
          onClose={() => setConnecting(null)}
          onConnected={(program) => {
            setConnecting(null)
            changed(program)
            setRound((n) => n + 1)
            setTold(t('web.chatPrograms.told.connected', { name: programName(program) }))
          }}
        />
      )}
    </>
  )
}

// ── a program ──────────────────────────────────────────────────────────

const SMALL = 'min-h-9 !px-3 !text-label-sm max-sm:min-h-11'

function ProgramCard({ program, mayChange, kind, onChanged, onStale, onTold, onLogin, onLooked, onRemoved }: {
  program: ChatProgram; mayChange: boolean; kind: ChatProgramList['kinds'][number] | null; onChanged(program: ChatProgram): void; onStale(): void; onTold(words: string): void; onLogin(): void; onLooked(): void; onRemoved(): void
}) {
  useDrawnEachMinute()
  const { t } = useTranslation()
  const { orgId } = useCurrentOrg()
  const params = { orgId, programId: program.id }
  const name = programName(program)
  const note = programNote(program)
  const isPaused = program.state === 'paused'
  // what helps then is the login alone, so it stands out
  const isOut = program.state === 'login'
  const Login = isOut ? PrimaryButton : SecondaryButton
  const { busy, error, run } = useStep()
  const [isAsking, setAsking] = useState(false)
  // the app is made once the bot is connected: until it is in a channel, that is the next step
  const hasFile = mayChange && kind?.ways.some((one) => one.way === program.way && one.fileAfter) === true
  const [shows, setShows] = useState<'address' | 'problems' | 'file' | null>(hasFile && program.rooms === 0 && program.state === 'works' ? 'file' : null)
  const step = (work: () => Promise<ChatProgram>, words: string) => run(async () => {
    try {
      onChanged(await work())
      onTold(t(words, { name }))
    } catch (refused) {
      if (chatProblem(refused).stale) onStale()
      throw refused
    }
  })
  const by = program.connectedBy?.displayName
  const date = formatDate(program.createdAt)
  return (
    <article aria-label={name} className="flex min-w-0 flex-1 flex-col gap-3 rounded-lg border border-border bg-raised p-4 shadow-lift-1 sm:p-5" data-chat-program={program.kind} data-state={program.state}>
      <div className="flex min-w-0 flex-wrap items-start gap-x-3 gap-y-2">
        <span aria-hidden="true" className="grid size-10 shrink-0 place-items-center rounded-lg bg-accent-tint text-label font-semibold text-accent">{Array.from(program.title)[0]}</span>
        <div className="flex min-w-0 flex-1 basis-40 flex-col gap-0.5">
          <h2 className="text-label font-semibold wrap-anywhere"><bdi>{shortName(name, 200)}</bdi></h2>
          <p className="text-label-sm text-secondary wrap-anywhere">{by ? t('web.chatPrograms.connectedBy', { name: shortName(by), date }) : t('web.chatPrograms.connectedOn', { date })}</p>
        </div>
        <Pill said={programState(program)} name="program" />
      </div>
      {note && <p className="text-label-sm wrap-anywhere" data-chat-note="">{t(note, { title: program.title, count: program.missing.length })}{program.word && program.missing.length === 0 && <> <code className="font-mono text-caption">{program.word}</code></>}</p>}
      {program.missing.length > 0 && <Rights rights={program.missing} name="missing" />}
      {program.appPage && program.state !== 'works' && program.state !== 'paused' && <p className="text-label-sm"><a href={program.appPage} target="_blank" rel="noopener noreferrer" className={`inline-flex items-center gap-1.5 max-sm:min-h-11 ${OUTSIDE}`} data-chat-app-page=""><ExternalLink aria-hidden="true" className="size-4 shrink-0" />{t('web.chatPrograms.do.appPage', { title: appPlaceOf(program) })}</a></p>}
      <p className="text-label-sm text-secondary wrap-anywhere">
        {[
          program.botName && t('web.chatPrograms.bot', { name: shortName(program.botName) }),
          t('web.chatPrograms.counts.rooms', { count: program.rooms, number: formatNumber(program.rooms) }),
          t('web.chatPrograms.counts.linked', { count: program.linked, number: formatNumber(program.linked) }),
          t(program.heardAt ? 'web.chatPrograms.heard' : 'web.chatPrograms.heardNever', { when: program.heardAt ? formatRelative(program.heardAt) : '' }),
        ].filter(Boolean).join(' · ')}
      </p>
      {mayChange && (
        <>
          <div className="mt-auto flex min-w-0 flex-wrap gap-2">
            <SecondaryButton className={SMALL} disabled={busy} aria-label={t('web.chatPrograms.do.checkOf', { name })} onClick={() => step(async () => { const { item } = await platform.call('chatPrograms.check', { params }); onLooked(); return item }, 'web.chatPrograms.told.checked')} data-chat-check="">{t(busy ? 'web.chatPrograms.do.busy' : 'web.chatPrograms.do.check')}</SecondaryButton>
            <SecondaryButton className={SMALL} disabled={busy} aria-label={t(isPaused ? 'web.chatPrograms.do.goOnOf' : 'web.chatPrograms.do.pauseOf', { name })} onClick={() => step(async () => (await platform.call('chatPrograms.update', { params, body: { paused: !isPaused, version: program.version } })).item, isPaused ? 'web.chatPrograms.told.goesOn' : 'web.chatPrograms.told.paused')} data-chat-pause={String(!isPaused)}>{t(isPaused ? 'web.chatPrograms.do.goOn' : 'web.chatPrograms.do.pause')}</SecondaryButton>
            {kind && <Login className={SMALL} disabled={busy} aria-haspopup="dialog" aria-label={t(isOut ? 'web.chatPrograms.do.againOf' : 'web.chatPrograms.do.loginOf', { name })} onClick={onLogin} data-chat-login="">{t(isOut ? 'web.chatPrograms.do.again' : 'web.chatPrograms.do.login')}</Login>}
            {hasFile && <SecondaryButton className={SMALL} aria-expanded={shows === 'file'} aria-label={t('web.chatPrograms.do.fileOf', { name })} onClick={() => setShows(shows === 'file' ? null : 'file')} data-chat-file-open="">{t('web.chatPrograms.do.file')}</SecondaryButton>}
            {program.address && <SecondaryButton className={SMALL} aria-expanded={shows === 'address'} aria-label={t('web.chatPrograms.do.addressOf', { name })} onClick={() => setShows(shows === 'address' ? null : 'address')} data-chat-address="">{t('web.chatPrograms.do.address')}</SecondaryButton>}
            <SecondaryButton className={SMALL} aria-expanded={shows === 'problems'} aria-label={t('web.chatPrograms.do.problemsOf', { name })} onClick={() => setShows(shows === 'problems' ? null : 'problems')} data-chat-problems="">{t('web.chatPrograms.do.problems')}</SecondaryButton>
            <SecondaryButton className={`${SMALL} !text-destructive`} disabled={busy} aria-haspopup="dialog" aria-label={t('web.chatPrograms.do.removeOf', { name })} onClick={() => setAsking(true)} data-chat-remove="">{t('web.chatPrograms.do.remove')}</SecondaryButton>
          </div>
          {error !== null && <div data-chat-refused=""><ProblemNotice problem={chatProblem(error, program.title)} /></div>}
          {shows === 'address' && program.address && <ToldValues><ToldValue copy name="chat-address" label={t('web.chatPrograms.address', { title: program.title })} value={program.address} /></ToldValues>}
          {shows === 'file' && <AppFile program={program} />}
          {shows === 'problems' && <Problems program={program} />}
        </>
      )}
      {isAsking && (
        <ConfirmDialog
          danger name="chat-remove" title={t('web.chatPrograms.remove.title', { name })} description={<p>{t('web.chatPrograms.remove.body')}</p>} confirmLabel={t('web.chatPrograms.remove.confirm')} busyLabel={t('web.chatPrograms.remove.busy')}
          describe={(refused) => chatProblem(refused, program.title)} onClose={() => setAsking(false)}
          onConfirm={async () => { await platform.call('chatPrograms.remove', { params }); setAsking(false); onRemoved() }}
        />
      )}
    </article>
  )
}

/** What went wrong last, the newest first. */
function Problems({ program }: { program: ChatProgram }) {
  useDrawnEachMinute()
  const { t } = useTranslation()
  const { orgId } = useCurrentOrg()
  const { state, reload } = useLoaded(`chat-problems:${program.id}`, async () => (await platform.call('chatPrograms.problems', { params: { orgId, programId: program.id } })).items)
  if (state.status === 'loading') return <SettingsLoading />
  if (state.status === 'error') return <LoadFailed error={state.error} onRetry={reload} />
  if (state.data.length === 0) return <p className="text-label-sm text-secondary" data-chat-problem-list="0">{t('web.chatPrograms.problem.none')}</p>
  return (
    <ul className="flex min-w-0 flex-col divide-y divide-border rounded-md border border-border text-label-sm" data-chat-problem-list={state.data.length}>
      {state.data.map((one, i) => (
        <li key={`${one.at}:${i}`} className="flex min-w-0 flex-wrap items-baseline gap-x-3 gap-y-0.5 px-3 py-2" data-chat-problem={one.code}>
          <time dateTime={one.at} className="shrink-0 text-secondary">{formatRelative(one.at)}</time>
          <span className="min-w-0 flex-1 basis-48 wrap-anywhere">{t(problemKeyOf(one))}{one.word && <> <code className="font-mono text-caption">{one.word}</code></>}{one.room && <span className="text-secondary"> · # {one.room}</span>}</span>
        </li>
      ))}
    </ul>
  )
}

// ── channels ──────────────────────────────────────────────────────────

function Rooms({ orgId, personal, programs, mayChange, onTold }: { orgId: string; personal: boolean; programs: readonly ChatProgram[]; mayChange: boolean; onTold(words: string): void }) {
  const { t, i18n } = useTranslation()
  const locale = i18n.language || 'en'
  const [text, setText] = useState('')
  const search = useSettled(text.trim(), SEARCH_MS)
  const [snapshot, list] = usePagedList<ChatRoom, ChatRoomList>(`chat-rooms:${orgId}:${search}`, (cursor) =>
    platform.call('chatPrograms.rooms', { params: { orgId }, query: { limit: PAGE, ...(search && { q: search }), ...(cursor && { cursor }) } }), { keyOf: (row) => row.id, quiet: true })
  // the program is invited into a channel over there, while this page is open here
  usePeriodicRefresh(() => void list.refresh(), REREAD_MS)
  const said = useSaidBeside(snapshot)
  const [changing, setChanging] = useState<ChatRoom | null>(null)
  const isEmpty = snapshot.status === 'ready' && snapshot.items.length === 0
  const columns = useMemo<Column<ChatRoom>[]>(() => {
    const words = (items: string[]) => listFormat(locale, { type: 'unit', style: 'short' }).format(items)
    return [
      {
        key: 'room',
        header: t('web.chatPrograms.column.room'),
        className: 'min-w-0 lg:min-w-40 lg:max-w-80',
        cell: (row) => {
          const note = roomNote(row)
          const program = programs.find((one) => one.id === row.programId)
          return (
            <div className="flex min-w-0 flex-col gap-0.5">
              <span className="flex min-w-0 items-baseline gap-1.5 font-medium">
                {row.isPrivate ? <Lock role="img" aria-label={t('web.chatPrograms.room.private')} className="size-3.5 shrink-0 self-center text-secondary" /> : <Hash aria-hidden="true" className="size-3.5 shrink-0 self-center text-secondary" />}
                <bdi className="min-w-0 wrap-anywhere">{row.name ?? t('web.chatPrograms.room.noName')}</bdi>
              </span>
              {programs.length > 1 && program && <span className="text-secondary wrap-anywhere">{programShort(program, programs)}</span>}
              {row.isShared && <span className="text-secondary" data-chat-shared="">{t('web.chatPrograms.room.shared')}</span>}
              {note && <span className="text-secondary" data-chat-room-note="">{t(note)}</span>}
            </div>
          )
        },
      },
      { key: 'repository', header: t('web.chatPrograms.column.repository'), className: 'wrap-anywhere lg:min-w-32', cell: (row) => <><Label>{t('web.chatPrograms.column.repository')}</Label>{row.repository ? <bdi>{row.repository.fullName}</bdi> : t('web.chatPrograms.room.asks')}</> },
      ...(personal ? [] : [{ key: 'who', header: t('web.chatPrograms.column.who'), className: 'wrap-anywhere lg:min-w-28', cell: (row: ChatRoom) => <><Label>{t('web.chatPrograms.column.who')}</Label><bdi data-chat-who={row.who}>{whoText(row, t)}</bdi></> }]),
      { key: 'shows', header: t('web.chatPrograms.column.shows'), cell: (row) => <><Label>{t('web.chatPrograms.column.shows')}</Label><span data-chat-shows="">{showsText(row, t, words)}</span></> },
      ...(mayChange ? [{
        key: 'change',
        header: <span className="sr-only">{t('web.chatPrograms.change')}</span>,
        className: 'text-end max-lg:!col-start-2 max-lg:!row-start-1',
        cell: (row: ChatRoom) => <SecondaryButton className={SMALL} aria-haspopup="dialog" aria-label={t('web.chatPrograms.changeOf', { name: row.name ?? t('web.chatPrograms.room.noName') })} onClick={() => setChanging(row)} data-chat-change={row.name ?? ''}>{t('web.chatPrograms.change')}</SecondaryButton>,
      }] : []),
    ]
  }, [locale, mayChange, personal, programs, t])
  return (
    <>
      <SettingsCard id="chat-rooms" icon={Hash} title={t('web.chatPrograms.rooms.title')} subtitle={t('web.chatPrograms.rooms.hint')} toolbar={(said?.total ?? 0) > 0 || text ? <ListSearch label={t('web.chatPrograms.rooms.search')} value={text} onChange={setText} /> : undefined}>
        <SettingsTable
          name="chat-rooms" className={LAYOUT} caption={t('web.chatPrograms.rooms.title')} columns={columns} snapshot={snapshot} rowKey={(row: ChatRoom) => row.id} rowLabel={(row) => row.name ?? t('web.chatPrograms.room.noName')}
          emptyText={search ? t('web.settings.table.noMatch') : <ListEmpty icon={Hash} title={t('web.chatPrograms.rooms.empty')}>{t('web.chatPrograms.rooms.emptyHint')}</ListEmpty>}
          onLoadMore={() => void list.loadMore()} onRetry={() => void (snapshot.status === 'error' ? list.load() : list.loadMore())}
        />
        {!mayChange && !isEmpty && <p className="text-label-sm text-secondary">{t('web.chatPrograms.adminsOnly')}</p>}
      </SettingsCard>
      {changing && (
        <RoomDialog
          orgId={orgId} room={changing} personal={personal} onClose={() => setChanging(null)}
          onSaved={(item) => {
            setChanging(null)
            list.update((rows) => rows.map((one) => (one.id === item.id ? item : one)))
            onTold(t('web.chatPrograms.told.room', { name: item.name ?? t('web.chatPrograms.room.noName') }))
          }}
        />
      )}
    </>
  )
}

// ── accounts ──────────────────────────────────────────────────────────

interface Ends { accountId: string; name: string; program: string; whose: string | null }
/** Asks before a link ends. */
function UnlinkDialog({ of, onClose, onEnded }: { of: Ends; onClose(): void; onEnded(): void }) {
  const { t } = useTranslation()
  const { orgId } = useCurrentOrg()
  return (
    <ConfirmDialog
      danger name="chat-unlink" title={t(of.whose ? 'web.chatPrograms.unlink.titleOf' : 'web.chatPrograms.unlink.title', { name: of.whose ?? '', program: of.program })}
      description={<p>{t(of.whose ? 'web.chatPrograms.unlink.bodyOf' : 'web.chatPrograms.unlink.body', { name: of.whose ?? '' })}</p>} confirmLabel={t('web.chatPrograms.unlink.confirm')} busyLabel={t('web.chatPrograms.unlink.busy')} onClose={onClose}
      describe={chatProblem} onConfirm={async () => { await platform.call('chatPrograms.unlink', { params: { orgId, accountId: of.accountId } }); onEnded() }}
    />
  )
}

function Mine({ all, onUnlinked }: { all: ChatProgramList; onUnlinked(accountId: string): void }) {
  const { t } = useTranslation()
  const [ends, setEnds] = useState<Ends | null>(null)
  return (
    <SettingsCard id="chat-mine" icon={UserRound} title={t('web.chatPrograms.mine.title')} subtitle={t('web.chatPrograms.mine.hint')}>
      <ul className="flex min-w-0 flex-col divide-y divide-border rounded-md border border-border text-label-sm">
        {all.items.map((program) => {
          const account = all.mine.find((one) => one.programId === program.id)
          return (
            <li key={program.id} className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1.5 px-3 py-2.5" data-chat-mine={account ? 'linked' : 'none'}>
              <span className="min-w-0 flex-1 basis-56 wrap-anywhere">
                <bdi className="font-medium">{programName(program)}</bdi>
                <span className="text-secondary"> · {account ? t('web.chatPrograms.mine.as', { name: shortName(account.name), date: formatDate(account.linkedAt) }) : t('web.chatPrograms.mine.none')}</span>
              </span>
              <Pill said={accountSaid(account && { state: 'linked', refused: 0 })} name="mine" />
              {account && <SecondaryButton className={SMALL} aria-haspopup="dialog" aria-label={t('web.chatPrograms.unlink.of', { program: programName(program) })} onClick={() => setEnds({ accountId: account.accountId, name: account.name, program: programName(program), whose: null })} data-chat-unlink="">{t('web.chatPrograms.unlink.do')}</SecondaryButton>}
            </li>
          )
        })}
      </ul>
      {ends && <UnlinkDialog of={ends} onClose={() => setEnds(null)} onEnded={() => { setEnds(null); onUnlinked(ends.accountId) }} />}
    </SettingsCard>
  )
}

function People({ orgId, programs, onUnlinked }: { orgId: string; programs: readonly ChatProgram[]; onUnlinked(): void }) {
  useDrawnEachMinute()
  const { t } = useTranslation()
  const [text, setText] = useState('')
  const search = useSettled(text.trim(), SEARCH_MS)
  const [snapshot, list] = usePagedList<ChatPerson, ChatPeopleList>(`chat-people:${orgId}:${search}`, (cursor) =>
    platform.call('chatPrograms.people', { params: { orgId }, query: { limit: PAGE, ...(search && { q: search }), ...(cursor && { cursor }) } }), { keyOf: rowOf, quiet: true })
  usePeriodicRefresh(() => void list.refresh(), REREAD_MS)
  const said = useSaidBeside(snapshot)
  const [ends, setEnds] = useState<Ends | null>(null)
  const latest = useRef(setEnds)
  const columns = useMemo<Column<ChatPerson>[]>(() => {
    const whose = (row: ChatPerson) => (row.person ? nameOf(row.person, t) : row.accounts[0]?.name || t('web.chatPrograms.person.noName'))
    const one = (row: ChatPerson, program: ChatProgram, account: ChatAccount | undefined, named: boolean) => (
      <span key={program.id} className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1" data-chat-account={account?.state ?? 'none'}>
        <span className={named ? 'text-secondary' : 'text-secondary lg:hidden'}>{programShort(program, programs)}: </span>
        <Pill said={accountSaid(account)} name="account" />
        {account?.state === 'linked' && (
          <button type="button" className="rounded-sm text-label-sm text-accent underline-offset-2 outline-none hover:underline focus-visible:ring-2 focus-visible:ring-accent max-sm:min-h-11" aria-haspopup="dialog" aria-label={t('web.chatPrograms.unlink.ofPerson', { name: whose(row), program: programName(program) })} onClick={() => latest.current({ accountId: account.id, name: account.name, program: programName(program), whose: whose(row) })} data-chat-unlink="">{t('web.chatPrograms.unlink.do')}</button>
        )}
      </span>
    )
    const accountOf = (row: ChatPerson, program: ChatProgram) => row.accounts.find((account) => account.programId === program.id)
    return [
      {
        key: 'person',
        header: t('web.chatPrograms.column.person'),
        className: 'min-w-0 lg:min-w-48 lg:max-w-96',
        cell: (row) => row.person
          ? <bdi className="font-medium wrap-anywhere">{nameOf(row.person, t)}</bdi>
          : <span className="wrap-anywhere">{t('web.chatPrograms.person.unknown')} <bdi className="font-medium">{row.accounts[0]?.name}</bdi> <bdi className="font-mono text-caption text-secondary">{numberOf(row.accounts[0]?.outsideId ?? '')}</bdi></span>,
      },
      ...(programs.length <= COLUMNS
        // somebody of whom nobody knows who they are has an account in one program, and nothing to say about the others
        ? programs.map((program): Column<ChatPerson> => ({ key: program.id, header: programShort(program, programs), cell: (row) => (row.person || accountOf(row, program) ? one(row, program, accountOf(row, program), false) : null) }))
        : [{ key: 'accounts', header: t('web.chatPrograms.column.accounts'), cell: (row: ChatPerson) => <div className="flex min-w-0 flex-col gap-1">{programs.filter((program) => accountOf(row, program)).map((program) => one(row, program, accountOf(row, program), true))}</div> }]),
      {
        key: 'last',
        header: t('web.chatPrograms.column.last'),
        cell: (row) => {
          const at = lastMessageOf(row)
          return <><Label>{t('web.chatPrograms.column.last')}</Label><span data-chat-last="">{!row.person && ['asked', 'refused'].includes(row.accounts[0]?.state ?? '') ? t('web.chatPrograms.person.asked') : at ? <time dateTime={at}>{formatRelative(at)}</time> : t('web.chatPrograms.person.never')}</span></>
        },
      },
    ]
  }, [programs, t])
  return (
    <SettingsCard id="chat-people" icon={Users} title={t('web.chatPrograms.people.title')} subtitle={t('web.chatPrograms.people.hint')} toolbar={(said?.total ?? 0) > 0 || text ? <ListSearch label={t('web.chatPrograms.people.search')} value={text} onChange={setText} /> : undefined}>
      <SettingsTable
        name="chat-people" className={LAYOUT} caption={t('web.chatPrograms.people.title')} columns={columns} snapshot={snapshot} rowKey={rowOf} rowLabel={(row) => (row.person ? nameOf(row.person, t) : `${t('web.chatPrograms.person.unknown')} ${row.accounts[0]?.name ?? ''}`)}
        emptyText={search ? t('web.settings.table.noMatch') : <ListEmpty icon={Users} title={t('web.chatPrograms.people.empty')}>{t('web.chatPrograms.people.emptyHint')}</ListEmpty>}
        onLoadMore={() => void list.loadMore()} onRetry={() => void (snapshot.status === 'error' ? list.load() : list.loadMore())}
      />
      {snapshot.status === 'ready' && snapshot.items.some((row) => row.accounts.some((account) => account.state === 'refused')) && <Notice tone="info">{t('web.chatPrograms.people.refusedHint')}</Notice>}
      {ends && <UnlinkDialog of={ends} onClose={() => setEnds(null)} onEnded={() => { setEnds(null); void list.refresh(); onUnlinked() }} />}
    </SettingsCard>
  )
}
