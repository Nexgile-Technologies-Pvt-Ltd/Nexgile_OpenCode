import { formatMessageTime, permissionToolName } from '@nexgile/ui'
import * as React from 'react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ChevronDown, ChevronUp } from 'lucide-react'
import type { ThreadStep, ThreadStepKind } from '@nexgile/shared/threads/pane'
import { Button } from '@/components/ui/button'
import { TextWithCode } from './TextWithCode'

const STEP_KIND_KEYS: Record<ThreadStepKind, string> = {
  task: 'threads.pane.kind.task',
  user: 'threads.pane.kind.user',
  project: 'threads.pane.kind.project',
  github: 'threads.pane.kind.github',
  git_host: 'threads.pane.kind.gitHost',
  assistant: 'threads.pane.kind.assistant',
  tool: 'threads.pane.kind.tool',
  error: 'threads.pane.kind.error',
  notice: 'threads.pane.kind.notice',
}

/** One step: what kind it is, when, and its words with Show more / Show less when they were cut. */
export function StepItem({ step, workspaceId, projectSlug, threadId, children }: { step: ThreadStep; workspaceId: string; projectSlug: string; threadId: string; children?: React.ReactNode }) {
  const { t, i18n } = useTranslation()
  const [full, setFull] = useState<string | null>(null)
  const [shown, setShown] = useState(false)
  const [gone, setGone] = useState(false)
  const cut = step.chars > step.text.length
  const toggle = async () => {
    if (shown) {
      setShown(false)
      return
    }
    if (full === null) {
      const text = await window.electronAPI.threads.getThreadStep(workspaceId, projectSlug, threadId, step.id).catch(() => null)
      if (text === null) {
        setGone(true)
        return
      }
      setFull(text)
    }
    setShown(true)
  }
  const words = shown && full !== null ? full : step.text
  const tone = step.kind === 'error' ? 'text-destructive' : step.kind === 'tool' || step.kind === 'notice' ? 'text-secondary' : ''
  const ToggleIcon = shown ? ChevronUp : ChevronDown
  return (
    <li className={`rounded-md px-3 py-1.5 text-label ${step.kind === 'user' ? 'bg-fill-hover' : ''}`} data-step-kind={step.kind}>
      <div className="flex items-baseline gap-2 text-label-sm text-tertiary">
        <span className="font-medium">{t(STEP_KIND_KEYS[step.kind])}{step.tool ? ` · ${permissionToolName(step.tool)}` : ''}</span>
        <time dateTime={new Date(step.at).toISOString()}>{formatMessageTime(step.at)}</time>
      </div>
      <div className={`whitespace-pre-wrap break-words ${tone} ${step.kind === 'tool' ? 'font-mono text-label-sm' : ''}`} data-testid="thread-step-text">
        {step.kind === 'tool' ? words : <TextWithCode text={words} />}{cut && !shown ? '…' : ''}
      </div>
      {cut && (
        <Button
          size="sm"
          variant="ghost"
          className="mt-0.5 h-6 px-2"
          onClick={() => void toggle()}
          title={shown ? undefined : t('threads.pane.showMoreHint', { chars: step.chars.toLocaleString(i18n.language) })}
          aria-expanded={shown}
          data-testid="thread-step-more"
        >
          {t(shown ? 'threads.pane.showLess' : 'threads.pane.showMore')}
          <ToggleIcon className="size-3.5" aria-hidden="true" />
        </Button>
      )}
      {gone && <div className="text-label-sm text-tertiary">{t('threads.pane.stepGone')}</div>}
      {children}
    </li>
  )
}
