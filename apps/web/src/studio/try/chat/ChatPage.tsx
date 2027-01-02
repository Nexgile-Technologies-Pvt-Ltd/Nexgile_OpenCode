/**
 * "Chat" under "Try it" (CHT-6, docs/agents/try-a-draft.md, "Talk with an agent"): a person talks with an agent of the draft, in an area for tests of a
 * connected Runtime. Up to four models get the same message side by side. The models, the person who is played and the place belong to the
 * conversation, so another one of them begins a new conversation; the version is the newest one with each message.
 */
import { Suspense, useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore, type RefObject } from 'react'
import { useTranslation } from 'react-i18next'
import { readOut } from '@nexgile/agent-spec/answer-text'
import { talkNamesPerson } from '@nexgile/agent-spec/changes'
import type { ReadResult } from '@nexgile/agent-spec/files'
import { type SheetWords, titleOrKind } from '@nexgile/agent-picture/sheets/card'
import { startOf } from '@nexgile/agent-spec/cut'
import type { TrySource } from '@nexgile/agent-spec/studio-link'
import { STUDIO_TRY_LIMITS, type StudioNewTry, type StudioRuntime, type StudioTry, type StudioTryMessageFile } from '@nexgile/platform-client'
import { isFocusLost } from '@nexgile/ui/focus-soon'
import { lazyPart } from '@nexgile/ui/lazy-part'
import { Notice, SecondaryButton } from '../../../pages/page-parts'
import { usePeriodicRefresh } from '../../../settings/components/use-periodic-refresh'
import { reasonOf } from '../../../shell/errors'
import { navigateShell } from '../../../shell/router'
import { ShellLink } from '../../../shell/ShellLink'
import { LoadingRows } from '../../../shell/LoadingState'
import { FOCUS, LINK, Problem, Reading, SaidHere } from '../../changes/parts'
import { asSent, isGiven, type GivenFile } from '../../given/given'
import type { FileDesk } from '../../given/kept-files'
import { useGap } from '../../gaps'
import type { StudioClient } from '../../home-store'
import { Segments } from '../../judges/parts'
import { usePress, useStillAt } from '../../meanwhile'
import { useKeptBar } from '../../kept-bar'
import { activeLanguage } from '../../../format'
import { PageCatch } from '../../../specs/components/PageCatch'
import { useMedia } from '../../../specs/hooks/use-media'
import { useOnce } from '../../once'
import { studioProjectPath } from '../../paths'
import { toldByPackage } from '../../edit/texts-known'
import { TablesCard } from '../../own-tables/TablesCard'
import { useNameInTitle } from '../../project/title'
import { useKept, useKeptFresh } from '../../tests/use-kept'
import { isGroup, isText, keepUnsent, unsentOf } from '../../unsent'
import { roleWords } from '../../words'
import { Refused } from '../parts'
import { type ChatStart, NEW_CHAT, type TryPlace } from '../place'
import { areasFor, type TryArea } from '../start'
import { NoArea, NotForRole, Ours } from '../StartForm'
import { goneOn, tryProblem } from '../words'
import { ChatList } from './ChatList'
import { ChatStore, type ChatSnapshot } from './chat-store'
import { modelWords } from './chat-words'
import { Column } from './Column'
import { Composer } from './Composer'
import { ASIDE_CARD, EXAMPLES_SHOWN, ExamplesCard } from './ExamplesCard'
import { MakeChatTest } from './MakeChatTest'
import { MarkDeskContext, useMarks } from './mark-desk'
import { newestRating } from './rating'
import { ADDRESS_FIELD, PlayedFields } from './Played'
import { Choice, Compare, TwoWays } from './Setup'
import { readOf, type VersionHere } from './sheets'
import { sheetWords } from './sheet-words'
import { SourceDialog } from './SourceDialog'
import { answerIn, asPlayed, isBusy, isNoAddress, isOpenTry, type PlayedAs, proposalsFor, rolesFor, talkersOf, toolOf, turnsOf, type TurnOfModel } from './talk'
import { TestsCard } from './TestsCard'
import { Instructions, ToldDialog } from './Told'
import { type Sheets, useSheets } from './use-sheets'
import { WasItRight } from './WasItRight'

export interface ChatPageProps {
  client: StudioClient
  params: { orgId: string; projectId: string }
  orgSlug: string
  /** The id of a conversation, or `new`. */
  chatId: string
  /** With what the new one begins, when the address says it. */
  begin: ChatStart | null
  /** The agent alone. */
  withAgent: string | null
  /** `studio.gaps.mdl`: models of a Runtime can come by the address, and one more has room. */
  takesModels: boolean
  read: ReadResult
  /** The version of `read`: the next message goes to it. */
  version: number
  mayEdit: boolean
  mayManageRuntimes: boolean
  isApart: (runtime: StudioRuntime) => boolean
  /** Null: nobody gives files here. */
  desk: FileDesk | null
  heading: RefObject<HTMLHeadingElement>
  hrefOf(to: Partial<TryPlace>): string
  onMove(): void
  onArrived(): void
  onReload(): Promise<void>
  onTestMade(path: string): void
}

