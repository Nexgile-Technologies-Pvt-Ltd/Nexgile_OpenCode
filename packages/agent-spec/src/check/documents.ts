/** Agents that search in documents: what the Runtime makes of their answer and of their actions, said before the release (docs/agents/knowledge.md). */
import { type Agent, agentOfStep, comparablePaths, type DataSchema, filePath, type ObjectData, ownHelpersOf, type PackageTest, type Read, type Step, toolOf, useOf } from '../schema/index.ts'
import { closest } from '../expr/problem.ts'
import { type Add, HERE, listed } from './finding.ts'
import type { Known, PlacedStep } from './known.ts'
import { hint } from './names.ts'

export function checkDocuments(known: Known, add: Add): void {
  for (const agent of Object.values(known.pkg.agents)) {
    checkAgent(known, agent, add)
    checkTeam(known, agent, add)
  }
  checkBases(known, add)
  for (const [name, { kind, access }] of Object.entries(known.pkg.connections?.connections ?? {})) {
    if (kind !== 'documents' || access === 'itself') continue
    add({
      code: 'WRONG_CONNECTION', file: filePath('connections'), path: ['connections', name, 'access'],
      message: `The connection "${name}" leads to the documents of this package, which are the same for everybody. There is no account of a person for them.`,
      fix: `Write "access: itself" ${HERE}.`,
    })
  }
  for (const read of Object.values(known.pkg.reads)) {
    checkOwn(known, read, add)
    checkWay(known, read, add)
  }
  checkCases(known, add)
  for (const test of Object.values(known.pkg.tests)) checkTest(known, test, add)
  for (const workflow of Object.values(known.pkg.workflows)) checkSteps(known, filePath('workflows', workflow.id), known.stepsOf(workflow), add)
}

/** The documents of the package that stand in for a knowledge base of the area. */
function checkBases(known: Known, add: Add): void {
  for (const [name, { test_documents = [] }] of Object.entries(known.pkg.connections?.connections ?? {})) {
    for (const [index, id] of test_documents.entries()) {
      if (known.is('documents', id) !== 'absent') continue
      const ids = known.ids('documents')
      const near = closest(id, ids)
      add({
        code: 'UNKNOWN_NAME', file: filePath('connections'), path: ['connections', name, 'test_documents', index],
        message: `There is no document "${id}" in this package.${hint(id, ids)}`,
        fix: `Write ${near === null ? 'the name of a document that is there' : `"${near}"`} ${HERE}, or add the file ${filePath('documents', id)}.`,
      })
    }
  }
}

const leadsToOwn = (known: Known, connection: string): boolean => {
  const connections = known.pkg.connections?.connections ?? {}
  return Object.hasOwn(connections, connection) && connections[connection]!.kind === 'documents'
}
const isOwn = (known: Known, { connection }: Read): boolean => leadsToOwn(known, connection)

/** A test has the documents that a run would have: it could not give others, and no system stands behind them that could fail. */
function checkTest(known: Known, { id, start = {}, faults = [] }: PackageTest, add: Add): void {
  const file = filePath('tests', id)
  const message = (connection: string, what: string) => `The connection "${connection}" leads to the documents of this package. A test uses them as they are, so ${what}.`
  for (const connection of Object.keys(start)) {
    if (leadsToOwn(known, connection)) add({ code: 'WRONG_CONNECTION', file, path: ['start', connection], message: message(connection, 'it cannot begin with others'), fix: `Take out "${connection}" ${HERE}.` })
  }
  for (const [index, { connection }] of faults.entries()) {
    if (leadsToOwn(known, connection)) add({ code: 'WRONG_CONNECTION', file, path: ['faults', index, 'connection'], message: message(connection, 'nothing can go wrong there'), fix: 'Take out this fault.' })
  }
}

/** A search in the documents that the package itself has. */
function checkOwn(known: Known, read: Read, add: Add): void {
  if (useOf(read) === null || !isOwn(known, read)) return
  const file = filePath('reads', read.id)
  if ('search' in read.call && known.ids('documents').length === 0) {
    add({
      code: 'NO_DOCUMENTS', file, path: ['call', 'search'],
      message: `The read "${read.id}" searches in the documents of this package, and there are none.`,
      fix: `Add a document, such as ${filePath('documents', 'handbook')}. Or take the read out, when nobody uses it.`,
    })
  }
  if (read.use === 'decide') {
    add({
      code: 'DOCUMENTS_CANNOT_DECIDE', file, path: ['use'],
      message: `The read "${read.id}" searches in the documents of this package for a decision. Nobody approves them one by one, so they can only explain.`,
      fix: `Write "use: explain" ${HERE}, and put what decides into a rule of the business map. Or search in a document system in which each document has an owner.`,
    })
  }
}

