/**
 * The assistant of a project (STU-3, docs/agents/assistant.md): a person says what an agent shall do, and reads and takes what the assistant
 * proposes. The chat is on one side and the draft on the other. On a narrow window one of them shows at a time. The address keeps the chat and
 * what is open in the draft.
 */
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { useTranslation } from 'react-i18next'
import { PAGE_STACK } from '../layout'
import { FileCode, MessageSquareText } from 'lucide-react'
import type { StudioVersion } from '@nexgile/platform-client'
import { formatList } from '../../format'
import { RequestError } from '../../notifications/RequestError'
import { Notice } from '../../pages/page-parts'
import { codeOf } from '../../shell/errors'
import { useCurrentOrg } from '../../shell/OrgRoute'
import { platform } from '../../shell/platform'
import { navigateShell, useShellSearch, wayFromHere } from '../../shell/router'
import { ShellLink } from '../../shell/ShellLink'
import { AgentSetupCard } from '../../specs/agent/AgentSetupCard'
import { comparisonPath, FORMS } from '../changes/comparison'
import { LINK, Problem, Reading, SCROLLS } from '../changes/parts'
import { studioProjectPath } from '../paths'
import { focusLater, tellElsewhere, useShown, useStillAt, type TakeFocus } from '../meanwhile'
import { useNameInTitle } from '../project/title'
import type { ProjectViewProps } from '../project/views'
import { AssistantStore, writtenNow, type AssistantClient } from './assistant-store'
import { AttachedStore } from './attached'
import { ChatList, DeleteChat } from './ChatList'
import { Composer } from './Composer'
import { useGap } from '../gaps'
import { Conversation, liveWords } from './Conversation'
import { Draft, type DraftPlace } from './Draft'
import { keepUnsentDocuments, keepUnsentText, unsentText } from './unsent'
import { assistantProblem } from './words'
import { UseSign } from '../../budgets/OwnUse'

const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i
/** So near to the last line, in pixels, a person reads along, and the page follows the answer. */
const NEAR = 80

export default function AssistantView({ mayEdit, ...props }: ProjectViewProps & { client?: AssistantClient }) {
  const { t } = useTranslation()
  if (!mayEdit) return <div className={SCROLLS}><p className="text-label" data-assistant-closed="">{t('studio.assistant.notForRole')}</p></div>
  return <Assistant {...props} />
}