/** With what a conversation begins. What is missing is the first one that there is. */
interface Wish extends PlayedAs { agent?: string; place?: string; role?: string; models?: readonly (string | null)[] }
interface Written { text: string; files: readonly GivenFile[]; wish: Wish }
const isWish = (kept: unknown): kept is Wish => isGroup(kept) && ['agent', 'place', 'role', 'name', 'email'].every((name) => kept[name] === undefined || isText(kept[name])) && (kept.models === undefined || (Array.isArray(kept.models) && kept.models.every((one) => one === null || isText(one))))
const isWritten = (kept: unknown): kept is Written => isGroup(kept) && isText(kept.text) && Array.isArray(kept.files) && kept.files.every(isGiven) && isWish(kept.wish)
const NOTHING: Written = { text: '', files: [], wish: {} }

/** What stands in the box of each conversation, also after another page and a reload. */
function useWritten(projectId: string, chatId: string): [Written, (next: Partial<Written>, of?: string) => void] {
  const place = (id: string) => `try.chat.${projectId}.${id}`
  const [all, setAll] = useState<Readonly<Record<string, Written>>>({})
  const kept = useMemo(() => unsentOf(place(chatId), isWritten) ?? NOTHING, [projectId, chatId]) // eslint-disable-line react-hooks/exhaustive-deps
  const now = all[chatId] ?? kept
  const write = (next: Partial<Written>, of = chatId) => {
    const whole = { ...(of === chatId ? now : (all[of] ?? unsentOf(place(of), isWritten) ?? NOTHING)), ...next }
    keepUnsent(place(of), whole.text === '' && whole.files.length === 0 && Object.keys(whole.wish).length === 0 ? null : whole)
    setAll((known) => ({ ...known, [of]: whole }))
  }
  return [now, write]
}

const REFRESH_MS = 15_000
const channel = (name: string) => new BroadcastChannel(name)
const EMPTY: ChatSnapshot = { chat: null, error: null }
const none = () => EMPTY
const never = () => () => {}
const placeKey = ({ runtimeId, area }: Pick<TryArea, 'runtimeId' | 'area'>) => `${runtimeId} ${area}`
/** Each file as a message has it. One that a step of an earlier try had is no file of a message. */
const filesToSend = (files: readonly GivenFile[]): StudioTryMessageFile[] => files.flatMap((file) => {
  if ('number' in file) return []
  const { path: _, ...sent } = asSent(file, ['message'])
  return [sent]
})
const COLUMNS: readonly string[] = ['', '', 'min-[60rem]:grid-cols-2', 'min-[60rem]:grid-cols-3', 'min-[60rem]:grid-cols-2 min-[90rem]:grid-cols-4']