/** Their documents are read here, so the days on which one holds are known. */
const HAS_DOCUMENTS: ReadonlySet<string> = new Set(['knowledge', 'documents', 'sharepoint'])

/** The meaning is compared in the index of the Runtime, and only the documents of the package and the knowledge bases of the area are in there. Another system searches in its own way. */
function checkWay(known: Known, { id, connection, call }: Read, add: Add): void {
  const kind = known.connection(connection)?.kind
  if (!('search' in call) || kind === undefined || kind === 'knowledge') return
  const file = filePath('reads', id)
  const leads = kind === 'documents' ? 'leads to the documents of this package' : 'leads to a system that searches in its own way'
  if (call.by !== undefined && kind !== 'documents') {
    add({
      code: 'WRONG_CONNECTION', file, path: ['call', 'by'],
      message: `The read "${id}" says how the question is compared ("by: ${call.by}"), and the connection "${connection}" ${leads}.`,
      fix: `Take out "by" ${HERE}. Or put the documents into this package, under documents/, or into a knowledge base of the area.`,
    })
  }
  if (call.where !== undefined) {
    add({
      code: 'WRONG_CONNECTION', file, path: ['call', 'where'],
      message: `The read "${id}" searches only in documents with certain fields ("where"), and the connection "${connection}" ${leads}. Only the documents of a knowledge base of the area have fields.`,
      fix: `Take out "where" ${HERE}. Or put the documents into a knowledge base of the area, and write "kind: knowledge" to the connection.`,
    })
  }
  if (call.age !== undefined) {
    add({
      code: 'WRONG_CONNECTION', file, path: ['call', 'age'],
      message: `The read "${id}" says how much newer documents count ("age"), and the connection "${connection}" ${leads}. Only a search in a knowledge base of the area knows how old its documents are.`,
      fix: `Take out "age" ${HERE}. Or put the documents into a knowledge base of the area, and write "kind: knowledge" to the connection.`,
    })
  }
  if (call.holds_on !== undefined && !HAS_DOCUMENTS.has(kind)) {
    add({
      code: 'WRONG_CONNECTION', file, path: ['call', 'holds_on'],
      message: `The read "${id}" says on which day a document has to hold ("holds_on"), and the connection "${connection}" ${leads}. Only the documents of the company say from when they hold.`,
      fix: `Take out "holds_on" ${HERE}. Or search in the documents of this package, in a knowledge base of the area or in SharePoint.`,
    })
  }
  if (call.things !== undefined) {
    add({
      code: 'WRONG_CONNECTION', file, path: ['call', 'things'],
      message: `The read "${id}" wants to know about which things of the map a document is ("things"), and the connection "${connection}" ${leads}. Only a knowledge base of the area looks for them in its documents.`,
      fix: `Take out "things", "across" and "about" ${HERE}. Or put the documents into a knowledge base of the area, and write "kind: knowledge" to the connection.`,
    })
  }
  if (call.limit === undefined) {
    add({
      code: 'WRONG_CONNECTION', file, path: ['call'],
      message: `The read "${id}" does not say how many parts of documents it wants, and the connection "${connection}" ${leads}. Only a knowledge base of the area has settings that say it.`,
      fix: `Write "limit: 5" ${HERE}.`,
    })
  }
}

/** Who looks something up in the documents that fit the case: the case is the input of the step, and no model says it. So it has to be in there. */
function checkCases(known: Known, add: Add): void {
  const reads = Object.values(known.pkg.reads).flatMap((read) => ('search' in read.call ? (read.call.where ?? []).flatMap((one, index) => (one.case === undefined ? [] : [{ read, index, path: one.case }])) : []))
  if (reads.length === 0) return
  const steps = Object.values(known.pkg.workflows).flatMap((workflow) => known.stepsOf(workflow).map(({ step }) => step))
  const agents = Object.values(known.pkg.agents)
  const inSteps = new Set(steps.flatMap((step) => agentOfStep(step) ?? []))
  const asked = new Set(agents.flatMap(({ id, team }) => ownHelpersOf({ team }).filter((agent) => agent !== id)))
  // a helper works on the case of the agent that asks it
  const leads = agents.filter(({ id, chat }) => inSteps.has(id) || chat !== undefined || !asked.has(id))
  for (const { read, index, path } of reads) {
    const say = (where: string, input: ObjectData | undefined, file: string) => {
      const problem = input === undefined ? `is not there, so it has no field "${path}"` : problemWith(input, path)
      if (problem === null) return
      add({
        code: 'CASE_WITHOUT_FIELD', file: filePath('reads', read.id), path: ['call', 'where', index, 'case'],
        message: `The read "${read.id}" searches only in the documents that fit "${path}" of the case, and the input of ${where} ${problem}. Nothing would ever be searched there.`,
        fix: `Add "${path}" to "input" in ${file}, or name a field ${HERE} that is in there.`,
      })
    }
    if (steps.some((step) => step.kind === 'read' && step.read === read.id)) say('the read itself, which a step asks,', read.input, filePath('reads', read.id))
    for (const lead of leads) {
      const asker = known.teamOf(lead).find(({ tools }) => tools.includes(`read:${read.id}`))
      if (asker) say(asker === lead ? `the agent "${lead.id}"` : `the agent "${lead.id}", whose helper "${asker.id}" asks it,`, lead.input, filePath('agents', lead.id))
    }
  }
}

