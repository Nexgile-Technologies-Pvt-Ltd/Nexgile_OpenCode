/**
 * For `whose-values.integration.ts`: a package of made-up workflows that hand texts from step to step, and the one system that they work with.
 * What the system gives says whose it is: `own-mia-12z` was read with the account of Mia, `app--13z` with that of the application.
 */
import { randomFrom, type Random } from '@nexgile/agent-runtime/testing'

export const WORKFLOWS = 24
const INNER = 6

/**
 * `own`: read with the own access of this person. `app`: read with the account of the application. `did`: the answer of an action. `said`: a
 * person has typed it. `in`: this person has started the run with it. `came`: an event has brought it.
 */
export interface Marks { own: string; app: string; did: string; said: string; in: string; came: string }
const MARK = /\b(?:own|app|did|said|in|came)-[a-z]*-\d+z/g

const HEAD = `state: approved
source: { kind: service, ref: made-up }
owner: role:shop-lead
valid: { from: 2026-01-01, until: null }
`
const TEXT = '{ type: string, maxLength: 200000 }'
const GIVES = `{ type: object, properties: { text: ${TEXT}, yes: { type: boolean }, list: { type: array, maxItems: 10, items: { type: object, properties: { text: ${TEXT} }, required: [text] } } }, required: [text, yes, list] }`

interface Step { [field: string]: unknown; id: string }

/** Steps that can hand on a text, and where it stands. */
class Maker {
  private count = 0
  constructor(private readonly random: Random, private readonly inner: number, private left: number) {}

  /** `seen`: the texts that a step here can take. */
  list(depth: number, seen: readonly string[], most: number): { steps: Step[]; seen: string[] } {
    const steps: Step[] = []
    const now = [...seen]
    for (let length = 1 + this.random.below(most); length > 0 && (this.left > 0 || steps.length === 0); length--) steps.push(this.step(depth, now))
    return { steps, seen: now }
  }

  /** One or two of the texts in one. */
  text(seen: readonly string[]): string {
    const { random } = this
    const one = () => random.pick(random.below(3) === 0 ? seen : seen.slice(-3))
    return random.below(3) === 0 ? `${one()} and ${one()}` : one()
  }

