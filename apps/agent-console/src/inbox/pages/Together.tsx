/**
 * Several equal small ones at once, only where the package allows it. Each stands in the list with its amount and what is different, and a
 * person ticks each one that they mean: there is no "all of them".
 */
import { useEffect, useId, useState } from 'react'
import { ApiError, type Answer, type Client } from '../../api/client.ts'
import { nameOfRun } from '../../runs/name.ts'
import type { Times } from '../../runs/times.ts'
import { useAnswer, useConsole, useTexts } from '../../state/console.tsx'
import { isHeard } from '../../state/lost.ts'
import { Button } from '../../ui/Button.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { visible } from '../../ui/outside.ts'
import { calculate, moneyIn } from '../money.ts'
import { nameOf, rowsOf } from '../rows.ts'
import { isBlocked, useSend } from '../use-send.ts'
import { deedOf, problemText, type Approval } from '../words.ts'
import { SendingNotice, type InboxPlace } from './parts.tsx'

type Line = Answer<'approvals.alike'>['approvals'][number]
type Result = Omit<Answer<'approvals.decide_together'>['results'][number], 'outcome'> & {
  /** `open`: the answer got lost, and this one still waits. */
  outcome: Answer<'approvals.decide_together'>['results'][number]['outcome'] | 'open'
}

