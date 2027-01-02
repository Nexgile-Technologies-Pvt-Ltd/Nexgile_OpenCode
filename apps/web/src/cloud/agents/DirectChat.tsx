import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { useTranslation } from 'react-i18next'
import { i18n } from '@nexgile/shared/i18n'
import { ChevronDown, DatabaseZap, Folder, LoaderCircle, ShieldCheck, Terminal, X } from 'lucide-react'
import { createIdempotencyKey, type CoworkCodePlace, type CoworkModels } from '@nexgile/platform-client'
import { FreeFormInput } from '@/components/app-shell/input/FreeFormInput'
import { withoutEmptyFormLines } from '@/components/app-shell/input/PromptHintLine'
import type { RichTextInputHandle } from '@/components/ui/rich-text-input'
import { NewChatEmptyState } from '@/components/app-shell/chat-display/TranscriptStates'
import { NewChatSuggestions } from '@/components/app-shell/chat-display/NewChatSuggestions'
import { MessageRuleBeforeSend } from '@/components/app-shell/input/structured/MessageRuleRequest'
import { pickNewChatSuggestions, newChatSuggestionMessage } from '@/components/app-shell/chat-display/new-chat-suggestions'
import { UnderRulesNote } from '@nexgile/ui/chat/under-rules-note'
import { TextWithSigns } from '@nexgile/ui/hidden-sign'
import { Notice } from '../../pages/page-parts'
import { AnswerMarkdown } from '../../specs/agent/chat/AnswerMarkdown'
import { withMapStrings } from '../../app-strings'
import { platform } from '../../shell/platform'
import { navigateShell, workspaceVisibility } from '../../shell/router'
import { ShellLink } from '../../shell/ShellLink'
import { useSetFlag } from '../../shell/flags'
import { orgDictation } from '../../dictation/host'
import { settingsPath } from '../../settings/registry'
import { workspacePath, usagePath } from './agents-model'
import { addFiles } from './chat-files'
import { allowAnswersInWorkspace, ANSWERS_IN_WORKSPACE, contextForWorkspace, mayAnswerInWorkspace, ownWords, type Draft, type Turn } from './direct-chat'
import { CodeAnswer, LooksNow } from './code-chat/CodeAnswer'
import { repositoryToGoOn } from './code-chat/code-chat'
import { LookIn } from './code-chat/LookIn'
import { PlacePanel } from './code-chat/PlacePanel'
import { onHomeMessage, takeHomeMessage } from './direct-home'
import { CHAT_START_TIMEOUT_MS, ChatProblem, StartClock } from './chat-start'
import { defaultSettings, keepLimit } from './chat-settings'
import { openChatWorkspace } from './chat-workspace'
import { isPersonalWorkspace } from './personal-workspace'
import { workspaceWith } from './repository-search'
import { executeInChat } from './first-message'
import { leaveLineQuietly, MessageInLine } from './MessageInLine'
import { usePanelInSight } from './take-focus'
import { workspacesStoreFor } from './workspaces-store'
import { CodePicker } from './CodePicker'
import { ChatSetForYou } from './ChatSetForYou'
import { MODEL_CONNECT_ACTION, NoModelNote, useMissingModel } from './NoModelNote'
import { DirectChatHeader } from './DirectChatHeader'
import { useTalkSwitch } from '../../talk/host'
import type { Props } from './DirectChatMenu'
import type ConnectHere from './ConnectHere'
import { NewInCowork } from '../tours'
import { UseSign } from '../../budgets/OwnUse'
import { useMedia } from '../../specs/hooks/use-media'
import './direct-chat.css'
import './home-chat.css'

// USE-10: an answer of the company map, with its texts, for whoever asks for a number
const AskedInChat = lazy(withMapStrings(i18n, () => import('../../company-map/ask/AskedInChat')))
const suggestions = pickNewChatSuggestions([])

