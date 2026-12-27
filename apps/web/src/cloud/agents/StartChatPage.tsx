/**
 * Where a chat with an agent begins, `/o/:orgSlug/agents/start` (docs/cloud/home.md): one box, and nothing to set up first.
 * With words from the first page (`home/draft.ts`) it starts at once. Until the runner has the message the page shows how
 * far it is; then the tab goes on to the chat itself.
 */
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { useTranslation } from 'react-i18next'
import { ArrowUp, Check, LoaderCircle } from 'lucide-react'
import { takeDraft } from '../../home/draft'
import { Notice, PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { ShellLink } from '../../shell/ShellLink'
import { useFlag } from '../../shell/flags'
import { useCurrentOrg } from '../../shell/OrgRoute'
import { usePageHeadingFocus } from '../../shell/page-heading'
import { platform } from '../../shell/platform'
import { sessionStore, useKnownSession } from '../../shell/session'
import { canCreateWorkspace, usagePath } from './agents-model'
import { CHAT_STEPS, ChatStarter, type ChatStartDeps, type ChatStartState } from './chat-start'
import { openPersonalWorkspace } from './personal-workspace'
import { startPersonalChat } from './start-personal-chat'
import { workspacesStoreFor } from './workspaces-store'
import './start-chat.css'

/** One start for the tab: it goes on while the person looks at another page of the shell. */
const starter = new ChatStarter()
sessionStore.subscribe(() => {
  if (sessionStore.snapshot().state === 'signed-out') starter.forget()
})

const STEP_WORDS = {
  workspace: { name: 'cloud.start.steps.workspace', does: 'cloud.start.steps.workspaceDoes' },
  runner: { name: 'cloud.start.steps.runner', does: 'cloud.start.steps.runnerDoes' },
  message: { name: 'cloud.start.steps.message', does: 'cloud.start.steps.messageDoes' },
} as const

export function PreparingChat({ state, orgSlug, onRetry, onChange }: { state: ChatStartState; orgSlug: string; onRetry(): void; onChange(): void }) {
  const { t } = useTranslation()
  const at = state.href ? CHAT_STEPS.length : CHAT_STEPS.indexOf(state.step)
  const { problem } = state
  return (
    <div className="chat-start-run" data-chat-start={problem ? 'failed' : state.step}>
      <p className="chat-start-said" dir="auto">{state.request.text}</p>
      <section aria-labelledby="chat-start-title" className="chat-start-card">
        <h2 id="chat-start-title">{problem ? t('cloud.start.failed') : t('cloud.start.preparing')}</h2>
        {!problem && <p>{t('cloud.start.preparingHint')}</p>}
        <ol>
          {CHAT_STEPS.map((step, index) => {
            const how = index < at ? 'done' : index > at ? 'later' : problem ? 'failed' : 'now'
            return (
              <li key={step} data-step={step} data-how={how} aria-current={how === 'now' ? 'step' : undefined}>
                <span aria-hidden="true">{how === 'done' ? <Check className="size-3.5" strokeWidth={3} /> : how === 'now' ? <LoaderCircle className="size-4 motion-safe:animate-spin" /> : null}</span>
                <div>
                  <b>{t(STEP_WORDS[step].name)}</b>
                  <small>{t(STEP_WORDS[step].does)}</small>
                </div>
              </li>
            )
          })}
        </ol>
        <p role="status" className="sr-only">{problem ? '' : t('cloud.start.now', { step: t(STEP_WORDS[state.step].name) })}</p>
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
  const started = state?.request.owner === owner ? state : null
  const [text, setText] = useState('')
  const box = useRef<HTMLTextAreaElement>(null)

  const deps = useMemo<ChatStartDeps>(() => ({
    workspace: () => openPersonalWorkspace(platform, workspacesStoreFor(orgId), userId!, mayStart && creationOn),
    send: ({ workspace, text: message, signal, onStep }) => startPersonalChat({
      client: platform, workspaceId: workspace.id, orgId, slug, userId: userId!, text: message, signal, onRunner: () => onStep('message'),
    }),
  }), [orgId, slug, userId, mayStart, creationOn])

  // Words from the first page start at once; it answers only once, so a second visit of this page is an empty box
  const begun = useRef(false)
  useEffect(() => {
    if (!userId || begun.current) return
    begun.current = true
    const draft = takeDraft('agents', slug)
    if (!draft) return
    if (!starter.begin({ owner, text: draft.text }, deps)) setText(draft.text)
  }, [userId, slug, owner, deps])

  const href = started?.href
  useEffect(() => {
    if (!href) return
    starter.forget()
    window.location.replace(href)
  }, [href])

  const send = (message: string) => {
    if (starter.begin({ owner, text: message }, deps)) setText('')
  }
  return (
    <div className="chat-start" data-chat-start-page="">
      {started ? (
        <>
          <h1 ref={heading} tabIndex={-1} className="sr-only">{t('cloud.start.title')}</h1>
          <PreparingChat
            state={started} orgSlug={slug} onRetry={() => send(started.request.text)}
            onChange={() => {
              setText(started.request.text)
              starter.forget()
              requestAnimationFrame(() => box.current?.focus())
            }}
          />
        </>
      ) : (
        <>
          <header>
            <h1 ref={heading} tabIndex={-1}>{t('cloud.start.title')}</h1>
            <p>{mayStart ? t('cloud.start.line') : t('cloud.start.notAllowed')}</p>
          </header>
          {mayStart && (
            <form
              className="chat-start-box"
              onSubmit={(event) => {
                event.preventDefault()
                send(text)
              }}
            >
              <textarea
                ref={box} rows={3} value={text} dir="auto" autoFocus aria-label={t('cloud.start.title')} placeholder={t('cloud.start.placeholder')}
                onChange={event => setText(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key !== 'Enter' || event.shiftKey || event.nativeEvent.isComposing) return
                  event.preventDefault()
                  send(text)
                }}
              />
              <div>
                <button type="submit" disabled={!text.trim()} aria-label={t('cloud.cowork.send')} data-chat-send=""><ArrowUp aria-hidden="true" className="size-5" /></button>
              </div>
            </form>
          )}
        </>
      )}
    </div>
  )
}