export function ChatPage({ client, params, orgSlug, chatId, begin, withAgent, takesModels, read, version, mayEdit, mayManageRuntimes, isApart, desk, heading, hrefOf, onMove, onArrived, onReload, onTestMade }: ChatPageProps) {
  const { t } = useTranslation()
  const barRef = useKeptBar()
  const { model } = read.package
  const isNew = chatId === NEW_CHAT
  const most = takesModels ? STUDIO_TRY_LIMITS.chatModels : 3

  // --- What there is ----------------------------------------------------------------------------------------------------------------------

  const stores = useMemo(() => new Map<string, ChatStore>(), [client, params]) // eslint-disable-line react-hooks/exhaustive-deps -- another project has others
  const storeOf = useCallback((id: string) => {
    const known = stores.get(id) ?? new ChatStore({ client, params, channel }, id)
    stores.set(id, known)
    return known
  }, [stores, client, params])
  const store = isNew ? null : storeOf(chatId)
  const { chat, error } = useSyncExternalStore(store?.subscribe ?? never, store?.getSnapshot ?? none, store?.getSnapshot ?? none)
  useEffect(() => store?.start(), [store])
  useEffect(() => {
    const again = () => { if (document.visibilityState === 'visible') store?.read() }
    document.addEventListener('visibilitychange', again)
    return () => document.removeEventListener('visibilitychange', again)
  }, [store])
  const askRuntimes = useCallback((signal: AbortSignal) => client.call('studio.runtimes.list', { params: { orgId: params.orgId } }, { signal }), [client, params])
  const runtimes = useKept(mayEdit ? askRuntimes : null)
  const pathOf = useCallback((entry: { kind: string; id: string }) => studioProjectPath(orgSlug, params.projectId, 'map', { entry: `${entry.kind}/${entry.id}` }), [orgSlug, params.projectId])
  const asksTables = useMemo(() => Object.values(model.objects).some(({ questions }) => questions !== undefined), [model])
  const takesTables = useGap('dat', params.orgId)
  const isRated = takesTables && asksTables
  const hasReports = useGap('qua', params.orgId)
  const askExamples = useCallback((signal: AbortSignal) => client.call('studio.examples.list', { params, query: { limit: EXAMPLES_SHOWN } }, { signal }), [client, params])
  const examples = useKeptFresh(isRated ? askExamples : null)
  const marks = useMarks(client, params, isNew ? null : chatId, mayEdit, pathOf, examples.again)
  usePeriodicRefresh(() => {
    store?.read()
    if (isRated) examples.again()
    if (chat && !isBusy(chat)) marks?.again()
    if (!runtimes.reading) runtimes.again()
  }, REFRESH_MS)

  const [written, write] = useWritten(params.projectId, chatId)
  const { text, files, wish } = written
  const talkers = useMemo(() => talkersOf(model), [model])
  // It becomes the choice of this person, and the address goes back to the one of every new conversation: a reload must not undo what they change here
  useEffect(() => {
    if (!begin) return
    const own = talkers.find(({ id }) => id === begin.agent)?.model
    write({ wish: { agent: begin.agent, place: placeKey({ runtimeId: begin.runtime, area: begin.area }), models: begin.models.map((one) => (one === own ? null : one)).slice(0, most) } }, NEW_CHAT)
    navigateShell(hrefOf({ chat: NEW_CHAT }), { replace: true })
  }, [begin]) // eslint-disable-line react-hooks/exhaustive-deps -- once for each such address
  useEffect(() => {
    if (withAgent === null) return
    write({ wish: { ...wish, agent: withAgent } }, NEW_CHAT)
    navigateShell(hrefOf({ chat: NEW_CHAT }), { replace: true })
  }, [withAgent]) // eslint-disable-line react-hooks/exhaustive-deps -- the same
  const { ready, notReady } = useMemo(() => (runtimes.value ? areasFor(runtimes.value, isApart) : { ready: [], notReady: [] }), [runtimes.value, isApart])
  const places = ready.filter(({ takesChat }) => takesChat)
  const talker = isNew ? (talkers.find(({ id }) => id === wish.agent) ?? talkers[0] ?? null) : (talkers.find(({ id }) => id === chat?.agent) ?? null)
  const area = isNew ? (places.find((one) => placeKey(one) === wish.place) ?? places[0] ?? null) : (places.find((one) => chat && one.runtimeId === chat.runtime.id && one.area === chat.area) ?? null)
  const before = useMemo(() => (talker ? toldByPackage(model, talker) : ''), [model, talker])
  const roles = talker ? rolesFor(talker) : []
  const role = isNew ? (roles.find((one) => one === wish.role) ?? roles[0] ?? '') : (chat?.as.roles[0] ?? '')
  const isNamed = useMemo(() => talker !== null && talkNamesPerson(model, talker.id), [model, talker])
  const played = isNew ? (isNamed ? asPlayed(wish) : {}) : asPlayed(chat?.as ?? {})
  const known = (wish.models ?? []).filter((one) => one === null || area?.models.some((other) => other.role === one)).slice(0, most)
  // a role that somebody has just given comes with the next message of the Runtime
  const notKnown = takesModels && isNew && area && placeKey(area) === wish.place ? (wish.models ?? []).filter((one) => one !== null && !area.models.some(({ role: other }) => other === one)) : []
  const isAnother = takesModels && isNew && talker !== null && wish.agent !== undefined && talker.id !== wish.agent
  const isElsewhere = takesModels && isNew && area !== null && wish.place !== undefined && placeKey(area) !== wish.place
  const models: readonly (string | null)[] = isNew ? (known.length > 0 ? known : [null]) : (chat?.models ?? [null])
  const notThisOne = (): string => {
    const { title: wished } = Object.hasOwn(model.agents, wish.agent!) ? model.agents[wish.agent!]! : { title: null }
    return wished === null ? t('studio.try.chat.noAgent', { agent: wish.agent, now: talker!.title }) : t('studio.try.chat.silentAgent', { agent: wished, now: talker!.title })
  }
  const nameOf = (one: string | null) => modelWords(t, one, talker, area ?? null)
  const agentTitle = (id: string) => (Object.hasOwn(model.agents, id) ? model.agents[id]!.title : id)

  const isReady = isNew ? !mayEdit || runtimes.value !== null : chat !== null
  // "Forward" from the list to a conversation: the page stays, and the link that had the focus is gone with the list
  const shownChat = useRef(chatId)
  useEffect(() => {
    if (shownChat.current !== chatId && isFocusLost()) onMove()
    shownChat.current = chatId
  }, [chatId, onMove])
  useEffect(() => { if (isReady) onArrived() }, [isReady, chatId, onArrived])
  const title = isNew ? null : chat ? (startOf(chat.turns[0]!.text.replace(/\s+/g, ' ').trim(), STUDIO_TRY_LIMITS.chatTitle) || t('studio.try.chat.list.onlyFile')) : undefined
  useNameInTitle(title === null ? t('studio.try.chat.new') : title === undefined && error !== null ? null : title)

  // --- What stands beside the conversation ------------------------------------------------------------------------------------------------------

  const talks = useMemo(() => (chat ? chat.models.map((one) => ({ role: one, turns: turnsOf(chat, one) })) : []), [chat])
  const isBeside = useMedia('(min-width: 70rem)')
  const [heard, setHeard] = useState('')
  const wordsOfSheets = useMemo(() => sheetWords(t, activeLanguage()), [t])
  const onSheet = useCallback(({ title: of, kind, version: made }: VersionHere) => setHeard(t('studio.try.beside.arrived', { title: titleOrKind(of, kind, wordsOfSheets), version: made })), [t, wordsOfSheets])
  const sheets = useSheets({ client, params, chatId, columns: talks, isBeside, onArrived: onSheet })
  const { open: openSheet } = sheets
  const turnsOfSheet = talks.find((one) => one.role === openSheet?.model)?.turns ?? []
  const [source, setSource] = useState<TrySource | null>(null)

  // --- What the person does ---------------------------------------------------------------------------------------------------------------

  const box = useRef<HTMLTextAreaElement>(null)
  const once = useOnce()
  const press = usePress(tryProblem)
  const isStillThere = useStillAt(chatId)
  const [sending, setSending] = useState<{ text: string; files: readonly StudioTryMessageFile[]; models: readonly (string | null)[]; of: string } | null>(null)
  const [refused, setRefused] = useState<{ of: string; error: unknown } | null>(null)
  const [isStopping, setStopping] = useState(false)
  const [isReloading, setReloading] = useState(false)
  /** The conversation from which the person came here by another choice. */
  const [cameFrom, setCameFrom] = useState<string | null>(null)
  const isOnItsWay = sending !== null && sending.of === chatId
  const isWriting = chat !== null && isBusy(chat)
  const last = chat?.turns.at(-1)

  /** A message goes to these models: the first one, the next one, or the last one once more to a model that has no answer. */
  const send = async (message: { text: string; files: readonly StudioTryMessageFile[] }, to: readonly (string | null)[], isOfBox: boolean) => {
    const at = isNew ? (area && { runtimeId: area.runtimeId, area: area.area }) : chat && { runtimeId: chat.runtime.id, area: chat.area }
    const agent = isNew ? talker?.id : chat?.agent
    if (!at || agent === undefined || sending) return
    if (isNew && isNamed && isNoAddress(wish)) return document.getElementById(ADDRESS_FIELD)?.focus()
    const beside = last ? sheets.forMessage(to) : undefined
    const body: StudioNewTry = {
      ...at, version, start: { kind: 'agent', id: agent }, models: [...to],
      chat: { text: message.text, ...(message.files.length > 0 && { files: [...message.files] }), ...(last ? { after: last.group } : { as: { roles: [role], ...played } }), ...(beside && { sheets: beside }) },
    }
    const now = press()
    setSending({ ...message, models: to, of: chatId })
    setRefused(null)
    setCameFrom(null)
    try {
      const { tries } = await once(body, (idempotencyKey) => client.call('studio.tries.start', { params, body }, { idempotencyKey }))
      const id = tries[0]!.chat!.id
      if (beside) sheets.sent(to, tries)
      storeOf(id).sent(tries, { ...message, as: chat?.as ?? { roles: [role], ...played }, version })
      if (isOfBox) write({ text: '', files: [] })
      if (isNew && isStillThere()) navigateShell(hrefOf({ chat: id }))
    } catch (caught) {
      setRefused({ of: chatId, error: caught })
      now.failed(caught)
      // somebody else wrote in it, or something about the Runtime is another one by now
      if (reasonOf(caught)) {
        store?.read()
        runtimes.again()
      }
    }
    setSending(null)
  }
  const stop = async () => {
    const now = press()
    setStopping(true)
    setRefused(null)
    const running = (chat?.turns ?? []).flatMap(({ answers }) => answers.map((one) => one.try)).filter(isOpenTry)
    const ends = await Promise.allSettled(running.map(({ id }) => client.call('studio.tries.stop', { params: { ...params, tryId: id } })))
    const failed = ends.find((end) => end.status === 'rejected')
    if (failed) {
      setRefused({ of: chatId, error: failed.reason })
      now.failed(failed.reason)
    }
    for (const { id } of running) store?.now(id)
    setStopping(false)
  }
  /** Another agent, model, person or place has not heard what was said here. */
  const choose = (next: Wish) => {
    setRefused(null)
    if (isNew) return write({ wish: { ...wish, ...next } })
    write({ text, files, wish: { agent: chat?.agent, ...(area && { place: placeKey(area) }), role, models, ...played, ...next } }, NEW_CHAT)
    setCameFrom(chatId)
    navigateShell(hrefOf({ chat: NEW_CHAT }))
  }
  const goOnWith = async () => {
    setReloading(true)
    await onReload().catch(() => {})
    setReloading(false)
    box.current?.focus()
  }
  const propose = (message: string) => {
    write({ text: message })
    box.current?.focus()
  }

  // --- The page ---------------------------------------------------------------------------------------------------------------------------

  const [shown, setShown] = useState(0)
  const column = Math.min(shown, models.length - 1)
  const [isTold, setTold] = useState(false)
  const [isTest, setTest] = useState(false)
  const columns = models.map((one) => ({ role: one, title: nameOf(one), turns: chat ? turnsOf(chat, one) : [] }))
  const answered = columns.some(({ turns }) => turns.some(({ answer }) => answer.try.state === 'done'))
  const newest = Math.max(version, chat?.newestVersion ?? 0)
  const isGone = !isNew && chat !== null && talker === null
  const isFull = chat !== null && (last?.turn ?? 0) >= STUDIO_TRY_LIMITS.chatTurns
  const isAway = !isNew && chat !== null && runtimes.value !== null && area === null
  const inTheWay = isGone ? t('studio.try.chat.agentGone', { agent: agentTitle(chat!.agent) }) : isFull ? t('studio.try.refused.mostMessages', { max: STUDIO_TRY_LIMITS.chatTurns }) : isAway ? t('studio.try.chat.away', { runtime: chat!.runtime.name, area: chat!.area }) : null
  const mayTalk = mayEdit && (isNew ? talker !== null && area !== null : chat !== null)
  const locked = isOnItsWay
  const rating = marks && models.length === 1 ? newestRating(columns[0]!.turns, model) : null
  const announced = useAnnounced(columns.map(({ title: of, turns }) => ({ title: of, last: turns.at(-1) })))

  return (
    <MarkDeskContext.Provider value={isRated ? marks : null}>
    <div className="flex min-w-0 flex-1 flex-col bg-background text-label min-[50rem]:min-h-0 min-[50rem]:overflow-y-auto min-[70rem]:flex-row min-[70rem]:overflow-hidden" data-keeps-place="page" data-try-view="chat" data-chat={chatId} data-ready={isReady ? '' : undefined}>
      <div className="flex min-w-0 flex-col gap-3 px-4 py-3 sm:px-8 sm:py-4 min-[70rem]:min-h-0 min-[70rem]:flex-1 min-[70rem]:overflow-y-auto min-[70rem]:px-6">
        <div className="flex min-w-0 flex-wrap items-center justify-between gap-x-4 gap-y-2">
          <TwoWays now="chat" hrefOf={hrefOf} onMove={onMove} />
          {mayTalk && <Compare agent={talker} area={area} models={models} most={most} disabled={locked} onChange={(next) => choose({ models: next })} />}
        </div>
        {!isNew && <p><ShellLink href={hrefOf({ chat: NEW_CHAT })} onClick={onMove} className={LINK} data-all-chats="">{t('studio.try.chat.all')}</ShellLink></p>}
        {!mayEdit && isNew && <NotForRole />}
        {runtimes.error !== null && <Problem error={runtimes.error} onRetry={runtimes.again} />}
        {mayEdit && isNew && !runtimes.value && runtimes.error === null && <LoadingRows label={t('studio.try.reading')} />}
        {mayEdit && isNew && talkers.length === 0 && <NobodyTalks agents={Object.values(model.agents)} pathOf={(id) => studioProjectPath(orgSlug, params.projectId, 'code', { file: `agents/${id}.yaml` })} />}
        {mayEdit && isNew && runtimes.value && places.length === 0 && (ready.length === 0 ? <NoArea notReady={notReady} before={null} orgSlug={orgSlug} mayManage={mayManageRuntimes} /> : <NobodyThere ready={ready} />)}
        {!isNew && !chat && (error === null ? <Reading text={t('studio.try.chat.opening')} /> : <Problem error={error} onRetry={store!.read} />)}
        <h2 ref={heading} tabIndex={-1} dir="auto" className={`min-w-0 shrink-0 font-semibold outline-none wrap-anywhere ${isNew ? (mayTalk ? 'text-label-lg' : 'sr-only') : 'line-clamp-2'}`} data-chat-title="">
          {isNew ? (talker ? t('studio.try.chat.with', { agent: talker.title }) : t('studio.try.chat.new')) : (title ?? '')}
        </h2>
        <SaidHere>
          {mayTalk && isAnother && <Notice tone="info"><span data-no-agent="">{notThisOne()}</span></Notice>}
          {mayTalk && isElsewhere && <Notice tone="info"><span data-not-there="">{t('studio.try.chat.notThere', { area: wish.place!.slice(wish.place!.indexOf(' ') + 1), now: area.area })}</span></Notice>}
          {mayTalk && notKnown.length > 0 && <Notice tone="info"><span data-not-known={notKnown.length}>{t('studio.try.chat.notKnown', { count: notKnown.length, roles: notKnown.join(', '), area: area!.area })}</span></Notice>}
          {isNew && cameFrom !== null && <Notice tone="info"><span data-began-anew="">{t('studio.try.chat.anew')}</span>{' '}<ShellLink href={hrefOf({ chat: cameFrom })} onClick={onMove} className={LINK}>{t('studio.try.chat.backToIt')}</ShellLink></Notice>}
          {!isNew && mayEdit && newest > version && (
            <Notice tone="info">
              <span data-newer-version={newest}>{t('studio.try.chat.newer', { version: newest, now: version })}</span>{' '}
              <button type="button" disabled={isReloading} onClick={() => void goOnWith()} className={`${LINK} disabled:opacity-50`} data-go-on-with={newest}>{t('studio.try.chat.goOnWith', { version: newest })}</button>
            </Notice>
          )}
        </SaidHere>
        {(mayTalk || chat) && (
          <>
            {models.length > 1 && <div className="min-[60rem]:hidden"><Segments label={t('studio.try.chat.whichModel')} name="chat-column" value={String(column)} options={columns.map(({ title: of }, index) => [String(index), <span key={index} dir="auto" className="wrap-anywhere">{of}</span>] as const)} onChange={(index) => setShown(Number(index))} /></div>}
            <div className={`grid min-w-0 gap-4 ${COLUMNS[models.length] ?? ''} ${isNew ? '' : 'min-[70rem]:min-h-80 min-[70rem]:flex-1 min-[70rem]:auto-rows-fr'}`} data-chat-columns={models.length}>
              {isNew && !isOnItsWay ? columns.map(({ role: one, title: of }, index) => (
                <section key={one ?? ''} className={`min-w-0 flex-col gap-1 rounded-lg border border-border bg-background px-4 py-3 min-[60rem]:flex ${index === column ? 'flex' : 'hidden'}`} data-chat-column={one ?? ''}>
                  <h3 dir="auto" className="font-semibold wrap-anywhere">{of}</h3>
                  <p className="text-secondary">{t(index === 0 ? 'studio.try.chat.first' : 'studio.try.chat.firstBeside')}</p>
                </section>
              )) : columns.map(({ role: one, title: of, turns }, index) => (
                <Column
                  key={one ?? ''} client={client} params={params} model={model} title={of} role={one} turns={turns} error={error} mayEdit={mayEdit} isShown={index === column}
                  sending={isOnItsWay && sending.models.includes(one) ? sending : null} onAsked={store?.now ?? noop} sheets={sheets.cardsOf(one)}
                  onAgain={mayTalk && !isWriting && sending === null && inTheWay === null ? (turn: TurnOfModel) => void send({ text: turn.text, files: turn.files }, [one], false) : null}
                />
              ))}
            </div>
          </>
        )}
        {mayTalk && (
          <div ref={barRef} data-kept-bar="" className="kept-bar sticky bottom-0 z-10 -mx-4 flex min-w-0 flex-col gap-2 bg-background px-4 pt-1 pb-2 sm:-mx-8 sm:px-8 min-[70rem]:static min-[70rem]:mx-0 min-[70rem]:px-0 min-[70rem]:pb-0" data-chat-below="">
            {talker && inTheWay === null && (
              <div className={`min-w-0 flex-wrap items-center gap-2 text-label-sm sm:flex ${isNew ? 'flex' : 'hidden'}`} role="group" aria-label={t('studio.try.chat.proposals')}>
                <span aria-hidden="true" className="text-secondary">{t('studio.try.chat.proposals')}</span>
                {proposalsFor(talker, t('studio.try.chat.escape')).map((one) => (
                  <button key={one} type="button" disabled={isOnItsWay} onClick={() => propose(one)} dir="auto" className={`min-h-7 max-w-full min-w-0 rounded-full border border-border bg-background px-3 py-0.5 text-start font-medium wrap-anywhere hover:border-accent hover:bg-fill-hover disabled:opacity-50 pointer-coarse:min-h-9 ${FOCUS}`} data-proposal="">{one}</button>
                ))}
              </div>
            )}
            {inTheWay !== null && <Notice tone="info"><span dir="auto" className="wrap-anywhere" data-in-the-way="">{inTheWay}</span></Notice>}
            {refused?.of === chatId && <Refused error={refused.error} />}
            {(openSheet || sheets.waiting > 0) && <AlongWith sheets={sheets} words={wordsOfSheets} />}
            <Composer
              key={chatId} text={text} onText={(next) => write({ text: next })} files={files} onFiles={(next) => write({ files: next })} desk={area?.takesFiles ? desk : null} isWithoutFiles={desk !== null && area !== null && !area.takesFiles}
              who={roleWords(role)} notNow={inTheWay} isWriting={isWriting} isSending={isOnItsWay} isStopping={isStopping} box={box} onSend={() => void send({ text, files: filesToSend(files) }, models, true)} onStop={() => void stop()}
            />
          </div>
        )}
        <p className="sr-only" aria-live="polite" data-chat-live="">{announced}</p>
        <p className="sr-only" aria-live="polite" data-sheet-live="">{heard}</p>
        {isNew && <ChatList client={client} params={params} model={model} refreshMs={REFRESH_MS} hrefOf={hrefOf} onMove={onMove} onRead={noop} />}
      </div>
      {openSheet && sheets.isShown && (
        <PageCatch address={`${chatId} ${openSheet.model ?? ''} ${openSheet.sheet}`} onFailed={noop}>
          <Suspense fallback={isBeside ? <div className="min-[70rem]:w-[min(48%,46rem)] min-[70rem]:shrink-0 min-[70rem]:border-s min-[70rem]:border-border"><LoadingRows className="p-4" label={t('studio.try.beside.reading')} /></div> : null}>
            <SheetPanel
              sheets={sheets} chatId={chatId} open={openSheet} isBeside={isBeside} mayChange={mayTalk && inTheWay === null} isWriting={isOnItsWay || turnsOfSheet.some(({ answer }) => isOpenTry(answer.try))}
              cited={(receipt) => readOf(receipt, turnsOfSheet)} onSource={setSource} onSay={setHeard}
            />
          </Suspense>
        </PageCatch>
      )}
      {/* where there is no room for both, what somebody looks at has it */}
      {(mayTalk || chat) && !(openSheet && sheets.isShown && isBeside) && (
        <aside aria-label={t('studio.try.chat.beside')} className="flex min-w-0 flex-col gap-5 border-border px-4 py-4 sm:px-8 max-[70rem]:border-t min-[70rem]:w-80 min-[70rem]:shrink-0 min-[70rem]:overflow-y-auto min-[70rem]:border-s min-[70rem]:px-5" data-chat-beside="">
          {isRated && (
            <>
              {(rating || !isNew) && (
                <section className={ASIDE_CARD} data-chat-part="right">
                  {rating ? <WasItRight {...rating} look="card" /> : (
                    <>
                      <h2 className={PART}>{t('studio.try.right.title')}</h2>
                      <p className="text-label-sm text-secondary">{t(models.length > 1 ? 'studio.try.right.below' : 'studio.try.right.notYet')}</p>
                    </>
                  )}
                  {marks && marks.marks === null && marks.error !== null && <Problem error={marks.error} onRetry={marks.again} />}
                </section>
              )}
              <ExamplesCard examples={examples} hrefOf={pathOf} allHref={studioProjectPath(orgSlug, params.projectId, 'map', { state: 'all', kind: 'example' })} />
            </>
          )}
          {takesTables && (
            <TablesCard
              client={client} params={params} read={read} version={version} mayAdd={mayEdit} agent={talker?.id ?? null} role={role || null}
              hrefOf={pathOf} allHref={studioProjectPath(orgSlug, params.projectId, 'map', { state: 'all', kind: 'object' })} onReload={onReload}
            />
          )}
          {isRated && <TestsCard client={client} params={params} model={model} version={version} hasReports={hasReports} href={studioProjectPath(orgSlug, params.projectId, 'tests')} />}
          <section className="flex min-w-0 flex-col gap-2" data-chat-part="told">
            <h2 className={PART}>{t('studio.try.chat.told.title')}</h2>
            <Instructions key={`${chatId} ${column}`} client={client} params={params} answer={columns[column]!.turns.at(-1)?.answer ?? null} before={before} />
            {columns[column]!.turns.length > 0 && <button type="button" onClick={() => setTold(true)} className={`${LINK} w-fit text-start`} data-show-told="">{t('studio.try.chat.told.show')}</button>}
          </section>
          <section className="flex min-w-0 flex-col gap-2" data-chat-part="who">
            <h2 className={PART}>{t('studio.try.chat.who.title')}</h2>
            {mayTalk && isNew ? <Choice label={t('studio.try.chat.who.title')} name="role" value={role} options={roles.map((one) => [one, t('studio.try.chat.who.one', { role: one })])} disabled={locked} onChange={(next) => choose({ role: next })} />
              : mayTalk && roles.length > 1 ? <Choice label={t('studio.try.chat.who.title')} name="role" value={role} options={[...new Set([...roles, role])].map((one) => [one, t('studio.try.chat.who.one', { role: one })])} disabled={locked} onChange={(next) => choose({ role: next })} />
              : <p dir="auto" className="wrap-anywhere" data-chat-only="role">{t('studio.try.chat.who.one', { role })}</p>}
            {isNew ? isNamed && mayTalk && <PlayedFields played={{ name: wish.name, email: wish.email }} disabled={locked} onChange={choose} />
              : (played.name || played.email) && <p dir="auto" className="wrap-anywhere" data-chat-only="played">{[played.name, played.email].filter(Boolean).join(', ')}</p>}
            <p className="text-label-sm text-secondary">{t('studio.try.chat.who.about')}</p>
          </section>
          {mayTalk && talkers.length > 1 && (
            <section className="flex min-w-0 flex-col gap-2" data-chat-part="agent">
              <h2 className={PART}>{t('studio.try.chat.agent')}</h2>
              <Choice label={t('studio.try.chat.agent')} name="agent" value={talker?.id ?? chat?.agent ?? ''} options={[...talkers.map(({ id, title: of }) => [id, of] as const), ...(isGone ? [[chat!.agent, agentTitle(chat!.agent)] as const] : [])]} disabled={locked} onChange={(next) => choose({ agent: next, role: undefined })} />
            </section>
          )}
          <section className="flex min-w-0 flex-col gap-2" data-chat-part="where">
            <h2 className={PART}>{t('studio.try.start.where')}</h2>
            {mayTalk && area ? <Choice label={t('studio.try.start.where')} name="place" value={placeKey(area)} options={places.map((one) => [placeKey(one), t(one.isOurs ? 'studio.try.start.placeOfOurs' : 'studio.try.start.place', { runtime: one.runtime, area: one.area })])} disabled={locked} onChange={(next) => choose({ place: next })} />
              : chat && <p dir="auto" className="wrap-anywhere" data-chat-only="place">{t('studio.try.start.place', { runtime: chat.runtime.name, area: chat.area })}</p>}
            <p className="text-label-sm text-secondary">{t('studio.try.start.onlyTests')}</p>
            {area?.isOurs && <Ours hasOwn={places.some(({ isOurs }) => !isOurs)} orgSlug={orgSlug} mayManage={mayManageRuntimes} />}
          </section>
          {chat && mayEdit && (
            <section className="flex min-w-0 flex-col gap-2" data-chat-part="keep">
              <h2 className={PART}>{t('studio.try.chat.keep.title')}</h2>
              <p className="text-label-sm text-secondary">{t('studio.try.chat.keep.about')}</p>
              <SecondaryButton onClick={() => setTest(true)} disabled={isWriting || !answered} data-make-test="">{t('studio.try.chat.test.make')}</SecondaryButton>
            </section>
          )}
          {chat && <p className="text-label-sm text-secondary" data-chat-gone="">{t('studio.try.chat.gone', { count: STUDIO_TRY_LIMITS.days, time: goneOn(chat.turns[0]!.answers[0]!.try) })}</p>}
        </aside>
      )}
      {source && <SourceDialog source={source} tool={toolOf(source, turnsOfSheet.flatMap(({ answer }) => (answer.seen ? [answerIn(answer.seen)] : [])))} model={model} onClose={() => setSource(null)} />}
      {isTold && chat && <ToldDialog client={client} params={params} chat={chat} model={models[column] ?? null} nameOf={nameOf} onClose={() => setTold(false)} />}
      {isTest && chat && <MakeChatTest client={client} params={params} read={read} version={version} chat={chat} model={models[column] ?? null} nameOf={nameOf} title={title ?? ''} onClose={() => setTest(false)} onMade={(path) => { setTest(false); onTestMade(path) }} />}
    </div>
    </MarkDeskContext.Provider>
  )
}

