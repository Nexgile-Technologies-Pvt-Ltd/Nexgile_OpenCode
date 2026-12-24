/**
 * REG-4: under a chat whose cards have questions that nobody answered (the guided start's, above all), **Keep them as
 * assumptions**: one press makes an assumption of each, with the question as its title, that somebody can confirm
 * later. Questions that an assumption of the project asks already are not offered, also when the agent proposed it in this
 * chat in fewer words; one that it only proposed is, and the press accepts it.
 *
 * Shown to people who may comment, while open points are on. What the project has is read once for each count of
 * questions; when that fails nothing is offered.
 */
import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { createIdempotencyKey, OPEN_POINT_LIMITS, openQuestionKey, unansweredQuestions, type AgentChatMessage, type KeptQuestions, type PlatformClient } from '@nexgile/platform-client'
import { questionsInFewerWords } from '@nexgile/spec-model/open-points'
import { SecondaryButton } from '../../pages/page-parts'
import { useFlag } from '../../shell/flags'
import { ShellLink, SpecsProblemNotice } from '../components/parts'
import { openPointsPath } from '../paths'
import { pointFiltersSearch, pointProblem, NO_FILTERS, type PointProblem } from './model'

/** Pages of the project's assumptions that are read to see which questions they ask. */
const PAGES = 10

/** What tells one question from another: the title it gets. */
const keyOf = (question: string): string => openQuestionKey(Array.from(question).slice(0, OPEN_POINT_LIMITS.titleChars).join(''))

/** The questions that were passed over, each once. */
export function passedOver(messages: Parameters<typeof unansweredQuestions>[0]): string[] {
  const out = new Map<string, string>()
  for (const q of unansweredQuestions(messages)) if (!out.has(keyOf(q.text))) out.set(keyOf(q.text), q.text)
  return [...out.values()].slice(0, OPEN_POINT_LIMITS.keptQuestions)
}

interface Asked {
  title: string
  state: string
}

/** The questions that no assumption asks yet: `points` are the project's, and `ofChat` those that the agent proposed in this chat. */
export function questionsLeft(questions: readonly string[], points: readonly Asked[], ofChat: readonly Asked[]): string[] {
  const keys = new Set(questions.map(keyOf))
  const same = new Map(points.map((p) => [openQuestionKey(p.title), p.state]))
  const reworded = questionsInFewerWords(questions.filter((q) => !same.has(keyOf(q))), ofChat.filter((p) => !keys.has(openQuestionKey(p.title))))
  return questions.filter((q) => (same.get(keyOf(q)) ?? reworded.get(q)?.state ?? 'proposed') === 'proposed')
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
  const asked = JSON.stringify(passedOver(messages))
  /** The questions that no assumption asks yet; null until they are read. */
  const [left, setLeft] = useState<readonly string[] | null>(null)
  const [busy, setBusy] = useState(false)
  const [kept, setKept] = useState<KeptQuestions | null>(null)
  const [problem, setProblem] = useState<PointProblem | null>(null)
  const running = useRef(false)
  useEffect(() => {
    if (!on || asked === '[]') return
    let stopped = false
    const read = async (chat?: string) => {
      const found: Asked[] = []
      let cursor: string | null = null
      for (let i = 0; i < PAGES; i++) {
        const page: { items: ReadonlyArray<{ title: string; state: string }>; nextCursor: string | null } = await client.call('specs.openPoints.list', { params: { orgId, projectId }, query: { kind: 'assumption', state: 'all', ...(chat ? { chatId: chat } : {}), ...(cursor ? { cursor } : {}) } })
        found.push(...page.items)
        cursor = page.nextCursor
        if (!cursor) break
      }
      return found
    }
    Promise.all([read(), read(chatId)])
      .then(([points, ofChat]) => {
        if (!stopped) setLeft(questionsLeft(JSON.parse(asked) as string[], points, ofChat))
      })
      .catch(() => undefined)
    return () => {
      stopped = true
    }
  }, [asked, chatId, client, on, orgId, projectId])

  async function keep() {
    if (running.current) return
    running.current = true
    setBusy(true)
    setProblem(null)
    try {
      setKept(await client.call('specs.openPoints.keepQuestions', { params: { orgId, projectId }, body: { chatId } }, { idempotencyKey: createIdempotencyKey() }))
      setLeft([])
    } catch (error) {
      setProblem(pointProblem(error))
    } finally {
      running.current = false
      setBusy(false)
    }
  }
  if (!on || left === null) return null
  return (
    <KeepQuestionsView
      count={left.length}
      busy={busy}
      problem={problem}
      kept={kept}
      href={place && openPointsPath(place.orgSlug, place.projectKey, pointFiltersSearch({ ...NO_FILTERS, kind: 'assumption' }))}
      onKeep={() => void keep()}
    />
  )
}