function Assistant({ project, version, files, read, findings, onReload, client = platform }: Omit<ProjectViewProps, 'mayEdit'> & { client?: AssistantClient }) {
  const { t } = useTranslation()
  const org = useCurrentOrg()
  const hasSystems = useGap('cnx', org.orgId)
  const search = useShellSearch()
  const query = useMemo(() => new URLSearchParams(search), [search])
  const wanted = query.get('chat') ?? ''
  const chatId = UUID.test(wanted) ? wanted.toLowerCase() : null

  const pathOfChat = useCallback((id: string | null, place: Readonly<Record<string, string | null | undefined>> = {}) => studioProjectPath(org.slug, project.id, 'assistant', { chat: id, ...place }), [org.slug, project.id])
  const missed = useRef<(error: unknown, chatId: string | null) => void>(() => {})
  missed.current = (error, of) => tellElsewhere(t, error, { to: pathOfChat(of), problemOf: () => assistantProblem(error) })
  const store = useMemo(() => new AssistantStore(client, org.orgId, project.id, (error, of) => missed.current(error, of)), [client, org.orgId, project.id])
  const { about, aboutError, chat, chatError, draft, draftError, doing, problem } = useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot)
  useShown(() => {
    store.begin()
    const again = () => {
      if (document.visibilityState !== 'visible') return
      void store.readAbout()
      void store.readChat()
    }
    document.addEventListener('visibilitychange', again)
    return () => {
      document.removeEventListener('visibilitychange', again)
      store.end()
    }
  }, [store])
  useEffect(() => store.open(chatId), [store, chatId])

  // The draft is compared with the newest version. So a newer one than that of the page is read, and a newer one of the page changes the draft.
  const draftVersion = draft?.version
  const reload = useRef(onReload)
  reload.current = onReload
  useEffect(() => {
    if (draftVersion === undefined || draftVersion === version) return
    if (draftVersion > version) void reload.current()
    else void store.readDraft()
  }, [store, draftVersion, version])
  const before = useMemo(() => (draftVersion === version ? { files, read, findings } : null), [draftVersion, version, files, read, findings])

  // --- What the person writes ------------------------------------------------------------------------------------------------------------

  const box = useRef<HTMLTextAreaElement>(null)
  const [texts, setTexts] = useState<Readonly<Record<string, string>>>({})
  const text = texts[chatId ?? ''] ?? unsentText(project.id, chatId)
  const setText = (next: string, of = chatId) => {
    setTexts((all) => ({ ...all, [of ?? '']: next }))
    keepUnsentText(project.id, of, next)
  }
  const attached = useMemo(() => new AttachedStore(client, org.orgId, project.id), [client, org.orgId, project.id])
  useSyncExternalStore(attached.subscribe, attached.getSnapshot, attached.getSnapshot)
  useEffect(() => () => attached.leave(), [attached])
  useEffect(() => attached.open(chatId), [attached, chatId])
  const waiting = attached.of(chatId)
  const isOpen = useStillAt('')
  const isStillThere = useStillAt(chatId ?? '')
  const [saved, setSaved] = useState<{ chatId: string; version: StudioVersion; errors: number } | null>(null)
  const send = async (body: Parameters<AssistantStore['send']>[0]) => {
    setSaved(null)
    const leadOn = wayFromHere()
    const id = await store.send(body)
    if (id === null) return false
    if (chatId === null && store.getSnapshot().chatId === id) leadOn(pathOfChat(id))
    return true
  }
  const sendText = async () => {
    const given = waiting.flatMap(({ document }) => document ?? [])
    const documents = given.map(({ id }) => id)
    const isSent = await send({ text: text.trim() === '' ? t('studio.assistant.documents.message', { documents: formatList(given.map(({ name }) => name)) }) : text, ...(documents.length > 0 && { documents }) })
    if (!isSent) return
    // Who left the assistant and came back may have written something else by now
    if (isOpen() || unsentText(project.id, chatId) === text) setText('', chatId)
    attached.sent(chatId)
  }

  // --- The draft -------------------------------------------------------------------------------------------------------------------------

  /** Of the last press about the draft, until the page says what became of it. */
  const taking = useRef<TakeFocus | null>(null)
  const take = async (some?: string[]) => {
    if (!draft || chatId === null) return
    taking.current = focusLater()
    const taken = await store.take(draft.revision, some)
    if (!taken) return
    setSaved({ chatId, version: taken.version, errors: taken.check?.errors ?? 0 })
    void onReload()
  }
  const isSaved = saved !== null && saved.chatId === chatId
  const savedLine = useRef<HTMLDivElement>(null)
  // The button that was pressed may be gone with the draft
  useEffect(() => {
    if (!isSaved) return
    taking.current?.(savedLine.current)
    taking.current = null
  }, [isSaved, saved])
  const ask = (words: string) => {
    setText(text.trim() === '' ? words : `${text.trimEnd()}\n${words}`)
    if (query.has('show')) navigateShell(pathOfChat(chatId))
    // On a narrow window the box is hidden until the chat shows again
    requestAnimationFrame(() => box.current?.focus())
  }

  const shown = query.get('show')
  const form = FORMS.find((one) => one === shown) ?? FORMS[0]
  const pathOf = useCallback(({ form: to = form, ...place }: DraftPlace) => pathOfChat(chatId, { show: to, ...place }), [pathOfChat, chatId, form])
  const line = Number(query.get('line'))
  const place = { form, file: query.get('file'), line: line > 0 ? line : null, workflow: query.get('workflow'), step: query.get('step'), side: query.get('side') === 'before' ? 'before' as const : 'after' as const }

  // --- The page --------------------------------------------------------------------------------------------------------------------------

  const messages = useMemo(() => chat?.messages ?? [], [chat])
  const isWriting = writtenNow(messages) !== undefined
  const readingAlong = useRef(true)
  const roll = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const { current } = roll
    if (current && readingAlong.current) current.scrollTop = current.scrollHeight
  }, [messages, doing])

  const ready = about?.readiness.ready !== false
  const sending = problem?.doing === 'send' || problem?.doing === 'stop' ? assistantProblem(problem.error) : null
  const deciding = problem?.doing === 'take' || problem?.doing === 'refuse' ? problem.error : null
  // The other window of the person was faster: the draft went, and with it the place that would say so
  const isGone = deciding !== null && draft === null && codeOf(deciding) === 'conflict'
  const goneLine = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!isGone) return
    (taking.current ?? focusLater(null))(goneLine.current)
    taking.current = null
    // Taken there, it is a newer version of the project
    void reload.current()
  }, [isGone])
  const composer = about && (ready ? (
    <div className="flex min-w-0 flex-col gap-2">
      {sending && !sending.silent && <RequestError problem={sending} />}
      {isGone && <div ref={goneLine} tabIndex={-1} className="rounded-md outline-none" data-draft-gone=""><RequestError problem={{ key: 'studio.assistant.errors.draftGone' }} /></div>}
      <Composer text={text} onText={(next) => setText(next)} isFirst={chatId === null} isWriting={isWriting} isSending={doing === 'send'} isStopping={doing === 'stop'} box={box}
        documents={waiting} onDocuments={(files) => attached.add(chatId, files, messages.reduce((sum, { documents }) => sum + documents.length, 0))} onRemoveDocument={(key) => attached.remove(chatId, key)}
        onSend={() => void sendText()} onStop={() => void store.stop()} sign={<UseSign orgId={org.orgId} slug={org.slug} works={['studio']} isWorking={isWriting} />} />
    </div>
  ) : <AgentSetupCard client={client} orgId={org.orgId} orgSlug={org.slug} readiness={about.readiness} onChanged={() => store.readAbout()} />)

  const summary = chat && (about?.chats.find(({ id }) => id === chatId) ?? chat.chat)
  useNameInTitle(chatId === null ? null : summary?.title ?? null)
  if (chatId === null) {
    return (
      <div className={SCROLLS} data-keeps-place="page" data-studio-assistant="" data-ready={about ? '' : undefined}>
        <div className={PAGE_STACK}>
          <div className="flex min-w-0 flex-col gap-1">
            <h2 tabIndex={-1} className="text-title font-semibold outline-none">{t('studio.assistant.title')}</h2>
            <p className="text-label text-secondary">{t('studio.assistant.intro')}</p>
          </div>
          {aboutError !== null && <Problem error={aboutError} onRetry={() => void store.readAbout()} />}
          {!about && aboutError === null && <Reading text={t('studio.assistant.reading')} />}
          {composer}
          {about && <ChatList chats={about.chats} pathOf={(id) => pathOfChat(id)} onRemove={(id) => store.remove(id)} />}
        </div>
      </div>
    )
  }

  const hasDraft = draft !== null
  const pane = hasDraft && query.has('show') ? 'draft' : 'chat'
  return (
    <div className="flex min-w-0 flex-1 flex-col min-[50rem]:min-h-0 min-[70rem]:flex-row" data-studio-assistant={chatId} data-ready={chat ? '' : undefined}>
      {hasDraft && (
        <nav aria-label={t('studio.assistant.panes.label')} className="flex min-w-0 gap-1 border-b border-border bg-background px-3 py-2 min-[70rem]:hidden">
          {([['chat', MessageSquareText, pathOfChat(chatId), t('studio.assistant.panes.chat')], ['draft', FileCode, pathOf({ form }), t('studio.assistant.panes.draft', { count: draft.files.length })]] as const).map(([name, Icon, href, label]) => (
            <ShellLink key={name} href={href} aria-current={name === pane ? 'page' : undefined} className={`inline-flex h-8 items-center gap-1.5 rounded-md px-2.5 text-label-sm font-medium hover:bg-fill-hover ${name === pane ? 'bg-fill-selected' : ''}`} data-assistant-pane={name}>
              <Icon aria-hidden="true" className="size-4" />{label}
            </ShellLink>
          ))}
        </nav>
      )}
      <section
        aria-label={t('studio.assistant.panes.chat')}
        className={`min-w-0 flex-1 flex-col bg-background min-[50rem]:min-h-0 min-[70rem]:flex ${pane === 'chat' ? 'flex' : 'hidden'} ${hasDraft ? 'min-[70rem]:w-[27rem] min-[70rem]:flex-none min-[70rem]:border-e min-[70rem]:border-border' : ''}`}
      >
        <div className="flex min-w-0 items-start gap-2 border-b border-border px-3 py-2 sm:px-4">
          <div className="min-w-0 flex-1">
            <ShellLink href={pathOfChat(null)} className={LINK} data-all-chats="">{t('studio.assistant.allChats')}</ShellLink>
            <h2 tabIndex={-1} dir="auto" className="line-clamp-2 text-label-sm font-semibold outline-none wrap-anywhere">{summary?.title ?? t('studio.assistant.title')}</h2>
          </div>
          {summary && (
            <DeleteChat
              chat={summary}
              onRemove={async (id) => {
                await store.remove(id)
                keepUnsentText(project.id, id, '')
                keepUnsentDocuments(project.id, id, [])
                if (isStillThere()) navigateShell(pathOfChat(null), { replace: true })
              }}
            />
          )}
        </div>
        <div
          ref={roll}
          onScroll={({ currentTarget: { scrollHeight, scrollTop, clientHeight } }) => { readingAlong.current = scrollHeight - scrollTop - clientHeight < NEAR }}
          className="flex min-w-0 flex-1 flex-col gap-4 px-3 py-4 sm:px-4 min-[50rem]:min-h-0 min-[50rem]:overflow-y-auto"
        >
          <div className="flex w-full max-w-full min-w-0 flex-col gap-4">
            {chatError !== null && <Problem error={chatError} onRetry={() => void store.readChat()} />}
            {!chat && chatError === null && <Reading text={t('studio.assistant.readingChat')} />}
            {chat && <Conversation place={{ orgId: org.orgId, projectId: project.id, chatId: chat.chat.id }} messages={messages} isSending={doing === 'send'} versionPath={(to) => comparisonPath(org.slug, project.id, { from: to > 1 ? to - 1 : null, to })} onAnswer={(answers) => void send({ answers })} onGoOn={() => void send({ text: t('studio.assistant.goOnText') })}
              proposals={hasSystems ? { files, ownHref: studioProjectPath(org.slug, project.id, 'map', { page: 'service' }), onUse: (words) => void send({ text: words }) } : null} />}
            {isSaved && (
              <div ref={savedLine} tabIndex={-1} className="rounded-md outline-none" data-assistant-saved={saved.version.version}>
                <Notice tone="info">
                  {t('studio.assistant.saved', { version: saved.version.version })} {saved.errors > 0 && `${t('studio.assistant.savedErrors', { count: saved.errors })} `}
                  <ShellLink href={studioProjectPath(org.slug, project.id)} className={LINK}>{t('studio.assistant.savedLook')}</ShellLink>
                </Notice>
              </div>
            )}
            {hasDraft && !isWriting && <ShellLink href={pathOf({ form })} className={`${LINK} min-[70rem]:hidden`} data-assistant-to-draft="">{t('studio.assistant.toDraft', { count: draft.files.length })}</ShellLink>}
            <p className="sr-only" aria-live="polite" data-assistant-live="">{liveWords(t, messages, hasDraft)}</p>
          </div>
        </div>
        {chat && <div className="border-t border-border bg-background px-3 py-3 sm:px-4"><div className="w-full min-w-0">{composer ?? <Reading text={t('studio.assistant.reading')} />}</div></div>}
      </section>
      {hasDraft && (
        <section aria-label={t('studio.assistant.draft.title')} className={`${SCROLLS} min-[70rem]:block ${pane === 'draft' ? '' : 'hidden'}`}>
          {draftError !== null && <Problem error={draftError} onRetry={() => void store.readDraft()} />}
          <Draft
            draft={draft} before={before} place={place} pathOf={pathOf} mapPath={studioProjectPath(org.slug, project.id, 'map')} isWriting={isWriting} doing={doing} problem={deciding}
            onTake={(some) => void take(some)} onRefuse={() => store.refuse(draft.revision)} onAsk={ask}
          />
        </section>
      )}
    </div>
  )
}
