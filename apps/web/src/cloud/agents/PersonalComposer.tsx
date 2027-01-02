import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ArrowUp, Bot, FileText, GitBranch, History, LoaderCircle, MessagesSquare } from 'lucide-react'
import type { Workspace } from '@nexgile/platform-client'
import { withoutEmptyFormLines } from '@/components/app-shell/input/PromptHintLine'
import { platform } from '../../shell/platform'
import { whenWorkspaceActive } from '../../shell/router'
import type { CurrentOrg } from '../../shell/OrgRoute'
import { ShellLink } from '../../shell/ShellLink'
import { useFlag, useSetFlag } from '../../shell/flags'
import type { AgentsProblem } from './agents-errors'
import { newWorkspacePath, usagePath, workspacePath } from './agents-model'
import { chatStartProblem, OUT_OF_LINE, StartClock, type ChatInLine } from './chat-start'
import { sendFirstMessage } from './first-message'
import { leaveLineQuietly, MessageInLine } from './MessageInLine'
import { NoModelNote, useMissingModel } from './NoModelNote'
import { isUnused } from './unused-workspace'
import { putText, WebPromptHint } from './WebPromptHint'
import { NewInCowork } from '../tours'
import { UseSign } from '../../budgets/OwnUse'
import './home-chat.css'

interface ComposerProps {
  workspace: Workspace
  org: CurrentOrg
  slug: string
  userId: string
  canAddRepository: boolean
  mayConnectModel: boolean
  /** `focus`: New was pressed on another page, so the box takes the cursor once it is drawn */
  draft: { text: string; input: HTMLTextAreaElement | null; focus: boolean }
}

