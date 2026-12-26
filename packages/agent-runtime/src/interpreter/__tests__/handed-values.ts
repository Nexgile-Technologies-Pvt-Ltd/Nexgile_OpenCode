/**
 * Made-up workflows whose steps hand values on: the shape of each answer is made up, and each condition, text and value takes something that
 * the check of packages knows at its place. Another seed of `outcomeOf` gives the same workflow other answers from outside.
 */
import { type ExprType, type ExprTypes, typeOfData } from '@nexgile/agent-spec/expr'
import { checkPlace, type Place, placesOfWorkflow } from '@nexgile/agent-spec/places'
import { type AgentPackage, formShape, ReadSchema, type Step, walkSteps, type Workflow, WorkflowSchema } from '@nexgile/agent-spec/schema'
import { groupOf, type Named, type Random, randomFrom, referencesTo, schemaOf, valueOf, Writer } from '@nexgile/agent-spec/testing'
import type { Json, JsonObject } from '../../contracts/index.ts'
import { MemoryGateway, MemoryWorkflows, SystemSays } from '../../testing/index.ts'
import { packageWith, workflowFile } from './made-up.ts'

type Path = Array<string | number>
type What = 'condition' | 'question' | 'items' | 'value' | 'input'
const LIST = { type: 'array', items: { type: 'string' }, maxItems: 4 }
const ROLE = 'role:finance-lead'

/** Writes the steps with something plain at each place that takes a value, and keeps where these places are. */
class Outline {
  readonly places: Array<{ path: Path; what: What }> = []
  private count = 0
  constructor(
    private readonly random: Random,
    private left: number,
    private readonly letter: string,
    private readonly inner?: string,
  ) {}

  list(depth: number, most: number, path: Path): JsonObject[] {
    const { random } = this
    const steps: JsonObject[] = []
    const isLine = random.below(3) > 0
    for (let length = 1 + random.below(most); length > 0 && (this.left > 0 || steps.length === 0); length--) {
      this.left--
      const at = [...path, steps.length]
      const place = (what: What, ...more: Path) => this.places.push({ path: [...at, ...more], what })
      const step: JsonObject = { ...this.named() }
      if (random.below(5) === 0) {
        step.when = 'true'
        place('condition', 'when')
      }
      if (!isLine) step.after = steps.filter(() => random.below(2) === 0).map(({ id }) => id!)
      Object.assign(step, this.kind(depth, at, place))
      if (step.kind !== 'end' && random.below(4) === 0) step.on_failure = random.below(2) === 0 ? 'continue' : { steps: this.list(3, 2, [...at, 'on_failure', 'steps']), then: random.pick(['stop', 'continue']) }
      steps.push(step)
    }
    return steps
  }

  private named(): { id: string; title: string } {
    const id = `${this.letter}${++this.count}`
    return { id, title: id }
  }

  private kind(depth: number, at: Path, place: (what: What, ...more: Path) => void): JsonObject {
    const { random } = this
    const inside = (...more: Path) => this.list(depth + 1, 3, [...at, ...more, 'steps'])
    const kinds = ['code', 'code', 'read', 'read', 'event', 'ask', ...(this.inner ? ['workflow'] : []), ...(depth < 3 ? ['choose', 'choose', 'choose', 'parallel', 'each', 'each', 'repeat'] : []), ...(depth > 0 ? ['end'] : [])]
    const kind = random.pick(kinds)
    switch (kind) {
      case 'code':
        place('value', 'with')
        return { kind, connection: 'own', function: 'f', version: '1', with: {}, output: schemaOf(random, 2) as unknown as Json }
      case 'read': return { kind, read: random.pick(['http', 'http-2', 'row', 'row-2']) }
      case 'event': return { kind: 'wait', event: 'paid', key: "'K'", deadline: '2h', output: groupOf(random, 1) as unknown as Json }
      case 'ask':
        place('question', 'question')
        return { kind, to: ROLE, question: 'So?', deadline: '1h', form: (['text', 'number', 'date'] as const).slice(random.below(3)).map(field => ({ id: field, label: field, kind: field, required: random.below(2) === 0 })) }
      case 'workflow':
        place('input', 'with')
        return { kind, workflow: this.inner!, with: {} }
      case 'end': return { kind, result: 'closed' }
      case 'choose': return {
        kind,
        branches: Array.from({ length: 1 + random.below(2) }, (_, index) => {
          place('condition', 'branches', index, 'when')
          return { ...this.named(), when: 'true', steps: inside('branches', index) }
        }),
        ...(random.below(4) > 0 && { otherwise: { steps: random.below(3) === 0 ? [] : inside('otherwise') } }),
      }
      case 'parallel': return { kind, branches: [0, 1].map(index => ({ ...this.named(), steps: inside('branches', index) })) }
      default: {
        // what stands inside is written first: the output and `until` take something from it
        if (kind === 'each') place('items', 'items')
        const steps = inside()
        if (kind === 'repeat') place('condition', 'until')
        place('value', 'output')
        return { kind, steps, output: {}, ...(kind === 'each' ? { items: '${input.list}', at_once: 2, max: 9 } : { until: 'true', max: 3 }) }
      }
    }
  }
}

