/**
 * Several equal small ones at once, only where the package allows it. Each stands in the list with its amount and what is different, and a
 * person ticks each one that they mean: there is no "all of them".
 */
import { useId, useState } from 'react'
import type { Answer } from '../../api/client.ts'
import { nameOfRun } from '../../runs/name.ts'
import type { Times } from '../../runs/times.ts'
import { useAnswer, useConsole, useTexts } from '../../state/console.tsx'
import { Button } from '../../ui/Button.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { visible } from '../../ui/outside.ts'
import { calculate, moneyIn } from '../money.ts'
import { nameOf, rowsOf } from '../rows.ts'
import { isBlocked, useSend } from '../use-send.ts'
import { deedOf, problemText, type Approval } from '../words.ts'
import { SendingNotice, type InboxPlace } from './parts.tsx'

type Line = Answer<'approvals.alike'>['approvals'][number]
type Result = Answer<'approvals.decide_together'>['results'][number]

export function Together({ place, view, reason, times }: { place: InboxPlace; view: Approval; reason: string; times: Times }) {
  const texts = useTexts()
  const { t, language } = texts
  const { client } = useConsole()
  const known = useAnswer('approvals.alike', { params: { area: place.area.id, approval: view.id } })
  const { state, send } = useSend(known.refresh)
  const [ticked, setTicked] = useState<ReadonlySet<string>>(new Set())
  const [results, setResults] = useState<Array<Result & { deed: string }>>([])
  const heading = useId()
  const lines = known.data?.approvals ?? []
  const names = differentIn(lines)
  // one that is not in the list any more is not sent, whatever was ticked
  const chosen = lines.filter(({ id }) => ticked.has(id))
  const sum = chosen.reduce<string | null>((all, { amount }) => (all === null || amount === null ? null : calculate(all, '+', amount.value)), '0')
  const total = sum !== null && chosen[0]?.amount ? moneyIn(language, { value: sum, currency: chosen[0].amount.currency }) : null

  const decide = async (): Promise<void> => {
    const deeds = new Map(chosen.map((line) => [line.id, `${deedOf(texts, line)} · ${visible(nameOfRun(line))}`]))
    await send(
      () => client('approvals.decide_together', { params: { area: place.area.id }, body: { approvals: chosen.map(({ id }) => id), answer: 'yes' } }),
      async (answer) => {
        const open = answer.results.filter(({ outcome }) => outcome !== 'taken')
        const done = answer.results.map(({ id }) => id)
        if (open.length === 0) return await place.goOn(t('inbox.done.together', { count: done.length }), done)
        setTicked(new Set())
        // in the order of the list, in which the person ticked them
        setResults([...deeds].flatMap(([id, deed]) => answer.results.filter((result) => result.id === id).map((result) => ({ ...result, deed }))))
        await known.refresh()
      },
    )
  }
  if (lines.length < 2 && results.length === 0) return null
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
                disabled={isBlocked(state, known.at)}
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
        <Button look={view.effect === 'final' ? 'danger' : 'main'} disabled={chosen.length === 0 || isBlocked(state, known.at)} onClick={() => void decide()}>
          {total === null ? t('inbox.together.send', { count: chosen.length }) : t('inbox.together.sendAmount', { count: chosen.length, amount: total })}
        </Button>
        <SendingNotice state={state} at={known.at} hasArrived={chosen.length < ticked.size} />
        {results.length > 0 && (
          <div role="alert">
            <Notice title={t('inbox.together.results')}>
              <ul className="list-disc ps-4">
                {results.map(({ id, deed, outcome, problem }) => (
                  <li key={id} className="break-words">
                    {deed}: {problem ? problemText(texts, problem.code) : t(`inbox.together.${outcome as 'taken' | 'late' | 'not_together'}`)}
                  </li>
                ))}
              </ul>
            </Notice>
          </div>
        )}
      </div>
    </section>
  )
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
