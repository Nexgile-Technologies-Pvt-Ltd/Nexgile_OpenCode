/**
 * Where a chat with an agent begins, `/o/:orgSlug/agents/start` (docs/cloud/home.md): one box, and nothing to set up first.
 * Whoever works on code says where it is; the workspace, its size and what the chat may cost are set for them and can be
 * changed. With words from the first page (`home/draft.ts`) it starts at once, unless they are about code and nobody said
 * which. Until the runner has the message the page shows how far it is; then the tab goes on to the chat itself.
 */
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore, type FormEvent, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { ArrowRight, Check, FileText, GitBranch, LoaderCircle } from 'lucide-react'
import { createIdempotencyKey } from '@nexgile/platform-client'
import { toast } from '@/lib/host-toast'
import { START_TEXT_MAX, takeDraft } from '../../home/draft'
import { Notice, PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { hostNameKey } from '../../shell/git-host-name'
import { ShellLink } from '../../shell/ShellLink'
import { useFlag } from '../../shell/flags'
import { useCurrentOrg } from '../../shell/OrgRoute'
import { usePageHeadingFocus } from '../../shell/page-heading'
import { useKnownSession } from '../../shell/session'
import { canCreateWorkspace, canInstallApp, usagePath } from './agents-model'
import { AttachButton, AttachedFiles } from './ChatFiles'
import { ChatSetForYou } from './ChatSetForYou'
import { defaultSettings, keepLimit } from './chat-settings'
import { CHAT_STEPS, type ChatRequest, type ChatStartState } from './chat-start'
import { chatDeps, starter } from './chat-launch'
import { CodePicker } from './CodePicker'
import { NoModelNote, useMissingModel } from './NoModelNote'
import { isPersonalWorkspace } from './personal-workspace'
import { isUnused } from './unused-workspace'
import { workspaceWith, type ChatRepository } from './repository-search'
import { useChatFiles } from './use-chat-files'
import { useWorkspaces } from './workspaces-store'
import './start-chat.css'

const STEP_WORDS = {
  workspace: { name: 'cloud.start.steps.workspace', does: 'cloud.start.steps.workspaceDoes' },
  runner: { name: 'cloud.start.steps.runner', does: 'cloud.start.steps.runnerDoes' },
  message: { name: 'cloud.start.steps.message', does: 'cloud.start.steps.messageDoes' },
} as const
/** With a repository the runner's step ends once the code is there. */
const CODE_STEP = { name: 'cloud.start.steps.code', does: 'cloud.start.steps.codeDoes' } as const

export function PreparingChat({ state, orgSlug, note, onRetry, onChange }: { state: ChatStartState; orgSlug: string; note?: ReactNode; onRetry(): void; onChange(): void }) {
  const { t } = useTranslation()
  const at = state.href ? CHAT_STEPS.length : CHAT_STEPS.indexOf(state.step)
  const { problem, request: { repository, files, text } } = state
  const wordsOf = (step: (typeof CHAT_STEPS)[number]) => (step === 'runner' && repository ? CODE_STEP : STEP_WORDS[step])
  const host = repository ? t(hostNameKey(repository.provider)) : ''
  return (
    <div className="chat-start-run" data-chat-start={problem ? 'failed' : state.step}>
      <p className="chat-start-said" dir="auto">{text}</p>
      {(repository || files.length > 0) && (
        <ul className="chat-start-with" aria-label={t('cloud.start.with')}>
          {repository && <li><GitBranch aria-hidden="true" className="size-4 shrink-0" />{repository.fullName}</li>}
          {files.map(file => <li key={`${file.name}/${file.size}/${file.lastModified}`}><FileText aria-hidden="true" className="size-4 shrink-0" />{file.name}</li>)}
        </ul>
      )}
      <section aria-labelledby="chat-start-title" className="chat-start-card">
        <h2 id="chat-start-title">{problem ? t('cloud.start.failed') : t('cloud.start.preparing')}</h2>
        {!problem && <p>{t(repository ? 'cloud.start.preparingCodeHint' : 'cloud.start.preparingHint')}</p>}
        <ol>
          {CHAT_STEPS.map((step, index) => {
            const how = index < at ? 'done' : index > at ? 'later' : problem ? 'failed' : 'now'
            return (
              <li key={step} data-step={step} data-how={how} aria-current={how === 'now' ? 'step' : undefined}>
                <span aria-hidden="true">{how === 'done' ? <Check className="size-3.5" strokeWidth={3} /> : how === 'now' ? <LoaderCircle className="size-4 motion-safe:animate-spin" /> : null}</span>
                <div>
                  <b>{t(wordsOf(step).name)}</b>
                  <small>{t(wordsOf(step).does, { host })}</small>
                </div>
              </li>
            )
          })}
        </ol>
        <p role="status" className="sr-only">{problem ? '' : t('cloud.start.now', { step: t(wordsOf(state.step).name) })}</p>
        {!problem && note}
        {problem && !problem.silent && (
          <>
            <Notice>{t(problem.key, problem.values)}{problem.usageLink && <> <ShellLink href={usagePath(orgSlug)} className="font-medium underline">{t('cloud.start.usage')}</ShellLink></>}</Notice>
            <div className="flex flex-wrap gap-2">
              <PrimaryButton onClick={onRetry} data-chat-retry="">{t('common.retry')}</PrimaryButton>
              <SecondaryButton onClick={onChange}>{t('cloud.start.change')}</SecondaryButton>
            </div>
          </>
        )}
      </section>
    </div>
  )
}

export default function StartChatPage() {
  const { t } = useTranslation()
  const { orgId, slug, role } = useCurrentOrg()
  const userId = useKnownSession().session?.user.id
  const creationOn = useFlag('cloud.workspace.create', orgId)
  const heading = usePageHeadingFocus()
  const mayStart = canCreateWorkspace(role)
  const owner = `${userId}/${orgId}`
  const state = useSyncExternalStore(starter.subscribe, starter.getSnapshot, starter.getSnapshot)
  const started = state?.request.owner === owner && !state.request.fromHome ? state : null
  const { items: workspaces, status: known } = useWorkspaces(orgId)
  const [text, setText] = useState('')
  const [repository, setRepository] = useState<ChatRepository | null>(null)
  const [isCodeOpen, setCodeOpen] = useState(false)
  const [settings, setSettings] = useState(defaultSettings)
  const files = useChatFiles()
  const setFiles = files.set
  const box = useRef<HTMLTextAreaElement>(null)
  // Kept from before the start, which makes the place and wakes it up
  const [isFirstChat, setFirstChat] = useState<boolean | null>(null)
  if (isFirstChat === null && known === 'ready' && userId) setFirstChat(!workspaces.some(ws => isPersonalWorkspace(ws, userId) && !isUnused(ws)))
  const noModel = useMissingModel(orgId, isFirstChat === true)
  const isWithoutModel = useRef(false)
  useEffect(() => {
    isWithoutModel.current = noModel !== null
  }, [noModel])

  const deps = useMemo(() => chatDeps(orgId, slug, userId!, mayStart && creationOn), [orgId, slug, userId, mayStart, creationOn])

  /** Puts a request back into the box: another start is under way, or the person wants to change it. */
  const edit = useCallback((request: Pick<ChatRequest, 'text' | 'files' | 'repository'>, isAboutCode = request.repository !== null) => {
    setText(request.text)
    setFiles(request.files)
    setRepository(request.repository)
    setCodeOpen(isAboutCode)
  }, [setFiles])

  // Words from the first page start at once; it answers only once, so a second visit of this page is an empty box
  const begun = useRef(false)
  useEffect(() => {
    if (!userId || begun.current) return
    begun.current = true
    const draft = takeDraft('agents', slug)
    if (!draft) return
    const request = { owner, text: draft.text, files: draft.files ?? [], repository: draft.repository ?? null, settings: defaultSettings(), key: createIdempotencyKey() }
    if (draft.isWhereAsked || !starter.begin(request, deps)) edit(request, draft.isWhereAsked || request.repository !== null)
  }, [userId, slug, owner, deps, edit])

  const href = started?.href
  useEffect(() => {
    if (!href) return
    starter.forget()
    window.location.replace(href)
  }, [href])
  // Whoever looks at another page meanwhile is told, and goes to the chat when they want to
  useEffect(() => () => {
    const current = starter.getSnapshot()
    if (!current || current.request.fromHome) return
    const stop = starter.subscribe(() => {
      const now = starter.getSnapshot()
      if (now && !now.href && !now.problem) return
      stop()
      if (!now || document.querySelector('[data-chat-start-page]')) return
      if (now.href) toast.success(t(isWithoutModel.current ? 'cloud.start.readyNoModel' : 'cloud.start.ready'), { duration: Infinity, action: { label: t('cloud.start.open'), onClick: () => window.location.assign(now.href!) } })
      else toast.error(t('cloud.start.failed'))
    })
  }, [t])

  const send = (event: Pick<FormEvent, 'preventDefault'>) => {
    event.preventDefault()
    if (!starter.begin({ owner, text, files: files.files, repository, settings, key: createIdempotencyKey() }, deps)) return
    setText('')
    setFiles([])
  }
  const existing = userId ? (repository ? workspaceWith(workspaces, userId, repository.id) : workspaces.find(ws => isPersonalWorkspace(ws, userId)) ?? null) : null
  return (
    <div className="chat-start" data-chat-start-page="">
      {started ? (
        <>
          <h1 ref={heading} tabIndex={-1} className="sr-only">{t('cloud.start.title')}</h1>
          <PreparingChat
            state={started} orgSlug={slug}
            note={noModel && <NoModelNote orgSlug={slug} mayConnect={canInstallApp(role)} {...noModel}>{t('cloud.start.noModel.waits')}</NoModelNote>}
            onRetry={() => starter.begin(started.request, deps)}
            onChange={() => {
              edit(started.request)
              setSettings(started.request.settings)
              starter.forget()
              requestAnimationFrame(() => box.current?.focus())
            }}
          />
        </>
      ) : (
        <>
          <header>
            <h1 ref={heading} tabIndex={-1}>{t('cloud.start.title')}</h1>
            <p>{!mayStart ? t('cloud.start.notAllowed') : isCodeOpen ? t('cloud.start.lineCode') : t('cloud.start.line')}</p>
          </header>
          {mayStart && userId && (
            <form className="chat-start-box" onSubmit={send} {...files.drop}>
              <textarea
                ref={box} rows={3} value={text} dir="auto" autoFocus maxLength={START_TEXT_MAX} aria-label={t('cloud.start.title')} placeholder={t('cloud.start.placeholder')}
                onChange={event => setText(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key !== 'Enter' || event.shiftKey || event.nativeEvent.isComposing) return
                  send(event)
                }}
              />
              <AttachedFiles files={files} />
              <div className="chat-start-tools">
                <AttachButton files={files} />
                <button type="button" className="chat-tool" data-on={repository ? '' : undefined} aria-expanded={isCodeOpen} aria-controls="chat-where" onClick={() => setCodeOpen(now => !now)} data-chat-code="">
                  <GitBranch aria-hidden="true" className="size-4" />
                  <span>{repository?.fullName ?? t('cloud.start.code.add')}</span>
                </button>
                <button type="submit" className="chat-start-go" disabled={!text.trim()} data-chat-send="">
                  {t('cloud.start.go')}
                  <ArrowRight aria-hidden="true" className="size-4 shrink-0 rtl:rotate-180" />
                </button>
              </div>
              <div id="chat-where" className="chat-where" hidden={!isCodeOpen}>
                {isCodeOpen && (
                  <>
                    <CodePicker orgId={orgId} orgSlug={slug} userId={userId} value={repository} onChange={setRepository} mayConnect={canInstallApp(role)} />
                    <ChatSetForYou
                      orgSlug={slug} repository={repository} existing={existing} settings={settings}
                      onChange={(next) => {
                        setSettings(next)
                        if (next.limitUsd !== settings.limitUsd) keepLimit(next.limitUsd)
                      }}
                    />
                  </>
                )}
              </div>
            </form>
          )}
          {mayStart && noModel && <NoModelNote orgSlug={slug} mayConnect={canInstallApp(role)} {...noModel} />}
        </>
      )}
    </div>
  )
}