/** The first prompt, in the shared app's sessions pane, before a runner is needed. */
export function PersonalComposer({ workspace, org, slug, userId, draft, canAddRepository, mayConnectModel }: ComposerProps) {
  const { t } = useTranslation()
  const { orgId } = org
  const [text, setText] = useState(draft.text)
  const [phase, setPhase] = useState<'preparing' | 'sending' | 'sent' | null>(null)
  const [error, setError] = useState<AgentsProblem | null>(null)
  const busy = phase !== null
  const starting = useRef<AbortController | null>(null)
  const form = useRef<HTMLFormElement>(null)
  const canRun = workspace.cowork?.canRun
  const noModel = useMissingModel(orgId, isUnused(workspace))
  const [line, setLine] = useState<ChatInLine | null>(null)
  const waits = useRef<ChatInLine | null>(null)
  useEffect(() => () => {
    starting.current?.abort()
    // the message ends with this page: nobody waits for the workspace any more
    if (waits.current) leaveLineQuietly(orgId, waits.current)
  }, [orgId])

  const submit = async () => {
    if (!text.trim() || !canRun || starting.current) return
    const controller = new AbortController()
    starting.current = controller
    setPhase('preparing')
    setError(null)
    const clock = new StartClock(controller)
    const onLine = (next: ChatInLine | null) => {
      clock.onLine(next)
      waits.current = next
      setLine(next)
    }
    try {
      const href = await sendFirstMessage({
        client: platform, workspaceId: workspace.id, orgId, slug, userId, text: withoutEmptyFormLines(text), signal: controller.signal, onLine,
        onRunner: () => setPhase('sending'),
      })
      // Finishing a send while another product is visible must not take it over.
      clock.end()
      setPhase('sent')
      draft.text = ''
      await whenWorkspaceActive(controller.signal)
      if (!controller.signal.aborted) window.location.replace(href)
    } catch (cause) {
      setError(controller.signal.reason === OUT_OF_LINE ? { key: OUT_OF_LINE } : chatStartProblem(cause))
      starting.current = null
      waits.current = null
      setLine(null)
      setPhase(null)
      draft.input?.focus()
    } finally {
      clock.end()
    }
  }

  return (
    <div className="flex h-full min-h-0 flex-col" data-personal-chat="">
      <div className="home-chat-heading justify-between">
        <h2>{t('cloud.cowork.newChat')}</h2>
        {canRun && !busy && (workspace.lastActiveAt || error || workspace.state === 'failed') && (
          <a className="inline-flex items-center gap-1.5 text-label-sm text-accent hover:underline" href={workspacePath(slug, workspace.id)}>
            <History className="size-4" aria-hidden="true" />
            {t(workspace.lastActiveAt ? 'cloud.cowork.history' : 'cloud.agents.action.open')}
          </a>
        )}
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto">
        {busy ? (
          <div className="home-chat-turn">
            <p dir="auto" className="home-chat-bubble">{text}</p>
            {line ? <MessageInLine orgId={orgId} line={line} onOut={() => {
              waits.current = null
              starting.current?.abort(OUT_OF_LINE)
            }} /> : <p role="status" className="flex items-center gap-2 text-label text-secondary">
              <LoaderCircle aria-hidden="true" className="size-4 text-accent motion-safe:animate-spin" />
              {t(phase === 'preparing' ? 'cloud.cowork.sending' : phase === 'sending' ? 'cloud.cowork.sendingMessage' : 'cloud.cowork.waitingForReply')}
            </p>}
          </div>
        ) : (
          <div className="flex min-h-full flex-col items-center justify-center gap-5 px-4 py-6">
            <h3 className="text-center font-serif text-display text-foreground">{t('session.emptyTitleFirst')}</h3>
            {!workspace.lastActiveAt && (
              <StartingPoints orgId={orgId} slug={slug} userId={userId} onPlan={() => {
                if (!draft.text) {
                  draft.text = t('cloud.cowork.example')
                  setText(draft.text)
                }
                draft.input?.focus()
              }} />
            )}
            <NewInCowork org={org} userId={userId} onClosed={() => draft.input?.focus()} />
          </div>
        )}
      </div>
      <form ref={form} className="mx-auto w-full max-w-[60rem] shrink-0 px-4 pb-2 pt-3 sm:px-6" onSubmit={event => { event.preventDefault(); void submit() }}>
        {canRun && noModel && (
          <div className="mb-3">
            <NoModelNote orgSlug={slug} mayConnect={mayConnectModel} {...noModel}>{busy ? t('cloud.start.noModel.waits') : undefined}</NoModelNote>
          </div>
        )}
        {!canRun && <p className="mb-3 text-label-sm text-secondary">{t('cloud.cowork.noRunner')}</p>}
        {error && !error.silent && (
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border bg-surface-sunken px-3 py-2 text-label-sm">
            <p role="alert" className="min-w-0 flex-1 text-foreground">
              {t(error.key, error.values)}
              {error.usageLink && <> <a className="text-accent underline" href={usagePath(slug)}>{t('cloud.start.usage')}</a></>}
            </p>
            {!error.gone && <button type="submit" className="min-h-8 rounded-lg px-2 font-medium text-accent hover:bg-accent-tint">{t('common.retry')}</button>}
          </div>
        )}
        <div className="flex items-end gap-3 rounded-2xl border border-[color:var(--border-control)] bg-background py-2 pl-4 pr-2 shadow-elev-1 has-[textarea:focus-visible]:outline-2 has-[textarea:focus-visible]:-outline-offset-1 has-[textarea:focus-visible]:outline-focus">
          <textarea
            ref={input => {
              draft.input = input
              if (input && draft.focus) {
                draft.focus = false
                input.focus()
              }
            }}
            autoFocus
            rows={1}
            enterKeyHint="send"
            dir="auto"
            className="min-h-9 min-w-0 flex-1 resize-none bg-transparent py-1.5 text-copy text-foreground outline-none placeholder:text-tertiary [field-sizing:content] max-h-[25dvh]"
            aria-label={t('cloud.cowork.prompt')}
            placeholder={t('cloud.cowork.prompt')}
            value={busy ? '' : text}
            readOnly={busy}
            onChange={event => { draft.text = event.target.value; setText(draft.text); setError(null) }}
            onKeyDown={event => {
              if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
                event.preventDefault()
                void submit()
              }
            }}
          />
          <button type="submit" disabled={busy || !canRun || !text.trim()} aria-label={t('cloud.cowork.send')}
            className="flex size-9 shrink-0 items-center justify-center rounded-full bg-accent-solid text-on-accent hover:opacity-90 disabled:opacity-40">
            <ArrowUp className="size-5" aria-hidden="true" />
          </button>
        </div>
        <WebPromptHint orgId={orgId} text={text} isWanted={!busy && !!canRun} box={form} className="px-2"
          onInsert={(value, caret) => {
            draft.text = value
            putText(draft.input, caret, () => setText(value))
          }}
          onFocusBox={() => draft.input?.focus()} />
        <div className="flex min-h-9 items-center text-label-sm text-secondary">
          {canAddRepository && !busy ? (
            <a href={newWorkspacePath(slug)} className="inline-flex min-h-9 items-center gap-1.5 rounded-lg px-2 hover:bg-fill-hover hover:text-foreground">
              <GitBranch className="size-4" aria-hidden="true" />{t('cloud.cowork.repository')}
            </a>
          ) : <span className="truncate px-2">{workspace.name}</span>}
          <UseSign orgId={orgId} slug={slug} works={['chat']} isWorking={busy} className="ms-auto" />
        </div>
      </form>
    </div>
  )
}

