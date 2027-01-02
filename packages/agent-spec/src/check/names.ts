/** Names that one file uses and another one has to have, and calls that fit the kind of their connection. */
import { CHAT_STEP } from '../chats/index.ts'
import { connectionsReached } from '../changes/connections-reached.ts'
import { closest } from '../expr/problem.ts'
import { fieldOfThing, nameOfId } from '../meanings/index.ts'
import { callsFrom } from '../others/calls.ts'
import { agentOfStep, PACKAGE_PARTS, filePath, keyFields, sourceOfPart, toolOf, type ActionCall, type ConnectionKind, isFileCall, type PackageTest, type PartName, type ProblemPath, type ReadCall, saidInTest, type ScriptLanguage, type Step, testedBy, WAYS_OF_KIND, type Workbench, workflowsOf } from '../schema/index.ts'
import type { ObjectField } from '../schema/objects.ts'
import { BASIS } from '../schema/variants.ts'
import { HERE, listed, type Add } from './finding.ts'
import type { Known } from './known.ts'

type FilePart = 'agents' | 'workflows' | 'objects' | 'links' | 'things' | 'matches' | 'numbers' | 'reads' | 'rules' | 'actions' | 'skills' | 'templates' | 'judges' | ScriptLanguage

const WORDS: Record<FilePart, string> = { agents: 'agent', workflows: 'workflow', objects: 'object', links: 'link', things: 'thing', matches: 'match', numbers: 'number', reads: 'read', rules: 'rule', actions: 'action', skills: 'skill', templates: 'template', judges: 'judge', python: 'Python script', javascript: 'JavaScript script' }
const OF_TOOL = { read: 'reads', action: 'actions', rule: 'rules', object: 'objects' } as const

const a = (word: string) => `${/^[aeio]/.test(word) ? 'an' : 'a'} ${word}`

/** `Did you mean "x"?`, or the names that there are. */
/** The table and the field that an amount names for its currency: `order.currency`. A thing goes before an object of the same name, as in the formula of a number. */
function holderIn({ things, objects }: Pick<Known['pkg'], 'things' | 'objects'>, name: string): { table: boolean; found: ObjectField | null } {
  const [table, field] = name.split('.') as [string, string]
  const [thing, object] = [Object.values(things).find(({ id }) => nameOfId(id) === table), Object.values(objects).find(({ id }) => nameOfId(id) === table)]
  const at = thing && fieldOfThing({ objects }, thing, field)
  return { table: thing !== undefined || object !== undefined, found: (at ? objects[at.object]?.fields[at.field] : object?.fields[field]) ?? null }
}

export function hint(name: string, names: readonly string[]): string {
  const near = closest(name, names)
  if (near !== null) return ` Did you mean "${near}"?`
  return names.length === 0 ? '' : ` There ${names.length === 1 ? 'is' : 'are'} ${listed(names)}.`
}

