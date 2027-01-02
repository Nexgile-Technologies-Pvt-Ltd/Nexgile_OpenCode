/**
 * TRC-9: the texts from restricted sources that wait for this person, each with what the agent wants to write, what it rests on and
 * the three choices: **Send anyway**, **Leave out** the sources (a chat and a job write again without them) and **Cancel**. Nobody else
 * sees them. Under a chat's answer they are that chat's, in the agent panel those of the job, on their own page all of the project.
 */
import { useCallback, useEffect, useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { HeldText, HeldTextDecideBody, HeldTextDecision, PlatformClient } from '@nexgile/platform-client'
import { formatDate, formatNumber } from '../../format'
import { Notice, PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { useLoaded } from '../../settings/components/use-loaded'
import { nameProps } from '../../shell/display'
import { argumentWords, callArgumentLines, toolWords } from '../automations/model'
import { SkeletonRows, SpecsProblemNotice } from '../components/parts'
import { specsProblem, type SpecsProblem } from '../specs-errors'
import { decideInParts, isWaiting, outcomeOf, restsOn, withFileNames, withNames, writtenBy, type Outcome } from './model'

export type HeldTextsClient = Pick<PlatformClient, 'call'>
type Choice = HeldTextDecideBody['choice']

export interface HeldTextsProps {
  client: HeldTextsClient
  orgId: string
  projectId: string
  /** Of one chat, or of one job; without either all of the person's in the project. */
  chatId?: string
  jobId?: string
  /** Read again when it changes: an answer ended, a job ended. */
  refreshKey?: string
  /** On their own page: says who wrote each, that nothing waits, and that they are being read. */
  isPage?: boolean
  onDecided?(choice: Choice, decision: HeldTextDecision): void
}

export function HeldTexts({ client, orgId, projectId, chatId, jobId, refreshKey = '', isPage = false, onDecided }: HeldTextsProps) {
  const { t, i18n } = useTranslation()
  const { state, reload, refresh } = useLoaded(`${projectId}:${chatId ?? ''}:${jobId ?? ''}`, () =>
    client.call('specs.heldTexts.list', { params: { orgId, projectId }, query: { waiting: '1', ...(chatId ? { chatId } : {}), ...(jobId ? { jobId } : {}) } }),
  )
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<SpecsProblem | null>(null)
  // a text that could not be written is gone on the server: its words stay here to be copied
  const [outcome, setOutcome] = useState<(Outcome & { before: readonly HeldText[] }) | null>(null)
  const outcomeRef = useRef<HTMLDivElement>(null)

  const first = useRef(true)
  useEffect(() => {
    if (first.current) first.current = false
    else refresh()
  }, [refreshKey, refresh])
  // decided in another tab, or a program wrote meanwhile
  useEffect(() => {
    window.addEventListener('focus', refresh)
    return () => window.removeEventListener('focus', refresh)
  }, [refresh])
  // the buttons that had the focus are gone
  useEffect(() => {
    if (outcome) outcomeRef.current?.focus()
  }, [outcome])

  const loaded = state.status === 'ready' ? state.data.texts : null
  const decide = useCallback(
    async (ids: string[], choice: Choice) => {
      if (busy) return
      setBusy(true)
      setProblem(null)
      setOutcome(null)
      const { decision, error } = await decideInParts(ids, (part) => client.call('specs.heldTexts.decide', { params: { orgId, projectId }, body: { ids: part, choice } }))
      if (error !== null) setProblem(specsProblem(error))
      if (decision.texts.length > 0) {
        setOutcome({ ...outcomeOf(decision.texts, t, i18n.language || 'en'), before: loaded ?? [] })
        onDecided?.(choice, decision)
      }
      setBusy(false)
      refresh()
    },
    [busy, client, orgId, projectId, t, i18n.language, onDecided, refresh, loaded],
  )

  if (state.status === 'loading') return isPage ? <SkeletonRows rows={3} label={t('specs.restricted.waiting.loading')} /> : null
  if (state.status === 'error') return <SpecsProblemNotice problem={specsProblem(state.error)} onRetry={reload} />
  // the newest first; under a chat in the order in which its answer wrote them
  const waiting = state.data.texts.filter(isWaiting)
  return (
    <>
      <HeldTextsView texts={chatId ? waiting.reverse() : waiting} isPage={isPage} busy={busy} problem={problem} onDecide={(ids, choice) => void decide(ids, choice)} />
      {/* beside the list, not in it: it keeps the focus when the last text goes */}
      <div ref={outcomeRef} tabIndex={-1} role="status" data-press-result="" className="rounded-sm text-label-sm outline-none empty:hidden focus-visible:ring-2 focus-visible:ring-accent" data-held-outcome="">
        {outcome && <OutcomeView outcome={outcome} before={outcome.before} />}
      </div>
    </>
  )
}

export interface HeldTextsViewProps {
  texts: readonly HeldText[]
  isPage?: boolean
  busy: boolean
  problem: SpecsProblem | null
  onDecide(ids: string[], choice: Choice): void
}

/** The list as drawn from its texts (the unit tests draw it). */
export function HeldTextsView({ texts, isPage = false, busy, problem, onDecide }: HeldTextsViewProps) {
  const { t, i18n } = useTranslation()
  const id = useId()
  const ids = texts.map((text) => text.id)
  const notice = problem && !problem.silent && <Notice>{t(problem.key, problem.values)}</Notice>
  if (texts.length === 0) {
    return (
      <>
        {isPage && <p className="text-label-sm text-foreground/70" data-held-none="">{t('specs.restricted.waiting.none')}</p>}
        {notice}
      </>
    )
  }
  return (
    <section aria-labelledby={`${id}-title`} className="flex min-w-0 flex-col gap-2 rounded-md border border-info/50 p-2 text-label-sm sm:p-3" data-held-texts={texts.length}>
      <h3 id={`${id}-title`} className="font-semibold">{t('specs.restricted.waiting.count', { count: texts.length, n: formatNumber(texts.length, { locale: i18n.language || 'en' }) })}</h3>
      <p className="text-foreground/70">{t('specs.restricted.waiting.hint')}</p>
      <ul className="flex min-w-0 flex-col gap-2">
        {texts.map((text) => <HeldItem key={text.id} text={text} says={isPage} busy={busy} onDecide={(choice) => onDecide([text.id], choice)} />)}
      </ul>
      {texts.length > 1 && (
        <div role="group" aria-label={t('specs.restricted.all.label')} className="flex min-w-0 flex-wrap gap-1.5" data-held-all="">
          {!texts.some((text) => text.closed) && <SecondaryButton disabled={busy} onClick={() => onDecide(ids, 'send')} data-held-all-send="">{t('specs.restricted.all.send')}</SecondaryButton>}
          {texts.every((text) => text.mayLeaveOut) && <SecondaryButton disabled={busy} onClick={() => onDecide(ids, 'leave_out')} data-held-all-leave-out="">{t('specs.restricted.all.leaveOut')}</SecondaryButton>}
          <SecondaryButton disabled={busy} onClick={() => onDecide(ids, 'cancel')} data-held-all-cancel="">{t('specs.restricted.all.cancel')}</SecondaryButton>
        </div>
      )}
      {notice}
    </section>
  )
}

/** What became of the texts; of one that could not be written also its words, which are kept nowhere else. */
export function OutcomeView({ outcome, before }: { outcome: Outcome; before: readonly HeldText[] }) {
  const { t } = useTranslation()
  return (
    <>
      <p>{outcome.said}</p>
      {outcome.failed.map(({ why, id }, i) => {
        const text = before.find((one) => one.id === id)
        return (
          <div key={id ?? i} className="mt-1 flex min-w-0 flex-col gap-1">
            <p className="whitespace-pre-wrap text-destructive wrap-anywhere">{why}</p>
            {text && <HeldWords text={text} title={t('specs.restricted.outcome.lost')} />}
          </div>
        )
      })}
    </>
  )
}

const PLACE_ARGUMENTS: ReadonlySet<string> = new Set(['organisation', 'project', 'document', 'documentId'])

/** What the agent wants to write. */
function HeldWords({ text, title }: { text: HeldText; title: string }) {
  const { t } = useTranslation()
  // where it goes is an id: the heading names the document
  const words = (name: string) => argumentWords(name, (key) => t(key), text.tool ?? undefined)
  const lines = callArgumentLines(withNames(withFileNames(text.arguments, text.files), text.names) as HeldText['arguments'], { whole: true, words }).filter((line) => !PLACE_ARGUMENTS.has(line.name))
  if (lines.length === 0 && text.texts.length === 0) return null
  return (
    <details open data-held-words="">
      <summary className="cursor-pointer text-foreground/70">{title}</summary>
      <div className="mt-1 flex max-h-72 min-w-0 flex-col gap-2 overflow-y-auto" tabIndex={0} role="group" aria-label={title}>
        {lines.length > 0 && (
          <dl className="flex min-w-0 flex-col gap-1">
            {lines.map((line) => (
              <div key={line.name} className="min-w-0">
                <dt className="text-label-sm text-foreground/70 wrap-anywhere">{words(line.name)}</dt>
                <dd className="whitespace-pre-wrap wrap-anywhere">{line.value}</dd>
              </div>
            ))}
          </dl>
        )}
        {text.texts.map((words, i) => <p key={i} className="whitespace-pre-wrap border-s-2 border-border ps-2 wrap-anywhere">{words}</p>)}
      </div>
    </details>
  )
}

function HeldItem({ text, says, busy, onDecide }: { text: HeldText; says: boolean; busy: boolean; onDecide(choice: Choice): void }) {
  const { t, i18n } = useTranslation()
  const locale = i18n.language || 'en'
  const id = useId()
  const what = text.tool ? toolWords(text.tool, (key) => t(key)) : t('specs.restricted.waiting.draft')
  return (
    <li className="flex min-w-0 flex-col gap-1.5 rounded-md border border-border p-2" data-held-text={text.id} data-held-tool={text.tool ?? ''}>
      <p id={`${id}-what`} className="min-w-0 font-medium wrap-anywhere">
        {what}{text.document && <>: <span {...nameProps(text.document.title, 200)} /></>}
      </p>
      {says && <p className="text-foreground/70 wrap-anywhere" data-held-by="">{writtenBy(text, t)}</p>}
      {restsOn(text.sources, 'project', t, locale).map((line) => <p key={line} className="wrap-anywhere">{line}</p>)}
      {text.files.length > 0 && <p className="text-foreground/70 wrap-anywhere" data-held-files="">{t('specs.restricted.waiting.files', { names: text.files.map((file) => file.name).join(', ') })}</p>}
      {text.closed && <p className="wrap-anywhere" data-held-closed="">{t('specs.restricted.waiting.closed')}</p>}
      <HeldWords text={text} title={t('specs.restricted.waiting.text')} />
      <p className="text-foreground/70">{t('specs.restricted.waiting.until', { date: formatDate(text.expiresAt, { locale }) })}</p>
      <div role="group" aria-labelledby={`${id}-what`} className="flex min-w-0 flex-wrap gap-1.5">
        {!text.closed && <PrimaryButton disabled={busy} onClick={() => onDecide('send')} data-held-send="">{t('specs.restricted.go.text')}</PrimaryButton>}
        {text.mayLeaveOut && <SecondaryButton disabled={busy} onClick={() => onDecide('leave_out')} data-held-leave-out="">{t('specs.restricted.leaveOut', { count: text.sources.files })}</SecondaryButton>}
        <SecondaryButton disabled={busy} onClick={() => onDecide('cancel')} data-held-cancel="">{t('specs.restricted.cancel')}</SecondaryButton>
      </div>
    </li>
  )
}
