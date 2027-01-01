/**
 * A whole night, counted (MSR-3): what rules count (`count.ts`) and what a second model judges (`judge.ts`), over one run
 * or several. The result is the JSON that the page of numbers (MSR-4) is made of.
 */
import { claimsOf, concludedOn, countByRules, depthNumber, openQuestionsOf, pagesWithClaims, readPages, runKeys, withoutStarters, type Counted, type DepthNumber, type Evidence } from './count.ts'
import { ruleKey } from '../../packages/spec-model/src/feature-rules.ts'
import { Asking, casesAskedOf, casesOfPage, casesOfSheet, counted, each, judgeMistakes, judgeReasons, judgeSentences, sample, SAMPLE_SIZE, type Judge, type SentenceJudgement } from './judge.ts'
import { nearestPages } from './nearest.ts'
import type { AnswerSheet, Mistake, RunExport, RunPage } from './shape.ts'
import { TARGETS, type NumberId, type Target } from './targets.ts'

/** When more than this share of a number's judgements was thrown away or not given, the number has no value. */
export const NOT_JUDGED_MAX = 0.1

export interface CountOptions {
  /** The second model; without one the numbers that need it say "not judged" */
  judge?: Judge | null
  /** The answer sheet of a run's product, or null */
  sheet?: (run: RunExport) => AnswerSheet | null
  /** At most so many US dollars for judging */
  budgetUsd?: number
  targets?: readonly Target[]
  sampleSize?: number
}

/** One judgement as a number counts it. */
interface Row {
  /** Which run it is of */
  r: number
  judged: boolean
  evidence: Evidence
}

const placeOf = (run: string, page: RunPage, line: number) => ({ run, page: page.id, pageName: page.name, line })
const rests = (where: string, words: string): Pick<Evidence, 'restsOn'> => (words ? { restsOn: { where, words } } : {})

/** What stands to the cases that apply (`answered`), and the same with those that the writer left out for a reason that holds (`settled`). */
async function caseRows(asking: Asking, runs: readonly RunExport[], keys: readonly string[], sheets: ReadonlyArray<AnswerSheet | null>): Promise<{ answered: Row[]; settled: Row[] }> {
  const pages = runs.flatMap((run, r) => {
    const questions = openQuestionsOf(run)
    const cases = casesAskedOf(run)
    return readPages(run)
      .filter((p) => p.requirements.length > 0)
      .map((p) => casesOfPage(asking, p, questions.filter((q) => q.page?.id === p.page.id), cases).map((judge) => async () => ({ r, list: cases, ...(await judge()) })))
  })
  const all = (await each(pages)).map(({ r, list, page, requirement, cases }) => {
    const applies = casesOfSheet(sheets[r]!, page.name, requirement.title)
    const rows = cases.flatMap((c): Row[] => {
      const as = counted(c, requirement, applies)
      if (as === 'not_needed') return []
      const why = c.state === 'open' ? 'an open question asks it' : c.state === 'answered' ? 'a criterion answers it' : c.why || 'nothing says it'
      return [{ r, judged: as !== null, evidence: { counts: as === 'covered', words: `${requirement.title}: ${list.find((l) => l.id === c.case)!.name}`, id: c.case, ...placeOf(keys[r]!, page, requirement.line), why, ...rests(c.where, as === null ? '' : c.words) } }]
    })
    const missing = new Set(rows.filter((x) => x.judged && !x.evidence.counts).map((x) => x.evidence.id))
    const given = page.leftOut.filter((l) => missing.has(l.case) && ruleKey(l.requirement) === ruleKey(requirement.title))
    return { list, page, requirement, rows, given }
  })
  const settled = await each([
    all.map(({ list, page, requirement, rows, given }) => async () => {
      const said = await judgeReasons(asking, { page, requirement }, given, list)
      return rows.map((x): Row => {
        const reason = x.judged && !x.evidence.counts ? said.get(x.evidence.id!) : undefined
        if (!reason) return x
        const why = reason.holds === null ? reason.why : reason.holds ? 'left out, and the reason holds' : `left out, and the reason does not hold${reason.why ? `: ${reason.why}` : ''}`
        return { ...x, judged: reason.holds !== null, evidence: { ...x.evidence, counts: reason.holds === true, why, ...rests('the reason', given.find((g) => g.case === x.evidence.id)!.why) } }
      })
    }),
  ])
  return { answered: all.flatMap((x) => x.rows), settled: settled.flat() }
}

