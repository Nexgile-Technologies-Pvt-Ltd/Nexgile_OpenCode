/**
 * REG-4: under a chat whose cards have questions that nobody answered (the guided start's, above all), **Keep them as
 * assumptions**: one press makes an assumption of each, with the question as its title, that somebody can confirm
 * later. Questions that an assumption of the project asks already are not offered; one that the agent only proposed is,
 * and the press accepts it.
 *
 * Shown to people who may comment, while open points are on. What the project has is read once for each count of
 * questions; when that fails nothing is offered.
 */
import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { createIdempotencyKey, OPEN_POINT_LIMITS, openQuestionKey, unansweredQuestions, type AgentChatMessage, type KeptQuestions, type PlatformClient } from '@nexgile/platform-client'
import { SecondaryButton } from '../../pages/page-parts'
import { useFlag } from '../../shell/flags'
import { ShellLink, SpecsProblemNotice } from '../components/parts'
import { openPointsPath } from '../paths'
import { pointFiltersSearch, pointProblem, NO_FILTERS, type PointProblem } from './model'

/** Pages of the project's assumptions that are read to see which questions they ask. */
const PAGES = 10

/** The titles the questions get, each once. */
export function questionTitles(messages: Parameters<typeof unansweredQuestions>[0]): string[] {
  const out = new Map<string, string>()
  for (const q of unansweredQuestions(messages)) {
    const title = Array.from(q.text).slice(0, OPEN_POINT_LIMITS.titleChars).join('')
    if (!out.has(openQuestionKey(title))) out.set(openQuestionKey(title), title)
  }
  return [...out.values()].slice(0, OPEN_POINT_LIMITS.keptQuestions)
}

export interface KeepQuestionsViewProps {
  /** Questions that no assumption asks yet. */
  count: number
  busy: boolean
  problem: PointProblem | null
  /** What the press made; null before it. */
  kept: KeptQuestions | null
  /** The page of the project's assumptions; null where the project's address is not known. */
  href: string | null
  onKeep(): void
}

export function KeepQuestionsView({ count, busy, problem, kept, href, onKeep }: KeepQuestionsViewProps) {
  const { t } = useTranslation()
  if (count === 0 && !kept) return null
  return (
    <section aria-label={t('specs.openPoints.keep.label')} className="flex min-w-0 flex-col gap-2 rounded-md border border-border p-2 text-label-sm" data-keep-questions={count}>
      <div role="status">
        {kept && (
          <p data-kept-questions={kept.created.length}>
            {t('specs.openPoints.keep.kept', { count: kept.created.length })}{' '}
            {href && <ShellLink href={href} className="rounded-sm underline underline-offset-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent" data-kept-questions-open="">{t('specs.openPoints.keep.open')}</ShellLink>}
          </p>
        )}
      </div>
      {count > 0 && (
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <p className="min-w-0 flex-1 basis-40">{t('specs.openPoints.keep.offer', { count })}</p>
          <SecondaryButton className="h-7 px-2 text-label-sm" disabled={busy} onClick={onKeep} data-keep-questions-action="">{t('specs.openPoints.keep.action')}</SecondaryButton>
        </div>
      )}
      <SpecsProblemNotice problem={problem} />
    </section>
  )
}

export interface KeepQuestionsProps {
  client: Pick<PlatformClient, 'call'>
  orgId: string
  projectId: string
  chatId: string
  messages: readonly AgentChatMessage[]
  place: { orgSlug: string; projectKey: string } | null
}

export function KeepQuestions({ client, orgId, projectId, chatId, messages, place }: KeepQuestionsProps) {
  const on = useFlag('specs.open_points', orgId)
  const titles = questionTitles(messages)
  const asked = titles.join('\n')
  /** The questions that an assumption asks already; null until they are read. */
  const [there, setThere] = useState<ReadonlySet<string> | null>(null)
  const [busy, setBusy] = useState(false)
  const [kept, setKept] = useState<KeptQuestions | null>(null)
  const [problem, setProblem] = useState<PointProblem | null>(null)
  const running = useRef(false)
  useEffect(() => {
    if (!on || asked === '') return
    let stopped = false
    const read = async () => {
      const found = new Set<string>()
      let cursor: string | null = null
      for (let i = 0; i < PAGES; i++) {
        const page: { items: ReadonlyArray<{ title: string; state: string }>; nextCursor: string | null } = await client.call('specs.openPoints.list', { params: { orgId, projectId }, query: { kind: 'assumption', state: 'all', ...(cursor ? { cursor } : {}) } })
        for (const p of page.items) if (p.state !== 'proposed') found.add(openQuestionKey(p.title))
        cursor = page.nextCursor
        if (!cursor) break
      }
      if (!stopped) setThere(found)
    }
    read().catch(() => undefined)
    return () => {
      stopped = true
    }
  }, [asked, client, on, orgId, projectId])

  async function keep() {
    if (running.current) return
    running.current = true
    setBusy(true)
    setProblem(null)
    try {
      setKept(await client.call('specs.openPoints.keepQuestions', { params: { orgId, projectId }, body: { chatId } }, { idempotencyKey: createIdempotencyKey() }))
      setThere(new Set(titles.map(openQuestionKey)))
    } catch (error) {
      setProblem(pointProblem(error))
    } finally {
      running.current = false
      setBusy(false)
    }
  }
  if (!on || there === null) return null
  return (
    <KeepQuestionsView
      count={titles.filter((title) => !there.has(openQuestionKey(title))).length}
      busy={busy}
      problem={problem}
      kept={kept}
      href={place && openPointsPath(place.orgSlug, place.projectKey, pointFiltersSearch({ ...NO_FILTERS, kind: 'assumption' }))}
      onKeep={() => void keep()}
    />
  )
}
