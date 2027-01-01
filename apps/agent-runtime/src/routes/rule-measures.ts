/** How often the model of an area is right about its rules in words (GRD-4, docs/agents/checks-by-a-model.md): with 50 test texts for each ready question, and with the examples of a rule of the area. */
import { GOOD_ENOUGH, JUDGED_LIMITS, type JudgedRules, MeasuredRuleSchema, RuleMeasuresSchema } from '@nexgile/agent-spec/content-rules'
import { z } from 'zod'
import { hasFeature } from '../features.ts'
import { HttpError } from '../http/errors.ts'
import { Id } from '../http/fields.ts'
import { route } from '../http/routes.ts'
import { rulesOfPackages } from '../package-rules.ts'
import type { Runtime } from '../runtime.ts'

const PATH = '/api/v1/areas/:area/rule-measures'
/** `measure.of` less than `texts`: the measure was stopped, and goes on with the next request. The first three examples of each side of an own rule go to the model with the rule, so they are none of `texts`. */
const Answer = z.object({ ...RuleMeasuresSchema.shape, rules: z.array(z.object(MeasuredRuleSchema.shape)) }).extend({
  /** A model is good enough for a rule from so many right texts of 100, and with less than so many wrong alarms. With less than `fewTexts` texts nobody can say it. */
  goodEnough: z.object({ right: z.int(), wrongAlarms: z.int(), fewTexts: z.int() }),
})
const goodEnough = { ...GOOD_ENOUGH, fewTexts: JUDGED_LIMITS.fewTexts }

/** The rules that hold in the area, or those that a package has beside them. */
async function rulesHere(runtime: Runtime, area: string, name: string | undefined): Promise<Pick<JudgedRules, 'questions' | 'own' | 'model'> | null> {
  if (!hasFeature(runtime.settings, area, 'organization_rules')) return null
  const { judged } = runtime.areaSettings.of(area, 'content')
  if (name === undefined) return judged
  const found = (await rulesOfPackages(runtime, area))?.find((one) => one.name === name)
  return found ? { ...found.judged, model: judged?.model ?? null } : null
}

export const ruleMeasureRoutes = [
  route({
    id: 'rule_measures.list',
    method: 'GET',
    path: PATH,
    who: { kind: 'roles', roles: ['builder', 'operator', 'auditor', 'administrator'] },
    summary: 'How often the model of this area is right about each rule in words, and what the rules cost. `package`: about the rules that this package has beside those of the area.',
    query: z.object({ package: Id.optional() }),
    answer: Answer,
    async handle({ runtime, area, query }) {
      const judged = await rulesHere(runtime, area, query.package)
      return { ...(judged ? await runtime.ruleMeasures.look(area, judged) : { model: null, costOf1000: null, isAway: false, rules: [] }), goodEnough }
    },
  }),
  route({
    id: 'rule_measures.go',
    method: 'POST',
    path: PATH,
    who: { kind: 'roles', roles: ['builder', 'administrator'] },
    summary: 'Lets the model of the area judge the next test texts of one rule, for some seconds, and says how far it is. Ask again until `measure.of` is `texts`. It costs what the calls of the model cost.',
    body: z.strictObject({ rule: z.string().min(1).max(400), package: Id.optional(), /** From the start. */ again: z.boolean().optional() }),
    answer: Answer,
    errors: ['conflict'],
    async handle({ runtime, area, body }) {
      const judged = await rulesHere(runtime, area, body.package)
      const now = judged && (await runtime.ruleMeasures.go(area, judged, body.rule, { again: body.again }))
      if (!now) throw new HttpError('not_found', 'This rule does not hold here any more.')
      if (now.model === null) throw new HttpError('conflict', `This area has no model with the role "${judged.model ?? 'judge'}". Choose one on the page Models.`, { reason: 'no_model' })
      return { ...now, goodEnough }
    },
  }),
]
