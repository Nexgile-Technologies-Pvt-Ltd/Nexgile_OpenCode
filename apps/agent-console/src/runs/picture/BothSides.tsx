/** The step that is chosen, in two runs: how it went, what went in, what came out and what its models did, each value here and there. */
import { isLoop } from '@nexgile/agent-picture'
import type { Json } from '@nexgile/agent-runtime/contracts'
import { type ReactNode, useId } from 'react'
import type { Answer } from '../../api/client.ts'
import { areaPath } from '../../state/address.ts'
import { useAnswer, useTexts } from '../../state/console.tsx'
import { sizeOf } from '../../ui/size.ts'
import { Link } from '../../ui/Link.tsx'
import { visible } from '../../ui/outside.ts'
import { KnownPart } from '../../ui/Page.tsx'
import { amountIn, lengthIn } from '../lengths.ts'
import type { ValueState } from '../types.ts'
import { shortened } from '../words.ts'
import type { BothProps } from './BothPictures.tsx'
import { type ComparedStep, roundsOn } from './compare.ts'
import { differencesInWords, fieldsOf } from './compare-words.ts'
import { type RunTime, triesOf } from './run-times.ts'
import { ComesLater, RoundChooser } from './RoundChooser.tsx'
import { firstOfBoth } from './use-side.ts'
import { kindWord, stateWord, whyWords } from './words.ts'

type Pair<T> = readonly [T, T]
/** So many fields of a value stand here. The page of one run has more. */
const MOST = 40
const CELL = 'py-1.5 pe-3 align-top break-words max-[24rem]:px-1.5'

