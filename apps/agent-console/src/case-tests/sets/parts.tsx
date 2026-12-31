/** What the pages about tests out of many runs have in common: the ways between them, how far one is, its numbers, and what they cover (docs/agents/case-tests.md#many-at-once). */
import { type ReactNode, useId } from 'react'
import type { ApiError } from '../../api/client.ts'
import { roundPath } from '../../quality/rounds/address.ts'
import { addressOf, type Filter } from '../../runs/filter.ts'
import { tagOf } from '../../runs/lengths.ts'
import { areaPath } from '../../state/address.ts'
import { useTexts } from '../../state/console.tsx'
import type { ActWords } from '../../ui/act.tsx'
import { ErrorWords } from '../../ui/ErrorNotice.tsx'
import { Link } from '../../ui/Link.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { visible } from '../../ui/outside.ts'
import { setsPath } from './address.ts'
import { type CaseSet, type Covers, type Look, leftOutOf, partsOf, problemText, refusedKey, stateText } from './words.ts'

const WAY = 'inline-flex min-h-8 items-center underline underline-offset-2 pointer-coarse:min-h-11'

/** The ways back: to the runs or to the round of judging out of which they come, and to all sets. */
export function Ways({ area, runs = null, round = null }: { area: string; runs?: Filter | null; round?: string | null }) {
  const { t } = useTexts()
  return (
    <p className="mb-3 flex flex-wrap gap-x-4 text-label">
      {round !== null ? <Link to={roundPath(area, round)} className={WAY}>{t('caseSets.ways.round')}</Link> : runs !== null && <Link to={areaPath(area, 'runs') + addressOf(runs)} className={WAY}>{t('runs.title')}</Link>}
      <Link to={setsPath(area)} className={WAY}>{t('caseSets.all')}</Link>
    </p>
  )
}

/** Why the Runtime did not do it. */
export function Refused({ error }: { error: ApiError }) {
  const { t } = useTexts()
  const key = refusedKey(error)
  if (key !== null) return <Notice kind="bad">{t(key)}</Notice>
  // it says what is wrong with a value, such as a name of a person in the name of the set
  return error.fields.length > 0 ? <Notice kind="bad"><ul lang="en">{error.fields.map(({ message }, at) => <li key={at} className="wrap-anywhere">{visible(message)}</li>)}</ul></Notice> : <ErrorWords error={error} />
}
export const ACT_WORDS: ActWords = { unsure: 'caseSets.unsure', refused: (error) => <Refused error={error} /> }

/** Why of some runs no test can be made, with how many. */
export function LeftOutList({ leftOut }: Pick<Look, 'leftOut'>) {
  const { t } = useTexts()
  return (
    <ul data-left-out className="list-disc space-y-0.5 ps-5 text-label">
      {leftOutOf(leftOut).map(({ why, count }) => (
        <li key={why}>{t(`caseSets.leftOut.${why}`, { count })}</li>
      ))}
    </ul>
  )
}

/** While a program reads the runs: how far it is, and what holds it up. */
export function Making({ set }: { set: CaseSet }) {
  const texts = useTexts()
  const state = stateText(texts, set)
  const problem = problemText(texts, set)
  return (
    <div data-making className="text-label">
      <p className="tabular-nums">{state}</p>
      <div role="progressbar" aria-label={texts.t('caseSets.making')} aria-valuemin={0} aria-valuemax={set.runs} aria-valuenow={set.read} aria-valuetext={state} className="mt-2 h-2 overflow-hidden rounded-full bg-fill-selected forced-colors:border">
        <div className="h-full rounded-full bg-accent-solid transition-[width] motion-reduce:transition-none forced-colors:bg-[Highlight]" style={{ width: `${set.runs === 0 ? 0 : (set.read / set.runs) * 100}%` }} />
      </div>
      {problem !== null && <div className="mt-3"><Notice>{problem}</Notice></div>}
    </div>
  )
}

export interface NumbersProps {
  set: CaseSet
  /** The runs that a number stands for. Without it the numbers lead nowhere. */
  pathOf?(only: Readonly<Record<string, string>>): string
}

/** How many of the runs became tests, and what of the others. */
export function Numbers({ set: { counts, says }, pathOf }: NumbersProps) {
  const { t, language } = useTexts()
  const lines = [
    { id: 'made', count: counts.made, only: { state: 'made' } }, { id: 'double', count: counts.double, only: { state: 'double' } }, { id: 'cannot', count: counts.cannot, only: { state: 'cannot' } }, { id: 'left_out', count: counts.left_out, only: { state: 'left_out' } },
    { id: 'corrected', count: says.corrected, only: { says: 'corrected' } }, { id: 'confirmed', count: says.confirmed, only: { says: 'confirmed' } }, { id: 'wrong', count: says.wrong + says.taken_back, only: { says: 'wrong' } }, { id: 'open', count: says.open, only: { says: 'open' } },
  ] as const
  return (
    <ul data-numbers className="divide-y divide-subtle text-label">
      {lines.filter(({ id, count }) => count > 0 || id === 'made').map(({ id, count, only }) => {
        const words: ReactNode = t(`caseSets.number.${id}`, { count })
        return (
          <li key={id} data-number={id} className="flex items-baseline gap-3 py-1.5">
            <strong className="min-w-8 shrink-0 text-end font-semibold tabular-nums">{count.toLocaleString(tagOf(language))}</strong>
            <span className="min-w-0">{pathOf && count > 0 ? <Link to={pathOf(only)} className="underline underline-offset-2">{words}</Link> : words}</span>
          </li>
        )
      })}
    </ul>
  )
}

/** So many names stand there at once. All others are folded in. */
const NAMES = 3

/** `What they cover: 3 of 9 rules, 2 of 3 tools. No case “too late”.` */
export function Covered({ covers }: { covers: Covers }) {
  const { t, language } = useTexts()
  const id = useId()
  const parts = partsOf(covers)
  if (parts.length === 0) return null
  const list = (all: readonly string[], type: 'unit' | 'disjunction'): string => new Intl.ListFormat(language, { type, style: 'long' }).format(all)
  const said = list(parts.map(({ what, all, touched }) => t(`caseSets.covers.${what}`, { count: all, touched })), 'unit')
  const ends = parts.find(({ what }) => what === 'results')?.left ?? []
  const others = parts.filter(({ what, left }) => left.length > (what === 'results' ? NAMES : 0))
  return (
    <div data-covers className="text-label">
      <p>
        <strong id={id} className="font-semibold">{t('caseSets.covers')}</strong> {said}.
        {ends.length > 0 && ` ${t('caseSets.covers.noCase', { count: ends.length, results: list(ends.slice(0, NAMES).map((one) => t('runs.quoted', { text: visible(one) })), 'disjunction'), more: ends.length - NAMES })}`}
      </p>
      {others.length > 0 && (
        <details>
          <summary className="inline-flex min-h-8 cursor-pointer items-center underline underline-offset-2 pointer-coarse:min-h-11">{t('caseSets.covers.left')}</summary>
          <dl className="space-y-1">
            {others.map(({ what, left }) => (
              <div key={what}>
                <dt className="text-secondary">{t(`caseSets.covers.left.${what}`)}</dt>
                <dd><ul className="list-disc ps-5">{left.map((one, at) => <li key={at} className="wrap-anywhere">{visible(one)}</li>)}</ul></dd>
              </div>
            ))}
          </dl>
        </details>
      )}
    </div>
  )
}
