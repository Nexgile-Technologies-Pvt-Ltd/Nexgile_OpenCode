/**
 * TIM-1: over an answer that writes for longer than one turn, in the place of the to-do list alone: for how many minutes it writes, what it cost,
 * **Stop**, the agent's list, how far each page is, and that the person can leave. When the work ended before all was there, `WorkEnd` says why, what is
 * missing, and has the one button that helps.
 *
 * The minutes change once a minute: the clock of the answer (`now`) is the caller's.
 */
import type { AgentChatMessage, AgentChatWork, AgentWrittenPage } from '@nexgile/platform-client'
import { CircleCheck, CirclePause, FileText, TriangleAlert } from 'lucide-react'
import { useId } from 'react'
import { useTranslation } from 'react-i18next'
import { DangerButton, SecondaryButton } from '../../../pages/page-parts'
import { useOptionalCurrentOrg } from '../../../shell/OrgRoute'
import { ShellLink } from '../../components/parts'
import { mayConnect } from '../missing-ai'
import { costWords } from '../model'
import { useIsSaidOnPage } from './AgentWorks'
import { GoesOn, PRESSED, TodoLines } from './TodoCard'
import { endedEarly, endWords, helpsOn, howFar, isMoney, isNothingWritten, lineWithCount, pagesAtEnd, pagesShown, sinceWords, waitWords } from './work'

function PageLine({ page }: { page: AgentWrittenPage }) {
  const { t } = useTranslation()
  const isDone = page.planned > 0 && page.written >= page.planned
  const Icon = isDone ? CircleCheck : FileText
  const far = howFar(page, t)
  return (
    <li className="flex min-w-0 items-start gap-2 py-0.5" data-work-page={page.documentId ?? page.proposalId ?? ''}>
      <span className="flex h-[1.5em] shrink-0 items-center"><Icon aria-hidden="true" className={`size-4 shrink-0 ${isDone ? 'text-success' : 'text-foreground/65'}`} /></span>
      <span className="min-w-0 wrap-anywhere leading-normal" dir="auto">
        {page.title}
        {far && <span className="tabular-nums" data-work-page-far="">: {far}</span>}
      </span>
    </li>
  )
}

export function WorkCard({ message, work, now, locale, busy, onStop }: { message: AgentChatMessage; work: AgentChatWork; now: number; locale: string; busy: boolean; onStop?: (() => void) | undefined }) {
  const { t } = useTranslation()
  const id = useId()
  const isOnPage = useIsSaidOnPage()
  const todo = message.todo ?? null
  const counted = lineWithCount(todo, work.pages)
  const { finished, shown, more } = pagesShown(counted ? [] : work.pages)
  return (
    <section aria-labelledby={`${id}-title`} className="flex min-w-0 flex-col gap-0.5 rounded-lg border border-border bg-raised px-3 py-2 text-label-sm" data-answer-work={work.part} {...(todo ? { 'data-answer-todo': '' } : {})}>
      <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 pb-0.5">
        <span className="flex h-[1.5em] shrink-0 items-center"><GoesOn /></span>
        <h3 id={`${id}-title`} className="min-w-0 grow font-semibold" data-work-since="">{sinceWords(message, work, now, t)}</h3>
        {work.costUsd !== null && work.maxCostUsd !== null && (
          <span className="tabular-nums text-foreground/80" title={t('specs.agent.chat.work.cost', { cost: costWords(work.costUsd, locale), most: costWords(work.maxCostUsd, locale) })} data-work-cost={work.costUsd}>
            <span aria-hidden="true">{costWords(work.costUsd, locale)}</span>
            <span className="sr-only">{t('specs.agent.chat.work.cost', { cost: costWords(work.costUsd, locale), most: costWords(work.maxCostUsd, locale) })}</span>
          </span>
        )}
        {onStop && (
          <DangerButton className="h-7 px-2 text-label-sm pointer-coarse:min-h-11" disabled={busy} onClick={onStop} title={t('specs.agent.chat.work.stopHint')} data-work-stop="">
            {t('specs.agent.chat.work.stop')}
          </DangerButton>
        )}
      </div>
      {work.waitsUntil && <p className="text-foreground" data-work-waits="">{waitWords(work.waitsUntil, t, locale)}</p>}
      {todo && <TodoLines message={message} todo={todo} count={counted && { id: counted.id, words: t('specs.agent.chat.work.of', { written: counted.written, planned: counted.planned }) }} />}
      {(shown.length > 0 || finished > 0) && (
        <ul className="min-w-0" aria-label={t('specs.agent.chat.work.pages')}>
          {finished > 0 && (
            <li className="flex min-w-0 items-start gap-2 py-0.5" data-work-pages-finished={finished}>
              <span className="flex h-[1.5em] shrink-0 items-center"><CircleCheck aria-hidden="true" className="size-4 shrink-0 text-success" /></span>
              {t('specs.agent.chat.work.finishedPages', { count: finished })}
            </li>
          )}
          {shown.map((page) => <PageLine key={page.documentId ?? page.proposalId ?? page.title} page={page} />)}
          {more > 0 && <li className="ps-6 text-foreground/70">{t('specs.agent.chat.work.morePages', { count: more })}</li>}
        </ul>
      )}
      {!isOnPage && <p className="pt-0.5 text-foreground/70" data-work-leave="">{t('specs.agent.chat.work.leave')}</p>}
    </section>
  )
}

