/** `agents/<id>.yaml`: one agent, what it is told, what it may use and how much it may cost. */
import { z } from 'zod'
import { ObjectDataSchema } from './data.ts'
import { PACKAGE_LIMITS } from './limits.ts'
import { DescriptionSchema, IdSchema, TitleSchema, reference, text } from './text.ts'
import { DurationSchema, MoneySchema } from './values.ts'

/** The kinds of tools an agent can be given: a read, an action or a rule of the business map. */
export const TOOL_KINDS = ['read', 'action', 'rule'] as const
export type ToolKind = (typeof TOOL_KINDS)[number]

export const ToolRefSchema = reference(TOOL_KINDS, 'read:get-invoice')
/** What an agent is told about without a tool for it: an object or a rule, as it stands in the approved map. */
export const KnowledgeRefSchema = reference(['object', 'rule'], 'object:invoice')

/** Reads `action:book-refund` as its kind and its id. Only for a text that ToolRefSchema took. */
export function toolOf(ref: string): { kind: ToolKind; id: string } {
  const colon = ref.indexOf(':')
  return { kind: ref.slice(0, colon) as ToolKind, id: ref.slice(colon + 1) }
}

const noneTwice = (values: readonly string[], ctx: z.core.$RefinementCtx<string[]>) => {
  const seen = new Set<string>()
  values.forEach((value, index) => {
    if (seen.has(value)) ctx.addIssue({ code: 'custom', message: `"${value}" stands here twice.`, path: [index] })
    seen.add(value)
  })
}

export const AgentSchema = z
  .strictObject({
    id: IdSchema.describe('The same as the name of the file.'),
    title: TitleSchema,
    description: DescriptionSchema.optional(),
    role: text({ max: PACKAGE_LIMITS.role }).describe('Who the agent is, in a few sentences.'),
    instructions: text({ max: PACKAGE_LIMITS.instructions }).describe('What the agent has to do, and what it must not do.'),
    model: IdSchema.describe('The role of the model in models.yaml, such as "main".'),
    mode: z.enum(['read', 'act']).describe('"read": it can only look. "act": it may also use the actions in its list.'),
    tools: z
      .array(ToolRefSchema)
      .max(PACKAGE_LIMITS.tools)
      .superRefine(noneTwice)
      .describe('Each tool by its name: "read:get-invoice", "action:book-refund" or "rule:refund-limit". An empty list is possible.'),
    knows: z.array(KnowledgeRefSchema).max(PACKAGE_LIMITS.tools).superRefine(noneTwice).describe('Objects and rules that the agent is told about: "object:invoice".').optional(),
    skills: z.array(IdSchema).max(PACKAGE_LIMITS.skills).superRefine(noneTwice).describe('Names of folders in skills/.').optional(),
    input: ObjectDataSchema.describe('What a step gives to the agent. Without it, the agent gets only its instructions.').optional(),
    output: ObjectDataSchema.describe('The shape of the answer. An answer of another shape is refused.'),
    budget: z
      .strictObject({
        money: MoneySchema.describe('What the calls of models may cost in one step.'),
        tokens: z.int().min(1).max(PACKAGE_LIMITS.tokens).describe('Tokens of one step, read and written.').optional(),
      })
      .describe('What one step of this agent may cost. The step ends before the call that would pass it.'),
    max_model_calls: z.int().min(1).max(PACKAGE_LIMITS.modelCalls).describe('The most calls of a model in one step.'),
    max_answer_tokens: z.int().min(1).max(PACKAGE_LIMITS.answerTokens).describe('The longest answer of the model in one call, in tokens. 4096 when nothing is written. The budget has to hold for one answer of this length.').optional(),
    max_tool_calls: z.int().min(0).max(PACKAGE_LIMITS.toolCalls).describe('The most calls of tools in one step. 50 when nothing is written.').optional(),
    timeout: DurationSchema.describe('The longest time of one step, without the time it waits for a person. 10 minutes when nothing is written.').optional(),
  })
  .meta({ id: 'Agent', title: 'Agent' })

export type Agent = z.infer<typeof AgentSchema>
