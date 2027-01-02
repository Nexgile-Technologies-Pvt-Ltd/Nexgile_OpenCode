/**
 * One case of a requirement in the panel Depth (DPH-6): its state as a sign and in words, its name, and the numbers of the criteria that answer it,
 * or why it needs none. A press on a number goes there. Below it, unfolded at the first case that waits for an answer: what it asks, and what can be done.
 */
import { useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ChevronRight } from 'lucide-react'
import { focusSoon } from '@nexgile/ui/focus-soon'
import { formatDateTime, formatRelative } from '../../format'
import { SecondaryButton } from '../../pages/page-parts'
import { COMMENT_BUTTON } from '../comments/buttons'
import type { SpecDocumentContext } from '../editor/registries'
import { AskSomebodyForm, NotNeededForm } from './CaseForms'
import { isOpenCase, shortAnchor, type PageCase, type RequirementCases } from './model'
import type { CasesClient, SaidOfCase } from './use-page-cases'
import { CASE_LOOK, caseNote, caseWords } from './words'

export interface CaseRowProps {
  client: CasesClient
  ctx: SpecDocumentContext
  requirement: RequirementCases
  one: PageCase
  /** The arrow keys stand on it: what is in it can be reached with Tab. */
  isCurrent: boolean
  onCurrent(): void
  /** The first one without an answer is unfolded, so that who answers it goes on with the next. */
  isNext: boolean
  /** The person may say how the case stands. */
  mayAnswer: boolean
  /** Asks the agent for the missing criterion; null without an agent. */
  onFill: ((from: Element) => Promise<boolean>) | null
  onGo(anchor: string): void
  onSay(said: SaidOfCase): Promise<string | null>
  onOpenThread(threadId: string): void
  /** Somebody writes an answer here, or does no more. */
  onWriting(isWriting: boolean): void
}

