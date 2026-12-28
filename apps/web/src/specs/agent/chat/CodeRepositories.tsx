/**
 * RPO-5.1: which repositories the project's agent reads, above the question box (**Code the agent reads: 5 ready, 6
 * opened when needed, and 1 failed**, with a list), and under an answer what it opened and what it did not read
 * (docs/specs/ask-the-agent.md "Projects with more than five repositories"). HLP-4, on the new screens: with how much of each
 * is read, what was left out and what a person can do when it did not work; it opens by itself while there is something to
 * wait for or to repair.
 *
 * Repository names come from the Git host: they are React text, never HTML.
 */
import { useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { AgentChatMessage, CodeRepositories } from '@nexgile/platform-client'
import { SecondaryButton } from '../../../pages/page-parts'
import { codeReadLine, wantsALook } from '../../code/code-read'
import { CodeReadList, CodeReadLoading, type CodeReads } from '../../code/CodeReadState'
import { answerCodeLines, codeLine, codeSections, repositoryStateWords, type CodeRepositoriesState } from './code-repositories'

const SECTION_KEYS = {
  main: 'specs.agent.chat.code.section.main',
  on_demand: 'specs.agent.chat.code.section.onDemand',
  not_read: 'specs.agent.chat.code.section.notRead',
} as const

/** The line and its list; nothing for a project without a repository, or until the states are read. `reads`: on the new screens, what the person can do. */
export function CodeRepositoriesLine({ state, reads, locale, onRetry }: { state: CodeRepositoriesState; reads?: CodeReads | null | undefined; locale: string; onRetry?: (() => void) | undefined }) {
  const { t } = useTranslation()
  const id = useId()
  const { code } = state
  if (!code) {
    if (state.status !== 'failed') return reads ? <CodeReadLoading /> : null
    return (
      <p className="flex flex-wrap items-center gap-2 text-label-sm text-foreground/70" data-chat-code="failed">
        <span>{t('specs.agent.chat.code.unread')}</span>
        {onRetry && (
          <SecondaryButton className="h-7 px-2 text-label-sm" onClick={onRetry} data-chat-code-retry="">
            {t('specs.agent.chat.code.retry')}
          </SecondaryButton>
        )}
      </p>
    )
  }
  if (code.repositories.length === 0) return null
  if (reads) return <CodeReadLine code={code} reads={reads} locale={locale} />
  return (
    <details className="min-w-0 text-label-sm text-foreground/70" data-chat-code="">
      <summary className="cursor-pointer break-words" data-chat-code-line="">
        {codeLine(code.repositories, t, locale)}
      </summary>
      <div tabIndex={0} role="region" aria-label={t('specs.agent.chat.code.listLabel')} className="mt-1.5 flex max-h-60 min-w-0 flex-col gap-2 overflow-y-auto rounded-md border border-border p-2 outline-none [scrollbar-width:thin] focus-visible:ring-2 focus-visible:ring-accent" data-chat-code-list="">
        {codeSections(code.repositories).map(({ place, repositories }) => (
          <section key={place} aria-labelledby={`${id}-${place}`} data-chat-code-section={place}>
            <h3 id={`${id}-${place}`} className="font-medium text-foreground">
              {t(SECTION_KEYS[place])}
            </h3>
            <ul className="flex min-w-0 flex-col gap-0.5">
              {repositories.map((r) => (
                <li key={r.repositoryId} className="min-w-0 break-words" data-chat-code-repository={r.fullName} data-chat-code-state={r.state}>
                  <span className="break-all font-mono text-foreground">{r.fullName}</span>
                  {': '}
                  <span className={r.state === 'failed' ? 'text-destructive' : undefined}>{repositoryStateWords(r, t, locale)}</span>
                </li>
              ))}
            </ul>
          </section>
        ))}
        {code.repositories.some((r) => r.reason === 'not_linked') && (
          <p>
            <a href="/account/git-accounts" className="font-medium underline" data-chat-code-link-account="">
              {t('specs.agent.chat.notReadLink')}
            </a>
          </p>
        )}
        {code.cached && <p data-chat-code-cached="">{t('specs.agent.chat.code.cached')}</p>}
      </div>
    </details>
  )
}

function CodeReadLine({ code, reads, locale }: { code: CodeRepositories; reads: CodeReads; locale: string }) {
  const { t } = useTranslation()
  const id = useId()
  const wants = code.repositories.some(wantsALook)
  // what the person chose stands until there is something new to see, or nothing any more
  const [chosen, setChosen] = useState<{ wants: boolean; isOpen: boolean } | null>(null)
  const isOpen = chosen?.wants === wants ? chosen.isOpen : wants
  const sections = codeSections(code.repositories)
  return (
    <details
      className="min-w-0 text-label-sm text-foreground/70" open={isOpen} data-chat-code=""
      onToggle={(event) => {
        const now = event.currentTarget.open
        if (event.target === event.currentTarget && now !== isOpen) setChosen({ wants, isOpen: now })
      }}
    >
      <summary className="cursor-pointer rounded-sm outline-none wrap-anywhere focus-visible:ring-2 focus-visible:ring-accent max-sm:py-3.5 pointer-coarse:py-3.5" data-chat-code-line="">
        {codeReadLine(code.repositories, t, locale)}
      </summary>
      <div tabIndex={0} role="region" aria-label={t('specs.codeRead.listLabel')} className="mt-1.5 flex max-h-60 min-w-0 flex-col gap-3 overflow-y-auto rounded-md border border-border p-2.5 outline-none [scrollbar-width:thin] focus-visible:ring-2 focus-visible:ring-accent" data-chat-code-list="">
        {sections.map(({ place, repositories }) => (
          <section key={place} aria-labelledby={`${id}-${place}`} className="flex min-w-0 flex-col gap-1.5" data-chat-code-section={place}>
            <h3 id={`${id}-${place}`} className={sections.length > 1 ? 'font-medium text-foreground' : 'sr-only'}>
              {t(SECTION_KEYS[place])}
            </h3>
            <CodeReadList repositories={repositories} reads={reads} size="full" label={t(SECTION_KEYS[place])} />
          </section>
        ))}
        {code.cached && <p data-chat-code-cached="">{t('specs.agent.chat.code.cached')}</p>}
      </div>
    </details>
  )
}

/** Under an answer: how many repositories it searched, and those it opened, is opening, could not open, and how many it left alone. */
export function AnswerCode({ message, locale }: { message: AgentChatMessage; locale: string }) {
  const { t } = useTranslation()
  const lines = answerCodeLines(message.codeRead, message.status === 'streaming', t, locale)
  if (lines.length === 0) return null
  return (
    <ul className="flex min-w-0 flex-col gap-0.5 text-label-sm text-foreground/70" aria-label={t('specs.agent.chat.code.answer.label')} data-answer-code="">
      {lines.map((line, i) => (
        <li key={i} className="min-w-0 break-words" data-answer-code-line={line.kind}>
          {line.text}
        </li>
      ))}
    </ul>
  )
}