export interface WorkEndProps {
  message: AgentChatMessage
  /** It is the last answer of the chat, and the person can ask: then there is a button. */
  onGoOn?: (() => void) | undefined
  /** Brings the person to the question box. */
  onTell?: (() => void) | undefined
  busy: boolean
  locale: string
}

/** Why the work ended before all was there, what is missing, and what helps. Nothing for an answer that has all. */
export function WorkEnd({ message, onGoOn, onTell, busy, locale }: WorkEndProps) {
  const { t } = useTranslation()
  const org = useOptionalCurrentOrg()
  const why = endedEarly(message)
  const work = message.work
  if (!why || !work) return null
  const hasNothing = isNothingWritten(message)
  const pages = pagesAtEnd(work, t, locale)
  const help = helpsOn(why)
  const Icon = why === 'stopped' ? CirclePause : TriangleAlert
  const button = help === 'none' ? null : help === 'tell' && onTell ? { words: t('specs.agent.chat.work.tell'), press: onTell } : onGoOn ? { words: t('specs.agent.chat.work.goOn'), press: onGoOn } : null
  const organisation = org && !org.personal ? org.name : null
  return (
    <div className="flex min-w-0 flex-col gap-1.5 rounded-lg border border-border bg-raised px-3 py-2 text-label-sm" role="note" data-work-end={why} {...(hasNothing ? { 'data-work-nothing': '' } : {})}>
      <p className="flex min-w-0 gap-1.5">
        <Icon aria-hidden="true" className={`mt-0.5 size-3.5 shrink-0 ${why === 'stopped' ? 'text-info' : 'text-destructive'}`} />
        <span className="min-w-0 wrap-anywhere">
          {hasNothing && <strong className="font-semibold">{t('specs.agent.chat.work.nothing')} </strong>}
          {endWords(why, work, { organisation }, t, locale)}
          {!hasNothing && <> {t('specs.agent.chat.work.stays')}</>}
        </span>
      </p>
      {pages.length > 0 && (
        <ul className="flex min-w-0 flex-col gap-1 ps-5" data-work-missing="">
          {pages.map((words) => <li key={words} className="wrap-anywhere" dir="auto">{words}</li>)}
        </ul>
      )}
      {isMoney(why) && (
        <p className="ps-5" data-work-money="">
          {work.needsUsd != null && <>{t('specs.agent.chat.work.needs', { cost: costWords(work.needsUsd, locale) })} </>}
          {org && mayConnect(org) ? (
            <>
              {t('specs.agent.chat.work.allowYou')}{' '}
              <ShellLink href={`/o/${encodeURIComponent(org.slug)}/settings/ai`} className={`inline-flex min-h-6 items-center rounded-sm font-medium underline underline-offset-2 hover:text-accent pointer-coarse:min-h-11 ${PRESSED}`} data-work-settings="">{t('specs.agent.setup.openSettings')}</ShellLink>
            </>
          ) : (
            t('specs.agent.chat.work.allowOthers')
          )}
          {why === 'cost' && button && <> {t('specs.agent.chat.work.goOnNew')}</>}
        </p>
      )}
      {button && (
        <SecondaryButton className="ms-5 h-7 self-start px-2 text-label-sm pointer-coarse:min-h-11" disabled={busy} onClick={button.press} data-work-go-on={help}>
          {button.words}
        </SecondaryButton>
      )}
    </div>
  )
}
