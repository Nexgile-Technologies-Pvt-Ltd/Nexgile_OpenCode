/**
 * **Let Cowork add it** (BTN-3): one press makes a work item that says all an agent needs, and opens the dialog that starts its run. The
 * run opens a pull request in the customer's repository. Nothing runs before a person starts it there, and people merge.
 *
 * Without a repository there is nowhere to open a pull request, so the card says that first and leads there. **Copy the prompt** gives the
 * same text for any other agent.
 */
import type { RefObject } from 'react'
import { useTranslation } from 'react-i18next'
import { Sparkles } from 'lucide-react'
import type { FeedbackSender } from '@nexgile/platform-client'
import { Notice, PRIMARY_BUTTON_CLASS, PrimaryButton, SecondaryButton } from '../../../pages/page-parts'
import { useOnlyReadWords } from '../../components/only-read'
import { ShellLink } from '../../components/parts'
import { SPECS_LINK } from '../../components/specs-styles'
import type { FeedbackProblem } from '../model'
import { FeedbackProblemNotice } from '../parts'
import { Card, Chip, CodeBlock } from './parts'

export interface CoworkCardProps {
  workItem: FeedbackSender['workItem']
  itemHref(key: string): string
  /** Null: not known, and then the dialog says what is missing. */
  hasRepository: boolean | null
  /** Where to connect one; null for somebody who may not. */
  repositoriesHref: string | null
  mayChange: boolean
  busy: 'item' | 'prompt' | null
  /** The item whose run was started just now. */
  started: string | null
  prompt: 'copied' | { text: string } | null
  promptRef: RefObject<HTMLPreElement>
  /** `of`: which press it was, so that Try again does the same once more. */
  problem: (FeedbackProblem & { of: 'item' | 'prompt' }) | null
  onAdd(): void
  onPrompt(): void
}

export function CoworkCard(props: CoworkCardProps) {
  const { t } = useTranslation()
  const onlyRead = useOnlyReadWords()
  const { workItem, hasRepository, busy, started, prompt } = props
  return (
    <Card title={t('specs.feedback.connect.cowork.title')} aside={<Chip tone="accent">{t('specs.feedback.connect.cowork.easiest')}</Chip>} data-connect-card="cowork">
      <p className="text-label-sm text-foreground/70">{t('specs.feedback.connect.cowork.text')}</p>
      {props.mayChange && hasRepository === false && (
        <p className="text-label-sm" data-connect-no-repository="">{t(props.repositoriesHref ? 'specs.feedback.connect.cowork.noRepository' : 'specs.feedback.connect.cowork.noRepositoryAsk')}</p>
      )}
      {props.mayChange && (
        <div className="flex min-w-0 flex-wrap gap-2">
          {hasRepository !== false ? (
            <PrimaryButton className="gap-1.5 rounded-lg pointer-coarse:min-h-11" disabled={busy === 'item'} aria-busy={busy === 'item' || undefined} onClick={props.onAdd} data-connect-cowork="">
              <Sparkles aria-hidden="true" className="size-4 shrink-0" />
              {t(busy === 'item' ? 'specs.feedback.connect.cowork.adding' : 'specs.feedback.connect.cowork.add')}
            </PrimaryButton>
          ) : (
            props.repositoriesHref && <ShellLink href={props.repositoriesHref} className={`${PRIMARY_BUTTON_CLASS} rounded-lg pointer-coarse:min-h-11`} data-connect-repository="">{t('specs.feedback.connect.cowork.connect')}</ShellLink>
          )}
          <SecondaryButton className="rounded-lg pointer-coarse:min-h-11" disabled={busy === 'prompt'} aria-busy={busy === 'prompt' || undefined} onClick={props.onPrompt} data-connect-prompt="">{t('specs.feedback.connect.cowork.prompt')}</SecondaryButton>
        </div>
      )}
      <p role="status" className="text-label-sm text-foreground/70 empty:hidden" data-connect-cowork-said="">
        {prompt === 'copied' ? t('specs.feedback.connect.cowork.copied') : prompt ? t('specs.feedback.connect.copy.byHand') : ''}
      </p>
      {prompt && prompt !== 'copied' && <div className="max-h-72 overflow-y-auto rounded-lg"><CodeBlock label={t('specs.feedback.connect.cowork.promptLabel')} code={prompt.text} codeRef={props.promptRef} data-connect-prompt-text="" /></div>}
      {workItem && (
        <p className="text-label-sm wrap-anywhere" data-connect-item={workItem.key}>
          {started === workItem.key ? `${t('specs.feedback.connect.cowork.started')} ` : ''}
          <ShellLink href={props.itemHref(workItem.key)} className={SPECS_LINK}>{workItem.key} <span dir="auto">{workItem.title}</span></ShellLink>
          {!workItem.open && ` ${t('specs.feedback.connect.cowork.closed')}`}
        </p>
      )}
      {props.problem && !props.problem.silent && <FeedbackProblemNotice problem={props.problem} onRetry={props.problem.of === 'item' ? props.onAdd : props.onPrompt} />}
      {!props.mayChange && <Notice tone="info">{onlyRead ?? t('specs.feedback.connect.whoCan')}</Notice>}
    </Card>
  )
}
