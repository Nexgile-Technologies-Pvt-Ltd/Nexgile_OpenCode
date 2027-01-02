/** Every place in which one file of a package names another one. PKG-4 checks that the name exists; here it says who uses what. */
import { toolOf } from '../schema/agents.ts'
import { idOfName, nameOfId, namesInText } from '../meanings/index.ts'
import type { JudgeCheck } from '../schema/judges.ts'
import type { PartName } from '../schema/package.ts'
import type { AgentPackage } from '../schema/package.ts'
import type { Json } from '../schema/values.ts'
import { saidInTest } from '../schema/tests.ts'
import { agentOfStep, ownWorkflowOf, walkSteps } from '../schema/workflows.ts'
import type { ValuePath } from './types.ts'

export interface FileReference {
  /** What is named: a file of this kind, or a connection or a model with this name. */
  part: PartName
  id: string
  /** Where it is named, in the file. */
  path: ValuePath
  /** The step in which it is named. */
  step?: { id: string; title: string }
}

type Model = Omit<AgentPackage, 'manifest'>
const PART_OF = { read: 'reads', action: 'actions', rule: 'rules', object: 'objects' } as const

/** What an agent can use by a name: one of the three is there. */
const TOOL_PARTS = ['reads', 'actions', 'rules'] as const
function toolsOfCheck(check: JudgeCheck, add: (id: string, path: ValuePath) => void): void {
  if (check.kind === 'tool') add(check.tool, ['tool'])
  if (check.kind === 'order') check.tools.forEach((tool, index) => add(tool, ['tools', index]))
}

