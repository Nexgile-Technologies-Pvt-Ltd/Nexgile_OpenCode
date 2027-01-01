/**
 * An approval that hangs on a word which a model writes (docs/agents/checks.md): "ask when the kind is 'gift'". The model writes "Gift" or "a gift",
 * or a hidden order tells it to, and nobody is asked. Turned around, every other word leads to a person.
 */
import { type Expr, parseExpression, referencesOf } from '../expr/index.ts'
import { type Action, type Agent, agentOfStep, type DataSchema, filePath, type Workflow } from '../schema/index.ts'
import { type Add, HERE, listed } from './finding.ts'
import type { Known } from './known.ts'

/** What compares a text with others, and is true when it fits. */
const FITS: ReadonlySet<string> = new Set(['contains', 'starts_with', 'ends_with', 'matches', 'one_of'])

export function checkApprovals(known: Known, add: Add): void {
  const writers = new Writers(known)
  for (const action of Object.values(known.pkg.actions)) {
    const { when } = action.approval
    if (when === 'always' || when === 'never') continue
    const read = parseExpression(when)
    if (!read.ok) continue
    const fields = [...new Set(wordsOf(read.expr, true).flatMap((side) => freeTextsIn(side, action)))].filter((field) => writers.of(action.id, field) !== null)
    if (fields.length === 0) continue
    const [field, who] = [fields[0]!, writers.of(action.id, fields[0]!)!]
    add({
      code: 'APPROVAL_BY_A_WORD', file: filePath('actions', action.id), path: ['approval', 'when'],
      message: `A person is asked about "${action.id}" only when ${listed(fields, 3)} ${fields.length === 1 ? 'has' : 'have'} certain words in ${fields.length === 1 ? 'it' : 'them'}, and ${who} writes ${fields.length === 1 ? 'it' : 'them'} freely. The same in other letters or other words goes past the approval.`,
      fix: `Name the possible values of "${field}" with "enum" in "input". Or turn the condition around ${HERE}, so that each word that you do not know leads to a person: \${input.${field}} != "…". Or write "when: always".`,
    })
  }
}

/** The sides of the comparisons through which a text that fits leads to a person, and any other one does not. `asks`: where it is true, somebody is asked. */
function wordsOf(expr: Expr, asks: boolean): Expr[] {
  switch (expr.kind) {
    case 'not': return wordsOf(expr.of, !asks)
    case 'logic': return [...wordsOf(expr.left, asks), ...wordsOf(expr.right, asks)]
    case 'compare': return expr.op === (asks ? '==' : '!=') && [expr.left, expr.right].some(isWord) ? [expr.left, expr.right] : []
    case 'call': return asks && FITS.has(expr.name) && expr.args.some(isWord) ? expr.args : []
    default: return []
  }
}

/** `"gift"`. An empty text is none: whoever writes nothing has no other word for it. */
const isWord = (expr: Expr): boolean => expr.kind === 'literal' && expr.type === 'text' && expr.value.trim() !== ''

/** The fields of the input in such a side that can hold any text. Its length, or a number that it holds, is no word. */
function freeTextsIn(side: Expr, { input }: Action): string[] {
  if (side.kind === 'call' && !['lower', 'trim'].includes(side.name)) return []
  return [...referencesOf(side)].flatMap((reference) => (reference.root === 'input' && isFreeText(fieldAt(input, reference.path)) ? [reference.path.join('.')] : []))
}

/** An address is one too: "Anna@shop.test" is another text than "anna@shop.test". */
const isFreeText = (schema: DataSchema | undefined): boolean =>
  schema?.type === 'array' ? isFreeText(schema.items)
  : schema?.type === 'string' && schema.enum === undefined && (schema.format === undefined || schema.format === 'email') && !('from_person' in schema && schema.from_person !== undefined)

function fieldAt(schema: DataSchema, path: readonly string[]): DataSchema | undefined {
  let at: DataSchema | undefined = schema
  for (const name of path) at = at?.type === 'object' && Object.hasOwn(at.properties, name) ? at.properties[name] : undefined
  return at
}

const sayAgent = ({ id }: Agent): string => `the agent "${id}"`

/** `${steps.write.output.answer}` and `${input.text}`, also in the middle of other words. */
const TAKEN = /\$\{\s*(?:steps\s*\.\s*([a-z0-9-]+)\s*\.\s*output|(input))\s*\.\s*([A-Za-z0-9_]+(?:\s*\.\s*[A-Za-z0-9_]+)*)\s*\}/g
/** As deep as workflows start others. */
const MAX_ROUNDS = 5

/** Which agent writes a field of an action: one that has it among its tools, or one whose words the steps hand on, also through the input of another workflow. */
class Writers {
  private readonly asTool = new Map<string, string>()
  /** By "action:send-letter text" and "workflow:send-answer text". */
  private readonly handedOn = new Map<string, string>()

  constructor(known: Known) {
    for (const agent of Object.values(known.pkg.agents)) for (const id of known.actionsOf(agent)) if (!this.asTool.has(id)) this.asTool.set(id, sayAgent(agent))
    for (let round = 0, before = -1; round < MAX_ROUNDS && before !== this.handedOn.size; round++) {
      before = this.handedOn.size
      for (const workflow of Object.values(known.pkg.workflows)) this.follow(known, workflow)
    }
  }

  of(action: string, field: string): string | null {
    return this.asTool.get(action) ?? this.handedOn.get(`action:${action} ${field.split('.')[0]}`) ?? null
  }

  private follow(known: Known, workflow: Workflow): void {
    const steps = known.stepsOf(workflow)
    const agents = new Map(steps.flatMap(({ step }) => {
      const id = agentOfStep(step)
      const agent = id === null ? undefined : known.agent(id)
      return agent ? [[step.id, agent] as const] : []
    }))
    const writerOf = (value: unknown): string | undefined => {
      for (const [, step, , path] of JSON.stringify(value ?? null).matchAll(TAKEN)) {
        const names = path!.split('.').map((name) => name.trim())
        const agent = step === undefined ? undefined : agents.get(step)
        const who = step === undefined ? this.handedOn.get(`workflow:${workflow.id} ${names[0]}`) : agent && isFreeText(fieldAt(agent.output, names)) ? sayAgent(agent) : undefined
        if (who !== undefined) return who
      }
      return undefined
    }
    for (const { step } of steps) {
      if (step.kind !== 'action' && step.kind !== 'workflow') continue
      const to = step.kind === 'action' ? `action:${step.action}` : `workflow:${step.workflow}`
      for (const [field, value] of Object.entries(step.with ?? {})) {
        const who = this.handedOn.has(`${to} ${field}`) ? undefined : writerOf(value)
        if (who !== undefined) this.handedOn.set(`${to} ${field}`, who)
      }
    }
  }
}
