/**
 * What an agent may do in Git repositories (TOL-5, docs/agents/repositories.md), as one switch: open a pull request, push repairs of it, and answer the
 * people who write there. In the files these are a connection to a Git server, three actions, the reads that look whether they have happened, and a
 * policy. All of it is one change, so one undo takes it away again. Switched off, only the agent has it no more: another one may use the same actions.
 */
import { rightOf, type Command } from '@nexgile/agent-spec/edit'
import { lookAt, type PackageFiles } from '@nexgile/agent-spec/files'
import { filePath, GIT_ACTIONS, GIT_INPUT, GIT_OUTPUT, givesGitList, toolOf, type GitAction, type GitRead, type Json } from '@nexgile/agent-spec/schema'
import { idOf, idsOf } from './new-things'
import { ownerOf } from './owner'

type Fields = Record<string, unknown>
const isFields = (value: unknown): value is Fields => typeof value === 'object' && value !== null && !Array.isArray(value)
type LooksAt = Extract<GitRead, 'pull_requests' | 'branch' | 'comments'>
type FieldName = 'repository' | 'branch' | 'into' | 'commit' | 'title' | 'text' | 'commits' | 'files' | 'added' | 'removed' | 'pull_request' | 'comment'

/** What is made, in the language of the person. `goesOn`: why a repair of what is open already needs no second yes. `answers`: why an answer needs none. */
export interface GitWords {
  connection: string
  object: string
  calls: Record<GitAction | LooksAt, string>
  fields: Record<FieldName, string>
  goesOn: string
  answers: string
}

interface GitCall { id: string; connection: string; git: string }
/** In the order in which an agent uses them. */
const GIVEN = ['open_pull_request', 'push', 'answer_review'] as const satisfies readonly GitAction[]
const IDS: Record<GitAction | LooksAt, string> = {
  open_pull_request: 'open-pull-request', push: 'push-repair', answer_review: 'answer-review', pull_requests: 'open-pull-requests', branch: 'get-branch', comments: 'get-comments',
}
/** So many entries has one answer. */
const LIMIT: Partial<Record<LooksAt, number>> = { pull_requests: 20, comments: 200 }
const OUT: Record<GitAction | LooksAt, readonly string[]> = {
  open_pull_request: ['number', 'address'], push: ['commit'], answer_review: ['address'], pull_requests: ['number', 'title', 'address', 'into', 'commit'], branch: ['is_there', 'commit', 'has_commit'], comments: ['id', 'author', 'text', 'file', 'line'],
}
/** How the Runtime sees that it has happened. */
const CHECK: Record<GitAction, { by: LooksAt; expect: string; times?: string }> = {
  open_pull_request: { by: 'pull_requests', expect: 'len(${output}) > 0', times: 'len(${output})' },
  push: { by: 'branch', expect: '${output.has_commit}' },
  answer_review: { by: 'comments', expect: 'len(${output}) > 0' },
}
const KEY: Record<GitAction, readonly string[]> = {
  open_pull_request: ['${run.caseId}', '${input.repository}', '${input.branch}'],
  push: ['${input.repository}', '${input.branch}', '${input.commit}'],
  answer_review: ['${input.repository}', '${input.pull_request}', '${input.text}'],
}
const MOST: Record<GitAction, Json> = {
  open_pull_request: { count_of: 'actions', max: 20, per: 'day', for: 'area' },
  push: { count_of: 'actions', max: 60, per: 'day', for: 'area' },
  answer_review: { count_of: 'actions', max: 20, per: 'case', for: 'agent' },
}