/** Why this field cannot be compared with a field of a document, or null. */
function problemWith(input: ObjectData, path: string): string | null {
  let shape: DataSchema = input
  const names = path.split('.')
  for (const [at, name] of names.entries()) {
    const outer = names.slice(0, at).join('.')
    if (shape.type !== 'object') return `has no fields in "${outer}"`
    if (!Object.hasOwn(shape.properties, name)) return `has no field "${names.slice(0, at + 1).join('.')}"`
    shape = shape.properties[name]!
  }
  const one = shape.type === 'array' ? shape.items : shape
  return one.type === 'object' || one.type === 'array' || (one.type === 'string' && one.format === 'file') ? `has something in "${path}" that is no text, no number and no list of them` : null
}

function checkAgent(known: Known, agent: Agent, add: Add): void {
  const file = filePath('agents', agent.id)
  const searches = searchesOf(known, agent)
  const decides = searches.find(({ use }) => use === 'decide')
  if (decides && comparablePaths(agent.output).length === 0) {
    add({
      code: 'DECISION_NOT_COMPARED', file, path: ['output'],
      message: `The agent "${agent.id}" decides by documents (${decides.ref}), and its answer has only free texts. Nobody can say whether a free text agrees with a document.`,
      fix: `Add a field for what is decided to "output" ${HERE}: a number, an amount, a day, a choice (enum) or yes and no. Or let the read say "use: explain", when a person reads the answer.`,
    })
  }
  if (searches.length === 0) return
  const refs = aloneOf(known, agent)
  if (refs.length === 0) return
  add({
    code: 'ACTS_ON_DOCUMENTS', file, path: ['tools', agent.tools.findIndex((ref) => refs.includes(ref))],
    message: `The agent "${agent.id}" searches in documents (${listed(searches.map(({ ref }) => ref), 5)}) and acts itself (${listed(refs, 5)}). Its answer is held to the documents only at its end, so what it does before waits for a person.`,
    fix: `Take ${listed(refs, 5)} out of "tools" ${HERE}, and let the next step of the workflow act by the answer of the agent. Or leave it so, when a person shall look each time.`,
  })
}

function searchesOf(known: Known, agent: Agent): Array<{ ref: string; use: 'explain' | 'decide' }> {
  return agent.tools.flatMap((ref) => {
    const { kind, id } = toolOf(ref)
    const read = kind === 'read' ? known.read(id) : undefined
    const use = read ? useOf(read) : null
    return use === null ? [] : [{ ref, use: isOwn(known, read!) ? 'explain' : use }]
  })
}

/** Its answer is held to what approved documents say. */
const decidesItself = (known: Known, agent: Agent): boolean => comparablePaths(agent.output).length > 0 && searchesOf(known, agent).some(({ use }) => use === 'decide')

/** The actions that need no person by themselves. At the others somebody looks anyway. */
const isAlone = (known: Known, id: string): boolean => known.action(id) !== undefined && known.action(id)!.approval.when !== 'always'
const aloneOf = (known: Known, agent: Agent): string[] => known.actionsOf(agent).filter((id) => isAlone(known, id)).map((id) => `action:${id}`)

/** One of the team decides by documents, and it or another one acts after it has heard of the decision. */
function checkTeam(known: Known, agent: Agent, add: Add): void {
  const [, ...helpers] = known.teamOf(agent)
  const decides = helpers.find((helper) => decidesItself(known, helper))
  if (!decides) return
  const refs = [...new Set(known.teamOf(agent).flatMap((one) => (one === decides || searchesOf(known, one).length > 0 ? [] : aloneOf(known, one))))]
  if (refs.length === 0) return
  add({
    code: 'DECISION_PASSED_ON', file: filePath('agents', agent.id), path: ['team'],
    message: `The helper "${decides.id}" of the agent "${agent.id}" decides by documents, and the team acts itself (${listed(refs, 5)}). When it does so after the decision, a person is asked every time.`,
    fix: `Take ${listed(refs, 5)} out of the team ${HERE}, and let a step of the workflow act by the answer. Or leave it so, when a person shall look each time.`,
  })
}