/** The pane with its charts and tables: most people who try an agent never open it. */
const SheetPanel = lazyPart(() => import('./SheetPanel').then((module) => ({ default: module.SheetPanel })))
const PART = 'text-label font-semibold'

/** What goes to the agent with the next message beside its words: the sheet that is open, and what the person has changed by hand. */
function AlongWith({ sheets: { open, versions, leave, waiting }, words }: { sheets: Sheets; words: SheetWords }) {
  const { t } = useTranslation()
  const one = open && versions.find(({ version }) => version === open.version)
  return (
    <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 text-label-sm text-secondary" data-along-with="">
      {one && <p dir="auto" className="min-w-0 wrap-anywhere" data-open-sheet={one.version}>{t('studio.try.beside.open', { title: titleOrKind(one.title, one.kind, words), version: one.version })}</p>}
      {one && <button type="button" onClick={leave} className={LINK} data-leave-sheet="">{t('studio.try.beside.leave')}</button>}
      {waiting > 0 && <p data-changes-wait={waiting}>{t('studio.try.beside.changes', { count: waiting })}</p>}
    </div>
  )
}
const noop = () => {}

/** Says an answer once when it is whole, for somebody who does not see it. Those that were there when the page opened are not said. */
function useAnnounced(columns: ReadonlyArray<{ title: string; last: TurnOfModel | undefined }>): string {
  const { t } = useTranslation()
  const seenOpen = useRef(new Set<string>())
  const over: Array<{ title: string; one: StudioTry; text: string }> = []
  for (const { title, last } of columns) {
    if (!last) continue
    const { try: one, seen } = last.answer
    if (isOpenTry(one)) seenOpen.current.add(one.id)
    else if (seenOpen.current.has(one.id) && seen) over.push({ title, one, text: readOut(answerIn(seen).text) })
  }
  return over.map(({ title, one, text }) => t(one.state === 'done' ? 'studio.try.chat.said' : 'studio.try.chat.saidNothing', { model: title, text: startOf(text, 500) })).join(' ')
}