export function checkNames(known: Known, add: Add): void {
  const { pkg } = known

  const file = (from: string, path: ProblemPath, part: FilePart, id: string, before = '') => {
    if (known.is(part, id) !== 'absent') return
    const ids = known.ids(part)
    const word = WORDS[part]
    const near = closest(id, ids)
    add({
      code: 'UNKNOWN_NAME', file: from, path,
      message: `There is no ${word} "${id}" in this package.${hint(id, ids)}`,
      fix: `Write ${near === null ? `the name of ${a(word)} that is there` : `"${before}${near}"`} ${HERE}, or add the file ${filePath(part, id)}.`,
    })
  }

  /** The names inside `connections.yaml` and `models.yaml`. When the whole file is missing, that is said once. */
  const said = new Set<PartName>()
  const inside = (from: string, path: ProblemPath, part: 'connections' | 'models', id: string): ConnectionKind | null => {
    if (known.isBroken(part)) return null
    const all = part === 'connections' ? pkg.connections?.connections : pkg.models?.models
    const word = part === 'connections' ? 'connection' : 'model'
    const { before } = PACKAGE_PARTS[part]
    if (all === undefined) {
      if (!said.has(part)) add({ code: 'UNKNOWN_NAME', file: from, path, message: `This names the ${word} "${id}", and the package has no file ${before}.`, fix: `Add the file ${before} with the ${word} "${id}".` })
      said.add(part)
      return null
    }
    if (Object.hasOwn(all, id)) return part === 'connections' ? pkg.connections!.connections[id]!.kind : null
    const near = closest(id, Object.keys(all))
    add({
      code: 'UNKNOWN_NAME', file: from, path,
      message: `There is no ${word} "${id}" in ${before}.${hint(id, Object.keys(all))}`,
      fix: `Write ${near === null ? `the name of a ${word} that is there` : `"${near}"`} ${HERE}, or add "${id}" to ${before}.`,
    })
    return null
  }

  const call = (from: string, connection: string, call: ReadCall | ActionCall) => {
    const kind = inside(from, ['connection'], 'connections', connection)
    if (kind === null) return
    const kinds = kindsFor(call)
    if (kinds.includes(kind)) return
    add({
      code: 'WRONG_CONNECTION', file: from, path: ['call'],
      message: `The connection "${connection}" is of the kind "${kind}", and this call is written for ${listed(kinds).replace(' and ', ' or ')}.`,
      fix: `Write ${CALL_OF[kind]} into "call", or name another connection.`,
    })
  }

  const field = (from: string, path: ProblemPath, object: string, name: string) => {
    if (!Object.hasOwn(pkg.objects, object) || Object.hasOwn(pkg.objects[object]!.fields, name)) return
    const names = Object.keys(pkg.objects[object]!.fields)
    const near = closest(name, names)
    add({
      code: 'UNKNOWN_OBJECT_FIELD', file: from, path,
      message: `The object "${object}" has no field "${name}".${hint(name, names)}`,
      fix: `Write ${near === null ? 'the name of a field that is there' : `"${near}"`} ${HERE}, or add "${name}" to "fields" in ${filePath('objects', object)}.`,
    })
  }

  /** The connections over which a workbench reaches something, and from which its repositories come. */
  const workbench = (from: string, path: ProblemPath, { network, repositories = [] }: Workbench) => {
    repositories.forEach(({ connection }, index) => {
      const at = [...path, 'repositories', index, 'connection']
      const kind = inside(from, at, 'connections', connection)
      if (kind === null || kind === 'git') return
      add({ code: 'WRONG_CONNECTION', file: from, path: at, message: `Repositories come over a connection of the kind "git", and "${connection}" is of the kind "${kind}".`, fix: `Name a connection of the kind "git" ${HERE}. Its settings say in which repositories agents may work.` })
    })
    if (!network) return
    const at = [...path, 'network', 'connection']
    const kind = inside(from, at, 'connections', network.connection)
    if (kind === null || kind === 'web') return
    add({ code: 'WRONG_CONNECTION', file: from, path: at, message: `A workbench reaches sites and packages by a connection of the kind "web", and "${network.connection}" is of the kind "${kind}".`, fix: `Name a connection of the kind "web" ${HERE}. Its settings say what programs may reach.` })
  }

  for (const [id, agent] of Object.entries(pkg.agents)) {
    const from = filePath('agents', id)
    if (agent.workbench) workbench(from, ['workbench'], agent.workbench)
    inside(from, ['model'], 'models', agent.model)
    if (agent.chat?.history?.model !== undefined) inside(from, ['chat', 'history', 'model'], 'models', agent.chat.history.model)
    if (agent.memory?.propose?.model !== undefined) inside(from, ['memory', 'propose', 'model'], 'models', agent.memory.propose.model)
    if (agent.sources?.model !== undefined) inside(from, ['sources', 'model'], 'models', agent.sources.model)
    for (const list of ['tools', 'knows'] as const) {
      agent[list]?.forEach((ref, index) => {
        const { kind, id: name } = toolOf(ref) as { kind: keyof typeof OF_TOOL; id: string }
        file(from, [list, index], OF_TOOL[kind], name, `${kind}:`)
      })
    }
    for (const list of ['skills', 'always_read'] as const) agent[list]?.forEach((name, index) => file(from, [list, index], 'skills', name))
    agent.prompts?.forEach(({ read }, index) => file(from, ['prompts', index, 'read'], 'reads', read))
    agent.write_files?.templates?.forEach(({ template }, index) => file(from, ['write_files', 'templates', index, 'template'], 'templates', template))
    agent.team?.helpers.forEach(({ agent: helper, package: other, hands_over }, index) => {
      if (other === undefined) file(from, ['team', 'helpers', index, 'agent'], 'agents', helper)
      hands_over?.forEach((name, at) => file(from, ['team', 'helpers', index, 'hands_over', at], 'objects', name))
    })
    agent.team?.tools?.forEach((ref, index) => {
      const { kind, id: name } = toolOf(ref)
      file(from, ['team', 'tools', index], OF_TOOL[kind], name, `${kind}:`)
    })
  }

  for (const [id, workflow] of Object.entries(pkg.workflows)) {
    const from = filePath('workflows', id)
    for (const [index, trigger] of workflow.triggers.entries()) {
      if (trigger.kind !== 'app') continue
      const kind = inside(from, ['triggers', index, 'connection'], 'connections', trigger.connection)
      if (kind === null || kind === 'app') continue
      add({ code: 'WRONG_CONNECTION', file: from, path: ['triggers', index, 'connection'], message: `A start of the kind "app" needs a ready connection, and "${trigger.connection}" is of the kind "${kind}".`, fix: `Name a connection of the kind "app" ${HERE}, or let the other system start the workflow with "kind: event".` })
    }
    for (const { step, path } of known.stepsOf(workflow)) {
      const used = usedBy(step)
      if (used) file(from, [...path, used.field], used.part, used.id)
      if (step.kind === 'agent' && step.sources?.model !== undefined) inside(from, [...path, 'sources', 'model'], 'models', step.sources.model)
      if (step.kind === 'classify' || step.kind === 'rank') inside(from, [...path, 'model'], 'models', step.model)
      if (step.kind === 'plan' && step.worker?.model !== undefined) inside(from, [...path, 'worker', 'model'], 'models', step.worker.model)
      if (step.kind === 'workflow' && step.connections && step.package === undefined && Object.hasOwn(pkg.workflows, step.workflow)) {
        const reached = connectionsReached(pkg, { part: 'workflows', id: step.workflow })
        for (const name of Object.keys(step.connections)) {
          const at = [...path, 'connections', name]
          if (inside(from, at, 'connections', name) === null || reached.has(name)) continue
          const near = closest(name, [...reached])
          add({
            code: 'UNKNOWN_NAME', file: from, path: at,
            message: `The workflow "${step.workflow}" does not work with the connection "${name}".${hint(name, [...reached])}`,
            fix: near === null ? `Take "${name}" out ${HERE}.` : `Write "${near}" ${HERE}, or take it out.`,
          })
        }
      }
      if (step.kind === 'computer') {
        const kind = inside(from, [...path, 'browser', 'connection'], 'connections', step.browser.connection)
        if (kind !== null && kind !== 'web') {
          add({ code: 'WRONG_CONNECTION', file: from, path: [...path, 'browser', 'connection'], message: `A computer opens pages with a connection of the kind "web", and "${step.browser.connection}" is of the kind "${kind}".`, fix: `Name a connection of the kind "web" ${HERE}. Its settings say which sites may be opened.` })
        }
      }
      if (step.kind === 'workbench') workbench(from, [...path, 'workbench'], step.workbench)
      if (step.kind === 'improve') {
        if ('rule' in step.score) file(from, [...path, 'score', 'rule'], 'rules', step.score.rule)
        else step.score.judges.forEach((name, index) => file(from, [...path, 'score', 'judges', index], 'judges', name))
      }
      if (step.kind === 'script') file(from, [...path, 'script'], step.language, step.script)
      if (step.kind === 'write-file' && step.template !== undefined) file(from, [...path, 'template'], 'templates', step.template)
      if (step.kind === 'keep-in-knowledge') {
        const kind = inside(from, [...path, 'connection'], 'connections', step.connection)
        if (kind !== null && kind !== 'knowledge') {
          add({ code: 'WRONG_CONNECTION', file: from, path: [...path, 'connection'], message: `A step of the kind "keep-in-knowledge" needs a connection of the kind "knowledge", and "${step.connection}" is of the kind "${kind}".`, fix: `Name a connection of the kind "knowledge" ${HERE}, or add one to connections.yaml. It names the base.` })
        }
      }
      if (step.kind !== 'code') continue
      const kind = inside(from, [...path, 'connection'], 'connections', step.connection)
      if (kind !== null && kind !== 'worker') {
        add({ code: 'WRONG_CONNECTION', file: from, path: [...path, 'connection'], message: `A step of the kind "code" needs a connection of the kind "worker", and "${step.connection}" is of the kind "${kind}".`, fix: `Name a connection of the kind "worker" ${HERE}, or add one to connections.yaml.` })
      }
    }
  }

  for (const [id, read] of Object.entries(pkg.reads)) {
    const from = filePath('reads', id)
    if (read.object !== undefined) file(from, ['object'], 'objects', read.object)
    if ('question' in read.call) read.call.question.forEach((object, index) => file(from, ['call', 'question', index], 'objects', object))
    if ('question' in read.call || 'search' in read.call) {
      read.call.things?.forEach((thing, index) => file(from, ['call', 'things', index], 'things', thing))
      read.call.across?.forEach((name, index) => {
        const kind = inside(from, ['call', 'across', index], 'connections', name)
        const kinds = 'search' in read.call ? kindsFor({ question: [], limit: 1 }) : kindsFor(read.call)
        if (kind === null || kinds.includes(kind)) return
        add({
          code: 'WRONG_CONNECTION', file: from, path: ['call', 'across', index],
          message: `A question goes to connections of the kind ${listed(kinds).replace(' and ', ' or ')}, and "${name}" is of the kind "${kind}".`,
          fix: `Take "${name}" out ${HERE}, or name a connection of such a kind.`,
        })
      })
    }
    call(from, read.connection, read.call)
  }

  for (const [id, action] of Object.entries(pkg.actions)) {
    const from = filePath('actions', id)
    file(from, ['object'], 'objects', action.object)
    call(from, action.connection, action.call)
    if (action.undo !== null) file(from, ['undo'], 'actions', action.undo)
    file(from, ['check', 'read'], 'reads', action.check.read)
    action.depends_on?.forEach((name, index) => {
      const [first, second] = name.split('.') as [string, string | undefined]
      if (second === undefined) return field(from, ['depends_on', index], action.object, first)
      file(from, ['depends_on', index], 'objects', first)
      field(from, ['depends_on', index], first, second)
    })
  }

  for (const [id, link] of Object.entries(pkg.links)) {
    const from = filePath('links', id)
    for (const side of ['from', 'to'] as const) {
      const { object, thing, fields } = link[side]
      if (thing !== undefined) file(from, [side, 'thing'], 'things', thing)
      if (object === undefined) continue
      file(from, [side, 'object'], 'objects', object)
      fields?.forEach((name, index) => field(from, [side, 'fields', index], object, name))
    }
    if (link.when && link.from.object !== undefined) field(from, ['when', 'field'], link.from.object, link.when.field)
  }

  for (const [id, { object, thing, rates }] of Object.entries(pkg.numbers)) {
    if (object !== undefined) file(filePath('numbers', id), ['object'], 'objects', object)
    if (thing !== undefined) file(filePath('numbers', id), ['thing'], 'things', thing)
    if (rates !== undefined) file(filePath('numbers', id), ['rates', 'object'], 'objects', rates.object)
  }
  for (const [id, thing] of Object.entries(pkg.things)) {
    const from = filePath('things', id)
    for (const [name, part] of Object.entries(thing.in)) {
      inside(from, ['in', name, ...(part.source === undefined ? [] : ['source'])], 'connections', sourceOfPart(name, part))
      file(from, ['in', name, 'object'], 'objects', part.object)
      keyFields(part).forEach((key, index) => field(from, ['in', name, 'key', ...(typeof part.key === 'string' ? [] : [index])], part.object, key))
      if (part.match !== undefined) file(from, ['in', name, 'match'], 'matches', part.match)
      for (const word of ['moved_to', 'first_by'] as const) if (part[word] !== undefined) field(from, ['in', name, word], part.object, part[word])
      for (const [common, own] of Object.entries(part.fields ?? {})) field(from, ['in', name, 'fields', common], part.object, own)
    }
  }
  for (const [id, match] of Object.entries(pkg.matches)) {
    const from = filePath('matches', id)
    for (const side of ['from', 'to'] as const) {
      const { object, changed } = match[side]
      file(from, [side, 'object'], 'objects', object)
      if (changed !== undefined) field(from, [side, 'changed'], object, changed)
      match.compare.forEach((one, index) => one[side].forEach((name, at) => field(from, ['compare', index, side, at], object, name)))
    }
  }
  for (const [id, { stands_for }] of Object.entries(pkg.words)) {
    if (stands_for?.thing !== undefined) file(filePath('words', id), ['stands_for', 'thing'], 'things', stands_for.thing)
    if (stands_for?.number !== undefined) file(filePath('words', id), ['stands_for', 'number'], 'numbers', stands_for.number)
  }
  for (const [id, { questions }] of Object.entries(pkg.objects)) {
    if (questions === undefined) continue
    const { connection } = questions
    const from = filePath('objects', id)
    const kind = inside(from, ['questions', 'connection'], 'connections', connection)
    if (kind === null || kind === 'sql' || kind === 'tables') continue
    add({ code: 'WRONG_CONNECTION', file: from, path: ['questions', 'connection'], message: `Agents are asked about tables of a database or of this package, and the connection "${connection}" is of the kind "${kind}".`, fix: `Name a connection of the kind "sql", or "tables" for a table that came as a file, ${HERE}, or take "questions" out.` })
  }

  // the shapes of a read, an action and a rule are checked when their files are read
  for (const [id, { fields }] of Object.entries(pkg.objects)) {
    const from = filePath('objects', id)
    for (const [name, amount] of Object.entries(fields)) {
      const isUnit = (amount.type === 'integer' || amount.type === 'string') && amount.unit_field !== undefined
      if (!isUnit && (amount.type !== 'string' || amount.currency_field === undefined)) continue
      const [what, called] = isUnit ? ['unit', 'number'] : ['currency', 'amount']
      const path = ['fields', name, `${what}_field`]
      const holds = (isUnit ? amount.unit_field : (amount as { currency_field?: string }).currency_field)!
      // the lines of an order are in the currency of the order
      if (holds.includes('.')) {
        const { table, found } = holderIn(pkg, holds)
        if (found?.type === 'string') continue
        add({
          code: 'UNKNOWN_OBJECT_FIELD', file: from, path,
          message: found ? `The field "${holds}" cannot hold the ${what} of "${name}": it is no text.` : table ? `"${holds.slice(0, holds.indexOf('.'))}" has no field "${holds.slice(holds.indexOf('.') + 1)}".` : `There is no thing and no object "${holds.slice(0, holds.indexOf('.'))}" in this package, so nobody knows the ${what} of "${name}".`,
          fix: `Write the name of the table, with "_" in place of "-", and the one of its field that holds the ${what}, such as ${isUnit ? 'material.unit' : 'order.currency'}.`,
        })
        continue
      }
      field(from, path, id, holds)
      if (holds !== name && (!Object.hasOwn(fields, holds) || fields[holds]!.type === 'string')) continue
      add({
        code: 'UNKNOWN_OBJECT_FIELD', file: from, path,
        message: `The field "${holds}" cannot hold the ${what} of "${name}": ${holds === name ? `it is the ${called} itself` : 'it is no text'}.`,
        fix: `Write the name of another field of the type "string" ${HERE}, or write "${what}" with the ${what} itself.`,
      })
    }
  }

  for (const [id, test] of Object.entries(pkg.tests)) {
    const from = filePath('tests', id)
    if (test.workflow !== undefined) file(from, ['workflow'], 'workflows', test.workflow)
    if (test.agent !== undefined) file(from, ['agent'], 'agents', test.agent)
    if (test.rule !== undefined) file(from, ['rule'], 'rules', test.rule)
    checkVariants(known, from, test, add)
    test.memory?.forEach(({ agent }, index) => file(from, ['memory', index, 'agent'], 'agents', agent))
    test.kept?.forEach(({ workflow }, index) => { if (workflow !== undefined) file(from, ['kept', index, 'workflow'], 'workflows', workflow) })
    test.expect.kept?.forEach(({ workflow }, index) => { if (workflow !== undefined) file(from, ['expect', 'kept', index, 'workflow'], 'workflows', workflow) })
    if (test.action !== undefined) file(from, ['action'], 'actions', test.action)
    saidInTest(test).forEach(({ answer }, index) => answer?.sources?.forEach((source, at) => file(from, ['talk', index, 'answer', 'sources', at], 'reads', source.slice('read:'.length), 'read:')))
    const { systems, actions, output, kept, judge, judges, result, state, alike } = test.expect
    systems?.forEach(({ read }, index) => file(from, ['expect', 'systems', index, 'read'], 'reads', read))
    actions?.forEach(({ action }, index) => file(from, ['expect', 'actions', index, 'action'], 'actions', action))
    // a system of another package that this test is given: nobody here can say which ones that has
    const mayBeOfOthers = (name: string): boolean => known.connection(name) === undefined && asksOthers(pkg, test)
    for (const name of Object.keys(test.start ?? {})) if (!mayBeOfOthers(name)) inside(from, ['start', name], 'connections', name)
    test.faults?.forEach(({ connection, tool }, index) => {
      if (mayBeOfOthers(connection)) return
      inside(from, ['faults', index, 'connection'], 'connections', connection)
      if (tool === undefined || known.is('reads', tool) !== 'absent' || known.is('actions', tool) !== 'absent') return
      const tools = [...known.ids('reads'), ...known.ids('actions')]
      add({ code: 'UNKNOWN_NAME', file: from, path: ['faults', index, 'tool'], message: `There is no read and no action "${tool}" in this package.${hint(tool, tools)}`, fix: `Write the name of a read or an action that is there ${HERE}, or take "tool" out.` })
    })
    test.recorded?.forEach(({ read, action }, index) => {
      if (read !== undefined) file(from, ['recorded', index, 'read'], 'reads', read)
      if (action !== undefined) file(from, ['recorded', index, 'action'], 'actions', action)
    })
    checkAnswers(known, from, test, add)
    checkEvents(known, from, test, add)
    const workflow = test.workflow === undefined ? undefined : known.workflow(test.workflow)
    if (workflow) {
      const steps = known.stepsOf(workflow).map(({ step }) => step)
      const results = [...new Set(steps.flatMap((step) => (step.kind === 'end' ? [step.result] : [])))]
      if (result !== undefined && !results.includes(result)) {
        add({ code: 'UNKNOWN_NAME', file: from, path: ['expect', 'result'], message: `No "end" step of the workflow "${workflow.id}" has the result "${result}".${hint(result, results)}`, fix: 'Write the "result" of an "end" step, or take this line out.' })
      }
    }
    // a program among the judges says the same every time
    const isModel = judge !== undefined || judges?.every(({ check, judge: name }) => check === undefined && pkg.judges[name ?? '']?.check === undefined)
    const isRead = saidInTest(test).some(({ answer }) => answer?.has || answer?.has_not || answer?.sources || answer?.rows)
    if (isModel && !isRead && !systems && !actions && !output && !kept && !alike && result === undefined && state === undefined) {
      add({ code: 'TEST_ONLY_JUDGED', file: from, path: ['expect'], message: 'Only a model decides whether this test has passed.', fix: `Add to "expect" in ${from} what a business system shows at the end ("systems"), or which actions happened ("actions").` })
    }
  }
  for (const [id, wish] of Object.entries(pkg.wishes)) {
    const from = filePath('wishes', id)
    if ('agent' in wish.with) file(from, ['with', 'agent'], 'agents', wish.with.agent)
    else file(from, ['with', 'workflow'], 'workflows', wish.with.workflow)
    wish.must_not?.do?.forEach((action, index) => file(from, ['must_not', 'do', index], 'actions', action))
    for (const name of Object.keys(wish.start ?? {})) inside(from, ['start', name], 'connections', name)
  }
}