function gitConnections(files: PackageFiles): string[] {
  const all = (lookAt(files, filePath('connections'))?.value as Fields | null | undefined)?.connections
  return isFields(all) ? Object.entries(all).flatMap(([id, one]) => (isFields(one) && one.kind === 'git' ? [id] : [])) : []
}
const gitCalls = (files: PackageFiles, part: 'actions' | 'reads'): GitCall[] =>
  idsOf(files, part).flatMap((id): GitCall[] => {
    const { connection, call } = (lookAt(files, filePath(part, id))?.value ?? {}) as { connection?: unknown; call?: unknown }
    return typeof connection === 'string' && isFields(call) && typeof call.git === 'string' ? [{ id, connection, git: call.git }] : []
  })
const agentIn = (files: PackageFiles, agent: string) => (lookAt(files, filePath('agents', agent))?.value ?? {}) as { tools?: unknown; mode?: unknown }
const actionOf = (tool: unknown): string | null => {
  if (typeof tool !== 'string') return null
  const { kind, id } = toolOf(tool)
  return kind === 'action' ? id : null
}

export interface GitToolsNow {
  isOn: boolean
  /** The places in the list of its tools for which the switch stands, with their actions. */
  has: { index: number; id: string; git: GitAction }[]
}

/** What an agent may do in repositories now. The file may be half written. */
export function gitToolsOf(files: PackageFiles, agent: string): GitToolsNow {
  const actions = new Map(gitCalls(files, 'actions').map((one) => [one.id, one]))
  const { tools } = agentIn(files, agent)
  const has = (Array.isArray(tools) ? tools : []).flatMap((tool, index) => {
    const git = GIT_ACTIONS.find((one) => one === actions.get(actionOf(tool) ?? '')?.git)
    return git ? [{ index, id: actionOf(tool)!, git }] : []
  })
  // whoever only answers or only pushes has these actions in the list, like any other one
  const isOn = has.some(({ git }) => git === 'open_pull_request')
  return { isOn, has: isOn ? has : [] }
}

function inputOf(git: GitAction | LooksAt, words: GitWords): Json {
  const { needed, possible } = GIT_INPUT[git]
  const isAction = (GIT_ACTIONS as readonly string[]).includes(git)
  // what the Runtime fills in from the workbench, a rule about the approval can use
  const properties = Object.fromEntries(Object.entries({ ...needed, ...possible }).map(([name, type]) => [name, {
    type, title: words.fields[name as FieldName], ...(type === 'integer' && { minimum: 0 }), ...(isAction && name === 'title' && { minLength: 1, maxLength: 200 }), ...(isAction && name === 'text' && { maxLength: git === 'answer_review' ? 10_000 : 20_000 }),
  }]))
  return { type: 'object', properties, required: [...Object.keys(needed), ...(isAction ? Object.entries(possible).flatMap(([name, type]) => (type === 'integer' ? [name] : [])) : git === 'pull_requests' ? ['branch'] : [])] }
}
function outputOf(git: GitAction | LooksAt): Json {
  const one = {
    type: 'object', properties: Object.fromEntries(OUT[git].map((name) => [name, { type: GIT_OUTPUT[git][name]!, ...(name === 'line' && { nullable: true }) }])),
    required: OUT[git].filter((name) => !['author', 'file', 'line', 'title', 'into'].includes(name) && !(git === 'pull_requests' && name === 'commit')),
  } as unknown as Json
  return givesGitList(git) ? { type: 'array', maxItems: LIMIT[git as LooksAt]!, items: one } : one
}

