/**
 * How often the model of an area is right about the rules in words (GRD-4, docs/agents/checks-by-a-model.md): it is asked about texts of which we know the
 * answer. Each text that was judged is a row at once, so a measure that was stopped goes on where it was. For the pages of the Console and of Studio.
 */
import { costOfTexts, digestOfRule, type JudgeParts, measureOf, measureTexts, rulesTogether, type RuleToMeasure, toMeasure } from '@nexgile/agent-runtime/content-checks'
import type { Clock } from '@nexgile/agent-runtime/contracts'
import { addRuleMeasures, deleteRuleMeasure, listRuleMeasures, type Store } from '@nexgile/agent-runtime/store'
import type { JudgedRules, RuleMeasures as MeasuredNow } from '@nexgile/agent-spec/content-rules'
import { JUDGE_ROLE } from '@nexgile/agent-spec/judges'
import type { AreaSettingsNow } from './area-settings/kinds.ts'
import type { Log } from './log.ts'
import type { LabelsOfAgents } from './model-labels.ts'

/** So long one request asks the model before it answers how far it is. The page asks again until all texts are judged. */
const FOR_MS = 5_000
const AT_A_TIME = 8
/** Longer no text takes, so whatever still runs then has no use. */
const LONGEST_MS = 90_000

export type JudgedToMeasure = Pick<JudgedRules, 'questions' | 'own' | 'model'>
export interface RuleMeasures {
  /** What was measured with the model that the area has now. Asks no model. */
  look(area: string, judged: JudgedToMeasure): Promise<MeasuredNow>
  /** Judges the next texts of one rule, for some seconds. `again`: from the start. Null: there is no such rule. */
  go(area: string, judged: JudgedToMeasure, rule: string, asked?: { again?: boolean | undefined }): Promise<MeasuredNow | null>
}

export interface RuleMeasuresOptions extends Omit<JudgeParts, 'now'> {
  store: Store
  areaSettings: Pick<AreaSettingsNow, 'of'>
  labelsOf: LabelsOfAgents
  clock: Clock
  log: Log
  /** For tests. */
  forMs?: number
}

export function createRuleMeasures({ store, areaSettings, models, pricesOf, labelsOf, clock, log, forMs = FOR_MS }: RuleMeasuresOptions): RuleMeasures {
  const roleOf = (judged: JudgedToMeasure): string => judged.model ?? JUDGE_ROLE
  function modelOf(area: string, judged: JudgedToMeasure): { asked: string; shown: string } | null {
    const [all, role] = [areaSettings.of(area, 'models'), roleOf(judged)]
    const choice = Object.hasOwn(all, role) ? all[role]! : null
    return choice && { asked: `${choice.connection}/${choice.model}`, shown: choice.model }
  }
  async function rowsOf(area: string, judged: JudgedToMeasure, keys: readonly string[], isAway = false): Promise<MeasuredNow> {
    const model = modelOf(area, judged)
    const [prices, all] = [await pricesOf?.(area, roleOf(judged)), (await Promise.all(keys.map(async (key) => ({ key, one: await toMeasure(judged, key) })))).flatMap(({ key, one }) => (one ? [{ key, one }] : []))]
    const rows = model === null ? [] : await store.inArea(area, (tx) => listRuleMeasures(tx, model.asked, all.map(({ key, one }) => ({ rule: key, digest: digestOfRule(one) }))), 'rule_measures.list')
    const byRule = Map.groupBy(rows, ({ rule }) => rule)
    return {
      model: model?.shown ?? null, costOf1000: costOfTexts(rulesTogether(judged), prices ?? null), isAway,
      rules: all.map(({ key, one: { texts } }) => {
        const its = byRule.get(key) ?? []
        return { rule: key, texts: texts.length, measure: its.length === 0 ? null : measureOf(its, texts), measuredAt: its.length === 0 ? null : new Date(Math.max(...its.map(({ at }) => at.getTime()))).toISOString() }
      }),
    }
  }

  const keysOf = (judged: JudgedToMeasure): string[] => rulesTogether(judged).map(({ key }) => key)
  async function judgeSome(area: string, judged: JudgedToMeasure, key: string, one: RuleToMeasure, model: string, again: boolean): Promise<boolean> {
    const which = { rule: key, digest: digestOfRule(one), model }
    const known = await store.inArea(area, async (tx) => {
      if (again) await deleteRuleMeasure(tx, which)
      return listRuleMeasures(tx, model, [which])
    }, 'rule_measures.begin')
    const done = new Set(known.map(({ number }) => number))
    const left = one.texts.flatMap((_, number) => (done.has(number) ? [] : [number]))
    const labels = await labelsOf(area)
    const until = performance.now() + forMs
    // whoever began it may go: what is asked already is paid for, and somebody else may wait for it
    const signal = AbortSignal.timeout(forMs + LONGEST_MS)
    let isAway = false
    while (left.length > 0 && !isAway && performance.now() < until) {
      const texts = await measureTexts({ areaId: area, rules: rulesTogether(judged), key, texts: one.texts, numbers: left.splice(0, AT_A_TIME), labels, model: judged.model, signal }, { models, ...(pricesOf && { pricesOf }) })
      // a model that is away says nothing about how often it is right, so these texts are asked about another time
      const said = texts.filter(({ why }) => why !== 'away')
      isAway = said.length < texts.length
      await store.inArea(area, (tx) => addRuleMeasures(tx, which, said, clock.now()), 'rule_measures.add')
    }
    log.info('rule_measured', { area, rule: key, model, left: left.length, of: one.texts.length, isAway })
    return isAway
  }

  /** Two people who measure the same at the same time get one measure. */
  const running = new Map<string, Promise<boolean>>()
  return {
    look: (area, judged) => rowsOf(area, judged, keysOf(judged)),
    async go(area, judged, key, { again = false } = {}) {
      const [one, model] = [await toMeasure(judged, key), modelOf(area, judged)]
      if (!one) return null
      let isAway = false
      if (model) {
        const name = JSON.stringify([area, key, digestOfRule(one), model.asked])
        const work = running.get(name) ?? judgeSome(area, judged, key, one, model.asked, again).finally(() => running.delete(name))
        running.set(name, work)
        isAway = await work
      }
      return rowsOf(area, judged, [key], isAway)
    },
  }
}