/** The variants that a test names are in the table of its rule. */
function checkVariants({ pkg }: Known, from: string, { rule: id, variants }: PackageTest, add: Add): void {
  const rule = id !== undefined && Object.hasOwn(pkg.rules, id) ? pkg.rules[id]! : null
  if (!rule || !variants) return
  const ids = rule.table?.variants?.of.map((one) => one.id) ?? []
  if (ids.length === 0) return add({ code: 'UNKNOWN_NAME', file: from, path: ['variants'], message: `This test runs over the variants of the rule "${rule.id}", and its table has none.`, fix: 'Take "variants" out, or name a rule whose table has variants.' })
  const look = (name: string, path: ProblemPath) => {
    if (name !== BASIS && !ids.includes(name)) add({ code: 'UNKNOWN_NAME', file: from, path, message: `The table of the rule "${rule.id}" has no variant "${name}".${hint(name, [BASIS, ...ids])}`, fix: `Write the id of a variant that is there ${HERE}, or take it out.` })
  }
  if (variants.in !== 'all') variants.in.forEach((name, index) => look(name, ['variants', 'in', index]))
  // a list says already that it is not there
  for (const name of Object.keys(variants.but ?? {})) if (variants.in === 'all') look(name, ['variants', 'but', name])
}

/** Each answer names the step that asks. In a workflow that this one starts, a person is asked too. */
function checkAnswers(known: Known, from: string, test: PackageTest, add: Add): void {
  if (!test.answers) return
  const say = (index: number, message: string, fix: string) => add({ code: 'UNKNOWN_NAME', file: from, path: ['answers', index, 'step'], message, fix })
  if (test.workflow === undefined) {
    const { kind, id: part } = testedBy(test)
    if (known.is(PARTS_ALONE[kind], part) === 'absent') return
    const asks = kind !== 'rule' || canDecide(known, part)
    const only = test.talk ? CHAT_STEP : kind
    test.answers.forEach(({ step }, index) => {
      if (!asks) say(index, `The rule "${part}" decides by itself and asks nobody.`, 'Take "answers" out.')
      else if (step !== only) say(index, test.talk ? `Each answer of a conversation is one step, with the name "${only}", and there is no step "${step}".` : `The test is about the ${kind} "${part}" alone. It has one step, with the name "${only}", and no step "${step}".`, `Write "${only}" ${HERE}.`)
    })
    return
  }
  const [own, ...inner] = [...workflowsOf(known.pkg.workflows, test.workflow).values()].map((one) => known.stepsOf(one).map(({ step }) => step))
  if (!own) return
  const steps = [own, ...inner].flat()
  const asking = [...new Set(steps.filter((step) => canAsk(known, step)).map(({ id }) => id))]
  // the steps of a workflow that is not there or cannot be read are not known
  const isWhole = steps.every((step) => step.kind !== 'workflow' || step.package !== undefined || known.is('workflows', step.workflow) === 'there')
  test.answers.forEach(({ step }, index) => {
    const named = steps.find(({ id }) => id === step)
    if (asking.includes(step) || (!named && !isWhole)) return
    const what = named ? `The step "${step}" asks nobody${named.kind === 'workflow' ? `, it starts the workflow "${named.workflow}"` : ''}.`
      : inner.length > 0 ? `Neither the workflow "${test.workflow}" nor one that it starts has a step "${step}".` : `The workflow "${test.workflow}" has no step "${step}".`
    say(index, `${what}${hint(step, asking)}`, 'Write the id of a step of the kind "ask", of an action that needs an approval, or of a rule that a person decides. It can also stand in a workflow that this one starts.')
  })
}
/** Each event of a test names the step that waits for one, also in a workflow that this one starts. */
function checkEvents(known: Known, from: string, test: PackageTest, add: Add): void {
  if (!test.events) return
  const say = (index: number, message: string, fix: string) => add({ code: 'UNKNOWN_NAME', file: from, path: ['events', index, 'step'], message, fix })
  if (test.workflow === undefined) {
    const { kind, id } = testedBy(test)
    say(0, `The test is about the ${kind} "${id}" alone, which waits for no event.`, 'Take "events" out.')
    return
  }
  const flows = [...workflowsOf(known.pkg.workflows, test.workflow).values()].map((one) => known.stepsOf(one).map(({ step }) => step))
  if (flows.length === 0) return
  const steps = flows.flat()
  const waiting = [...new Set(steps.filter((step) => step.kind === 'wait' && step.event !== undefined).map(({ id }) => id))]
  // the steps of a workflow that is not there or cannot be read are not known
  const isWhole = steps.every((step) => step.kind !== 'workflow' || step.package !== undefined || known.is('workflows', step.workflow) === 'there')
  test.events.forEach(({ step }, index) => {
    const named = steps.find(({ id }) => id === step)
    if (waiting.includes(step) || (!named && !isWhole)) return
    const what = named ? `The step "${step}" waits for no event.` : flows.length > 1 ? `Neither the workflow "${test.workflow}" nor one that it starts has a step "${step}".` : `The workflow "${test.workflow}" has no step "${step}".`
    say(index, `${what}${hint(step, waiting)}`, 'Write the id of a step of the kind "wait" that has "event". It can also stand in a workflow that this one starts.')
  })
}
const PARTS_ALONE = { workflow: 'workflows', agent: 'agents', rule: 'rules', action: 'actions' } as const