const FINDERS: { [Part in PartName]?: (value: never, add: (part: PartName, id: string | undefined | null, path: ValuePath, step?: FileReference['step']) => void) => void } = {
  agents(agent: Model['agents'][string], add) {
    add('models', agent.model, ['model'])
    add('models', agent.chat?.history?.model, ['chat', 'history', 'model'])
    agent.chat?.public?.tools.forEach(({ use }, index) => add(PART_OF[toolOf(use).kind], toolOf(use).id, ['chat', 'public', 'tools', index, 'use']))
    add('workflows', agent.chat?.public?.hand_over?.workflow, ['chat', 'public', 'hand_over', 'workflow'])
    add('models', agent.memory?.propose?.model, ['memory', 'propose', 'model'])
    add('models', agent.sources?.model, ['sources', 'model'])
    agent.tools.forEach((tool, index) => add(PART_OF[toolOf(tool).kind], toolOf(tool).id, ['tools', index]))
    agent.knows?.forEach((ref, index) => add(PART_OF[ref.slice(0, ref.indexOf(':')) as 'object' | 'rule'], ref.slice(ref.indexOf(':') + 1), ['knows', index]))
    for (const list of ['skills', 'always_read'] as const) agent[list]?.forEach((skill, index) => add('skills', skill, [list, index]))
    agent.prompts?.forEach(({ read }, index) => add('reads', read, ['prompts', index, 'read']))
    agent.write_files?.templates?.forEach(({ template }, index) => add('templates', template, ['write_files', 'templates', index, 'template']))
    agent.team?.helpers.forEach((helper, index) => {
      if (helper.package === undefined) add('agents', helper.agent, ['team', 'helpers', index, 'agent'])
      helper.hands_over?.forEach((object, at) => add('objects', object, ['team', 'helpers', index, 'hands_over', at]))
    })
    add('connections', agent.workbench?.network?.connection, ['workbench', 'network', 'connection'])
    agent.workbench?.repositories?.forEach(({ connection }, index) => add('connections', connection, ['workbench', 'repositories', index, 'connection']))
    agent.team?.tools?.forEach((tool, index) => add(PART_OF[toolOf(tool).kind], toolOf(tool).id, ['team', 'tools', index]))
  },
  workflows(workflow: Model['workflows'][string], add) {
    workflow.triggers?.forEach((trigger, index) => trigger.kind === 'app' && add('connections', trigger.connection, ['triggers', index, 'connection']))
    walkSteps(workflow, (step, path) => {
      const here = { id: step.id, title: step.title }
      const agent = agentOfStep(step)
      if (agent !== null) add('agents', agent, [...path, 'agent'], here)
      if (step.kind === 'agent') add('models', step.sources?.model, [...path, 'sources', 'model'], here)
      if (step.kind === 'read') add('reads', step.read, [...path, 'read'], here)
      if (step.kind === 'rule') add('rules', step.rule, [...path, 'rule'], here)
      if (step.kind === 'action') add('actions', step.action, [...path, 'action'], here)
      add('workflows', ownWorkflowOf(step), [...path, 'workflow'], here)
      // which account the other workflow works with stands under the name of its connection
      if (step.kind === 'workflow' && step.package === undefined) for (const name of Object.keys(step.connections ?? {})) add('connections', name, [...path, 'connections', name], here)
      if (step.kind === 'script') add(step.language, step.script, [...path, 'script'], here)
      if (step.kind === 'write-file' && step.template !== undefined) add('templates', step.template, [...path, 'template'], here)
      if (step.kind === 'code' || step.kind === 'keep-in-knowledge') add('connections', step.connection, [...path, 'connection'], here)
      if (step.kind === 'classify' || step.kind === 'rank') add('models', step.model, [...path, 'model'], here)
      if (step.kind === 'plan') {
        add('models', step.worker?.model, [...path, 'worker', 'model'], here)
        step.tools?.forEach((tool, index) => add(PART_OF[toolOf(tool).kind], toolOf(tool).id, [...path, 'tools', index], here))
      }
      if (step.kind === 'computer') add('connections', step.browser.connection, [...path, 'browser', 'connection'], here)
      if (step.kind === 'workbench') {
        add('connections', step.workbench.network?.connection, [...path, 'workbench', 'network', 'connection'], here)
        step.workbench.repositories?.forEach(({ connection }, index) => add('connections', connection, [...path, 'workbench', 'repositories', index, 'connection'], here))
      }
      if (step.kind !== 'improve') return
      if ('rule' in step.score) add('rules', step.score.rule, [...path, 'score', 'rule'], here)
      else step.score.judges.forEach((judge, index) => add('judges', judge, [...path, 'score', 'judges', index], here))
    })
  },
  objects(object: Model['objects'][string], add) {
    add('connections', object.questions?.connection, ['questions', 'connection'])
    for (const { path, text } of textsOfObject(object)) for (const part of ['things', 'objects'] as const) add(part, tableIn(text), path)
  },
  links(link: Model['links'][string], add) {
    for (const side of ['from', 'to'] as const) {
      add('objects', link[side].object, [side, 'object'])
      add('things', link[side].thing, [side, 'thing'])
    }
  },
  things(thing: Model['things'][string], add) {
    for (const [name, { source, object, match }] of Object.entries(thing.in)) {
      add('objects', object, ['in', name, 'object'])
      add('matches', match, ['in', name, 'match'])
      add('connections', source, ['in', name, 'source'])
      if (source !== undefined) continue
      // the part has the name of its connection, so what names the part names the connection too. Its own name comes last: every other place is found by it
      if (thing.leading === name) add('connections', name, ['leading'])
      for (const [field, part] of Object.entries(thing.leads ?? {})) if (part === name) add('connections', name, ['leads', field])
      add('connections', name, ['in', name])
    }
  },
  words(word: Model['words'][string], add) {
    add('things', word.stands_for?.thing, ['stands_for', 'thing'])
    add('numbers', word.stands_for?.number, ['stands_for', 'number'])
  },
  matches(match: Model['matches'][string], add) {
    for (const side of ['from', 'to'] as const) add('objects', match[side].object, [side, 'object'])
  },
  facts({ things, facts }: Model['facts'][string], add) {
    for (const [name, { kind }] of Object.entries(things)) add('objects', kind, ['things', name, 'kind'])
    facts.forEach(({ link }, index) => add('links', link, ['facts', index, 'link']))
  },
  reads(read: Model['reads'][string], add) {
    add('objects', read.object, ['object'])
    if ('question' in read.call) read.call.question.forEach((object, index) => add('objects', object, ['call', 'question', index]))
    if ('question' in read.call || 'search' in read.call) {
      read.call.things?.forEach((thing, index) => add('things', thing, ['call', 'things', index]))
      read.call.across?.forEach((name, index) => add('connections', name, ['call', 'across', index]))
    }
    add('connections', read.connection, ['connection'])
  },
  actions(action: Model['actions'][string], add) {
    add('objects', action.object, ['object'])
    add('connections', action.connection, ['connection'])
    add('actions', action.undo, ['undo'])
    add('reads', action.check.read, ['check', 'read'])
    action.depends_on?.forEach((field, index) => add('objects', field.includes('.') ? field.slice(0, field.indexOf('.')) : undefined, ['depends_on', index]))
  },
  numbers(number: Model['numbers'][string], add) {
    add('objects', number.object, ['object'])
    add('things', number.thing, ['thing'])
    add('objects', number.rates?.object, ['rates', 'object'])
    for (const { path, names } of textsOfNumber(number)) {
      const seen = new Set<string>()
      for (const { name, isNumber } of names) {
        const id = isNumber ? idOfName(name) : tableIn(name)
        if (id === null || seen.has(`${isNumber}${id}`)) continue
        seen.add(`${isNumber}${id}`)
        // a name that no file of this kind has is left out
        for (const part of isNumber ? (['numbers'] as const) : (['things', 'objects'] as const)) add(part, id, path)
      }
    }
  },
  connections({ connections }: NonNullable<Model['connections']>, add) {
    for (const [name, { test_documents }] of Object.entries(connections)) test_documents?.forEach((id, index) => add('documents', id, ['connections', name, 'test_documents', index]))
  },
  models({ models }: NonNullable<Model['models']>, add) {
    for (const [role, model] of Object.entries(models)) add('models', model.reserve, ['models', role, 'reserve'])
  },
  tests(test: Model['tests'][string], add) {
    add('workflows', test.workflow, ['workflow'])
    add('agents', test.agent, ['agent'])
    add('rules', test.rule, ['rule'])
    add('actions', test.action, ['action'])
    if (test.made_from) add(test.made_from.entry.startsWith('rule:') ? 'rules' : 'actions', test.made_from.entry.slice(test.made_from.entry.indexOf(':') + 1), ['made_from', 'entry'])
    test.memory?.forEach(({ agent }, index) => add('agents', agent, ['memory', index, 'agent']))
    test.kept?.forEach(({ workflow }, index) => add('workflows', workflow, ['kept', index, 'workflow']))
    for (const connection of Object.keys(test.start ?? {})) add('connections', connection, ['start', connection])
    test.faults?.forEach((fault, index) => {
      add('connections', fault.connection, ['faults', index, 'connection'])
      // a read or an action: one of the two is there
      add('reads', fault.tool, ['faults', index, 'tool'])
      add('actions', fault.tool, ['faults', index, 'tool'])
    })
    test.recorded?.forEach((one, index) => {
      add('reads', one.read, ['recorded', index, 'read'])
      add('actions', one.action, ['recorded', index, 'action'])
    })
    saidInTest(test).forEach(({ answer }, index) => answer?.sources?.forEach((source, at) => add('reads', source.slice('read:'.length), ['talk', index, 'answer', 'sources', at])))
    test.expect.systems?.forEach((system, index) => add('reads', system.read, ['expect', 'systems', index, 'read']))
    test.expect.actions?.forEach((action, index) => add('actions', action.action, ['expect', 'actions', index, 'action']))
    test.expect.kept?.forEach(({ workflow }, index) => add('workflows', workflow, ['expect', 'kept', index, 'workflow']))
    test.expect.judges?.forEach(({ judge, check }, index) => {
      add('judges', judge, ['expect', 'judges', index, 'judge'])
      if (check) toolsOfCheck(check, (id, path) => TOOL_PARTS.forEach((part) => add(part, id, ['expect', 'judges', index, 'check', ...path])))
    })
    if (Array.isArray(test.expect.alike?.cases)) test.expect.alike.cases.forEach((one, index) => add('tests', typeof one === 'string' ? one : one.test, ['expect', 'alike', 'cases', index, ...(typeof one === 'string' ? [] : ['test'])]))
    test.expect.other_changes?.forEach((change, index) => add('connections', change.connection, ['expect', 'other_changes', index, 'connection']))
  },
  judges(judge: Model['judges'][string], add) {
    add('models', judge.model, ['model'])
    if (judge.check) toolsOfCheck(judge.check, (id, path) => TOOL_PARTS.forEach((part) => add(part, id, ['check', ...path])))
    if (judge.code) add(judge.code.language, judge.code.script, ['code', 'script'])
  },
  personas() {
    // it names nothing
  },
  wishes(wish: Model['wishes'][string], add) {
    if ('agent' in wish.with) add('agents', wish.with.agent, ['with', 'agent'])
    else add('workflows', wish.with.workflow, ['with', 'workflow'])
    wish.must_not?.do?.forEach((action, index) => add('actions', action, ['must_not', 'do', index]))
    for (const name of Object.keys(wish.start ?? {})) add('connections', name, ['start', name])
  },
  notes({ at }: Model['notes'][string], add) {
    add('workflows', at.workflow, ['at', 'workflow'])
  },
  policies(text: string, add) {
    for (const [part, id] of policyNames(text)) add(part, id, [])
  },
}