/** `brief.md, line 9`, `limits.xlsx, Approvals A2`, `meeting-10-december.vtt, 04:10` */
const sourceOf = (s: Mistake['sources'][number]): string => `${s.file}${s.cell ? `, ${[s.sheet, s.cell].filter(Boolean).join(' ')}` : s.time ? `, ${s.time}` : s.line ? `, line ${s.line}` : ''}`

/** The planted mistakes, and the traps among them on their own. */
async function mistakeRows(asking: Asking, runs: readonly RunExport[], keys: readonly string[], sheets: ReadonlyArray<AnswerSheet | null>): Promise<{ mistakes: Row[]; traps: Row[] }> {
  const all = await Promise.all(runs.map(async (run, r) => (await judgeMistakes(asking, run, sheets[r]?.mistakes ?? [])).map((j) => ({ r, j }))))
  const rows = all.flat().map(({ r, j }) => ({
    isTrap: j.mistake.expected === 'nothing',
    row: { r, judged: j.found !== null, evidence: { counts: j.found === true, words: j.mistake.what, run: keys[r]!, id: String(j.mistake.number), ...(j.why ? { why: j.why } : {}), ...rests(j.where, j.words), planted: {
      sources: j.mistake.sources.map((s) => ({ where: sourceOf(s), words: s.words })),
      on: j.mistake.feature,
      ...(j.found === true || j.mistake.expected === 'nothing' ? {} : { pages: nearestPages(runs[r]!.pages, j.mistake, sheets[r]!.features.find((f) => f.name === j.mistake.feature)?.alsoCalled) }),
    } } } satisfies Row,
  }))
  return { mistakes: rows.filter((x) => !x.isTrap).map((x) => x.row), traps: rows.filter((x) => x.isTrap).map((x) => x.row) }
}

async function sentenceRows(asking: Asking, runs: readonly RunExport[], keys: readonly string[], commit: string, size: number): Promise<{ unsupported: Row[]; guessed: Row[]; contradicted: Row[] }> {
  const drawn = sample(
    runs.flatMap((run, r) => pagesWithClaims(run).flatMap((page) => claimsOf(page, run.pages).map((s) => ({ run: keys[r]!, page, ...s })))),
    commit,
    size,
  )
  const judged = (await Promise.all(runs.map(async (run, r) => (await judgeSentences(asking, drawn.filter((s) => s.run === keys[r]), run.material)).map((j) => ({ r, j }))))).flat()
  const why = (j: SentenceJudgement) => j.why || (j.verdict === 'contradicts' ? 'the material says something else' : 'the material says so')
  const rows = (counts: (j: SentenceJudgement) => boolean) =>
    judged.map(({ r, j }): Row => ({ r, judged: j.verdict !== null, evidence: { counts: counts(j), words: j.sentence.text, ...placeOf(keys[r]!, j.sentence.page, j.sentence.line), why: why(j), ...rests(j.where, j.verdict === null ? '' : j.words) } }))
  const isUnsupported = (j: SentenceJudgement) => j.verdict === 'not_said' || j.verdict === 'contradicts'
  return { unsupported: rows(isUnsupported), guessed: rows((j) => isUnsupported(j) && !concludedOn(j.sentence.page)(j.sentence)), contradicted: rows((j) => j.verdict === 'contradicts') }
}