/** Whether a person decides this rule. One that cannot be read may be such a rule. */
const canDecide = (known: Known, id: string): boolean => known.rule(id)?.decided_by !== undefined || known.is('rules', id) === 'broken'

/** Whether a run can wait for a person at this step. An agent waits when one of its tools has to be approved, or for a rule that a person decides. An MCP server and an agent of another platform can ask something before they answer a read. */
const canAsk = (known: Known, step: Step): boolean =>
  (step.kind === 'read' && ['mcp', 'a2a'].includes(known.connection(known.pkg.reads[step.read]?.connection ?? '')?.kind ?? '')) ||
  // the people of the other package can be asked in its flow
  (step.kind === 'workflow' && step.package !== undefined) ||
  step.kind === 'ask' || step.kind === 'action' || agentOfStep(step) !== null || (step.kind === 'rule' && (canDecide(known, step.rule) || known.is('rules', step.rule) === 'absent'))

/** Whether a test asks a flow or an agent of another package for real, because it does not say itself what comes back. */
function asksOthers(pkg: Known['pkg'], test: PackageTest): boolean {
  const { kind, id } = testedBy(test)
  return !test.recorded && (kind === 'workflow' || kind === 'agent') && callsFrom(pkg, { kind, id }).some((call) => !test.others?.some((one) => one.package === call.package && one[call.kind] === call.id))
}