const at = (json: Json, path: Path): Json => path.reduce<Json>((inside, name) => (inside as JsonObject)[name as string]!, json)

/** Everything that can be named here, and what may be missing twice, because most conditions ask about that. */
function namedAt({ input, item, steps = {} }: ExprTypes): Named[] {
  const all = [...referencesTo('input', input!), ...(item ? referencesTo('item', item) : []), ...Object.entries(steps).flatMap(([id, { type }]) => referencesTo(`steps.${id}.output`, type))]
  return [...all, ...Object.entries(steps).flatMap(([id, { type, optional }]) => (optional ? [{ text: `\${steps.${id}.output}`, type }] : []))]
}

/** Something for this place that the check takes, and most of the time without a warning. */
function fillingOf(what: What, place: Place, random: Random, plain: Json): Json {
  const named = namedAt(place.types)
  const writer = new Writer(random, named)
  const ofKind = (kind: ExprType['kind']) => named.filter(({ type }) => type.kind === kind).map(({ text }) => text)
  const one = (): Json => {
    const text = writer.any()
    return random.pick<Json>([text, text, text, text, `So: ${text}`, [text, writer.any()], { v: text, w: writer.any() }, 7, null])
  }
  const draw = (): Json => {
    switch (what) {
      case 'condition': return random.below(2) === 0 ? `${random.pick(['', 'not '])}is_missing(${writer.any()})` : writer.condition(1)
      case 'question': return `So: ${writer.any()}`
      case 'items': return random.pick([...ofKind('list'), '${input.list}'])
      case 'value': return Object.fromEntries(['p', 'q', 'r'].slice(random.below(3)).map(name => [name, one()]))
      case 'input': {
        const wanted = place.form === 'value' && place.into?.type === 'object' ? place.into.properties : {}
        return Object.fromEntries(Object.entries(wanted).map(([name, schema]) => {
          const fits = ofKind(typeOfData(schema).kind)
          return [name, fits.length > 0 && random.below(4) > 0 ? random.pick(fits) : valueOf(schema, random)]
        }))
      }
    }
  }
  let kept = plain
  for (let times = 0; times < 12; times++) {
    const value = draw()
    const { errors, warnings } = checkPlace((place.form === 'value' ? { ...place, value } : { ...place, text: value }) as Place)
    if (errors.length > 0) continue
    kept = value
    if (warnings.length === 0) break
  }
  return kept
}

function written(id: string, random: Random, pkg: AgentPackage): Workflow {
  const outline = id === 'flow' ? new Outline(random, 12, 's', 'inner') : new Outline(random, 5, 'i')
  const input = groupOf(random, 2)
  const file = {
    id, title: id, time_zone: 'Europe/Berlin', case: { key: '${run.id}' }, triggers: [], deadline: '30d', output: {},
    input: { ...input, properties: { ...input.properties, list: LIST }, required: [...input.required!, 'list'] },
    steps: outline.list(0, 5, ['steps']),
    ...(random.below(3) === 0 && { on_failure: { steps: outline.list(3, 2, ['on_failure', 'steps']) } }),
  }
  outline.places.push({ path: ['output'], what: 'value' })
  // in the order of the file: what a step knows depends only on what stands before it
  for (const { path, what } of outline.places) {
    const place = placesOfWorkflow(WorkflowSchema.parse(file), pkg).find(one => one.path.join('.') === path.join('.'))
    if (!place) continue
    const holder = at(file as unknown as Json, path.slice(0, -1)) as JsonObject
    holder[path.at(-1)!] = fillingOf(what, place, random, holder[path.at(-1)!]!)
  }
  return WorkflowSchema.parse(file)
}

