/**
 * Several equal small ones at once, only where the package allows it. Each stands in the list with its amount and what is different, and a
 * person ticks each one that they mean: there is no "all of them".
 */
import { calculate, moneyIn, type Row, rowsOf } from '@nexgile/agent-spec/values'
import { Fragment, useEffect, useId, useState } from 'react'
import { ApiError, type Answer, type Client } from '../../api/client.ts'
import { nameOfRun } from '../../runs/name.ts'
import type { Times } from '../../runs/times.ts'
import { useAnswer, useConsole, useTexts } from '../../state/console.tsx'
import { isHeard } from '../../state/lost.ts'
import { Button } from '../../ui/Button.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { visible } from '../../ui/outside.ts'
import { isBlocked, useSend } from '../use-send.ts'
import { hold } from '../hold.ts'
import { deedOf } from '../own-title.ts'
import { titleOfFiles } from '../file-words.ts'
import { standing } from '../standing.ts'
import { type Approval, refusedText } from '../words.ts'
import { FilesBehind } from './FilesBehind.tsx'
import { HowReal } from './HowReal.tsx'
import { RealNow } from './RealNow.tsx'
import { type InboxPlace } from './parts.tsx'
import { SendingNotice } from './SendingNotice.tsx'
import { One, Values } from './Values.tsx'

type Line = Answer<'approvals.alike'>['approvals'][number]
type Result = Omit<Answer<'approvals.decide_together'>['results'][number], 'outcome' | 'countsAt'> & {
  /** `open`: the answer got lost, and this one still waits. */
  outcome: Answer<'approvals.decide_together'>['results'][number]['outcome'] | 'open'
  countsAt?: string | null
}

export interface TogetherProps {
  place: InboxPlace
  view: Approval
  reason: string
  /** This person can decide this one now. Afterwards only what became of each stands here. */
  isOpen: boolean
  times: Times
}

