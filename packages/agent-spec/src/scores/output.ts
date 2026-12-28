/** What the three steps with a score give to the steps after them (FLW-6). */
import { typeOfData } from '../expr/schema-types.ts'
import type { ExprType } from '../expr/types.ts'
import type { Agent } from '../schema/agents.ts'
import type { DataSchema, ObjectData } from '../schema/data.ts'
import type { ClassifyStep, ImproveStep } from '../schema/workflows.ts'
import { STOPS_OF_IMPROVE } from './improving.ts'

const score: DataSchema = { type: 'string', format: 'decimal' }
const share: DataSchema = { type: 'string', format: 'decimal', minimum: '0', maximum: '1' }
const reason: DataSchema = { type: 'string' }

/** What a step `classify` gives: `${steps.kind.output.class} == "order"`, `${steps.kind.output.score} >= 0.8`. */
export function outputOfClassify({ classes, set_right: setRight }: Pick<ClassifyStep, 'classes' | 'set_right'>): ObjectData {
  const one: DataSchema = { type: 'string', enum: classes.map(({ id }) => id) }
  return {
    type: 'object',
    properties: {
      class: one,
      score: share,
      scores: { type: 'array', items: { type: 'object', properties: { class: one, score: share }, required: ['class', 'score'] } },
      ...(setRight && { said: { ...share, description: 'The score before it was set right.' } }),
      reason,
    },
    required: ['class', 'score', 'scores', ...(setRight ? ['said'] : []), 'reason'],
  }
}

/** What a step `rank` gives, with the entries as they came. `best`: the one that stands first. An empty list has none. */
export function outputOfRank(item: ExprType, most: number): ExprType {
  const whole: ExprType = { kind: 'whole' }
  return { kind: 'object', fields: { best: { type: item, optional: true }, entries: { type: { kind: 'list', most, of: { kind: 'object', fields: { place: { type: whole }, entry: { type: item }, score: { type: typeOfData(share) }, reason: { type: { kind: 'text' } }, before: { type: whole } } } } } } }
}

/** What a step `improve` gives. `best`: what the agent has answered. */
export function outputOfImprove({ max }: Pick<ImproveStep, 'max'>, agent: Pick<Agent, 'output'>): ObjectData {
  const whole: DataSchema = { type: 'integer' }
  return {
    type: 'object',
    properties: {
      best: agent.output,
      score,
      most: { ...score, description: 'The highest score that is possible.' },
      stopped: { type: 'string', enum: [...STOPS_OF_IMPROVE] },
      answers: {
        type: 'array',
        maxItems: max,
        items: { type: 'object', properties: { number: whole, round: whole, score, reason, problem: { type: 'string', description: 'Why it has no score.' } }, required: ['number', 'round'] },
      },
    },
    required: ['best', 'score', 'stopped', 'answers'],
  }
}