/** `isOpen`: this person can decide this one now. Afterwards only what became of each stands here. */
export function Together({ place, view, reason, isOpen, times }: { place: InboxPlace; view: Approval; reason: string; isOpen: boolean; times: Times }) {
  const texts = useTexts()
  const { t, language } = texts
  const { client } = useConsole()
  const known = useAnswer('approvals.alike', { params: { area: place.area.id, approval: view.id } })
  const { state, send } = useSend(known.refresh)
  const [ticked, setTicked] = useState<ReadonlySet<string>>(new Set())
  const [results, setResults] = useState<Array<Result & { deed: string }>>([])
  /** What was sent, by its id in the order of the list, until the page knows what became of it. */
  const [sent, setSent] = useState<ReadonlyMap<string, string> | null>(null)
  const heading = useId()
  const lines = isOpen ? (known.data?.approvals ?? []) : []
  const names = differentIn(lines)
  // one that is not in the list any more is not sent, whatever was ticked
  const chosen = lines.filter(({ id }) => ticked.has(id))
  const sum = chosen.reduce<string | null>((all, { amount }) => (all === null || amount === null ? null : calculate(all, '+', amount.value)), '0')
  const total = sum !== null && chosen[0]?.amount ? moneyIn(language, { value: sum, currency: chosen[0].amount.currency }) : null

  const show = async (deeds: ReadonlyMap<string, string>, answer: readonly Result[]): Promise<void> => {
    const isTaken = answer.every(({ outcome }) => outcome === 'taken')
    if (isTaken) return await place.goOn(t('inbox.done.together', { count: answer.length }), answer.map(({ id }) => id))
    setTicked(new Set(answer.filter(({ outcome }) => outcome === 'open').map(({ id }) => id)))
    // in the order of the list, in which the person ticked them
    setResults([...deeds].flatMap(([id, deed]) => answer.filter((result) => result.id === id).map((result) => ({ ...result, deed }))))
  }
  const decide = async (): Promise<void> => {
    if (isOff) return
    const deeds = new Map(chosen.map((line) => [line.id, `${deedOf(texts, line)} · ${visible(nameOfRun(line))}`]))
    setSent(deeds)
    setResults([])
    await send(
      () => client('approvals.decide_together', { params: { area: place.area.id }, body: { approvals: [...deeds.keys()], answer: 'yes' } }),
      async (answer) => {
        await show(deeds, answer.results)
        await known.refresh()
      },
    )
  }
  // the list says only which ones do not wait any more. What became of each stands in the approval itself
  const isLost = state.kind === 'unsure' && isHeard(known.at, state.since) && sent !== null
  useEffect(() => {
    if (!isLost) return
    let isGone = false
    void Promise.all([...sent.keys()].map((id) => becameOf(client, place.area.id, id))).then(
      async (found) => {
        if (isGone) return
        setSent(null)
        if (found.some(({ outcome }) => outcome !== 'open')) await show(sent, found)
      },
      // no answer again: the list is asked anew when the Runtime answers, and then these are too
      () => undefined,
    )
    return () => {
      isGone = true
    }
  }, [isLost, known.at])
  const isOff = isBlocked(state, known.at) || isLost
  if (lines.length < 2 && results.length === 0 && state.kind !== 'unsure') return null
  return (
    <section aria-labelledby={heading} className="mt-4 rounded-lg border bg-paper px-4 py-4">
      <h3 id={heading} className="font-semibold">
        {t('inbox.together')}
      </h3>
      <p className="mb-3 text-label break-words text-secondary">{t('inbox.together.why', { reason: visible(reason) })}</p>
      <ul className="divide-y divide-subtle">
        {lines.map((line) => (
          <li key={line.id} className="py-2">
            <label className="flex min-h-8 items-start gap-3 text-label pointer-coarse:min-h-11">
              <input
                type="checkbox"
                className="mt-1 size-4 shrink-0"
                checked={ticked.has(line.id)}
                disabled={isOff}
                onChange={(event) => setTicked(new Set(event.target.checked ? [...ticked, line.id] : [...ticked].filter((id) => id !== line.id)))}
              />
              <span className="min-w-0">
                <span className="block font-medium break-words">
                  {deedOf(texts, line)} · <bdi>{visible(nameOfRun(line))}</bdi>
                </span>
                <span className="block break-words text-secondary">{names.map((name) => `${visible(nameOf([name], view.inputTitles))}: ${shortValue(line.input[name])}`).join(' · ')}</span>
                <span className="block text-secondary">{t('inbox.together.until', { at: times.moment(line.until) })}</span>
              </span>
            </label>
          </li>
        ))}
      </ul>
      <div className="mt-3 space-y-3">
        {lines.length > 0 && (
          <Button look={view.effect === 'final' ? 'danger' : 'main'} disabled={chosen.length === 0 || isOff} onClick={() => void decide()}>
            {total === null ? t('inbox.together.send', { count: chosen.length }) : t('inbox.together.sendAmount', { count: chosen.length, amount: total })}
          </Button>
        )}
        <div role="alert" className="empty:hidden">
          {results.length === 0 ? (
            <SendingNotice state={state} at={sent === null ? known.at : null} became="nothing" />
          ) : (
            <Notice title={t('inbox.together.results')}>
              <ul className="list-disc ps-4">
                {results.map(({ id, deed, outcome, problem }) => (
                  <li key={id} className="break-words">
                    {deed}: {problem ? problemText(texts, problem.code) : t(`inbox.together.${outcome as 'taken' | 'late' | 'not_together' | 'open'}`)}
                  </li>
                ))}
              </ul>
            </Notice>
          )}
        </div>
      </div>
    </section>
  )
}

/** What became of one of them, when the answer to all of them got lost. */
async function becameOf(client: Client, area: string, id: string): Promise<Result> {
  try {
    const { decisions, state } = await client('approvals.get', { params: { area, approval: id } })
    return { id, outcome: decisions.some(({ isMine, answer }) => isMine && answer === 'yes') ? 'taken' : state === 'open' ? 'open' : 'late', problem: null }
  } catch (error) {
    // it is not for this person any more
    if (error instanceof ApiError && error.code === 'not_found') return { id, outcome: 'late', problem: null }
    throw error
  }
}

const MOST_NAMES = 6
/** The fields in which the lines are not the same: by them a person tells one from the other. */
function differentIn(lines: readonly Line[]): string[] {
  const [first, ...others] = lines
  return first ? Object.keys(first.input).filter((name) => others.some(({ input }) => JSON.stringify(input[name]) !== JSON.stringify(first.input[name]))).slice(0, MOST_NAMES) : []
}

function shortValue(value: unknown): string {
  const text = rowsOf(value).rows.map((row) => String(row.value ?? '')).join(', ')
  return visible(text.length > 120 ? `${text.slice(0, 120)}…` : text)
}