/** What does the work of a step, by its name. */
export function usedBy(step: Step): { part: 'agents' | 'reads' | 'rules' | 'actions' | 'workflows'; id: string; field: string } | null {
  switch (step.kind) {
    case 'agent':
    case 'improve':
    case 'plan':
    case 'computer':
    case 'workbench': return { part: 'agents', id: step.agent, field: 'agent' }
    case 'read': return { part: 'reads', id: step.read, field: 'read' }
    case 'rule': return { part: 'rules', id: step.rule, field: 'rule' }
    case 'action': return { part: 'actions', id: step.action, field: 'action' }
    // one of another package stands in none of these files
    case 'workflow': return step.package === undefined ? { part: 'workflows', id: step.workflow, field: 'workflow' } : null
    default: return null
  }
}

/** The kinds of connections for which a call is written (the table in `../schema/calls.ts`). */
function kindsFor(call: ReadCall | ActionCall): ConnectionKind[] {
  if (isFileCall(call)) return Object.keys(WAYS_OF_KIND) as ConnectionKind[]
  if ('git' in call) return ['git']
  if ('method' in call) return ['http']
  if ('tool' in call || 'resource' in call || 'prompt' in call) return ['mcp']
  if ('skill' in call) return ['a2a']
  if ('function' in call) return ['worker']
  if ('search' in call) return ['documents', 'knowledge', 'sharepoint', 'web']
  if ('page' in call || 'browse' in call || 'ask_web' in call) return ['web']
  if ('facts' in call) return ['documents']
  if ('ask_facts' in call) return ['knowledge']
  if ('action' in call) return ['app']
  if ('change' in call) return ['servicenow']
  if ('query' in call) return ['sql']
  if ('question' in call) return ['sql', 'tables']
  return ['sql', 'servicenow']
}

const CALL_OF: Record<ConnectionKind, string> = {
  http: '"method" and "path"',
  mcp: '"tool" and "digest", or for a read also "resource", or "prompt" and "digest"',
  a2a: '"skill" and "digest", with "message" or "data",',
  sql: '"table" with "columns", "query" or "question"',
  sharepoint: '"search", "files_in" or "fetch" for a read, or "put", "make_folder" or "remove_file" for an action,',
  sftp: '"files_in" or "fetch" for a read, or "put", "make_folder" or "remove_file" for an action,',
  git: '"git" with what is read or done, such as { git: open_pull_request },',
  servicenow: '"table" with "columns", "files_in" or "fetch" for a read, or "table" with "change" and "values", "put" or "remove_file" for an action,',
  worker: '"function" and "version"',
  documents: '"search" or "facts"',
  tables: '"question"',
  app: '"action" and "version"',
  knowledge: '"search" or "ask_facts"',
  web: '"search", "ask_web", "page" or "browse"',
}