  private step(depth: number, seen: string[]): Step {
    const { random } = this
    this.left--
    const id = `s${++this.count}`
    const gives = (field = 'text') => seen.push(`\${steps.${id}.output.${field}}`)
    const text = this.text(seen)
    const kinds = ['read', 'read', 'read', 'act', 'act', 'rule', 'rule', 'ask', 'fails', ...(depth < 3 ? ['choose', 'parallel', 'each', 'repeat'] : []), ...(this.inner > 0 ? ['workflow'] : [])]
    const step: Step = { id, title: id }
    switch (random.pick(kinds)) {
      case 'read':
        Object.assign(step, { kind: 'read', read: random.pick(['read-mine', 'read-mine', 'read-ours']), with: { text } })
        gives()
        break
      case 'fails': {
        const { steps } = this.list(3, seen, 1)
        Object.assign(step, { kind: 'read', read: random.pick(['fail-mine', 'fail-ours']), with: { text }, on_failure: random.pick(['continue', { steps, then: 'continue' }]) })
        break
      }
      case 'act':
        Object.assign(step, { kind: 'action', action: random.pick(['act-mine', 'act-ours', 'act-asked']), with: { n: id, text }, on_failure: 'continue' })
        break
      case 'rule':
        Object.assign(step, { kind: 'rule', rule: 'hands-on', with: { text } })
        gives()
        break
      case 'ask':
        Object.assign(step, { kind: 'ask', to: random.pick(['role:shop-lead', 'role:shop-lead', 'role:staff']), question: `What about ${text}?`, form: [{ id: 'text', label: 'Text', kind: 'text', required: true, max_length: 100 }], deadline: '5d', stand_in: 'role:shop-head' })
        gives()
        break
      case 'choose':
        Object.assign(step, { kind: 'choose', branches: [{ id: `b${id}`, title: 'Branch', when: `contains(${random.pick(seen)}, 'own')`, steps: this.list(depth + 1, seen, 2).steps }], otherwise: { steps: this.list(depth + 1, seen, 2).steps } })
        break
      case 'parallel':
        Object.assign(step, { kind: 'parallel', branches: [1, 2].map((branch) => ({ id: `b${branch}${id}`, title: 'Branch', steps: this.list(depth + 1, seen, 2).steps })) })
        break
      case 'each': {
        const from = { id: `${id}r`, title: 'List', kind: 'read', read: random.pick(['read-mine', 'read-ours']), with: { text } }
        const { steps, seen: inside } = this.list(depth + 1, [...seen, '${item.text}'], 2)
        const last = { id: `${id}l`, title: 'Last', kind: 'rule', rule: 'hands-on', with: { text: this.text(inside) } }
        return { id, title: id, kind: 'parallel', branches: [{ id: `b${id}`, title: 'List', steps: [from, { id: `${id}e`, title: 'Each', kind: 'each', items: `\${steps.${id}r.output.list}`, at_once: 2, max: 10, steps: [...steps, last], output: { text: `\${steps.${id}l.output.text}` } }] }] }
      }
      case 'repeat': {
        const { steps, seen: inside } = this.list(depth + 1, seen, 2)
        const last = { id: `${id}l`, title: 'Last', kind: 'read', read: random.pick(['read-mine', 'read-ours']), with: { text: this.text(inside) } }
        Object.assign(step, { kind: 'repeat', until: `\${steps.${id}l.output.yes}`, max: 4, steps: [...steps, last], output: { text: `\${steps.${id}l.output.text}` } })
        gives()
        break
      }
      case 'workflow':
        Object.assign(step, { kind: 'workflow', workflow: `inner-${random.below(this.inner)}`, with: { case: id, text } })
        gives()
        break
    }
    return step
  }

  workflow(id: string): string {
    const { random } = this
    const { steps, seen } = this.list(0, ['${input.text}'], 6)
    const message = random.below(3) === 0 ? 'It is done.' : random.below(3) === 0 ? 'Done: ${input.text}' : `Done: ${this.text(seen)}`
    const file = {
      id, title: id, time_zone: 'Europe/Berlin', case: { key: '${input.case}' }, triggers: id.startsWith('flow') ? [{ id: 'by-hand', kind: 'manual' }] : [],
      input: { type: 'object', properties: { case: { type: 'string', maxLength: 100 }, text: { type: 'string', maxLength: 200_000 } }, required: ['case', 'text'] },
      steps: [...steps, { id: 'end', title: 'End', kind: 'end', result: 'over', message }],
      output: { text: this.text(seen) },
      deadline: '30d',
      on_failure: { steps: [{ id: 'sorry', title: 'Sorry', kind: 'read', read: 'read-mine', with: { text: '${input.text}' } }] },
    }
    return JSON.stringify(file, null, 1)
  }
}

export class MadeUpValues {
  readonly random: Random
  readonly workflows = new Map<string, string>()
  count = 0
  private readonly server: Bun.Server<undefined>

  constructor(seed: number) {
    this.random = randomFrom(seed)
    for (let index = 0; index < INNER; index++) this.workflows.set(`inner-${index}`, new Maker(this.random, index, 5).workflow(`inner-${index}`))
    for (let index = 0; index < WORKFLOWS; index++) this.workflows.set(`flow-${index}`, new Maker(this.random, INNER, 12).workflow(`flow-${index}`))
    this.server = Bun.serve({ port: 0, hostname: '127.0.0.1', fetch: (request) => this.answer(request) })
  }

  get url(): string {
    return `http://127.0.0.1:${this.server.port}`
  }
  stop(): Promise<void> {
    return this.server.stop(true)
  }