/** `invoice.net_amount` is a field of the table `invoice`. Null: a field without a table. */
const tableIn = (name: string): string | null => (name.includes('.') ? idOfName(name.slice(0, name.indexOf('.'))) : null)
interface TextOfNumber { path: string[]; text: string; names: { name: string; from: number; to: number; isNumber: boolean }[] }
/** An amount whose currency stands in another table, `order.currency` for the lines of an order, and a number whose unit stands there. */
const textsOfObject = (object: Model['objects'][string]): TextOfNumber[] => Object.entries(object.fields ?? {}).flatMap(([name, field]) => (['currency_field', 'unit_field'] as const).flatMap((part) => {
  const holder = (field as Partial<Record<typeof part, unknown>>)[part]
  return typeof holder === 'string' && holder.includes('.') ? [{ path: ['fields', name, part], text: holder, names: [{ name: holder, from: 0, to: holder.length, isNumber: false }] }] : []
}))
/** The places of a number over a thing in which other numbers and tables have names of their own: `1000 * claims / orders`, `customer.is_test != true`. */
function textsOfNumber(number: Model['numbers'][string]): TextOfNumber[] {
  if (number.thing === undefined) return []
  const read = (path: string[], text: string | undefined, isFormula = false): TextOfNumber[] => (typeof text === 'string' ? [{ path, text, names: namesInText(text, { over: 'thing', isFormula }) ?? [] }] : [])
  return [...read(['formula'], number.formula, true), ...read(['where'], number.where), ...read(['known', 'where'], number.known?.where), ...read(['day'], number.day), ...read(['rates', 'day'], number.rates?.day)]
}