export default function DirectChat({ book, org, orgId, userId, slug, mayCreate, mayConnect }: Props) {
  const { t } = useTranslation()
  const { active, pending, error, asks, draft, repository, lost, look, storageFailed, retryExecution, modelId, selection } = useSyncExternalStore(book.subscribe, book.snapshot)
  const store = workspacesStoreFor(orgId)
  const { items } = useSyncExternalStore(store.subscribe, store.getSnapshot)
  const [settings, setSettings] = useState(defaultSettings)
  const [panel, setPanel] = useState<'repository' | 'model' | 'mode' | null>(null)
  const [models, setModels] = useState<CoworkModels>()
  const [fileError, setFileError] = useState('')
  const [connecting, setConnecting] = useState<{ Form: typeof ConnectHere; from: HTMLButtonElement; at: number } | null>(null)
  const [connected, setConnected] = useState(0)
  const input = useRef<RichTextInputHandle>(null)
  const transcript = useRef<HTMLDivElement>(null)
  const follow = useRef(true)
  const readsCode = useSetFlag('cloud.platform_code_index', orgId)
  const mayTalk = useTalkSwitch(orgId)
  const [opened, setOpened] = useState<{ place: CoworkCodePlace; from: HTMLElement | null } | null>(null)
  const both = useRef<HTMLDivElement>(null)
  const [hasCode, setHasCode] = useState(false)
  const [isNarrow, setIsNarrow] = useState(false)
  const isPhone = useMedia('(max-width: 40rem)')
  const hasHints = useSetFlag('cloud.prompt_hints', orgId)
  const dictation = useMemo(() => orgDictation(orgId), [orgId])
  const thread = book.current()
  const last = thread?.turns.at(-1)
  const busy = !!pending
  const picker = usePanelInSight(busy ? null : panel)
  const model = modelId ?? models?.defaultModel ?? pending?.model ?? last?.model
  const offer = last?.scope && !last.session ? last : undefined
  const invalidModel = error?.key === 'cloud.cowork.direct.noModel' || error?.key === 'cloud.cowork.direct.credentials'
  const existing = repository ? workspaceWith(items, userId, repository.id) : items.find(ws => isPersonalWorkspace(ws, userId)) ?? null
  const owner = userId + '/' + orgId
  const isNowhere = models?.answers === 'nowhere'
  const missing = useMissingModel(orgId, isNowhere, isNowhere)
  // The model has an address that only a workspace reaches: every message goes there, and its answer comes back here
  const inWorkspace = models?.answers === 'workspace' || error?.key === ANSWERS_IN_WORKSPACE

  useEffect(() => {
    const controller = new AbortController()
    platform.call('ai.cowork.models', { params: { orgId } }, { signal: controller.signal })
      .then(result => {
        if (controller.signal.aborted) return
        setModels(result)
        const chosen = book.snapshot().modelId
        if (chosen && !result.models.includes(chosen)) book.chooseModel()
      }).catch(() => { /* A failed metadata lookup must not block the default chat. */ })
    return () => controller.abort()
  }, [orgId, book, invalidModel, connected])

  useEffect(() => {
    setPanel(null)
    setFileError('')
    setOpened(null)
  }, [selection])

  // A place in the code stands beside the chat; where both have no room, over it
  useEffect(() => {
    const box = both.current
    if (!box) return
    const watch = new ResizeObserver(([entry]) => setIsNarrow(entry!.contentRect.width < 832))
    watch.observe(box)
    return () => watch.disconnect()
  }, [])
  const closePlace = () => {
    const from = opened?.from
    setOpened(null)
    requestAnimationFrame(() => (from?.isConnected ? from.focus() : input.current?.focus()))
  }

  useEffect(() => {
    const consume = () => {
      if (!workspaceVisibility.isActive()) return
      const message = takeHomeMessage(owner)
      if (!message) return
      void book.ask({
        text: message.text, files: message.files ?? [], repository: message.repository,
        pickRepository: !!(message.repository || message.isWhereAsked),
      }, true)
    }
    book.focus = () => input.current?.focus()
    const stop = onHomeMessage(consume)
    consume()
    return () => { stop(); book.focus = undefined }
  }, [book, owner])

  // Home can request the picker, but choosing a repository alone never starts a runner.
  useEffect(() => {
    if (!draft.pickRepository || busy) return
    book.chooseRepository(draft.repository ?? null)
    setPanel('repository')
    book.edit({ text: draft.text, files: draft.files })
  }, [book, draft, busy])

  useEffect(() => { follow.current = true }, [active, busy])
  useEffect(() => {
    const pane = transcript.current
    if (!pane || !follow.current) return
    // An answer about code is long, and what counts stands first: it is read from its question on
    const question = last?.code && !pending ? [...pane.querySelectorAll('.home-chat-bubble')].at(-1) : undefined
    pane.scrollTop = question ? pane.scrollTop + question.getBoundingClientRect().top - pane.getBoundingClientRect().top - 16 : pane.scrollHeight
  }, [active, pending, last])
  useEffect(() => {
    if (!busy && !asks && workspaceVisibility.isActive()) input.current?.focus()
  }, [busy, active, asks])
  const edit = useCallback((text: string) => {
    const current = book.snapshot()
    if (current.selection === selection && !current.pending) book.edit({ ...current.draft, text })
  }, [book, selection])

  const workspaceFor = async (task: Draft, signal: AbortSignal) => {
    const workspace = await openChatWorkspace({
      client: platform, store, userId, mayCreate, signal,
      request: { ...task, owner, repository, settings, key: createIdempotencyKey() },
    })
    signal.throwIfAborted()
    if (!workspace || (!repository && !workspace.cowork?.canRun)) throw new ChatProblem({ key: 'cloud.cowork.noRunnerHere' })
    return workspace
  }

  function run(task: Draft, turn?: Turn) {
    if (turn?.scope === 'repository' && !repository) {
      book.edit(task)
      setPanel('repository')
      return
    }
    setPanel(null)
    if (inWorkspace) allowAnswersInWorkspace(owner)
    const prior = contextForWorkspace(thread)
    void book.run(task, async (signal, onLine) => {
      const workspace = await workspaceFor(task, signal)
      const controller = new AbortController()
      const clock = new StartClock(controller)
      return executeInChat({
        client: platform, orgId, slug, userId, workspaceId: workspace.id, repository: repository?.fullName,
        text: task.text, before: prior.length ? JSON.stringify(prior).slice(-16000) : '', files: task.files, costLimitUsd: settings.limitUsd,
        signal: AbortSignal.any([signal, controller.signal]),
        onLine: line => {
          clock.onLine(line)
          onLine(line)
        },
      }).finally(() => clock.end())
    }, turn)
  }

  /** What was found goes along to the workspace of the repository that the answer is mostly about. What to do there is the person's word. */
  const goOnInWorkspace = (turn: Turn) => {
    const found = turn.code && repositoryToGoOn(turn.code)
    setOpened(null)
    if (!found) return setPanel('repository')
    book.chooseRepository(found)
    requestAnimationFrame(() => input.current?.focus())
  }

  // Home sends before it is known who answers. The workspace then starts by itself only if the person allowed it before.
  const sentFromHome = useRef(run)
  useEffect(() => { sentFromHome.current = run })
  useEffect(() => {
    if (!busy && error?.key === ANSWERS_IN_WORKSPACE && draft.text.trim() && mayAnswerInWorkspace(owner)) sentFromHome.current(draft)
  }, [busy, error, draft, owner])

  // The first model of the organisation is connected over the chat. Where that form does not load, the settings have it, and the way back
  const connectHere = (from: HTMLButtonElement) => {
    import('./ConnectHere').then(
      ({ default: Form }) => setConnecting({ Form, from, at: Date.now() }),
      () => navigateShell(settingsPath(slug, 'ai', '#connect')),
    )
  }
  const onConnected = useCallback(() => {
    setConnected(count => count + 1)
    // What the last try said is not true any more, and the button that opened the form is gone
    book.edit(book.snapshot().draft)
    requestAnimationFrame(() => book.focus?.())
  }, [book])

  const toggle = (key: NonNullable<typeof panel>) => setPanel(panel === key ? null : key)
  const repositoryName = repository?.fullName ?? t('cloud.cowork.direct.workspace')
  const toolbar = <>
    {/* the smallest phone has no room for it, and the button beside it opens the same */}
    <button type="button" className="direct-action max-[21rem]:hidden!" aria-label={t('cloud.cowork.direct.settings')} title={t('cloud.cowork.direct.settings')}
      disabled={busy} onClick={() => toggle('repository')}><DatabaseZap /></button>
    <button type="button" className="direct-action min-w-0" disabled={busy} onClick={() => toggle('repository')}
      aria-label={t('cloud.cowork.direct.repositoryNow', { name: repositoryName })} title={t('cloud.cowork.repository')} aria-expanded={panel === 'repository'}>
      <Folder /><span className="hidden truncate sm:inline">{repositoryName}</span><ChevronDown />
    </button>
    {draft.text.trim() && !busy && !repository && <button type="button" className="direct-action shrink-0"
      aria-label={t('cloud.cowork.direct.run')} title={t('cloud.cowork.direct.run')}
      onClick={() => run({ ...draft, text: withoutEmptyFormLines(draft.text) }, offer?.question === draft.text ? offer : undefined)}>
      <Terminal /><span className="hidden sm:inline">{t('cloud.cowork.direct.run')}</span>
    </button>}
    <div className="flex-1" />
    <UseSign orgId={orgId} slug={slug} works={['chat']} isCompact={isPhone} isWorking={busy} />
    <button type="button" className="direct-action shrink-0 !text-accent" disabled={busy} aria-expanded={panel === 'mode'}
      onClick={() => toggle('mode')}><ShieldCheck />{t(repository ? 'cloud.cowork.direct.code' : 'cloud.cowork.direct.auto')}</button>
    {!repository && <button type="button" className="direct-action max-w-[46%] max-[16rem]:max-w-full" disabled={busy} onClick={() => toggle('model')}
      aria-expanded={panel === 'model'} aria-label={model ? t('cloud.cowork.direct.modelNow', { name: model }) : t('cloud.cowork.direct.models')}>
      <span className="truncate">{model ?? t('cloud.cowork.direct.models')}</span><ChevronDown />
    </button>}
  </>

  // With a repository chosen, or a model that only a workspace reaches, the questions go to a workspace
  const looksInCode = readsCode && !inWorkspace && !isNowhere && !repository
  const isCovered = !!opened && isNarrow
  return (
    <div ref={both} className="code-chat" data-covered={isCovered ? '' : undefined}>
    <section className="flex h-full min-h-0 min-w-0 flex-col [@media(max-height:32rem)]:overflow-y-auto" data-direct-chat="" data-composer-bounds="" {...(isCovered && { inert: '' })} onKeyDown={event => {
      if (event.key !== 'Escape') return
      if (panel) { setPanel(null); input.current?.focus() } else if (opened) closePlace()
    }}>
      <DirectChatHeader slug={slug} thread={thread} model={model} repository={repository?.fullName}
        busy={busy} mayConnect={mayConnect} mayTalk={mayTalk} onOpenWorkspace={async () => {
          const workspace = await workspaceFor(draft, AbortSignal.timeout(CHAT_START_TIMEOUT_MS))
          if (workspaceVisibility.isActive() && transcript.current) navigateShell(workspacePath(slug, workspace.id))
        }} />
      {looksInCode && <LookIn key={orgId} orgId={orgId} slug={slug} look={look} onChange={next => book.chooseLook(next)} onReady={setHasCode} isBusy={busy} />}
      {/* An open choice needs the room itself: with room kept here its title lay above the page */}
      <div className={`relative flex min-h-0 flex-1 flex-col ${panel ? '' : '[@media(max-height:32rem)]:min-h-40'} in-[.has-keyboard]:min-h-0!`}>
        <div ref={transcript} className="min-h-0 flex-1 overflow-y-auto" onPointerDown={() => setPanel(null)}
          onScroll={e => { const el = e.currentTarget; follow.current = el.scrollHeight - el.scrollTop - el.clientHeight < 72 }}>
          {!thread && !busy && <div className="relative h-full min-h-52">
            <NewChatEmptyState>
              <div className="flex flex-col items-center gap-4">
                <NewChatSuggestions suggestions={suggestions} onSelect={suggestion => {
                  edit(newChatSuggestionMessage(suggestion, (key, opts) => t(key, opts)))
                  if (!repository) setPanel('repository')
                  input.current?.focus()
                }} />
                <NewInCowork org={org} userId={userId} onClosed={() => input.current?.focus()} />
              </div>
            </NewChatEmptyState>
          </div>}
          {(thread || pending) && <div className="home-chat-turn">
            {thread?.turns.map((turn, index) => <div key={index} className="flex min-w-0 flex-col gap-5">
              <p id={`turn-${index}`} className="home-chat-bubble" dir="auto"><TextWithSigns text={ownWords(turn.question)} /></p>
              {turn.underRules && <UnderRulesNote underRules={turn.underRules} className="-mt-3 self-end" />}
              {turn.answer && !turn.asked && <div className="min-w-0 overflow-x-auto [overflow-wrap:anywhere]" data-direct-answer="">
                {turn.code ? <CodeAnswer text={turn.answer} code={turn.code} depth={turn.depth ?? 'quick'} steps={turn.steps ?? []} isLast={turn === last} isBusy={busy} open={opened?.place ?? null}
                  onOpen={place => setOpened({ place, from: document.activeElement as HTMLElement | null })} onGoOn={() => goOnInWorkspace(turn)} />
                  : <AnswerMarkdown text={turn.answer} citations={[]} place={null} />}
              </div>}
              {turn.asked && <Suspense fallback={<LoaderCircle aria-hidden="true" className="size-4 text-accent motion-safe:animate-spin" />}>
                <AskedInChat key={turn.asked.id} orgId={orgId} slug={slug} userId={userId} question={turn.question} asked={turn.asked} kept={turn.answer} rules={thread.rules} isNew={book.isNewlyAsked(turn.asked.id)} isLast={turn === last}
                  onAsk={(question, follows) => void book.askMap(question, follows)} />
              </Suspense>}
              {turn.cut && turn === last && !busy && <div className="flex flex-wrap items-center gap-3 text-label text-secondary">
                <p>{t('cloud.cowork.direct.cut')}</p>
                <button type="button" className="font-medium text-accent hover:underline" onClick={() => void book.ask({ text: t('cloud.cowork.direct.goOnMessage'), files: [] })}>{t('cloud.cowork.direct.goOn')}</button>
              </div>}
              {turn.session && !turn.answer && pending?.session !== turn.session && (
                <p role="status" className="text-label text-secondary">
                  {t(turn.needsApproval ? 'cloud.cowork.direct.approval' : 'cloud.cowork.direct.checkTask')}
                </p>
              )}
              {turn.session && turn.session.startsWith('/o/' + encodeURIComponent(slug) + '/agents/w/') && (
                <a href={turn.session} aria-describedby={`turn-${index}`} className="self-start text-label text-accent hover:underline">{t('cloud.cowork.direct.openTask')}</a>
              )}
              {turn.scope && !turn.session && <p className="text-label text-secondary">{t(turn.scope === 'repository' ? 'cloud.cowork.direct.needsRepo' : 'cloud.cowork.direct.needsRunner')}</p>}
              {turn === offer && !busy && !draft.text.trim() && <button type="button" onClick={() => run({ text: turn.question, files: [] }, turn)}
                className="self-start rounded-lg bg-accent-solid px-4 py-2 text-label font-medium text-on-accent">
                {t(turn.scope === 'repository' ? 'cloud.cowork.repository' : 'cloud.cowork.direct.run')}
              </button>}
            </div>)}
            {pending && <>
              {!pending.session && (!pending.execution || pending.text !== offer?.question) && <p className="home-chat-bubble" dir="auto" data-direct-message=""><TextWithSigns text={pending.text} /></p>}
              {pending.line ? <MessageInLine orgId={orgId} line={pending.line} onOut={() => book.stop()} /> : pending.answer ? <p dir="auto" className="whitespace-pre-wrap [overflow-wrap:anywhere]">{pending.answer}</p> : pending.steps ? <LooksNow steps={pending.steps} depth={look.depth} /> : (
                <p role="status" className="flex items-center gap-2 text-label text-secondary">
                  <LoaderCircle aria-hidden="true" className="size-4 text-accent motion-safe:animate-spin" />
                  {t(!pending.execution || pending.session ? 'cloud.cowork.waitingForReply' : inWorkspace ? 'cloud.cowork.direct.workspaceStarting' : 'cloud.cowork.direct.preparing')}
                </p>
              )}
            </>}
          </div>}
        </div>
        {/* No higher than the chat above the message box, whatever stands beside that one */}
        <div className="direct-picker-place">
          {panel && !busy && <section key={panel} ref={picker} tabIndex={-1} className="direct-picker outline-none" role="dialog" aria-label={t(`cloud.cowork.direct.${panel}`)}>
            <div className="flex items-center justify-between gap-3 px-4 py-2">
              <h3 className="text-label font-medium">{t(`cloud.cowork.direct.${panel}`)}</h3>
              <button type="button" className="direct-action" aria-label={t('common.close')} onClick={() => {
                setPanel(null)
                input.current?.focus()
              }}><X /></button>
            </div>
            {panel === 'repository' ? <>
              <div className="chat-where" data-chat-code="">
                <CodePicker orgId={orgId} orgSlug={slug} userId={userId} value={repository} onChange={next => book.chooseRepository(next)} mayConnect={mayConnect} />
                <ChatSetForYou orgId={orgId} orgSlug={slug} repository={repository} existing={existing} settings={settings} onChange={next => {
                  if (next.limitUsd !== settings.limitUsd) keepLimit(next.limitUsd)
                  setSettings(next)
                }} />
              </div>
              <div className="sticky bottom-0 flex items-center justify-end gap-3 bg-background px-4 py-2 text-label-sm">
                {repository && <span className="truncate">{t('cloud.cowork.direct.confirmRepo', { name: repository.fullName })}</span>}
                <button type="button" className="rounded-lg bg-accent-solid px-4 py-2 text-on-accent"
                  onClick={() => { setPanel(null); input.current?.focus() }}>{t('common.done')}</button>
              </div>
            </> : panel === 'mode' ? <p className="px-4 pb-4 text-label text-secondary">{t(repository ? 'cloud.cowork.direct.repoMode' : inWorkspace ? 'cloud.cowork.direct.workspaceNote' : 'cloud.cowork.direct.autoMode')}</p>
              : <div className="grid gap-1 p-2 pt-0">
                {models?.models.map(id => <button key={id} type="button" aria-pressed={model === id}
                  className="rounded-lg px-3 py-2 text-start text-label hover:bg-fill-hover aria-pressed:bg-accent-tint aria-pressed:text-accent"
                  onClick={() => { book.chooseModel(id); setPanel(null); input.current?.focus() }}>{id}</button>)}
                {!models?.models.length && <p className="px-2 text-label-sm text-secondary">{t(inWorkspace ? 'cloud.cowork.direct.workspaceNote' : models ? 'cloud.cowork.direct.noModel' : 'cloud.cowork.direct.modelFallback')}</p>}
                {mayConnect && <ShellLink href={settingsPath(slug, 'ai')} className="flex items-center px-3 py-2 text-label-sm text-accent pointer-coarse:min-h-11">{t('cloud.cowork.direct.settingsAI')}</ShellLink>}
              </div>}
          </section>}
        </div>
      </div>
      {/* 8px below the row of choices: it has 4 of them itself, for the focus rings */}
      <div className="relative mx-auto w-full max-w-[60rem] shrink-0 px-4 pb-1 pt-3 sm:px-6">
        {storageFailed && <p className="mb-2 text-label-sm text-secondary">{t('cloud.cowork.direct.temporary')}</p>}
        {inWorkspace && !thread && !busy && !error && <div className="mb-3" data-answers-in-workspace=""><Notice tone="info">{t('cloud.cowork.direct.workspaceNote')}</Notice></div>}
        {missing && !error && (
          <div className="mb-3">
            <NoModelNote orgSlug={slug} mayConnect={mayConnect} helper={missing.helper} onConnect={missing.isFirst ? connectHere : undefined} />
          </div>
        )}
        {connecting && <connecting.Form key={connecting.at} orgId={orgId} slug={slug} from={connecting.from} onConnected={onConnected} />}
        {lost.length > 0 && !busy && <div className="mb-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border bg-surface-sunken px-3 py-2 text-label-sm" data-chat-lost="">
          <p role="status">{t('specs.start.documents.lost', { count: lost.length, names: lost.join(', ') })}</p>
          <button type="button" onClick={() => book.letGo()} className="px-2 font-medium text-accent">{t('cloud.cowork.direct.withoutLost')}</button>
        </div>}
        {fileError && <p role="alert" className="chat-files-problem mb-2 text-label-sm text-destructive">{fileError}</p>}
        {asks && !busy && <div className="mb-3" data-rule-asks=""><MessageRuleBeforeSend asked={{ of: asks.of, names: asks.rules }} onAnswer={({ goesOn }) => void book.answerRule(goesOn)} onCancel={() => { book.letRuleGo(); input.current?.focus() }} /></div>}
        {error && !error.silent && <div className="mb-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border bg-surface-sunken px-3 py-2 text-label-sm">
          <p role="alert">{t(error.key, error.values)}{error.contact && ` ${t('chat.hidden.whomToAsk', { contact: error.contact })}`}</p>
          {error.usageLink && <a className="text-accent underline" href={usagePath(slug)}>{t('cloud.start.usage')}</a>}
          {invalidModel && mayConnect && (missing?.isFirst
            ? <button type="button" onClick={event => connectHere(event.currentTarget)} className={MODEL_CONNECT_ACTION} data-no-model-connect="">{t('cloud.start.noModel.connect')}</button>
            : <ShellLink href={settingsPath(slug, 'ai')} className={MODEL_CONNECT_ACTION}>{t(error.key === 'cloud.cowork.direct.credentials' ? 'cloud.cowork.direct.settingsAI' : 'cloud.start.noModel.connect')}</ShellLink>)}
          {error.key === ANSWERS_IN_WORKSPACE ? <button type="button" onClick={() => run(draft)} className="px-2 font-medium text-accent">{t('cloud.cowork.direct.workspaceStart')}</button>
            : draft.text.trim() && !invalidModel && !error.isFinal && <button type="button" onClick={() => retryExecution ? run(draft, offer?.question === draft.text ? offer : undefined) : void book.ask()} className="px-2 font-medium text-accent">{t('common.retry')}</button>}
        </div>}
        {!busy && draft.files.map((file, i) => <button key={i} type="button" className="mb-2 me-2 inline-flex max-w-full items-center gap-2 rounded-lg bg-accent-tint px-3 py-1 text-label-sm"
          data-chat-file="" aria-label={t('cloud.start.files.remove', { name: file.name })}
          onClick={() => { setFileError(''); book.edit({ ...draft, files: draft.files.filter(item => item !== file) }) }}>
          <span className="truncate">{file.name}</span><X className="size-4" />
        </button>)}
        {repository && !busy && <div className="mb-1 flex items-center gap-1 px-2 text-label-sm text-secondary">
          <span className="truncate">{t('cloud.cowork.direct.confirmRepo', { name: repository.fullName })}</span>
          <button type="button" className="direct-action" aria-label={t('cloud.cowork.direct.clearRepo')} onClick={() => book.chooseRepository(null)}><X /></button>
        </div>}
        <FreeFormInput unstyled inputRef={input} inputValue={busy ? '' : draft.text} onInputChange={edit}
          currentModel={model ?? ''} onModelChange={id => book.chooseModel(id)} isEmptySession={!thread}
          placeholder={t(repository && last?.code ? 'cloud.cowork.code.whatToChange' : looksInCode && hasCode ? 'cloud.cowork.code.placeholder' : 'chatInput.placeholder.describeTask')} isProcessing={busy} disabled={busy}
          onStop={() => {
            if (pending?.line) leaveLineQuietly(orgId, pending.line)
            book.stop()
          }}
          hostComposer={{ toolbar, dictation, promptHints: {
            isOn: hasHints, files: draft.files.length,
            code: repository ? undefined : { kind: 'repository', choose: () => setPanel('repository') },
          }, onFile: file => {
            const current = book.snapshot().draft
            const result = addFiles(current.files, [file])
            setFileError(result.problem ? t(result.problem.key, result.problem.values) : '')
            book.edit({ ...current, files: result.files })
          } }}
          onSubmit={text => {
            if (busy || !text.trim()) return
            setPanel(null)
            const task = { ...book.snapshot().draft, text }
            if (repository || inWorkspace) run(task, offer?.question === text ? offer : undefined)
            else void book.ask(task)
          }} />
      </div>
    </section>
    {opened && <PlacePanel key={opened.place.at + opened.place.commit} place={opened.place} name={opened.place.at.startsWith(opened.place.repository + '/') ? opened.place.repository : opened.place.repository.split('/').at(-1)!} isCovering={isNarrow} onClose={closePlace} />}
    </div>
  )
}