/** Gives it to an agent: with what the package has already, and what is missing is made. Who says yes stays open, unless the project says who is responsible for it. */
export function giveGit(files: PackageFiles, agent: string, words: GitWords, day: string): Command[] {
  const { tools, mode } = agentIn(files, agent)
  const connections = gitConnections(files)
  const [actions, reads] = [gitCalls(files, 'actions'), gitCalls(files, 'reads')]
  const own = new Set((Array.isArray(tools) ? tools : []).map(actionOf))
  // the one with which this agent works already comes before the others
  const known = actions.find(({ id }) => own.has(id))?.connection ?? actions.find(({ git }) => git === 'open_pull_request')?.connection ?? connections[0]
  const connection = known ?? idOf('code', 'connections', new Set(idsOf(files, 'connections')))
  const commands: Command[] = known === undefined ? [{ do: 'addThing', part: 'connections', id: connection, value: { kind: 'git', title: words.connection, access: 'itself' } }] : []
  const owner = ownerOf(files)
  const entry = (git: string) => ({ state: 'draft', source: { kind: 'service', ref: connection, place: git }, ...(owner !== undefined && { owner }), valid: { from: day, until: null } })
  const taken = { actions: new Set(idsOf(files, 'actions')), reads: new Set(idsOf(files, 'reads')) }
  const add = (part: 'actions' | 'reads', git: GitAction | LooksAt, value: Fields): string => {
    const id = idOf(IDS[git], part, taken[part])
    taken[part].add(id)
    commands.push({ do: 'addThing', part, id, value: structuredClone({ title: words.calls[git], ...value, ...entry(git) }) as unknown as Json })
    return id
  }
  /** The business object that all three change. */
  let object: string | undefined
  const objectOf = (): string => {
    const [first] = actions.filter((one) => one.connection === connection)
    const there = first && (lookAt(files, filePath('actions', first.id))?.value as Fields).object
    object ??= typeof there === 'string' ? there : undefined
    if (object !== undefined) return object
    object = idOf('pull-request', 'objects', new Set(idsOf(files, 'objects')))
    commands.push({ do: 'addThing', part: 'objects', id: object, value: { title: words.object, key: ['branch'], fields: { repository: { type: 'string', title: words.fields.repository }, branch: { type: 'string', title: words.fields.branch } }, ...entry('open_pull_request') } as unknown as Json })
    return object
  }
  const readOf = (git: LooksAt): string => {
    const there = reads.find((one) => one.git === git && one.connection === connection)
    if (there) return there.id
    const limit = LIMIT[git]
    const id = add('reads', git, { ...(git !== 'comments' && { object: objectOf() }), connection, call: { git, ...(limit !== undefined && { limit }) }, input: inputOf(git, words), output: outputOf(git) })
    reads.push({ id, connection, git })
    return id
  }
  const names = GIVEN.map((git) => {
    const there = actions.filter((one) => one.git === git && one.connection === connection)
    const old = there.find(({ id }) => own.has(id)) ?? there[0]
    if (old) return old.id
    const { by, ...sees } = CHECK[git]
    const approval = git === 'open_pull_request' ? { when: 'always', ...(owner?.startsWith('role:') && { by: owner }), deadline: '24h' } : { when: 'never', reason: git === 'push' ? words.goesOn : words.answers }
    return add('actions', git, {
      object: objectOf(), connection, call: { git }, input: inputOf(git, words), output: outputOf(git), effect: 'final', undo: null, key: KEY[git], key_sent_as: 'none', check: { read: readOf(by), ...sees }, limit: MOST[git], approval,
    })
  })
  const file = filePath('agents', agent)
  if (mode !== 'act') commands.push({ do: 'setField', file, path: ['mode'], value: 'act' })
  const missing = names.filter((id) => !own.has(id)).map((id) => `action:${id}`)
  if (Array.isArray(tools)) missing.forEach((ref, index) => commands.push({ do: 'setField', file, path: ['tools', tools.length + index], value: ref }))
  else if (missing.length > 0) commands.push({ do: 'setField', file, path: ['tools'], value: missing })
  // What a policy forbids is not changed here: the page says it, and somebody decides about that policy
  for (const id of names) if (rightOf(files, { part: 'agents', id: agent }, id) === 'nobody') commands.push({ do: 'allow', who: { part: 'agents', id: agent }, id })
  return commands
}

/** The agent has them no more. The actions stay in the project, where another agent may use them. */
export const takeGit = (agent: string, { has }: GitToolsNow): Command[] =>
  [...has].reverse().map(({ index }) => ({ do: 'setField', file: filePath('agents', agent), path: ['tools', index] }))
