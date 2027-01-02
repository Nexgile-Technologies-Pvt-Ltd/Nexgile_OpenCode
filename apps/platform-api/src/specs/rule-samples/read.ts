/** OLD-5: a sample, its rules and what was said of them, as the page shows them (docs/specs/rule-checks.md). */
import type { OrgTx } from '@nexgile/db'
import type { RuleSample, RuleSampleHead, RuleSampleLayer, RuleSampleNow, RuleSampleRules, RuleSampleShow, RuleSampleState, RuleToGrade } from '@nexgile/platform-client'
import { figureOf, GRADES_BETWEEN, goalStand, type LayerGrades } from '@nexgile/spec-model/rule-samples'
import { expertKey } from '@nexgile/spec-model/verdict-words'
import { projectPeople, type SpecsProjectRef } from '../authz.ts'
import { syncProjectRules } from '../feature-rules.ts'
import { peopleOf } from '../parity/reads.ts'
import { mayAnswer } from '../rule-checks/store.ts'
import { codeKey, decidingLines, rulesWithCode } from '../rule-verdicts/evidence.ts'
import { newWordsOf } from '../rule-verdicts/marks.ts'
import { uuidArray } from '../work-items/rules.ts'
import { countGrades, countReworded, gradersOf, gradesOfRules, layersOfSample, placesOf, sampleRules, type LayerRow, type SampleRow } from './store.ts'
import { countingGrade, gradesOf, nobodyKnows, openTo, shownFigure, type GradeNow, type Grader, type Place } from './turn.ts'
import { compareNames } from '../../text-search/name-order.ts'

export interface SampleViewer {
  userId: string
  /** Draws samples and says who grades. */
  mayDraw: boolean
  /** Sees who graded what: whoever draws, and whoever could until the project's system was switched off (RPL-9). */
  seesAll: boolean
  /** May suggest in the project's documents, as everybody who is asked must. */
  mayGrade: boolean
}

/** A sample with everything that is worked out of it. */
export interface SampleNow {
  sample: SampleRow
  sizes: number[]
  places: Place[]
  graders: Grader[]
}

export async function sampleNow(tx: OrgTx, sample: SampleRow): Promise<SampleNow> {
  return { sample, sizes: (await layersOfSample(tx, sample.id)).map((l) => l.size), places: await placesOf(tx, sample.id), graders: await gradersOf(tx, sample.id) }
}

export const stateOf = ({ endedBecause }: Pick<SampleRow, 'endedBecause'>): RuleSampleState => (endedBecause === null ? 'open' : endedBecause === 'person' ? 'ended' : endedBecause)

const headOf = (sample: SampleRow, grades: readonly LayerGrades[]): RuleSampleHead => ({
  id: sample.id,
  number: sample.number,
  createdAt: sample.createdAt.toISOString(),
  state: stateOf(sample),
  goal: sample.goal,
  size: sample.size,
  graded: grades.reduce((n, l) => n + l.graded, 0),
  figure: shownFigure(grades),
})

/** Samples in a list, without reading their rules. */
export async function sampleHeads(tx: OrgTx, samples: readonly SampleRow[]): Promise<RuleSampleHead[]> {
  const grades = await countGrades(tx, samples.map((s) => s.id))
  return samples.map((s) => headOf(s, grades.get(s.id) ?? []))
}

const person = (people: Awaited<ReturnType<typeof peopleOf>>, id: string | null) => {
  const p = people(id)
  return p ? { id: p.id, name: p.name?.slice(0, 200) ?? null } : null
}

/** The areas that a sample was drawn from, each with what was graded of it. */
export function layersJson(layers: readonly LayerRow[], { sample, places }: Pick<SampleNow, 'sample' | 'places'>): RuleSampleLayer[] {
  const grades = gradesOf(places, layers.map((l) => l.size))
  return layers.map(({ title, money, size }, i) => {
    const own = grades[i]!
    return { title, money, rules: size, size: places.filter((p) => p.place <= sample.size && p.layer === i).length, graded: own.graded, figure: own.graded >= Math.min(GRADES_BETWEEN, size) ? figureOf([own]) : null }
  })
}