const example = packageWith(workflowFile('inner', '- { id: look, title: Look, kind: wait, for: 1m }'))

/** The workflow `flow`, which starts the workflow `inner`, and four reads. */
export function handingOn(seed: number): AgentPackage {
  const random = randomFrom(seed)
  const read = (id: string, call: JsonObject) => ReadSchema.parse({ ...example.reads['get-invoice'], id, object: undefined, input: { type: 'object', properties: {} }, output: schemaOf(random, 2), call })
  const [http, row] = [{ method: 'GET', path: '/x' }, { query: 'select 1', limit: 1 }]
  let pkg: AgentPackage = { ...example, workflows: {}, reads: { http: read('http', http), 'http-2': read('http-2', http), row: read('row', row), 'row-2': read('row-2', row) } }
  for (const id of ['inner', 'flow']) pkg = { ...pkg, workflows: { ...pkg.workflows, [id]: written(id, random, pkg) } }
  return pkg
}

/** Runs it to its end, whichever that is. `seed` decides what comes from outside: values that fit their schemas, and now and then a refusal. */
export async function outcomeOf(pkg: AgentPackage, seed: number): Promise<void> {
  const randomAt = (name: string) => randomFrom(seed ^ Bun.hash.crc32(name))
  const refuses = (name: string) => randomAt(`refusal ${name}`).below(10) === 0
  const flowOf = (runId: string) => pkg.workflows[runId === 'run-flow' ? 'flow' : 'inner']!
  const stepOf = (runId: string, key: string): Step | undefined => {
    let found: Step | undefined
    walkSteps(flowOf(runId), step => void (step.id === key.split(/[/@]/)[0] && (found = step)))
    return found
  }
  const reads = Object.fromEntries(Object.values(pkg.reads).map(({ id, call, output }) => [id, {
    run: (_input: JsonObject, { scope, requestKey }: { scope: { runId: string }; requestKey: string }) => {
      const name = scope.runId + requestKey
      if (refuses(name)) throw new SystemSays('refused', 'No.')
      // a query for one row, and no row is there
      return 'query' in call && output.type !== 'array' && randomAt(`row ${name}`).below(3) === 0 ? null : valueOf(output, randomAt(name))
    },
  }]))
  const workflows = new MemoryWorkflows(pkg, {
    gateway: new MemoryGateway({ reads }),
    functions: async ({ scope, requestKey, output }) => (refuses(scope.runId + requestKey) ? { kind: 'failed', code: 'refused', message: 'No.', again: false } : { kind: 'done', output: valueOf(output, randomAt(scope.runId + requestKey)) }),
  })
  await workflows.run('flow', valueOf(pkg.workflows.flow!.input, randomAt('input')) as JsonObject, async ({ questions, waits, engine }) => {
    const [question] = questions.open
    if (question) {
      const { scope, requestKey } = question.request
      const step = stepOf(scope.runId, requestKey)
      if (step?.kind !== 'ask' || refuses(scope.runId + requestKey)) await questions.giveUp(question.questionId)
      else await questions.answer({ areaId: 'finance', questionId: question.questionId, person: 'lea', answer: valueOf(formShape(step.form), randomAt(scope.runId + requestKey)) })
      return true
    }
    const wait = waits.shift()
    if (!wait) return false
    const step = stepOf(wait.scope.runId, wait.step)
    if (step?.kind === 'wait' && !refuses(wait.scope.runId + wait.step)) await engine.signal({ runId: wait.scope.runId, name: `event:${wait.step}`, signalId: wait.step, value: valueOf(step.output!, randomAt(wait.scope.runId + wait.step)) })
    return true
  })
}