/** `Agent::"letter-reader"` in a policy, each once. A name in a comment counts for nothing. */
function policyNames(text: string): [PartName, string][] {
  const names = new Map<string, [PartName, string]>()
  const code = text.replace(/"(?:[^"\\]|\\.)*"|\/\/[^\n]*/g, (piece) => (piece.startsWith('//') ? '' : piece))
  for (const [, kind, id] of code.matchAll(/\b(Agent|Workflow|Action)::"([a-z0-9][a-z0-9-]*)"/g)) {
    // an action of a policy is a read or an action of the package
    for (const part of kind === 'Agent' ? (['agents'] as const) : kind === 'Workflow' ? (['workflows'] as const) : (['actions', 'reads'] as const)) names.set(`${part}/${id}`, [part, id!])
  }
  return [...names.values()]
}

/** What this file names, in the order of the file. */
export function referencesOf(part: PartName, value: Json): FileReference[] {
  const found: FileReference[] = []
  const find = FINDERS[part] as ((value: unknown, add: (part: PartName, id: string | undefined | null, path: ValuePath, step?: FileReference['step']) => void) => void) | undefined
  find?.(value, (named, id, path, step) => {
    if (id !== undefined && id !== null) found.push({ part: named, id, path, ...(step && { step }) })
  })
  return found
}