const starterStyle = 'flex min-w-0 flex-1 items-start gap-3 rounded-xl border border-border bg-background p-3 text-start text-foreground transition-colors hover:border-accent hover:bg-accent-tint focus-visible:outline-2 focus-visible:outline-focus'

function StartingPoints({ orgId, slug, userId, onPlan }: Pick<ComposerProps, 'slug' | 'userId'> & { orgId: string; onPlan: () => void }) {
  const { t } = useTranslation()
  const specs = useFlag('specs.enabled', orgId)
  const studio = useSetFlag('studio.enabled', orgId)
  const key = `nexgile.starters.dismissed.${userId}.${orgId}`
  const [dismissed, setDismissed] = useState(() => {
    try { return localStorage.getItem(key) === '1' } catch { return false }
  })
  if (dismissed) return null
  const home = `/o/${encodeURIComponent(slug)}`
  return (
    <section className="w-full max-w-2xl" aria-label={t('cloud.cowork.startHere')}>
      <div className="mb-1 flex items-center justify-between text-label-sm text-secondary">
        <h3 className="font-medium">{t('cloud.cowork.startHere')}</h3>
        <button type="button" className="min-h-9 hover:underline" onClick={() => {
          setDismissed(true)
          try { localStorage.setItem(key, '1') } catch { /* Keep this visit dismissed. */ }
        }}>{t('cloud.cowork.dismiss')}</button>
      </div>
      <div className="flex flex-col gap-2 sm:flex-row">
        <button type="button" className={starterStyle} onClick={onPlan}>
          <MessagesSquare className="mt-0.5 size-5 shrink-0 text-accent" aria-hidden="true" />
          <StarterLabel product="agents" action={t('cloud.cowork.plan')} />
        </button>
        {specs && (
          <ShellLink className={starterStyle} href={home + '/specs'}>
            <FileText className="mt-0.5 size-5 shrink-0 text-accent" aria-hidden="true" />
            <StarterLabel product="specs" action={t('cloud.cowork.write')} />
          </ShellLink>
        )}
        {studio && (
          <ShellLink className={starterStyle} href={home + '/studio'}>
            <Bot className="mt-0.5 size-5 shrink-0 text-accent" aria-hidden="true" />
            <StarterLabel product="studio" action={t('cloud.cowork.build')} />
          </ShellLink>
        )}
      </div>
    </section>
  )
}

function StarterLabel({ product, action }: { product: 'agents' | 'specs' | 'studio'; action: string }) {
  const { t } = useTranslation()
  return (
    <span className="flex min-w-0 flex-col gap-1">
      <span className="text-label font-semibold">{t(`web.shell.products.${product}`)}</span>
      <span className="text-label-sm text-secondary">{action}</span>
    </span>
  )
}