export function Together({ place, view, reason, isOpen, times }: TogetherProps) {
  const texts = useTexts()
  const { t, language } = texts
  const { client, held } = useConsole()
  const known = useAnswer('approvals.alike', { params: { area: place.area.id, approval: view.id } })
  const { state, send } = useSend(known.refresh)
  const [ticked, setTicked] = useState<ReadonlySet<string>>(new Set())
  const [results, setResults] = useState<Array<Result & { deed: string }>>([])
  /** What was sent, by its id in the order of the list, until the page knows what became of it. */
  const [sent, setSent] = useState<ReadonlyMap<string, string> | null>(null)
  const heading = useId()
  const lines = isOpen ? (known.data?.approvals ?? []) : []
  const different = differentIn(lines)
  // one that is not in the list any more is not sent, whatever was ticked
  const chosen = lines.filter(({ id }) => ticked.has(id))
  const sum = chosen.reduce<string | null>((all, { amount }) => (all === null || amount === null ? null : calculate(all, '+', amount.value)), '0')
  const total = sum !== null && chosen[0]?.amount ? moneyIn(language, { value: sum, currency: chosen[0].amount.currency }) : null

  const show = async (deeds: ReadonlyMap<string, string>, answer: readonly Result[]): Promise<void> => {
    const isTaken = answer.every(({ outcome }) => outcome === 'taken')
    // what can still be taken back stands in the bar over every page
    if (isTaken) return await place.goOn(answer.some(({ countsAt }) => countsAt != null) ? '' : t('inbox.done.together', { count: answer.length }), answer.map(({ id }) => id))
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
      () => client('approvals.decide_together', { params: { area: place.area.id }, body: { approvals: [...deeds.keys()], answer: 'yes', mayTakeBack: true } }),
      async (answer) => {
                // each can be taken back until the first of them counts: then nobody has to ask which
        const taken = answer.results.filter(({ outcome, countsAt }) => outcome === 'taken' && countsAt !== null)
        const first = taken.map(({ countsAt }) => countsAt!).sort()[0]
        if (first !== undefined) {
          const ids = taken.map(({ id }) => id)
          hold(held, {
            area: place.area.id, approvals: ids, deed: ids.length === 1 ? deeds.get(ids[0]!)! : null, said: t('inbox.done.together', { count: ids.length }), countsAt: first,
            now: () => Promise.all(ids.map((id) => client('approvals.decide', { params: { area: place.area.id, approval: id }, body: { answer: 'yes', sameAgain: true } }))),
          })
        }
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
                <Differences rows={different.get(line.id) ?? []} times={times} />
                <span className="block text-secondary">{t('inbox.together.until', { at: times.moment(line.until) })}</span>
              </span>
            </label>
            <details className="ms-7 text-label">
              <summary className="min-h-6 cursor-pointer text-secondary pointer-coarse:min-h-11">
                {t('inbox.together.all')} <span className="sr-only">{visible(nameOfRun(line))}</span>
              </summary>
              <Values value={line.input} fields={line.inputFields} times={times} />
              {line.files.length > 0 && <p className="mt-2 text-secondary">{titleOfFiles(texts, line.files)}</p>}
              <FilesBehind area={place.area.id} files={line.files} />
            </details>
          </li>
        ))}
      </ul>
      {isOpen && known.data?.more && <p className="mt-2 text-label text-secondary">{t('inbox.together.further')}</p>}
      <div className="mt-3 space-y-3">
        {lines.length > 0 && <><RealNow view={view} /><HowReal view={view} /></>}
        {lines.length > 0 && (
          <Button look={view.effect === 'final' ? 'danger' : 'main'} disabled={chosen.length === 0 || isOff} onClick={() => void decide()}>
            {total === null ? t('inbox.together.send', { count: chosen.length }) : t('inbox.together.sendAmount', { count: chosen.length, amount: total })}
          </Button>
        )}
        {results.length === 0 && <SendingNotice state={state} at={sent === null ? known.at : null} became="nothing" />}
        <div role="alert" className="empty:hidden">
          {results.length > 0 && (
            <Notice title={t('inbox.together.results')}>
              <ul className="list-disc ps-4">
                {results.map(({ id, deed, outcome, problem }) => (
                  <li key={id} className="break-words">
                    {deed}: {problem ? refusedText(texts, problem) : t(`inbox.together.${outcome as 'taken' | 'late' | 'not_together' | 'open'}`)}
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
    return { id, outcome: standing(decisions).some(({ isMine, answer }) => isMine && answer === 'yes') ? 'taken' : state === 'open' ? 'open' : 'late', problem: null }
  } catch (error) {
    // it is not for this person any more
    if (error instanceof ApiError && error.code === 'not_found') return { id, outcome: 'late', problem: null }
    throw error
  }
}

/** So many differences stand in one line, and so many characters of each. */
const MOST_DIFFERENT = 6
const MOST_SIGNS = 120

function Differences({ rows, times }: { rows: readonly Row[]; times: Times }) {
  const { t } = useTexts()
  const shown = rows.slice(0, MOST_DIFFERENT)
  const isCut = shown.some(({ value }) => typeof value === 'string' && value.length > MOST_SIGNS)
  return (
    <>
      <span className="block break-words text-secondary">
        {shown.map((row, index) => (
          <Fragment key={row.name}>
            {index > 0 && ' · '}
            <bdi>{visible(row.name)}</bdi>: <One row={row} times={times} most={MOST_SIGNS} />
          </Fragment>
        ))}
      </span>
      {(rows.length > shown.length || isCut) && (
        <span className="block font-medium">
          {[rows.length > shown.length && t('inbox.together.more', { count: rows.length - shown.length }), isCut && t('inbox.together.cut')].filter(Boolean).join(' ')}
        </span>
      )}
    </>
  )
}

/** Of each one, the values that are not the same in all of them: by them a person tells one from the other. */
function differentIn(lines: readonly Line[]): Map<string, Row[]> {
  const all = lines.map(({ id, input, inputFields }) => ({ id, rows: new Map(rowsOf(input, inputFields).rows.map((row) => [row.name, row])) }))
  const names = new Set(all.flatMap(({ rows }) => [...rows.keys()]))
  const different = [...names].filter((name) => new Set(all.map(({ rows }) => JSON.stringify(rows.get(name)))).size > 1)
  return new Map(all.map(({ id, rows }) => [id, different.flatMap((name) => rows.get(name) ?? [])]))
}