const isRight = (g: Pick<GradeNow, 'answer'>) => g.answer === 'right'
const everybody = (p: Pick<Place, 'grades' | 'late'>) => [...p.grades, ...p.late]
const knownOf = (p: Pick<Place, 'grades' | 'late'>) => everybody(p).filter((g) => g.answer !== 'unknown')
/** Some say that the rule is right, and others that it is not. */
const isMixed = (g: readonly GradeNow[]) => g.some(isRight) && !g.every(isRight)

export async function sampleJson(tx: OrgTx, project: SpecsProjectRef, { sample, places, graders }: SampleNow, viewer: SampleViewer, at: Date): Promise<RuleSample> {
  const layers = await layersOfSample(tx, sample.id)
  const sizes = layers.map((l) => l.size)
  const grades = gradesOf(places, sizes)
  const head = headOf(sample, grades)
  const said = places.flatMap((p) => countingGrade(p)?.answer ?? [])
  const count = (answer: (typeof said)[number]) => said.filter((a) => a === answer).length
  const inUse = places.filter((p) => p.place <= sample.size)
  const more = sample.endedBecause === null ? inUse.filter((p) => countingGrade(p) === null && !nobodyKnows(p, graders)) : []
  const both = places.map(knownOf).filter((g) => g.length > 1)
  const people = await peopleOf(tx, [sample.createdBy, sample.endedBy])
  const isOver = sample.endedBecause !== null && sample.endedBecause !== 'person'
  // only who can draw a new one is told that rules were rewritten since
  const mayBeOld = viewer.mayDraw ? more : []
  if (mayBeOld.length > 0) await syncProjectRules(tx, sample.projectId, at)
  const isAsked = viewer.mayGrade && graders.some((g) => g.userId === viewer.userId)
  const byPerson = new Map<string, number>()
  for (const g of places.flatMap((p) => p.grades)) if (g.userId !== null) byPerson.set(g.userId, (byPerson.get(g.userId) ?? 0) + 1)
  const inProject = viewer.seesAll ? await projectPeople(tx, project) : new Map()
  // who was taken out and graded before stays in the list
  const listed = viewer.seesAll ? [...new Set([...graders.map((g) => g.userId), ...byPerson.keys()])] : []
  const names = await peopleOf(tx, listed)
  const outside = viewer.seesAll ? Map.groupBy(places.flatMap((p) => everybody(p).filter((g) => g.expert !== null)), (g) => expertKey(g.expert!)) : new Map<string, GradeNow[]>()
  return {
    ...head,
    createdBy: person(people, sample.createdBy),
    endedAt: sample.endedAt?.toISOString() ?? null,
    endedBy: person(people, sample.endedBy),
    seed: sample.seed,
    population: sample.population,
    firstSize: sample.first,
    more: more.length,
    moreOfMoney: more.filter((p) => layers[p.layer]!.money).length * 2 > more.length,
    unknown: places.filter((p) => nobodyKnows(p, graders)).length,
    reworded: await countReworded(tx, mayBeOld.map((p) => p.id)),
    stand: head.figure && isOver ? goalStand(head.figure, sample.goal) : null,
    answers: { right: count('right'), nearly: count('nearly'), wrong: count('wrong'), handbook: count('handbook') },
    layers: layersJson(layers, { sample, places }),
    twice: { graded: both.length, agree: both.filter((g) => !isMixed(g)).length },
    people: listed.map((id) => ({ id, name: names(id)?.name?.slice(0, 200) ?? null, graded: byPerson.get(id) ?? 0, mayGrade: graders.some((g) => g.userId === id) && mayAnswer(inProject.get(id)) })),
    experts: [...outside.values()].map((g) => ({ name: g[0]!.expert!, graded: g.length })).toSorted((a, b) => b.graded - a.graded || compareNames(a.name, b.name)),
    mine: { isAsked, graded: byPerson.get(viewer.userId) ?? 0, left: isAsked && sample.endedBecause === null ? openTo(places, sample.size, viewer.userId, graders, at).length : 0 },
  }
}