export function CaseRow({ client, ctx, requirement, one, isCurrent, onCurrent, isNext, mayAnswer, onFill, onGo, onSay, onOpenThread, onWriting }: CaseRowProps) {
  const { t } = useTranslation()
  const isOpen = isOpenCase(one)
  const [isUnfolded, setUnfolded] = useState<boolean | null>(null)
  const [form, setForm] = useState<'ask' | 'not-needed' | null>(null)
  const [problem, setProblem] = useState<string | null>(null)
  const [isBusy, setBusy] = useState(false)
  const [isAsked, setAsked] = useState(false)
  const row = useRef<HTMLLIElement>(null)
  const { Icon } = CASE_LOOK[one.state]
  // a form that somebody writes in stays, whatever becomes of the case meanwhile
  const isShown = form !== null || (isUnfolded ?? isNext)
  const note = caseNote(one, t)
  const tab = isCurrent ? 0 : -1
  const backToName = () => focusSoon(() => row.current?.querySelector<HTMLElement>('[data-case-name]') ?? null)
  const close = () => {
    setForm(null)
    setUnfolded(null)
    onWriting(false)
    backToName()
  }
  /** What stood here when the form was opened, or when its writer was told of something newer. */
  const seenAt = useRef(one.at)
  const open = (which: 'ask' | 'not-needed') => {
    setProblem(null)
    setForm(which)
    seenAt.current = one.at
    onWriting(true)
  }
  const look = () => {
    if (seenAt.current === one.at) return null
    seenAt.current = one.at
    return 'specs.depth.problem.changed'
  }
  const once = async (run: () => Promise<string | null>) => {
    if (isBusy) return
    setBusy(true)
    setProblem(null)
    setProblem(await run())
    setBusy(false)
  }
  const isSaid = one.source === 'person'
  return (
    <li ref={row} className="depth-case" onFocus={onCurrent} data-case={one.id} data-case-state={one.state} data-case-of={requirement.anchor}>
      <div className="depth-case-line">
        <button type="button" className="depth-case-name" aria-expanded={isShown} aria-label={caseWords(one, t)} tabIndex={tab} onClick={() => setUnfolded(!isShown)} data-case-name="">
          <Icon aria-hidden="true" />
          <span dir="auto">{one.name}</span>
          <ChevronRight aria-hidden="true" className="depth-case-more" />
        </button>
        {one.criteria.length > 0 ? (
          <span className="depth-case-by">
            {one.criteria.map((anchor, i) => (
              <span key={anchor}>
                <button type="button" tabIndex={tab} title={t('specs.depth.goTo', { criterion: anchor })} aria-label={t('specs.depth.goTo', { criterion: shortAnchor(anchor) })} onClick={() => onGo(anchor)} data-case-criterion={anchor}>{shortAnchor(anchor)}</button>
                {i < one.criteria.length - 1 && ', '}
              </span>
            ))}
          </span>
        ) : note && <span className="depth-case-by" dir="auto" data-case-note="">{note}</span>}
      </div>
      {isShown && (
        <div className="depth-case-body">
          {form === null && (
            <>
              <p dir="auto" data-case-question="">{one.question}</p>
              {one.isOutdated && <p data-case-outdated="">{t('specs.depth.outdated')}</p>}
              {one.at && one.source && <p data-case-said={one.source}>{one.byName ? t('specs.depth.said.person', { name: one.byName }) : t(isSaid ? 'specs.depth.said.somebody' : 'specs.depth.said.agent')} <time dateTime={one.at} title={formatDateTime(one.at)}>{formatRelative(one.at)}</time></p>}
            </>
          )}
          {form === 'ask' && <AskSomebodyForm client={client} ctx={ctx} requirement={requirement} one={one} onLook={look} onSay={onSay} onClose={close} />}
          {form === 'not-needed' && <NotNeededForm client={client} ctx={ctx} requirement={requirement} one={one} onLook={look} onSay={onSay} onClose={close} />}
          {problem && <p role="alert" className="text-destructive" data-case-problem={problem}>{t(problem)}</p>}
          {isAsked && <p role="status" data-case-asked="">{t('specs.depth.agent.asked')}</p>}
          {form === null && (
            <span role="group" aria-label={one.name} className="flex flex-wrap gap-1.5" data-case-actions="">
              {isOpen && onFill && (
                <SecondaryButton
                  className={COMMENT_BUTTON}
                  tabIndex={tab}
                  aria-disabled={isBusy || undefined}
                  onClick={(event) => {
                    const from = event.currentTarget
                    void once(async () => {
                      const isSent = await onFill(from)
                      setAsked(isSent)
                      return isSent ? null : 'specs.depth.agent.waits'
                    })
                  }}
                  data-case-fill=""
                >
                  {t('specs.depth.agent.fill')}
                </SecondaryButton>
              )}
              {one.threadId !== null && (
                <SecondaryButton className={COMMENT_BUTTON} tabIndex={tab} onClick={() => onOpenThread(one.threadId!)} data-case-thread="">
                  {t('specs.depth.ask.open')}
                </SecondaryButton>
              )}
              {mayAnswer && isOpen && one.threadId === null && (
                <SecondaryButton className={COMMENT_BUTTON} tabIndex={tab} onClick={() => open('ask')} data-case-ask="">
                  {t('specs.depth.ask.action')}
                </SecondaryButton>
              )}
              {mayAnswer && one.state !== 'not_needed' && one.state !== 'answered' && (
                <SecondaryButton className={COMMENT_BUTTON} tabIndex={tab} onClick={() => open('not-needed')} data-case-not-needed="">
                  {t('specs.depth.notNeeded.action')}
                </SecondaryButton>
              )}
              {mayAnswer && isSaid && (
                <SecondaryButton className={COMMENT_BUTTON} tabIndex={tab} aria-disabled={isBusy || undefined} onClick={() => void once(async () => { const failed = await onSay({ state: null }); if (!failed) backToName(); return failed })} data-case-take-back="">
                  {t('specs.depth.takeBack')}
                </SecondaryButton>
              )}
            </span>
          )}
        </div>
      )}
    </li>
  )
}