  /** A text that nobody else has. `whose`: `own-mia`, `app-`. */
  mark(whose: string): string {
    return `${whose}-${++this.count}z`
  }
  marksIn(text: string): string[] {
    return text.match(MARK) ?? []
  }

  private async answer(request: Request): Promise<Response> {
    const { pathname } = new URL(request.url)
    if (pathname === '/token') {
      const body = new URLSearchParams(await request.text())
      const person = body.get('code') ?? body.get('refresh_token')!
      return Response.json({ access_token: `token-${person}`, refresh_token: person, token_type: 'Bearer', expires_in: 3600 })
    }
    const person = request.headers.get('authorization')?.replace('Bearer token-', '')
    if (person === undefined) return Response.json({ error: 'nobody' }, { status: 401 })
    const whose = pathname === '/did' ? `did-` : person === 'ours' ? 'app-' : `own-${person}`
    if (pathname === '/fails') return Response.json({ error: { message: `No such thing: ${this.mark(whose)}` } }, { status: 422 })
    return Response.json({ text: this.mark(whose), yes: this.random.below(2) === 0, list: Array.from({ length: this.random.below(3) }, () => ({ text: this.mark(whose) })) })
  }

  files(): Record<string, string> {
    const files: Record<string, string> = {
      'tests/comes-back.yaml': 'id: comes-back\ntitle: Somebody looks\nworkflow: flow-0\ninput: { case: A-1, text: a }\nmust: true\nexpect: { result: over }\n',
      'connections.yaml': 'connections:\n  mine: { kind: http, title: Mine, access: person }\n  ours: { kind: http, title: Ours, access: itself }\n',
      'policies/all.cedar': 'permit (principal is Person, action, resource);\npermit (principal is Workflow, action, resource);\n',
      'ontology/objects/thing.yaml': `id: thing\ntitle: Thing\ndescription: Something.\nkey: [text]\nfields: { text: { type: string } }\n${HEAD}`,
      'ontology/rules/hands-on.yaml': `id: hands-on\ntitle: Hands it on\ninput: { type: object, properties: { text: ${TEXT} }, required: [text] }\noutput: { type: object, properties: { text: ${TEXT} }, required: [text] }\nexpressions: { text: "\${input.text}" }\n${HEAD}`,
    }
    for (const connection of ['mine', 'ours']) for (const [id, path] of [['read', '/things'], ['fail', '/fails']]) files[`ontology/reads/${id}-${connection}.yaml`] = `id: ${id}-${connection}
title: ${id} ${connection}
connection: ${connection}
call: { method: GET, path: "${path}" }
input: { type: object, properties: { text: ${TEXT} }, required: [text] }
output: ${GIVES}
${HEAD}`
    for (const [id, connection, undo] of [['act-mine', 'mine', 'undo-mine'], ['act-ours', 'ours', 'undo-ours'], ['act-asked', 'ours', 'undo-ours'], ['undo-mine', 'mine', null], ['undo-ours', 'ours', null]] as const) files[`ontology/actions/${id}.yaml`] = `id: ${id}
title: ${id}
object: thing
connection: ${connection}
call: { method: POST, path: /did, body: { text: "\${input.text}" } }
input: { type: object, properties: { n: { type: string, maxLength: 100 }, text: ${TEXT} }, required: [n, text] }
output: { type: object, properties: { text: ${TEXT} }, required: [text] }
effect: ${undo ? 'reversible' : 'final'}
undo: ${undo}
key: ["\${run.id}", "\${input.n}", "\${input.text}"]
key_sent_as: none
check: { read: read-${connection}, expect: "len(\${output.text}) > 0" }
limit: { max: none, reason: Nothing is counted }
approval: ${id === 'act-asked' ? '{ when: always, by: role:shop-lead, deadline: 5d, stand_in: role:shop-head }' : '{ when: never, reason: Everybody may }'}
${HEAD}`
    for (const [id, text] of this.workflows) files[`workflows/${id}.yaml`] = text
    return files
  }
}