/** What a system holds at the start of a test, the account that another workflow works with, and a part of a thing stand under the name of the connection. */
const isKey = (part: PartName, path: ValuePath): boolean => (part === 'things' && path[0] === 'in' && path.length === 2) || ((part === 'tests' || part === 'wishes') && path[0] === 'start') || (part === 'workflows' && path.at(-2) === 'connections')

/** Another id for a thing. `field`: in the text of a number stands this field behind its name, and a thing and an object can have the same id. */
export type NewId = (part: PartName, id: string, field?: string) => string | undefined

/**
 * The same file with new ids in the places that `newId` knows. `later`: the file as it is after the change. When it still has the old id,
 * or the new one was there before, the names say more than a new name, and stay as they are.
 */
export function withNewNames(part: PartName, value: Json, newId: NewId, later?: Json): Json {
  const references = referencesOf(part, value)
  const names = (list: FileReference[]) => new Set(list.map((one) => `${one.part}/${one.id}`))
  const [had, has] = [names(references), names(later === undefined ? [] : referencesOf(part, later))]
  const nextOf: NewId = (named, id, field) => {
    const next = newId(named, id, field)
    return next === undefined || has.has(`${named}/${id}`) || had.has(`${named}/${next}`) ? undefined : next
  }
  const texts = part === 'numbers' ? textsOfNumber(value as never) : part === 'objects' ? textsOfObject(value as never) : []
  const inText = new Set(texts.map(({ path }) => path.join('.')))
  const changes = references.flatMap(({ part: named, id, path }) => {
    const next = path.length === 0 || inText.has(path.join('.')) ? undefined : nextOf(named, id)
    return next === undefined ? [] : [{ id, next, path }]
  })
  for (const { path, text, names } of texts) {
    let next = text
    for (const { name, from, to, isNumber } of names.toSorted((a, b) => b.from - a.from)) {
      const [table, field] = [tableIn(name), name.slice(name.indexOf('.') + 1)]
      const id = isNumber ? nextOf('numbers', idOfName(name)) : table === null ? undefined : (nextOf('things', table, field) ?? nextOf('objects', table, field))
      if (id !== undefined) next = next.slice(0, from) + (isNumber ? nameOfId(id) : `${nameOfId(id)}.${field}`) + next.slice(to)
    }
    if (next !== text) changes.push({ id: text, next, path })
  }
  if (changes.length === 0) return value
  const copy = structuredClone(value)
  for (const { id, next, path } of changes) {
    let place = copy as Record<string | number, Json>
    for (const key of path.slice(0, -1)) place = place[key] as Record<string | number, Json>
    const last = path.at(-1)!
    // "rule:limit" and "customer.country" hold more than the id
    if (inText.has(path.join('.'))) place[last] = next
    else if (!isKey(part, path)) place[last] = (place[last] as string).replace(new RegExp(`(^|:)${id}(?=$|\\.)`), `$1${next}`)
    else {
      // It keeps its place among the others
      const fields = Object.entries(place)
      for (const [name] of fields) delete place[name]
      for (const [name, value] of fields) place[name === last ? next : name] = value
    }
  }
  return copy
}