// ── single rules ────────────────────────────────────────────────────────────

/** Drawn rules with what they are in their documents now, and what was said of them: everybody's answers, or only the reader's own. */
export async function rulesJson(tx: OrgTx, projectId: string, { sample, places }: Pick<SampleNow, 'sample' | 'places'>, ids: readonly string[], viewer: SampleViewer, at: Date): Promise<RuleToGrade[]> {
  if (ids.length === 0) return []
  await syncProjectRules(tx, projectId, at)
  const rules = await sampleRules(tx, sample.id, ids)
  const documentIds = [...new Set([...rules.values()].flatMap((r) => r.documentId ?? []))]
  const now = new Map((await rulesWithCode(tx, projectId, documentIds)).map((r) => [r.id, r]))
  const newWords = await newWordsOf(tx, projectId, documentIds)
  const features = new Map(
    (await tx.named('specs.rule_samples.features')<{ id: string; name: string; title: string }>`
      select id, name, title from spec_documents where org_id = ${tx.orgId} and id = any(${uuidArray(documentIds)}::uuid[]) and deleted_at is null and retired_at is null`).map((d) => [d.id, d]),
  )
  const answers = (await gradesOfRules(tx, ids)).filter((g) => viewer.seesAll || g.userId === viewer.userId)
  const people = await peopleOf(tx, answers.map((g) => g.userId))
  const counting = new Set(places.flatMap((p) => countingGrade(p)?.id ?? []))
  return ids.flatMap((id): RuleToGrade[] => {
    const rule = rules.get(id)
    if (!rule) return []
    const today = rule.ruleId === null ? undefined : now.get(rule.ruleId)
    const state: RuleSampleNow = !today ? 'gone' : today.textKey !== rule.textKey ? 'words' : codeKey(decidingLines(today.evidence)) !== rule.codeKey ? 'code' : 'same'
    const feature = rule.documentId === null ? undefined : features.get(rule.documentId)
    return [
      {
        id,
        place: rule.place,
        text: rule.text,
        ref: rule.ref,
        heading: rule.heading,
        title: rule.title,
        money: rule.money,
        ruleId: today?.id ?? null,
        feature: feature ? { id: feature.id, name: feature.name, title: feature.title } : null,
        now: state,
        nowText: state === 'words' ? today!.text : null,
        newWords: (state === 'same' || state === 'code') ? newWords.get(today!.id) ?? null : null,
        answers: answers
          .filter((g) => g.sampleRuleId === id)
          .map((g) => ({
            by: person(people, g.userId),
            expert: g.expert === null || g.file === null ? null : { name: g.expert, file: g.file.name, fileId: g.file.id },
            sure: g.sure,
            remark: g.remark,
            answer: g.answer,
            right: g.right,
            at: g.at.toISOString(),
            counts: counting.has(g.id),
            replacedAt: g.replacedAt?.toISOString() ?? null,
          })),
      },
    ]
  })
}

const SHOWN: Readonly<Record<RuleSampleShow, (p: Place, now: SampleNow, userId: string) => boolean>> = {
  mine: (p, _, userId) => p.grades.some((g) => g.userId === userId),
  all: (p) => everybody(p).length > 0,
  not_right: (p) => {
    const grade = countingGrade(p)
    return grade !== null && !isRight(grade)
  },
  differ: (p) => isMixed(knownOf(p)),
  unknown: (p, now) => nobodyKnows(p, now.graders),
}

export async function listRules(tx: OrgTx, projectId: string, now: SampleNow, viewer: SampleViewer, query: { show: RuleSampleShow; cursor?: number | undefined; limit: number }, at: Date): Promise<RuleSampleRules> {
  const all = now.places.filter((p) => SHOWN[query.show](p, now, viewer.userId))
  const from = all.filter((p) => p.place > (query.cursor ?? 0))
  const page = from.slice(0, query.limit)
  return { items: await rulesJson(tx, projectId, now, page.map((p) => p.id), viewer, at), nextCursor: from.length > page.length ? page.at(-1)!.place : null, total: all.length }
}
