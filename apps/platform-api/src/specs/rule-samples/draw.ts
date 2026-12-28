/**
 * OLD-5: a sample drawn by the server from the business rules of an old system (docs/specs/rule-checks.md). What is drawn follows from
 * the rules and a seed that nobody chooses, so nobody can put a rule in or take one out, and everybody can draw it again.
 */
import type { OrgTx } from '@nexgile/db'
import { RULE_SAMPLE_LIMITS, type RuleSampleGoal } from '@nexgile/platform-client'
import { drawSample, isDouble, layersOf, movesMoney, rulesNeeded, type Layer } from '@nexgile/spec-model/rule-samples'
import { syncProjectRules } from '../feature-rules.ts'
import { businessRules } from '../old-specs/rules.ts'
import { freeRepositories, listSystems } from '../old-system/store.ts'
import { codeKey, decidingLines, type RuleWithCode } from '../rule-verdicts/evidence.ts'
import type { DrawnRule, LayerRow } from './store.ts'

/** The size for which the layers are made: of the usual goal, 97 % within 3 points. A smaller layer than one place of it is none. */
const LAYERS_FOR = 160

const digest = (text: string) => new Bun.CryptoHasher('sha256').update(text).digest('hex')
export const newSeed = (): string => Buffer.from(crypto.getRandomValues(new Uint8Array(16))).toString('hex')

/**
 * The business rules whose code is in one of these repositories. Where they are all that the project has, also those whose lines name no
 * repository any more.
 */
export async function rulesToDraw(tx: OrgTx, projectId: string, repositoryIds: readonly string[], at: Date): Promise<RuleWithCode[]> {
  await syncProjectRules(tx, projectId, at)
  const rules = await businessRules(tx, projectId)
  if ((await listSystems(tx, projectId)).length === 1 && (await freeRepositories(tx, projectId)).length === 0) return rules
  const own = new Set(repositoryIds)
  return rules.filter((r) => decidingLines(r.evidence).some((l) => l.repositoryId !== null && own.has(l.repositoryId)))
}

export interface Draw {
  population: number
  money: number
  layers: LayerRow[]
  rules: DrawnRule[]
  /** Rules to grade for the goal, when the share is as the goal says. */
  first: number
}

export function drawFrom(rules: readonly RuleWithCode[], goal: RuleSampleGoal, seed: string): Draw {
  const toDraw = rules.map((r) => ({ id: r.id, area: r.documentId, money: movesMoney(r.text) }))
  const layers = layersOf(toDraw, LAYERS_FOR)
  const drawn = drawSample(layers, RULE_SAMPLE_LIMITS.drawn, (id) => digest(`${seed} ${id}`))
  const byId = new Map(rules.map((r) => [r.id, r]))
  const titles = new Map(rules.map((r) => [r.documentId, r.title.trim().slice(0, 400)]))
  const pick = (ten: number) => Number.parseInt(digest(`${seed} twice ${ten}`).slice(0, 8), 16)
  return {
    population: rules.length,
    money: toDraw.filter((r) => r.money).length,
    layers: layers.map((l: Layer, i) => ({ nth: i + 1, documentId: l.area, title: (l.area && titles.get(l.area)) || null, money: l.money, size: l.ruleIds.length })),
    rules: drawn.map(({ ruleId, layer }, i) => {
      const rule = byId.get(ruleId)!
      return {
        place: i + 1,
        layer,
        isDouble: isDouble(i + 1, pick),
        ruleId,
        documentId: rule.documentId,
        title: titles.get(rule.documentId)!,
        ref: rule.anchor,
        heading: rule.heading?.slice(0, 200) ?? null,
        text: rule.text,
        textKey: rule.textKey,
        codeKey: codeKey(decidingLines(rule.evidence)),
      }
    }),
    first: rulesNeeded(drawn, layers.map((l) => l.ruleIds.length), goal.share, goal),
  }
}
