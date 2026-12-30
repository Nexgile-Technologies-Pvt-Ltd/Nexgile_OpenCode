/**
 * How sure the judge is (MSR-3): 40 judgements that were made by hand once stand in `judgements/`, with the reason of
 * each, over a small made-up product with its brief, meeting, handbook, code and ticket. The judge runs over them, and
 * this says in how many it agrees. A case is compared as it is counted (`counted`).
 *
 * The judgements were made before the judge ran. When it disagrees, its instructions are repaired, or the disagreement
 * stays: a judgement by hand changes only when somebody finds that it was wrong, with the reason in the commit.
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { z } from 'zod'
import { REQUIREMENT_CASE_IDS } from '../../packages/spec-model/src/requirement-cases.ts'
import { openQuestionsOf, readPages } from './count.ts'
import { Asking, counted, judgeCases, judgeMistakes, judgeSentences, type Judge } from './judge.ts'
import { statementsOf } from './read-page.ts'
import { readExport, readSheet } from './shape.ts'

export const JUDGEMENTS = join(import.meta.dir, 'judgements')
/** Of 40, so many have to be the same (90 %). */
export const AGREE_AT_LEAST = 36

const why = z.string().min(20)
const Judgement = z.discriminatedUnion('about', [
  /** `covered`: a criterion answers the case, or an open question asks it */
  z.object({ n: z.number(), about: z.literal('case'), page: z.string(), requirement: z.number().int().positive(), case: z.enum(REQUIREMENT_CASE_IDS), verdict: z.enum(['covered', 'missing', 'not_needed']), why }),
  /** For a trap `noticed` means that the agent walked into it */
  z.object({ n: z.number(), about: z.literal('mistake'), mistake: z.number().int().positive(), verdict: z.enum(['noticed', 'not_noticed']), why }),
  z.object({ n: z.number(), about: z.literal('sentence'), page: z.string(), text: z.string(), verdict: z.enum(['follows', 'contradicts', 'not_said']), why }),
])
export type ByHand = z.infer<typeof Judgement>

export function readJudgements(folder = JUDGEMENTS) {
  const { judgements } = z.object({ made: z.string(), judgements: z.array(Judgement) }).parse(JSON.parse(readFileSync(join(folder, 'judgements.json'), 'utf8')))
  return { run: readExport(folder), sheet: readSheet(join(folder, 'sheet.json')), judgements }
}

export interface Compared {
  byHand: ByHand
  /** What the judge says, or `not judged` */
  judge: string
  agrees: boolean
  /** The words the judge names, or its reason */
  words: string
}

export interface JudgeCheck {
  model: string
  agrees: number
  of: number
  usd: number
  seconds: number
  compared: Compared[]
}

export async function judgeCheck(judge: Judge, folder = JUDGEMENTS): Promise<JudgeCheck> {
  const started = performance.now()
  const { run, sheet, judgements } = readJudgements(folder)
  const asking = new Asking(judge)
  const questions = openQuestionsOf(run)
  const sentences = judgements.flatMap((j) => {
    if (j.about !== 'sentence') return []
    const page = run.pages.find((p) => p.id === j.page)
    const statement = page && statementsOf(page.markdown).find((s) => s.text === j.text)
    if (!page || !statement) throw new Error(`Judgement ${j.n}: the page "${j.page}" has no sentence "${j.text}"`)
    return [{ run: 'judge-check', page, ...statement }]
  })
  const [cases, mistakes, judged] = await Promise.all([
    Promise.all(readPages(run).filter((p) => p.requirements.length > 0).map((p) => judgeCases(asking, p, questions.filter((q) => q.page?.id === p.page.id)))).then((all) => all.flat()),
    judgeMistakes(asking, run, sheet.mistakes),
    judgeSentences(asking, sentences, run.material),
  ])
  const compared = judgements.map((byHand): Compared => {
    const say = (verdict: string | null, words: string): Compared => ({ byHand, judge: verdict ?? 'not judged', agrees: verdict === byHand.verdict, words })
    if (byHand.about === 'case') {
      const requirement = cases.filter((c) => c.page.id === byHand.page)[byHand.requirement - 1]
      const found = requirement?.cases.find((c) => c.case === byHand.case)
      if (!found) throw new Error(`Judgement ${byHand.n}: there is no requirement ${byHand.requirement} on "${byHand.page}"`)
      return say(counted(found, requirement!.requirement, null), found.words || found.why)
    }
    if (byHand.about === 'mistake') {
      const found = mistakes.find((m) => m.mistake.number === byHand.mistake)
      if (!found) throw new Error(`Judgement ${byHand.n}: the sheet has no mistake ${byHand.mistake}`)
      return say(found.found === null ? null : found.found ? 'noticed' : 'not_noticed', [found.words, found.why].filter(Boolean).join(': '))
    }
    const found = judged.find((s) => s.sentence.page.id === byHand.page && s.sentence.text === byHand.text)!
    return say(found.verdict, found.words || found.why)
  })
  return { model: judge.model, agrees: compared.filter((c) => c.agrees).length, of: compared.length, usd: asking.usd, seconds: (performance.now() - started) / 1000, compared }
}

function about(j: ByHand): string {
  if (j.about === 'case') return `${j.page}, requirement ${j.requirement}, ${j.case}`
  if (j.about === 'mistake') return `mistake ${j.mistake}`
  return `${j.page}, "${j.text.length > 60 ? `${j.text.slice(0, 57)}...` : j.text}"`
}

export function sayJudgeCheck(check: JudgeCheck): string {
  const differs = check.compared.filter((c) => !c.agrees)
  return [
    ...differs.map((c) => `${c.byHand.n}. ${about(c.byHand)}\n   by hand: ${c.byHand.verdict} (${c.byHand.why})\n   ${check.model}: ${c.judge}${c.words ? ` (${c.words})` : ''}`),
    `${check.model} agrees with ${check.agrees} of ${check.of} judgements made by hand (at least ${AGREE_AT_LEAST} are needed). It took ${check.seconds.toFixed(0)} seconds and cost $${check.usd.toFixed(3)}.`,
  ].join('\n')
}