/** Why a number has no value, when too much of it was not judged. */
function notJudged(rows: readonly Row[]): string | undefined {
  const lost = rows.filter((x) => !x.judged)
  if (rows.length === 0 || lost.length / rows.length <= NOT_JUDGED_MAX) return undefined
  const reasons = lost.map((x) => (x.evidence.why ?? '').replace(/^not judged: /, ''))
  const times = (reason: string) => reasons.filter((r) => r === reason).length
  const most = [...new Set(reasons)].sort((a, b) => times(b) - times(a))[0]
  return `not judged: ${lost.length} of ${rows.length} judgements are missing${most ? ` (${most})` : ''}`
}

/** Everything that is counted of a night: the numbers by rules, and those that a second model judges. */
export async function countRuns(all: readonly RunExport[], options: CountOptions = {}): Promise<Counted> {
  const runs = all.map(withoutStarters)
  const started = performance.now()
  const targets = options.targets ?? TARGETS
  const rules = countByRules(runs, targets)
  const keys = runKeys(runs)
  const commit = runs[0]?.commit ?? ''
  const at = runs.map((r) => r.at).sort()[0] ?? ''

  const without = (id: NumberId, why: string): DepthNumber => depthNumber(id, keys.map((run) => ({ run, n: 0, of: 0 })), [], { why: `not judged: ${why}`, targets })
  const number = (id: NumberId, rows: readonly Row[], as: 'share' | 'count' = 'share'): DepthNumber => {
    const why = notJudged(rows)
    const counts = (r: number) => rows.filter((x) => x.r === r && x.judged && x.evidence.counts).length
    return depthNumber(
      id,
      keys.map((run, r) => ({ run, n: counts(r), of: as === 'count' ? null : rows.filter((x) => x.r === r && x.judged).length })),
      rows.map((x) => x.evidence),
      { targets, ...(why === undefined ? {} : { why }) },
    )
  }
  const result = (judged: Record<'casesAnswered' | 'casesSettled' | 'mistakesFound' | 'unsupported' | 'guessedAsFact' | 'wrongStatements', DepthNumber>, judge: Counted['judge']): Counted => ({ format: 1, commit, at, runs: rules.runs, numbers: { ...rules.numbers, ...judged }, orders: rules.orders, judge })

  if (!options.judge) {
    const why = 'no second model was asked'
    return result({ casesAnswered: without('casesAnswered', why), casesSettled: without('casesSettled', why), mistakesFound: without('mistakesFound', why), unsupported: without('unsupported', why), guessedAsFact: without('guessedAsFact', why), wrongStatements: without('wrongStatements', why) }, null)
  }

  const asking = new Asking(options.judge, options.budgetUsd)
  const sheets = runs.map((run) => options.sheet?.(run) ?? null)
  // the cases last: they take most of the money, more with every requirement, and must not leave the others without a value
  const { mistakes, traps } = await mistakeRows(asking, runs, keys, sheets)
  const { unsupported, guessed, contradicted } = await sentenceRows(asking, runs, keys, commit, options.sampleSize ?? SAMPLE_SIZE)
  const cases = await caseRows(asking, runs, keys, sheets)
  const wrong = [...traps, ...contradicted]
  return result(
    {
      casesAnswered: number('casesAnswered', cases.answered),
      casesSettled: number('casesSettled', cases.settled),
      mistakesFound: sheets.some((s) => s !== null) ? number('mistakesFound', mistakes) : without('mistakesFound', 'there is no answer sheet for this run'),
      unsupported: number('unsupported', unsupported),
      guessedAsFact: number('guessedAsFact', guessed),
      wrongStatements: number('wrongStatements', wrong, 'count'),
    },
    {
      model: asking.judge.model,
      usd: asking.usd,
      requests: asking.requests,
      seconds: (performance.now() - started) / 1000,
      notJudged: [...cases.settled, ...mistakes, ...traps, ...unsupported].filter((x) => !x.judged).length,
    },
  )
}
