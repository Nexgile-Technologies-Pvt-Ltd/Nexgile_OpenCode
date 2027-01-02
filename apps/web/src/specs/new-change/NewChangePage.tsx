/**
 * HLP-2: **New change**, `/o/:orgSlug/specs/:projectKey/new`: one large field, and nothing else is asked before the idea.
 *
 * - **Draft it with me** sends the words, and the agent answers with one card (`ChangeCard`): the page it would make, or the one that is
 *   about it already. One press agrees; the page opens, and the chat goes on beside it with the first draft.
 * - Three quiet ways: write it alone, from code, from documents. The dialog with all its fields stays behind "More choices".
 * - The chat stands in the address (`?chat=`), so a reload and a second tab show the same; `?folder=` is where the person began, and
 *   `?from=code` begins with the code. The words stay in this browser until the page is made.
 * - Where the agent cannot work, writing it alone is the main way, and one line says who can change that.
 */
import { useEffect, useMemo, useRef, useState, type ClipboardEvent, type DragEvent, type FormEvent } from 'react'
import { ArrowRight, FileText, LoaderCircle, Paperclip, X } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { memberAllows, type Spec, SPEC_STARTER_TEMPLATES, type SpecProjectDetail } from '@nexgile/platform-client'
import { copiedFiles } from '@nexgile/ui/copied-files'
import { focusSoon, isFocusLost } from '@nexgile/ui/focus-soon'
import { useFieldSizingFallback } from '@/hooks/useFieldSizingFallback'
import { formatList } from '../../format'
import { AskForEditor } from '../../pages/AskForEditor'
import { PRIMARY_BUTTON_CLASS, PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { useFlag, useFlags, useSetFlag } from '../../shell/flags'
import type { CurrentOrg } from '../../shell/OrgRoute'
import { platform } from '../../shell/platform'
import { navigateShell, wayFromHere, useShellSearch } from '../../shell/router'
import { useSession } from '../../shell/session'
import { useTaken } from '../../shell/use-taken'
import { useOnce } from '../../studio/once'
import { isReadinessOnTheWay, needsSetup, readinessStoreFor, useAgentReadiness } from '../agent/readiness'
import { AgentSetupCard, setupCardOf } from '../agent/AgentSetupCard'
import { useConnectAi } from '../agent/connect-ai'
import { AnswerMarkdown } from '../agent/chat/AnswerMarkdown'
import { NothingWritten } from '../agent/chat/NothingWritten'
import { ConnectionTrouble } from '../agent/chat/ConnectionTrouble'
import { answerProblemKey, isEmptyAnswer } from '../agent/chat/model'
import { createdHref } from '../agent/chat/proposals'
import { refOfFile } from '../agent/chat/references'
import { createChatStore, filesBusy, streamingAnswer, type ChatClient, type ChatState, type ChatStore } from '../agent/chat/store'
import { EmptyWays, type OtherWays } from '../components/EmptyWays'
import { useOnlyReadWords } from '../components/only-read'
import { ShellLink, SpecsProblemNotice } from '../components/parts'
import { ProjectFrame } from '../components/ProjectFrame'
import { SPECS_LINK, SPECS_LINK_ACTION } from '../components/specs-styles'
import { useProjectPlaces } from '../components/use-project-places'
import { pathNames } from '../contents/model'
import { useContents } from '../contents/useContents'
import { BesideWord } from '../help/PlaceEmpty'
import { useProjectSpecs, type SpecsClient } from '../hooks/useSpecsProject'
import { UnsentFiles } from '../knowledge/AddedFiles'
import { pasteQuestion } from '../markdown-paste'
import { folderAskedFor } from '../new-spec-form'
import { NewSpecInFolders } from '../pages/SpecsSection'
import { WithProject } from '../pages/WithProject'
import { featurePath, knowledgeFilePath, startChangePath, specPath } from '../paths'
import { projectAllows } from '../permissions'
import { MANAGERS_NAMED, useManagerNames } from '../project-people'
import { specsProblem, type SpecsProblem } from '../specs-errors'
import { twinOf } from '../start/start-spec'
import { AI_FEATURES_FLAG } from '../tests/ai/test-sets'
import { askForDraft, askNow, goOnInPanel } from './ask-agent'
import { isThere, type AgreedChange, type ChangeProposal } from './change-card'
import { ChangeCard } from './ChangeCard'
import { followPanel, panelOf } from './follow-panel'
import { FromCode, REVERSE_ENGINEERING } from './FromCode'
import { takeHandedOver } from './hand-over'
import { asQuestion, changeViewOf, CHANGE_TEXT_MAX, keepWords, ownPage, pageThere, readKept, saidLast, startOfForm, stateKey } from './new-change'
import { useChangeFiles, type ChangeFile } from './use-change-files'

const FILE_STATE = { reading: 'specs.newChange.files.reading', ready: 'specs.newChange.files.ready', unreadable: 'specs.newChange.files.unreadable', gone: 'specs.newChange.files.gone' } as const
const STARTER_FLAG = { data_migration: 'specs.data_migration', ai_feature: AI_FEATURES_FLAG } as const
const PAGE = { kind: 'page', page: 'specs' } as const
/** How long "Write it myself" waits for the names of the pages that are there; a server that is slower holds nobody up. */
const PAGES_WAIT_MS = 4_000
const CARD_ACTION = `${SPECS_LINK_ACTION} min-h-9 text-label-sm max-sm:min-h-11 pointer-coarse:min-h-11`

interface OfProject {
  org: CurrentOrg
  project: SpecProjectDetail
  client: SpecsClient & ChatClient
}

/** The chat behind the page, which the address names. It is the page's own: the agent's panel can show another one meanwhile. */
function useOwnChat({ org, project, client }: OfProject, chatId: string | null, onChat: (chatId: string) => void): { store: ChatStore; state: ChatState } {
  const [store] = useState(() => createChatStore({ client, orgId: org.orgId, projectId: project.id }))
  const [state, setState] = useState(store.snapshot)
  const say = useRef(onChat)
  say.current = onChat
  useEffect(() => {
    const stopReading = store.subscribe(() => setState(store.snapshot()))
    // what it answers while the page is open was read
    const release = store.attach()
    return () => {
      release()
      stopReading()
      store.stop()
    }
  }, [store])
  useEffect(() => {
    if (chatId !== store.snapshot().chatId) void store.open(chatId)
  }, [store, chatId])
  useEffect(() => {
    if (state.chatId) say.current(state.chatId)
  }, [state.chatId])
  useEffect(() => followPanel(store, panelOf(org.orgId, project.id)), [store, org.orgId, project.id])
  // an answer that ended says nothing any more: what was agreed or sent in another tab shows when the person comes back to this one
  useEffect(() => {
    let isLooking = false
    const look = async () => {
      const { chatId: id, busy, messages } = store.snapshot()
      if (!id || busy || isLooking || document.visibilityState !== 'visible' || streamingAnswer(messages)) return
      isLooking = true
      const now = await client.call('specs.agentChats.get', { params: { orgId: org.orgId, chatId: id } }).catch(() => null)
      isLooking = false
      if (now && store.snapshot().chatId === id && stateKey(now.messages) !== stateKey(store.snapshot().messages)) void store.open(id)
    }
    window.addEventListener('focus', look)
    document.addEventListener('visibilitychange', look)
    return () => {
      window.removeEventListener('focus', look)
      document.removeEventListener('visibilitychange', look)
    }
  }, [store, client, org.orgId])
  return { store, state }
}

function NewChange({ org, project, client }: OfProject) {
  const { t, i18n } = useTranslation()
  const search = new URLSearchParams(useShellSearch())
  const folderId = search.get('folder')
  const userId = useSession().session?.user.id ?? ''
  const handed = useTaken(`change:${project.id}`, () => takeHandedOver(project.id))
  const [before] = useState(() => (handed ? { ...handed, chatId: null } : readKept(userId, project.id)))
  /** The chat of the last visit, whose proposal still waits (QAL-1); not where the address asks for something else. */
  const [back, setBack] = useState(() => (search.has('chat') || folderId || search.has('from') ? null : before.chatId))
  /** null: not touched here, so what the chat of the address was asked counts. */
  const [typed, setTyped] = useState<string | null>(before.text || null)
  const [spoken, setSpoken] = useState('')
  const { store, state } = useOwnChat({ org, project, client }, search.get('chat') ?? back, (chat) => navigateShell(startChangePath(org.slug, project.key, { folderId, chatId: chat }), { replace: true }))
  const files = useChangeFiles({ client, orgId: org.orgId, projectId: project.id, before: before.files, onSay: setSpoken })
  const specs = useProjectSpecs(org.orgId, project.id, client)
  const { state: contents } = useContents(client, org.orgId, project.id)
  const readiness = useAgentReadiness(client, org.orgId, project.id)
  const isChatOn = useFlag('specs.agent_chat', org.orgId)
  const hasFiles = useFlag('specs.knowledge', org.orgId)
  const isOn = useFlags(org.orgId)
  const isOnePage = useSetFlag('specs.full_depth', org.orgId)
  const once = useOnce()

  const [isEditing, setIsEditing] = useState(false)
  const [way, setWay] = useState<'code' | null>(search.get('from') === 'code' ? 'code' : null)
  const [hasDialog, setHasDialog] = useState(false)
  const [isMissing, setIsMissing] = useState(false)
  /** Draft it with me was pressed while files were read: it goes on by itself. */
  const [waits, setWaits] = useState(handed !== null)
  const [isSending, setIsSending] = useState(false)
  const [isMaking, setIsMaking] = useState(false)
  const [problem, setProblem] = useState<SpecsProblem | null>(null)
  const [twin, setTwin] = useState<{ slug: string; title: string; href?: string } | null>(null)
  const box = useRef<HTMLTextAreaElement>(null)
  const result = useRef<HTMLDivElement>(null)

  const view = changeViewOf(state.messages)
  const words = typed ?? (state.chatId ? saidLast(state.messages) : '')
  useFieldSizingFallback(box, words)
  const ready = files.files.filter((file) => file.state === 'ready')
  const isOff = !isChatOn || readiness.readiness?.reason === 'feature_disabled'
  const noAgent = !isChatOn || needsSetup(readiness, 'chat')
  const isBusy = isSending || state.busy || isMaking
  /** Files alone: the agent proposes the pages that they need. */
  const isMany = !words.trim() && files.files.length > 0
  const showsForm = view.at === 'write' || view.at === 'said' || view.at === 'failed' || (view.at === 'card' && isEditing)
  const tree = contents.status === 'ready' && contents.contents.enabled ? contents.contents.tree.folders : null
  const folders = useMemo(() => (tree ?? []).map((folder) => pathNames(tree!, folder.id)), [tree])
  const startsIn = folderId && tree?.some((folder) => folder.id === folderId) ? pathNames(tree, folderId) : null
  const templates = SPEC_STARTER_TEMPLATES.filter((one) => isOn(STARTER_FLAG[one]))
  const place = { orgSlug: org.slug, projectKey: project.key }

  const isDone = view.at === 'made'
  const toKeep = isDone ? { text: '', files: [], chatId: null } : { text: words, files: files.files.map(({ id, name }) => ({ id, name })), chatId: state.chatId }
  const kept = useRef(toKeep)
  kept.current = toKeep
  const fileIds = files.files.map((file) => file.id).join()
  const isMade = useRef(false)
  useEffect(() => {
    if (!isMade.current && userId) keepWords(userId, project.id, { ...kept.current, orgId: org.orgId })
  }, [userId, org.orgId, project.id, words, fileIds, state.chatId, isDone])

  // the chat of the last visit was deleted meanwhile, or cannot be read: the words are still here
  const isBackGone = back !== null && state.chatId === back && !state.opening && state.messages.length === 0 && state.problem !== null
  useEffect(() => {
    if (isBackGone) anew({ replace: true })
  }, [isBackGone])

  /** The box is touched before the chat of the last visit is here: it would come in the middle of the words. */
  function begin() {
    if (back !== null && state.opening && state.messages.length === 0) anew({ replace: true })
  }
  function choose() {
    begin()
    files.choose()
  }
  /** Leaves the chat; what stands in the box stays. */
  function anew(options?: { replace: boolean }) {
    setBack(null)
    navigateShell(startChangePath(org.slug, project.key, { folderId }), options)
  }
  /** Somebody has another change in mind than the one that is asked about, proposed or made. */
  function sayAnother() {
    setTyped('')
    setIsEditing(false)
    files.clear()
    anew()
    focusSoon(() => box.current)
  }

  // what came is said and, when the button that was pressed is gone, gets the focus
  const cameAt = view.at === 'card' || view.at === 'made' ? view.at : null
  useEffect(() => {
    if (cameAt && !isEditing) focusSoon(() => (isFocusLost() ? result.current : null))
  }, [cameAt, isEditing])

  function forget() {
    isMade.current = true
    keepWords(userId, project.id, { text: '', files: [], chatId: null })
  }

  function type(text: string) {
    begin()
    setTyped(text)
    setIsMissing(false)
    setTwin(null)
    setWaits(false)
  }

  async function ask() {
    if (isBusy) return
    setProblem(null)
    if (isMany) return askForPages()
    if (!words.trim()) {
      setIsMissing(true)
      box.current?.focus()
      return
    }
    if (files.isReading) return setWaits(true)
    setIsSending(true)
    try {
      const { text, file } = asQuestion(words, (name) => t('specs.newChange.ask.rest', { file: name }))
      store.setDraft(text)
      store.setTask({ task: 'new_change', request: text })
      for (const one of store.snapshot().references) store.removeReference(one.key)
      store.addReferences(ready.map(refOfFile))
      if (file && !(await isAttached(store, file, PAGE))) return setProblem({ key: 'specs.newChange.errors.tooLong' })
      if (await store.send({ context: PAGE })) setIsEditing(false)
    } finally {
      setIsSending(false)
    }
  }

  async function askForPages() {
    if (files.isReading) return setWaits(true)
    if (ready.length === 0) return setProblem({ key: 'specs.newChange.errors.noneRead' })
    setIsSending(true)
    try {
      await askNow({ client, orgId: org.orgId, projectId: project.id }, { request: t('specs.newChange.ask.documents'), source: null, references: ready.map(refOfFile), from: document.activeElement })
      files.clear()
    } finally {
      setIsSending(false)
    }
  }

  // the files are read now, or there is nothing more to wait for
  const goOn = useRef(ask)
  goOn.current = ask
  const isTime = waits && !files.isReading && !isBusy && !noAgent && !isReadinessOnTheWay(readiness)
  useEffect(() => {
    if (!isTime) return
    setWaits(false)
    void goOn.current()
  }, [isTime])

  // Nobody helps here, and their words were sent on the page before: the page begins with them, without the same question again
  const writeNow = useRef(writeIt)
  writeNow.current = writeIt
  const isBegun = waits && handed !== null && !isChatOn
  useEffect(() => {
    if (isBegun) void writeNow.current()
  }, [isBegun])

  async function writeIt(isAnother = false) {
    // a question that does not get through, or an answer that takes long, holds nobody up
    if (isMaking) return
    setProblem(null)
    setWaits(false)
    const there = isAnother ? null : pageThere(words, specs.snapshot.items)
    if (there) return setTwin(there)
    const leadOn = wayFromHere()
    setIsMaking(true)
    try {
      // DPH-7: the page of a feature is the one page about it, whoever writes; a list that cannot be read holds nobody up
      const features = !isOnePage || isAnother || !words.trim() ? [] : await client.call('specs.projectDocs.list', { params: { orgId: org.orgId, projectId: project.id }, query: { kind: 'feature' } }).then(({ items }) => items, () => [])
      const feature = pageThere(words, features)
      if (feature) return setTwin({ slug: feature.name, title: feature.title, href: featurePath(org.slug, project.key, feature.name) })
      // pressed before the pages of the project were read: the one of nearly the same name is offered then too
      const late = isAnother || !words.trim() || specs.snapshot.complete ? null : pageThere(words, await specs.store.whole(PAGES_WAIT_MS))
      if (late) return setTwin(late)
      const spec = await makePage(isAnother)
      if (!spec) return
      forget()
      // an empty form is no place to come back to; a chat with the agent is
      leadOn(specPath(org.slug, project.key, spec.slug), { replace: !state.chatId })
    } catch (error) {
      setProblem(specsProblem(error))
    } finally {
      setIsMaking(false)
    }
  }

  /** null: a page of this name is there, and the person is asked. A page without a name of its own gets a number instead. */
  async function makePage(isAnother: boolean): Promise<Spec | null> {
    // SGN-10: a guest sees no repository
    const repositories = project.guest ? [] : await client.call('specs.repositories.list', { params: { orgId: org.orgId, projectId: project.id }, query: { limit: 2 } }).then(({ items }) => items.filter((one) => !one.removed), () => [])
    let number: number | undefined
    for (let tries = 1; ; tries++) {
      const body = ownPage(words, { untitled: t('specs.newChange.untitled'), number, folderId: folderAskedFor(folderId, tree ?? (contents.status === 'ready' ? [] : null)), repositoryId: repositories.length === 1 ? repositories[0]!.id : null })
      try {
        return await once({ ...body, project: project.id }, (idempotencyKey) => client.call('specs.specs.create', { params: { orgId: org.orgId, projectId: project.id }, body }, { idempotencyKey }))
      } catch (error) {
        const same = twinOf(error)
        if (!same || tries === 5) throw error
        if (words.trim() && !isAnother) {
          setTwin({ slug: same.slug, title: specs.snapshot.items.find((one) => one.slug === same.slug)?.title ?? body.name })
          return null
        }
        number = same.number
      }
    }
  }

  async function agree(chatId: string, messageId: string, card: ChangeProposal, change: AgreedChange | undefined) {
    const leadOn = wayFromHere()
    setProblem(null)
    const answered = await store.apply(messageId, card.id, undefined, change)
    const href = answered && createdHref(answered, place)
    if (!answered?.applied?.created || !href) return
    const created = answered.applied.created
    forget()
    leadOn(href)
    const panel = await goOnInPanel({ client, orgId: org.orgId, projectId: project.id }, chatId)
    await askForDraft(panel, answered as ChangeProposal, created, t)
  }

  const chatProblem = state.problem && !state.problem.silent ? state.problem : null
  const failedKey = view.at === 'failed' ? answerProblemKey(view.message) : null
  const write = { label: t('specs.newChange.ways.write'), onPress: () => writeIt() }
  const mayReadCode = !noAgent && !project.guest
  const isReadingCode = way === 'code' && mayReadCode
  // WHL-6: all of the code has a page of its own, so here a part of it is read
  const { places } = useProjectPlaces(project)
  const wholeHref = projectAllows(project, 'document.edit') ? (places.find((place) => place.id === 'wholeProduct')?.path(org.slug, project) ?? null) : null
  const others = [
    ...(noAgent ? [] : [write]),
    ...(!mayReadCode ? [] : [{ label: t(wholeHref ? 'specs.newChange.ways.codePart' : 'specs.newChange.ways.code'), onPress: () => setWay('code') }]),
    ...(noAgent || !hasFiles ? [] : [{ label: t('specs.newChange.ways.documents'), onPress: choose }]),
  ] as unknown as OtherWays

  return (
    <EmptyWays
      icon={FileText} heading={t('specs.newChange.heading')} sentence={sentence()} others={!isReadingCode && view.at !== 'made' ? others : undefined}
      after={view.at !== 'made' && <button type="button" className={`${SPECS_LINK_ACTION} min-h-9 text-label-sm text-secondary max-sm:min-h-11 pointer-coarse:min-h-11`} onClick={() => setHasDialog(true)} data-more-choices="">{t('specs.newChange.more')}</button>}
    >
      <div className="flex min-w-0 flex-col gap-3" data-new-change={view.at}>
        <p role="status" className="sr-only">{spoken || (cameAt === 'card' ? t('specs.newChange.said.card') : '')}</p>
        {state.opening && state.messages.length === 0 && <p role="status" className="flex items-center justify-center gap-2 text-label-sm text-secondary"><LoaderCircle aria-hidden="true" className="size-4 shrink-0 motion-safe:animate-spin" />{t('specs.newChange.opening')}</p>}
        {view.at === 'said' && (
          <div className="flex min-w-0 flex-col gap-2 rounded-xl border border-border bg-raised p-4 text-label" data-change-said="">
            <p className="font-semibold">{t(view.message.nothingWritten || isEmptyAnswer(view.message) ? 'specs.newChange.said.nothing' : 'specs.newChange.said.title')}</p>
            {/* the words are the model's, which says "It is on the page" also then */}
            {!!view.message.nothingWritten && <NothingWritten messageId={view.message.id} tries={view.message.nothingWritten} hasSteps={false} />}
            {isEmptyAnswer(view.message) && <p className="text-label-sm">{t('specs.agent.chat.noAnswer')}</p>}
            {(!!view.message.nothingWritten || isEmptyAnswer(view.message)) && <p className="text-label-sm text-secondary">{t('specs.newChange.said.nothingNow')}</p>}
            {!isEmptyAnswer(view.message) && <div className="max-h-60 min-w-0 overflow-y-auto" tabIndex={0} role="group" aria-label={t('specs.newChange.said.title')}><AnswerMarkdown text={view.message.text} citations={view.message.citations} place={place} /></div>}
            <SecondaryButton className="self-start" onClick={() => void goOnInPanel({ client, orgId: org.orgId, projectId: project.id }, view.message.chatId)}>{t('specs.newChange.said.goOn')}</SecondaryButton>
          </div>
        )}
        {(view.at === 'reading' || (view.at === 'card' && !isEditing) || view.at === 'made') && (
          <div ref={result} tabIndex={-1} className="-m-2 flex min-w-0 flex-col gap-3 rounded-xl p-2 outline-none focus-visible:ring-2 focus-visible:ring-accent">
            <blockquote className="max-h-48 min-w-0 overflow-y-auto border-s-2 border-border ps-3 text-start text-label whitespace-pre-line wrap-anywhere text-secondary" dir="auto" tabIndex={0} aria-label={t('specs.newChange.yourWords')} data-change-words="">{saidLast(state.messages)}</blockquote>
            {view.at === 'reading' && (
              <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-2 text-label">
                <p role="status" className="flex min-w-0 items-center gap-2" data-change-reading=""><LoaderCircle aria-hidden="true" className="size-4 shrink-0 text-accent motion-safe:animate-spin" />{t('specs.newChange.reading')}</p>
                <SecondaryButton className="min-h-9 max-sm:min-h-11 pointer-coarse:min-h-11" disabled={state.busy} onClick={() => void store.cancel()}>{t('specs.newChange.stop')}</SecondaryButton>
                <button type="button" className={CARD_ACTION} onClick={sayAnother} data-change-another="">{t('specs.newChange.made.another')}</button>
              </div>
            )}
            {view.at === 'card' && (
              <>
                <ChangeCard key={`${view.message.id}:${view.proposal.id}`} card={view.proposal} folders={folders} startsIn={startsIn} templates={templates} isLocked={isBusy} onAgree={(change) => agree(view.message.chatId, view.message.id, view.proposal, change)} />
                <div className="flex min-w-0 flex-wrap gap-x-5">
                  <button type="button" disabled={isBusy} className={CARD_ACTION} onClick={() => { setIsEditing(true); focusSoon(() => box.current) }}>{t('specs.newChange.editWords')}</button>
                  <button type="button" disabled={isBusy} className={CARD_ACTION} onClick={sayAnother} data-change-another="">{t('specs.newChange.made.another')}</button>
                </div>
              </>
            )}
            {view.at === 'made' && (
              <div className="flex min-w-0 flex-col items-start gap-3 rounded-xl border border-success/40 bg-success-tint p-4 text-label" data-change-made="">
                <p className="font-semibold wrap-anywhere">{t(isThere(view.proposal) ? 'specs.newChange.made.there' : 'specs.newChange.made.new', { name: view.proposal.title })}</p>
                <div className="flex flex-wrap gap-2">
                  <ShellLink href={createdHref(view.proposal, place) ?? specPath(org.slug, project.key, view.proposal.applied?.created?.specSlug ?? '')} className={PRIMARY_BUTTON_CLASS}>{t('specs.newChange.made.open')}</ShellLink>
                  <SecondaryButton onClick={sayAnother}>{t('specs.newChange.made.another')}</SecondaryButton>
                </div>
              </div>
            )}
          </div>
        )}
        {showsForm && form()}
        {files.parts}
        {twin && (
          <div role="alert" className="flex min-w-0 flex-col gap-2 rounded-xl border border-info/50 bg-info-tint p-4 text-label" data-change-twin={twin.slug}>
            <p className="wrap-anywhere">{t('specs.newChange.twin.there', { name: twin.title })}</p>
            <div className="flex flex-wrap gap-2">
              <ShellLink href={twin.href ?? specPath(org.slug, project.key, twin.slug)} className={PRIMARY_BUTTON_CLASS}>{t('specs.newChange.twin.open')}</ShellLink>
              <SecondaryButton disabled={isMaking} onClick={() => void writeIt(true)}>{t('specs.newChange.twin.another')}</SecondaryButton>
            </div>
          </div>
        )}
        {failedKey && <SpecsProblemNotice problem={{ key: failedKey }} />}
        {view.at === 'failed' && <ConnectionTrouble client={client} orgId={org.orgId} orgSlug={org.slug} projectId={project.id} message={view.message} />}
        {chatProblem && <SpecsProblemNotice problem={{ key: chatProblem.key, ...(chatProblem.values ? { values: chatProblem.values } : {}) }} />}
        <SpecsProblemNotice problem={problem} />
        {(failedKey || chatProblem) && words.trim().length > 0 && <p className="text-label-sm text-secondary" data-change-kept="">{t('specs.newChange.kept')}</p>}
        {noAgent && view.at !== 'made' && <NoAgent org={org} project={project} client={client} isOff={isOff} readiness={readiness.readiness} onReady={() => focusSoon(() => (isFocusLost() ? box.current : null))} />}
        {isReadingCode && (
          <FromCode
            client={client} org={org} project={project} wholeHref={wholeHref} isLocked={isBusy}
            onClose={() => setWay(null)}
            onRead={(request, from) => askNow({ client, orgId: org.orgId, projectId: project.id }, { request, source: REVERSE_ENGINEERING, from })}
          />
        )}
        {hasDialog && <NewSpecInFolders org={org} project={project} client={client} folderId={folderId} start={words.trim() ? startOfForm(words) : undefined} onClose={() => setHasDialog(false)} onCreated={forget} />}
      </div>
    </EmptyWays>
  )

  function sentence(): string {
    if (noAgent) return t('specs.newChange.sentence.alone')
    if (view.at === 'card' && !isEditing) return t('specs.newChange.sentence.card')
    return t(isMany ? 'specs.newChange.sentence.documents' : 'specs.newChange.sentence.write')
  }

  function form() {
    const isWaiting = waits && !noAgent
    const submit = (event?: FormEvent) => {
      event?.preventDefault()
      void (noAgent ? writeIt() : ask())
    }
    const take = (event: DragEvent | ClipboardEvent, given: Iterable<File> & { length: number } | undefined) => {
      if (!hasFiles || noAgent || !given || given.length === 0) return
      event.preventDefault()
      setWaits(false)
      begin()
      files.pick([...given])
    }
    return (
      <form
        onSubmit={submit} aria-busy={isBusy || undefined} data-change-form=""
        className="flex min-w-0 flex-col gap-2 rounded-xl border border-[color:var(--border-control)] bg-raised p-3 focus-within:ring-2 focus-within:ring-accent"
        onDragOver={(event) => { if (hasFiles && !noAgent && event.dataTransfer.types.includes('Files')) event.preventDefault() }}
        onDrop={(event) => take(event, event.dataTransfer.files)} onPaste={(event) => take(event, copiedFiles(event.clipboardData))}
      >
        <textarea
          data-keeps-itself="page" onPaste={pasteQuestion}
          ref={box} value={words} rows={3} maxLength={CHANGE_TEXT_MAX} dir="auto" autoFocus readOnly={isBusy}
          aria-label={t('specs.newChange.heading')} placeholder={t('specs.newChange.placeholder')} aria-invalid={isMissing || undefined} aria-describedby={isMissing ? 'new-change-missing' : undefined}
          className="field-sizing-content max-h-96 min-h-20 w-full resize-none bg-transparent px-1 py-0.5 text-label text-foreground outline-none placeholder:text-muted-foreground"
          onChange={(event) => type(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter' && (event.ctrlKey || event.metaKey) && !event.nativeEvent.isComposing) submit(event)
          }}
        />
        {isMissing && <p id="new-change-missing" role="alert" className="px-1 text-label-sm text-destructive">{t('specs.newChange.missing')}</p>}
        {files.files.length > 0 && (
          <>
            <ul className="flex min-w-0 flex-wrap gap-1.5" aria-label={t('specs.newChange.files.list')}>
              {files.files.map((file) => <Chip key={file.id} file={file} onRemove={() => files.remove(file.id)} />)}
            </ul>
            {files.files.filter((file) => file.state === 'unreadable').map((file) => <WhyNot key={file.id} file={file} href={knowledgeFilePath(org.slug, project.key, file.id)} />)}
            <p className="px-1 text-label-sm text-secondary">{t('specs.newChange.files.where')}</p>
          </>
        )}
        {files.problems.map((one) => <SpecsProblemNotice key={`${one.key}:${String(one.values?.name ?? '')}`} problem={one} />)}
        <UnsentFiles unsent={files.unsent} />
        {/* whether the agent can write decides what the row offers */}
        {!noAgent && isReadinessOnTheWay(readiness) && <div data-answer-waits="" />}
        <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
          {hasFiles && !noAgent
            ? (
                <button type="button" disabled={isBusy} className="inline-flex min-h-9 min-w-0 items-center gap-2 rounded-md px-1.5 text-label-sm text-secondary hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent disabled:opacity-60 max-sm:min-h-11 pointer-coarse:min-h-11" onClick={choose} data-change-attach="">
                  <Paperclip aria-hidden="true" className="size-4 shrink-0" />
                  {files.percent === null ? t(files.takesRecordings ? 'specs.newChange.files.addRecording' : 'specs.newChange.files.add') : t('specs.newChange.files.sending', { percent: files.percent })}
                </button>
              )
            : <span />}
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            {isWaiting && <p role="status" className="flex items-center gap-1.5 text-label-sm text-secondary" data-change-waits=""><LoaderCircle aria-hidden="true" className="size-4 shrink-0 motion-safe:animate-spin" />{t('specs.newChange.files.waits')}</p>}
            <PrimaryButton type="submit" className="min-h-9 gap-2 max-sm:min-h-11 pointer-coarse:min-h-11" disabled={isBusy || isWaiting} aria-busy={isBusy || undefined} data-change-go={noAgent ? 'write' : isMany ? 'documents' : 'draft'}>
              {isBusy && <LoaderCircle aria-hidden="true" className="size-4 shrink-0 motion-safe:animate-spin" />}
              {noAgent ? write.label : isMany ? t('specs.newChange.goMany') : t('specs.newChange.go')}
              {!isBusy && !noAgent && <ArrowRight aria-hidden="true" className="size-4 shrink-0 rtl:rotate-180" />}
            </PrimaryButton>
          </div>
        </div>
      </form>
    )
  }
}

/** Sends the whole of a long text to the chat, and waits until the agent can read it. */
async function isAttached(store: ChatStore, file: File, context: typeof PAGE): Promise<boolean> {
  for (const old of store.snapshot().files) await store.removeFile(old.key)
  await store.addFiles([file], { context })
  return new Promise((done) => {
    let stop = () => {}
    const look = () => {
      const { files } = store.snapshot()
      if (filesBusy(files)) return
      stop()
      done(files.some((one) => one.status === 'ready'))
    }
    stop = store.subscribe(look)
    look()
  })
}

/** Why a file could not be read, in the place where it was given: a way to another page loses the thread (QAL-1). `href`: the file in the Knowledge, where what helps is done. */
function WhyNot({ file, href }: { file: ChangeFile; href: string }) {
  const { t } = useTranslation()
  return (
    <p className="px-1 text-label-sm wrap-anywhere" role="status" data-change-file-why="">
      <strong className="font-medium" dir="auto">{file.name}</strong>{': '}
      {file.why && <>{t(file.why.key, file.why.values)}{' '}</>}
      {t('specs.newChange.files.goOn')}{' '}
      <ShellLink href={href} aria-label={t('specs.newChange.files.openOf', { name: file.name })} className="font-medium text-accent underline underline-offset-2">{t('specs.newChange.files.open')}</ShellLink>
    </p>
  )
}

function Chip({ file, onRemove }: { file: ChangeFile; onRemove(): void }) {
  const { t } = useTranslation()
  const isBad = file.state === 'unreadable' || file.state === 'gone'
  return (
    <li className={`inline-flex min-w-0 max-w-full items-center gap-1.5 rounded-md border px-2 py-0.5 text-label-sm ${isBad ? 'border-destructive' : 'border-border bg-foreground/[0.04]'}`} data-change-file={file.state}>
      <span className="min-w-0 max-w-56 truncate font-medium" dir="auto" title={file.name}>{file.name}</span>
      <span className={isBad ? 'text-destructive' : 'text-secondary'}>{t(FILE_STATE[file.state])}</span>
      <button type="button" onClick={onRemove} aria-label={t('specs.newChange.files.remove', { name: file.name })} className="grid size-6 shrink-0 place-items-center rounded text-secondary hover:bg-foreground/[0.08] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent pointer-coarse:size-11">
        <X aria-hidden="true" className="size-3.5" />
      </button>
    </li>
  )
}

/** Why the agent does not write with them, and who can change that; an owner connects a provider here, beside the words that wait for it. */
function NoAgent({ org, project, client, isOff, readiness, onReady }: OfProject & { isOff: boolean; readiness: ReturnType<typeof useAgentReadiness>['readiness']; onReady(): void }) {
  const { t } = useTranslation()
  const look = () => readinessStoreFor(client, org.orgId, project.id).reload()
  // a provider is connected, and none is the default: the card has a button for each, where "as soon as one is connected" would send them in a circle
  const { busy, problem, usable, dialog, onSetUp } = useConnectAi(client, org.orgId, { isMissing: !isOff && readiness !== null && setupCardOf(readiness).kind === 'setUp', onChanged: () => look().then(onReady) })
  if (readiness && usable.length > 0) return <AgentSetupCard client={client} orgId={org.orgId} orgSlug={org.slug} readiness={readiness} onChanged={look} />
  if (isOff || !readiness) return <p className="text-center text-label-sm text-secondary" data-change-no-agent="off">{t('specs.newChange.noAgent.off')}</p>
  const card = setupCardOf(readiness)
  const values = card.values.error ? { ...card.values, error: t(card.values.error) } : card.values
  if (card.kind === 'setUp') return (
    <div className="flex min-w-0 flex-col items-center gap-2 text-center text-label-sm" data-change-no-agent="setUp">
      <p className="wrap-anywhere text-secondary">{t('specs.newChange.noAgent.yours')}</p>
      <SecondaryButton className="min-h-9 max-sm:min-h-11 pointer-coarse:min-h-11" disabled={busy} onClick={(event) => onSetUp(event.currentTarget)} data-change-connect="">{t(busy ? 'specs.agent.setup.saving' : 'specs.agent.missing.connect')}</SecondaryButton>
      {problem && <SpecsProblemNotice problem={{ key: problem }} />}
      {dialog}
    </div>
  )
  return (
    <p className="text-center text-label-sm wrap-anywhere text-secondary" data-change-no-agent={card.kind}>
      {t(card.bodyKey, values)}{' '}
      {card.kind === 'openSettings' && <ShellLink href={`/o/${encodeURIComponent(org.slug)}/settings/ai`} className={SPECS_LINK}>{t('specs.agent.setup.openSettings')}</ShellLink>}
    </p>
  )
}

/** For somebody who may not make a page: who can give them that role. In a project that can only be read no role helps, so none is offered. */
export function NotYours({ org, project, client }: OfProject) {
  const { t } = useTranslation()
  const isOnlyRead = useOnlyReadWords() !== null
  return !isOnlyRead && !org.guest && !memberAllows(org, 'specs.work')
    ? <div className="mx-auto w-full max-w-xl py-8"><AskForEditor orgId={org.orgId} title={t('specs.newChange.notAllowed.here')} /></div>
    : <AskManagers org={org} project={project} client={client} />
}

function AskManagers({ org, project, client }: OfProject) {
  const { t } = useTranslation()
  const names = useManagerNames(client, org.orgId, project).slice(0, MANAGERS_NAMED)
  const onlyRead = useOnlyReadWords()
  return (
    <p className="mx-auto max-w-xl py-8 text-center text-label wrap-anywhere" data-change-not-allowed="">
      {onlyRead ?? t('specs.newChange.notAllowed.title')}{' '}
      {onlyRead ? null : names.length > 0 ? t('specs.newChange.notAllowed.names', { names: formatList(names, { type: 'disjunction' }) }) : t('specs.newChange.notAllowed.project')}
    </p>
  )
}

export default function NewChangePage({ projectKey, client = platform }: { projectKey: string; client?: SpecsClient & ChatClient }) {
  const { t } = useTranslation()
  return (
    <WithProject
      projectKey={projectKey} client={client}
      render={(org, project) => (
        <ProjectFrame orgSlug={org.slug} project={project} current="specs" title={t('specs.newChange.title')} word="requirement-page" agentWaits>
          {projectAllows(project, 'spec.create') ? <BesideWord mayMake><NewChange key={`${org.orgId}:${project.id}`} org={org} project={project} client={client} /></BesideWord> : <NotYours org={org} project={project} client={client} />}
        </ProjectFrame>
      )}
    />
  )
}