export function BothSides({ area, sides, compared, step, rounds, onStep }: Omit<BothProps, 'comparison' | 'open'> & { area: string; step: ComparedStep }) {
  const { t, language } = useTexts()
  const heading = useId()
  const chosen = [roundsOn(sides[0], rounds), roundsOn(sides[1], rounds)] as const
  const standings = ([0, 1] as const).map((side) => { const own = step.steps[side]; return own && sides[side].on.standing(own, chosen[side]) })
  const times = standings.map((standing) => (standing?.times.length === 1 ? standing.times[0]! : null)) as unknown as Pair<RunTime | null>
  const known = (step.steps[0] ?? step.steps[1])!
  // the run with more rounds names them
  const longer = ([0, 1] as const).toSorted((a, b) => (standings[b]?.times.length ?? 0) - (standings[a]?.times.length ?? 0)).find((side) => step.steps[side])!
  const { on, picture } = sides[longer]
  const own = step.steps[longer]!
  const loops = [...on.loopsOf(own), ...(isLoop(own) ? [own] : [])]
  const holdsOthers = known.lanes.length > 0
  const either = <T,>(read: (time: RunTime) => T | null): Pair<T | null> => [times[0] && read(times[0]), times[1] && read(times[1])]
  const line = (name: string, values: Pair<string | null>, look = '') => <Line key={name} name={name} values={values} look={look} />
  const tries = either((time) => (time.isTaken ? null : triesOf(time)))
  const tokens = either(({ calls, tokens: { input, output } }) => (calls === 0 ? null : new Intl.NumberFormat(language === 'en' ? 'en-GB' : 'de-DE').format(input + output)))
  const hasTaken = times.some((time) => time?.isTaken)
  return (
    <section aria-labelledby={heading} className="min-w-0 rounded-lg border bg-paper p-4 max-[24rem]:p-3" data-both-sides={step.id}>
      <h2 id={heading} className="text-lg font-semibold break-words">
        <bdi>{visible(step.title)}</bdi>
      </h2>
      <p className="text-label text-secondary">{kindWord(t, known)}</p>
      {step.differences.length > 0 && <p className="mt-1 text-label break-words">{visible(differencesInWords(compared, step))}</p>}
      {loops.map((loop) => (
        <RoundChooser key={loop.key} loop={loop} on={on} chosen={chosen[longer]} onRounds={(next) => onStep(step.id, new Map([...next].map(([key, number]) => [picture.steps.find((one) => one.key === key)!.id, number])))} />
      ))}
      <table className="mt-3 w-full table-fixed text-label">
        <thead className="border-b">
          <tr>
            <th scope="col" className={`${CELL} text-start font-normal text-secondary`}>{t('picture.compare.value')}</th>
            {compared.names.map((name, index) => (
              <th key={index} scope="col" className={`${CELL} text-start font-semibold`}>
                <Link to={`${areaPath(area, 'runs', sides[index as 0 | 1].run.id, 'picture')}?step=${encodeURIComponent(step.id)}`} className="underline underline-offset-2">
                  <bdi>{visible(name)}</bdi>
                </Link>
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-subtle">
          {line(t('runs.steps.state'), standings.map((standing) => (standing ? stateWord(t, standing.state) : t('picture.compare.notThere'))) as unknown as Pair<string>)}
          {line(t('runs.steps.took'), standings.map((standing) => (standing?.tookMs == null ? null : lengthIn(language, standing.tookMs))) as unknown as Pair<string | null>, 'tabular-nums')}
          {tries.some((count) => (count ?? 0) > 1) && line(t('picture.compare.tries'), tries.map((count) => (count === null ? null : String(count))) as unknown as Pair<string | null>)}
          {either(({ problem }) => problem).some((problem) => problem) && line(t('picture.failed.why'), either((time) => time.problem && whyWords(compared.words[0], time.problem)))}
          {tokens.some((count) => count !== null) && line(t('picture.compare.tokens'), tokens, 'tabular-nums')}
          {tokens.some((count) => count !== null) && line(t('picture.compare.model'), either(({ models }) => (models.length === 0 ? null : models.join(', '))))}
          {tokens.some((count) => count !== null) && line(t('runs.find.column.cost'), either(({ calls, costUsd }) => (calls === 0 ? null : amountIn(language, costUsd))), 'tabular-nums')}
        </tbody>
        {!holdsOthers && times.some((time) => time !== null && time.state !== 'skipped') && (
          <>
            {!hasTaken && <CameOut words={compared.words} times={times} />}
            <WentIn area={area} sides={sides} times={times} words={compared.words} />
          </>
        )}
      </table>
      {standings.some((standing) => (standing?.times.length ?? 0) > 1) && <p className="mt-3 text-label text-secondary">{t('picture.round.choose')}</p>}
    </section>
  )
}

function Line({ name, values: [one, other], look = '' }: { name: string; values: Pair<string | null>; look?: string }) {
  const { t } = useTexts()
  const isSame = one === other
  return (
    <tr data-is-same={isSame}>
      <th scope="row" className={`${CELL} text-start font-normal text-secondary`}>
        {name}
        {!isSame && <span className="sr-only"> ({t('picture.compare.isDifferent')})</span>}
      </th>
      {[one, other].map((value, index) => (
        <td key={index} className={`${CELL} ${look} ${isSame ? '' : 'font-medium'}`}>
          {/* in a narrow column a unit stands below its number, and is not cut in two */}
          {value === null ? '–' : visible(shortened(value)).replaceAll('\u00a0', ' ')}
        </td>
      ))}
    </tr>
  )
}

/** The fields of a value in both runs, or why they are not there. */
function Fields({ title, words, values, states, bytes = 0 }: { title: string; words: BothProps['compared']['words']; values: Pair<Json>; states: Pair<ValueState | null>; /** How large those are that are too large. */ bytes?: number }): ReactNode {
  const { t, language } = useTexts()
  const hidden = states.find((state) => state !== null && state !== 'shown')
  const fields = hidden ? [] : fieldsOf(words, values)
  if (!hidden && fields.length === 0) return null
  return (
    <tbody className="divide-y divide-subtle">
      <tr>
        <th scope="rowgroup" colSpan={3} className="pt-4 pb-1 text-start font-semibold text-secondary">
          {title}
        </th>
      </tr>
      {hidden ? (
        <tr>
          <td colSpan={3} className={`${CELL} text-secondary italic`}>{t(`runs.values.${hidden}`, { size: sizeOf(language, bytes) })}</td>
        </tr>
      ) : (
        fields.slice(0, MOST).map(({ name, said }) => <Line key={name} name={visible(name)} values={said} />)
      )}
      {fields.length > MOST && (
        <tr>
          <td colSpan={3} className={`${CELL} text-secondary`}>{t('runs.fact.more', { count: fields.length - MOST })}</td>
        </tr>
      )}
    </tbody>
  )
}

/** `taken`: what came out of a step that a run has only from another one. No event of that run has it. */
function CameOut({ words, times, taken = [null, null] }: { words: BothProps['compared']['words']; times: Pair<RunTime | null>; taken?: Pair<{ output: unknown; values: ValueState } | null> }) {
  const { t } = useTexts()
  const either = <T,>(read: (time: RunTime, side: 0 | 1) => T | null): Pair<T | null> => [times[0] && read(times[0], 0), times[1] && read(times[1], 1)]
  return (
    <Fields
      title={t('picture.out')} words={words} values={either(({ output, isTaken }, side) => (isTaken ? ((taken[side]?.output ?? null) as Json) : output))}
      states={either(({ outputValues, isTaken }, side) => (isTaken ? (taken[side]?.values ?? null) : outputValues))} bytes={Math.max(...either(({ outputBytes }) => outputBytes).map(Number))}
    />
  )
}

function WentIn({ area, sides, times, words }: { area: string; sides: BothProps['sides']; times: Pair<RunTime | null>; words: BothProps['compared']['words'] }) {
  const { t } = useTexts()
  // a step that a run did not come to was given nothing, and the Runtime says so
  const ask = (side: 0 | 1) => ({ params: { area, run: sides[side].run.id }, query: { step: times[side]?.key ?? times[side === 0 ? 1 : 0]!.key } })
  const [one, other] = [useAnswer('runs.step_input', ask(0), { every: 60_000 }), useAnswer('runs.step_input', ask(1), { every: 60_000 })]
  if (one.data && other.data) {
    const outOf = ({ taken, values }: Answer<'runs.step_input'>) => ({ output: taken?.output ?? null, values })
    return (
      <>
        {times.some((time) => time?.isTaken) && <CameOut words={words} times={times} taken={[outOf(one.data), outOf(other.data)]} />}
        <Fields title={t('picture.in')} words={words} values={[one.data.input as Json, other.data.input as Json]} states={[one.data.values, other.data.values]} />
      </>
    )
  }
  const known = firstOfBoth(one, other)
  return (
    <tbody>
      <tr>
        <td colSpan={3} className="pt-3">
          <KnownPart known={known} isSecond />
          <ComesLater known={known} />
        </td>
      </tr>
    </tbody>
  )
}
