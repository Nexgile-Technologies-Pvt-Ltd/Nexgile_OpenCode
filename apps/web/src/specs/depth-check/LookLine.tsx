/**
 * DPH-5: the line of a check of depth: that a second agent looks at so many requirements, with **Stop**; and after it what it did and cost, the
 * questions that it leaves to people, and **Go on** where it ended early. It stands under the answer whose pages it reads, and beside a page.
 *
 * `actions` are for whoever may press them; without them the line is read only (a shared chat).
 */
import { useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { CircleCheck, CirclePause, TriangleAlert, type LucideIcon } from 'lucide-react'
import type { DepthCheck, DepthCheckDetail } from '@nexgile/platform-client'
import { focusSoon } from '@nexgile/ui/focus-soon'
import { formatNumber } from '../../format'
import { SecondaryButton } from '../../pages/page-parts'
import { agentProblem, type AgentProblem } from '../agent/model'
import { GoesOn } from '../agent/chat/TodoCard'
import { langOf } from '../text-lang'
import { costOf, foundWords, headWords, isAtWork, mayGoOn } from './words'

export interface LookActions {
  /** Each throws what the platform refused with. */
  onStop?(check: DepthCheck): Promise<void>
  onGoOn?(check: DepthCheck): Promise<void>
  /** Its questions and findings; absent where they stand on the page already. */
  read?(check: DepthCheck): Promise<DepthCheckDetail>
}

const ICONS: Partial<Record<DepthCheck['state'], [LucideIcon, string]>> = { done: [CircleCheck, 'text-success'], stopped: [CirclePause, 'text-info'], failed: [TriangleAlert, 'text-destructive'] }
const BUTTON = 'h-7 px-2 text-label-sm pointer-coarse:min-h-11'

/** `isPart`: it stands in a card that has a border already. */
export function LookLine({ check, actions, locale, isPart = false }: { check: DepthCheck; actions?: LookActions | undefined; locale: string; isPart?: boolean }) {
  const { t } = useTranslation()
  const line = useRef<HTMLDivElement>(null)
  const [busy, setBusy] = useState<'stop' | 'on' | null>(null)
  const [problem, setProblem] = useState<AgentProblem | null>(null)
  const works = isAtWork(check)
  const found = foundWords(check, t)
  const cost = works ? null : costOf(check, t, locale)
  const [Icon, look] = ICONS[check.state] ?? []
  const press = async (what: 'stop' | 'on', act: (check: DepthCheck) => Promise<void>) => {
    if (busy) return
    setBusy(what)
    setProblem(null)
    try {
      await act(check)
      // the button is gone with the answer: the keyboard goes on at the line
      focusSoon(() => line.current)
    } catch (error) {
      setProblem(agentProblem(error))
    }
    setBusy(null)
  }
  const { onStop, onGoOn, read } = actions ?? {}
  const asked = check.questions + check.told
  return (
    <div ref={line} tabIndex={-1} role="group" aria-label={t('specs.depthCheck.name')} className={`flex min-w-0 flex-col gap-1 rounded-lg text-label-sm outline-none focus-visible:ring-2 focus-visible:ring-accent ${isPart ? '' : 'border border-border bg-raised px-3 py-2'}`} data-depth-look={check.state} {...(check.reason ? { 'data-depth-look-reason': check.reason } : {})}>
      <div className="flex min-w-0 flex-wrap items-start gap-x-2 gap-y-1">
        <span className="flex h-[1.5em] shrink-0 items-center">{Icon ? <Icon aria-hidden="true" className={`size-4 shrink-0 ${look}`} /> : <GoesOn />}</span>
        <p className="min-w-0 flex-1 basis-40 leading-normal wrap-anywhere">
          <span role="status" data-depth-look-head="">{headWords(check, t)}</span>
          {found.length > 0 && <span data-depth-look-found=""> {found.join(' ')}</span>}
          {cost && <span className="text-foreground/70 tabular-nums" data-depth-look-cost={check.costUsd}> {cost}</span>}
        </p>
        {works && onStop && (
          <SecondaryButton className={BUTTON} aria-disabled={busy !== null || undefined} onClick={() => void press('stop', onStop)} title={t('specs.depthCheck.stopHint')} data-depth-look-stop="">
            {t(busy === 'stop' ? 'specs.depthCheck.stopping' : 'specs.depthCheck.stop')}
          </SecondaryButton>
        )}
        {mayGoOn(check) && onGoOn && (
          <SecondaryButton className={BUTTON} aria-disabled={busy !== null || undefined} onClick={() => void press('on', onGoOn)} data-depth-look-on="">
            {t(busy === 'on' ? 'specs.depthCheck.goingOn' : 'specs.depthCheck.goOn')}
          </SecondaryButton>
        )}
      </div>
      {problem && !problem.silent && <p role="alert" className="text-destructive" data-depth-look-problem={problem.key}>{t(problem.key, problem.values)}</p>}
      {!works && asked > 0 && read && <LookQuestions check={check} read={read} count={asked} />}
    </div>
  )
}

/** What the agents leave to people, before the page is taken over: read when somebody opens the list. On the page they stand at their requirements. */
function LookQuestions({ check, read, count }: { check: DepthCheck; read(check: DepthCheck): Promise<DepthCheckDetail>; count: number }) {
  const { t } = useTranslation()
  const id = useId()
  const [pages, setPages] = useState<DepthCheckDetail['pages'] | null>(null)
  const [isReading, setIsReading] = useState(false)
  const [problem, setProblem] = useState<AgentProblem | null>(null)
  const load = async () => {
    if (isReading || pages) return
    setIsReading(true)
    setProblem(null)
    try {
      setPages((await read(check)).pages.filter((page) => page.questions.length + page.told.length > 0))
    } catch (error) {
      setProblem(agentProblem(error))
    }
    setIsReading(false)
  }
  return (
    <details onToggle={(event) => event.currentTarget.open && void load()} aria-busy={isReading || undefined} data-depth-look-questions="">
      <summary className="w-fit cursor-pointer rounded-sm text-foreground/80 outline-none focus-visible:ring-2 focus-visible:ring-accent pointer-coarse:min-h-11">{t('specs.depthCheck.questions.show', { count, number: formatNumber(count) })}</summary>
      {isReading && <p role="status" className="pt-1">{t('specs.depthCheck.questions.reading')}</p>}
      {problem && (
        <div className="flex flex-col items-start gap-1.5 pt-1" role="alert" data-depth-look-questions-problem="">
          <p className="text-destructive">{t(problem.key, problem.values)}</p>
          <SecondaryButton className={BUTTON} onClick={() => void load()}>{t('specs.comments.panel.retry')}</SecondaryButton>
        </div>
      )}
      {pages && (
        <div className="flex min-w-0 flex-col gap-2.5 pt-1.5">
          <p className="text-foreground/70">{t('specs.depthCheck.questions.where')}</p>
          {pages.map((page, i) => (
            <section key={page.proposalId ?? page.documentId ?? i} aria-labelledby={`${id}-${i}`} className="flex min-w-0 flex-col gap-1.5">
              <h4 id={`${id}-${i}`} className={pages.length > 1 ? 'font-semibold wrap-anywhere' : 'sr-only'} dir="auto">{page.title}</h4>
              <ol className="flex min-w-0 flex-col gap-2">
                {[...page.questions.map((q) => ({ ...q, says: q.reasons ? null : q.why })), ...page.told.map((f) => ({ anchor: f.anchor, title: f.title, question: f.why, says: f.other ? `${f.other.name}: ${f.other.words}` : f.at.words, answers: [], who: null, reasons: null }))].map((one, n) => (
                  <li key={n} className="flex min-w-0 flex-col gap-0.5 border-s-2 border-border ps-2 wrap-anywhere" data-depth-question="">
                    <span className="text-foreground/70" lang={langOf(one.title)} dir="auto">{one.title}</span>
                    <span className="font-medium" lang={langOf(one.question)} dir="auto">{one.question}</span>
                    {one.says && <span lang={langOf(one.says)} dir="auto">{one.says}</span>}
                    {one.reasons && (
                      <>
                        <span>{t('specs.depthCheck.questions.writer', { why: one.reasons.writer })}</span>
                        <span>{t('specs.depthCheck.questions.reader', { why: one.reasons.reader })}</span>
                      </>
                    )}
                    {one.answers.length > 0 && <span className="text-foreground/80">{one.answers.map((a) => a.title).join(' · ')}</span>}
                    {one.who && <span className="text-foreground/70">{t('specs.depthCheck.questions.who', { name: one.who.name })}</span>}
                  </li>
                ))}
              </ol>
            </section>
          ))}
        </div>
      )}
    </details>
  )
}