/** Agents of a workflow that are told of a decision, by their input or by a helper, and actions that go by what they say or that they do themselves. */
function checkSteps(known: Known, file: string, steps: readonly PlacedStep[], add: Add): void {
  const agents = steps.flatMap(({ step, path }) => {
    const at = agentOfStep(step)
    const agent = at === null ? undefined : known.agent(at)
    return agent ? [{ id: step.id, step, path, agent }] : []
  })
  const deciding = agents.filter(({ agent }) => decidesItself(known, agent) || helperBehind(known, agent) !== null)
  for (const { id, step, path, agent } of agents) {
    if (decidesItself(known, agent) || helperBehind(known, agent) !== null) continue
    const from = deciding.find((other) => other.id !== id && uses(step, new Set([other.id])))
    const helper = known.teamOf(agent).slice(1).find((one) => decidesItself(known, one))
    if (!from && !helper) continue
    const heard = from ? `is told what the step "${from.id}" has decided by documents` : `asks "${helper!.id}", which decides by documents`
    const rightPlace = from ? `\${steps.${from.id}.output…}` : `the answer of a step that asks "${helper!.id}" itself`
    const acts = from ? aloneOf(known, agent) : []
    if (acts.length > 0) {
      add({
        code: 'DECISION_PASSED_ON', file, path,
        message: `The agent "${agent.id}" of the step "${id}" ${heard}, and acts itself (${listed(acts, 5)}). A person is asked every time.`,
        fix: `Let a step of the kind "action" do it, with values from ${rightPlace}, in place of the agent ${HERE}. Or leave it so, when a person shall look each time.`,
      })
      continue
    }
    const after = actionsAfter(id, steps).filter((other) => isAlone(known, other.action)).map((other) => other.id)
    if (after.length === 0) continue
    add({
      code: 'DECISION_PASSED_ON', file, path,
      message: `The agent "${agent.id}" of the step "${id}" ${heard}, and then says something itself. ${listed(after, 5)} ${after.length === 1 ? 'goes' : 'go'} by that, so a person is asked every time.`,
      fix: from
        ? `Take the values for ${listed(after, 5)} from ${rightPlace} and not from the step "${id}" ${HERE}. Or leave it so, when a person shall look each time.`
        : `Give the answer in ${filePath('agents', agent.id)} the same fields as the one in ${filePath('agents', helper!.id)}, and no other number, day or choice, for the step "${id}" ${HERE}. Or leave it so, when a person shall look each time.`,
    })
  }
}

/** The helper whose decision this answer can only repeat: each of its fields that can be compared has the name of one that the helper decides. */
function helperBehind(known: Known, agent: Agent): Agent | null {
  const own = comparablePaths(agent.output)
  const deciding = known.teamOf(agent).slice(1).filter((helper) => decidesItself(known, helper))
  const decided = new Set(deciding.flatMap(({ output }) => comparablePaths(output)))
  return own.length > 0 && own.every((path) => decided.has(path)) ? (deciding[0] ?? null) : null
}

/** The actions that take something from the answer of this step, also through a rule, a person or the way that the workflow goes by it. */
function actionsAfter(id: string, steps: readonly PlacedStep[]): Array<Extract<Step, { kind: 'action' }>> {
  const reached = new Set([id])
  const isReached = ({ step, path }: PlacedStep): boolean =>
    uses(step, reached) || steps.some((outer) => outer.path.length < path.length && outer.path.every((part, index) => part === path[index]) && uses(outer.step, reached))
  for (let before = 0; before !== reached.size; ) {
    before = reached.size
    // a read asks its system, and what the next agent says is its own
    for (const one of steps) if (one.step.kind !== 'read' && agentOfStep(one.step) === null && isReached(one)) reached.add(one.step.id)
  }
  return steps.flatMap((one) => (one.step.kind === 'action' && isReached(one) ? [one.step] : []))
}

/** Whether a step itself takes something from one of these, and not only a step inside of it. */
function uses(step: Step, ids: ReadonlySet<string>): boolean {
  const own = JSON.stringify(step, (key, value: unknown) => (key === 'steps' && Array.isArray(value) ? undefined : value))
  return [...own.matchAll(/\$\{\s*steps\s*\.\s*([a-z0-9-]+)/g)].some(([, one]) => ids.has(one!))
}