/** No agent of the project says who may talk with it. */
function NobodyTalks({ agents, pathOf }: { agents: ReadonlyArray<{ id: string; title: string }>; pathOf(id: string): string }) {
  const { t } = useTranslation()
  return (
    <div className="flex min-w-0 flex-col gap-2 rounded-md border border-border p-3" data-nobody-talks={agents.length}>
      <p className="font-medium">{t(agents.length === 0 ? 'studio.try.chat.none.noAgent' : 'studio.try.chat.none.title')}</p>
      {agents.length > 0 && (
        <>
          <p>{t('studio.try.chat.none.about')}</p>
          <pre dir="ltr" tabIndex={0} role="group" aria-label={t('studio.try.chat.none.example')} className={`min-w-0 overflow-x-auto rounded-md border border-border bg-sunken p-2 font-mono text-[0.75rem] leading-5 ${FOCUS}`}>{EXAMPLE}</pre>
          <ul className="flex list-disc flex-col gap-1 ps-5">{agents.map(({ id, title }) => <li key={id}><ShellLink href={pathOf(id)} dir="auto" className={LINK} data-open-agent={id}>{title}</ShellLink></li>)}</ul>
        </>
      )}
    </div>
  )
}
/** The least that the package format asks for. */
const EXAMPLE = `chat:
  open_to: [role:employee]
  time_zone: Europe/Berlin
  keep: 30d
  max_turns: 100
  budget: { money: { amount: "2.00", currency: EUR } }`

/** There are areas for tests, and in none of them can people talk with an agent. */
function NobodyThere({ ready }: { ready: readonly TryArea[] }) {
  const { t } = useTranslation()
  return (
    <div className="flex min-w-0 flex-col gap-2 rounded-md border border-border p-3" data-no-chat-area={ready.length}>
      <p className="font-medium">{t('studio.try.chat.noPlace.title')}</p>
      <ul className="flex list-disc flex-col gap-1 ps-5">
        {ready.map((one) => <li key={placeKey(one)} dir="auto" className="wrap-anywhere">{t(one.isOurs ? 'studio.try.chat.noPlace.ours' : 'studio.try.chat.noPlace.one', { runtime: one.runtime, area: one.area })}</li>)}
      </ul>
    </div>
  )
}
