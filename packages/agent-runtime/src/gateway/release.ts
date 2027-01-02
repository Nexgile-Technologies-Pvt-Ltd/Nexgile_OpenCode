/**
 * What the gateway needs of the package of a release: which agent and which workflow may use what, and for each action its
 * key, its limits, its approval and its check with their expressions read and checked. It is made once for a release and kept,
 * because the content behind a digest never changes.
 */
import { ALL_FACTS } from '@nexgile/agent-connectors/all'
import { actionOf, appOf } from '@nexgile/agent-spec/apps'
import type { CheckedExpression, CheckedTemplate, CheckedValue, RunPersonField } from '@nexgile/agent-spec/expr'
import { checkPlace, type Place, placesOfAction } from '@nexgile/agent-spec/places'
import { isForVisitors, type PublicAgent } from '@nexgile/agent-spec/public-agents'
import {
  addedUpIn, type Action, type AgentLanguages, type AgentPackage, type ConnectionKind, connectionsOfRead, type CountLimit, type DataSchema, type DocumentUse, durationMs, knownPlaceIn, limitsOf, mayFindNothing, type NeededApproval, needsApproval, type ObjectData, promptReadsOf, type Read, type SumLimit,
  isAppCall, personFieldsOf, thingsSearched, personIn, personNeededBy, type ToolKind, toolOf, useOf, walkSteps,
} from '@nexgile/agent-spec/schema'
import type { ClassDesk } from '../classes/index.ts'
import { baseAccount, createStandIn, groupAccount, KNOWLEDGE } from '../connectors/knowledge/index.ts'
import { createOwnDocuments, OWN_DOCUMENTS, ownDocumentsFor, type OwnIndex } from '../connectors/own-documents/index.ts'
import { createOwnTables, OWN_TABLES } from '../connectors/own-tables/index.ts'
import type { ReadsGivenTables } from '../own-tables/index.ts'
import { weightOf } from '../kept-releases/index.ts'
import { basesIn, groupsIn } from '../knowledge-bases/users.ts'
import type { Counts, JsonObject, SeenThrough, ToolConnector, ToolRef } from '../contracts/index.ts'
import { CALL_PACKAGE } from '../schedules/call.ts'
import { type AroundRecord, type RecordSource, sourceAt, sourcesOf } from '../document-records/index.ts'
import { type Asks, asksOf } from './asked.ts'
import { type Kind, whyNotToday } from './later-days.ts'
import { limitNames } from './limit-names.ts'
import type { NamedEntry } from './parts.ts'

interface Tool {
  title: string
  /** The business object that it is about. */
  object: string | null
  input: ObjectData
  connection: { name: string; kind: ConnectionKind; access: 'person' | 'itself'; /** Of a ready connection: which system of the catalogue. */ app?: string; /** Of the web: the sites that the package allows. */ sites?: string[] }
  /** What the connector gets as `operation`. */
  operation: JsonObject
  /** What it says of the person for whom the run works. Null: nothing, and then nobody looks who that is. */
  person: OfPerson | null
  /** Itself and what it rests on: each of them has to be approved and valid. */
  entries: Entry[]
}

export interface OfPerson {
  /** The fields of the input that are the person. The gateway writes them in, and nobody else. */
  fields: ReturnType<typeof personFieldsOf>
  /** What its call tells the system, or the read with which an action is looked at. */
  named: RunPersonField[]
  /** Without one of these, it is not done. */
  needed: RunPersonField[]
}

/** An entry of the business map with what the package says about it. */
export interface Entry extends NamedEntry {
  isApproved: boolean
  valid: { from: string; until: string | null }
}

export interface PreparedRead extends Tool {
  kind: 'read'
  id: string
  /** With `null` for a read of rows: that there is no such row is an answer, and a workflow asks for it with `is_missing`. */
  output: DataSchema
  /** What the documents that it finds are for. Null: it reads none. */
  use: DocumentUse | null
  /** A part of the list is no answer: when there is more, the read is refused. */
  needsAll: boolean
  /** It reads what the package itself holds: no connection of the area is asked, and nobody needs an access. */
  own: ToolConnector | null
  /** The model writes the question, over the names of these tables (DAT-5). Null: the package has written what is asked. */
  asks: Asks | null
  /** The other sources of a question over several (#2459). Whatever the gateway asks about the connection of a tool, it asks about each of these too. */
  others: Array<Tool['connection'] & Pick<PreparedRead, 'own'>>
  /** For a search: where the records lie that its documents may name (#2475). Each of their sources is asked beside the search, and a search goes on without it. */
  records: Array<RecordSource & { entries: Entry[] }>
  /** The sources of `records`, as the gateway asks about any connection. */
  beside: PreparedRead['others']
  /** For the try of a draft: the documents of the package that stand in for a knowledge base of the area. Null: the package names none. */
  inTries: ToolConnector | null
}

export interface PreparedLimit {
  limit: SumLimit | CountLimit
  /** The amount of one action; null for a limit that counts actions. */
  amount: CheckedExpression | null
  /** Names the counter within the area, without whose it is. The same in each release that words the limit the same way. */
  name: string
}

/** What goes out without a yes is added up, and a person is asked when it is too much together (`approval.in_parts`). */
export interface PreparedParts {
  amount: CheckedExpression
  same: CheckedTemplate[]
  currency: string | null
  over: string
  withinMs: number
  /** Of the sum: actions with the same one are added up with each other. */
  name: string
}

/** A person is asked when it goes somewhere else than before (`approval.as_before`). */
export interface PreparedPlace {
  to: CheckedTemplate[]
  for: CheckedTemplate[]
  withinMs: number
  asksFirst: boolean
  /** Of the list of places: actions with the same one know the places of each other. */
  name: string
}

export interface PreparedAction extends Tool {
  kind: 'action'
  id: string
  action: Action
  output: ObjectData | null
  key: CheckedTemplate[]
  /** Whether the system gets the key, and so does the same work once. */
  takesKey: boolean
  limits: PreparedLimit[]
  /** Null: the package needs none. */
  approval: { asks: NeededApproval; when: CheckedExpression | 'always'; parts: PreparedParts | null; place: PreparedPlace | null; /** Who must not decide (`approval.never_by`). */ never: CheckedTemplate[]; words: ReadonlyMap<string, CheckedTemplate> } | null
  check: { read: PreparedRead; with: CheckedValue | null; expect: CheckedExpression; times: CheckedExpression | null; lateMs: number | null; /** What has to stand there as it was sent, by the field of the input. */ same: ReadonlyMap<string, CheckedExpression>; /** Fields that the system may keep otherwise. */ mayDiffer: ReadonlySet<string> }
}

export type PreparedTool = PreparedRead | PreparedAction

/** Who may use which tools: an agent by its file, a workflow by its steps. */
export interface Holder {
  tools: ReadonlySet<string>
  /** Those of its tools that it does not call itself: they give the prompts in its instructions. */
  prompts?: ReadonlySet<string>
  mayAct: boolean
  /** The rules that it decides with. */
  rules: Entry[]
  /** Those in which it writes to people. Undefined: in every one. For a workflow, those of all agents of the package. */
  languages?: AgentLanguages
  /** What its file says to it: "Always answer in German" can stand there. For a workflow, that of all agents of the package. */
  instructions?: string
}

/** The package says something that nobody can use. Its check (PKG-4) finds this before it is signed. */
export class BrokenPackage extends Error {
  override readonly name = 'BrokenPackage'
}

const own = <T>(all: Readonly<Record<string, T>>, id: string): T | null => (Object.hasOwn(all, id) ? all[id]! : null)
const nameOf = (kind: ToolKind, id: string): string => `${kind}:${id}`

export class PreparedRelease {
  /** Of its files. */
  readonly bytes: number
  readonly name: string
  readonly title: string
  private readonly tools = new Map<string, PreparedTool>()
  private readonly holders = new Map<string, Holder>()
  /** What answers for the package itself, by the kind of the connection. */
  private readonly itself: ReadonlyMap<ConnectionKind, ToolConnector>
  /** The connections that lead to the package itself. */
  readonly ownConnections: readonly string[]
  /** The connections that lead to a knowledge base of the area, with what stands in the place of an account. The base says who may search in it. */
  readonly baseConnections: ReadonlyMap<string, string>
  /** The connection that a schedule calls by itself. Whoever may make such a schedule has given it, and no page of the access has a line for it. */
  readonly callConnections: readonly string[]
  private readonly standIns = new Map<string, ToolConnector | null>()

  /** `searched`: the index over its documents. Without it, their words are compared. `given`: the tables in the files that people add to a case. */
  constructor(private readonly pkg: AgentPackage, searched: OwnIndex | null = null, given: ReadsGivenTables | null = null, classes: Pick<ClassDesk, 'forWork' | 'tookClasses'> | null = null) {
    this.bytes = weightOf(pkg)
    this.name = pkg.manifest.name
    this.title = pkg.manifest.title
    this.itself = new Map<ConnectionKind, ToolConnector>([[OWN_DOCUMENTS, classes ? ownDocumentsFor(pkg, classes, { searched }) : createOwnDocuments(pkg, { searched })], [OWN_TABLES, createOwnTables(pkg, { given })]])
    this.ownConnections = Object.entries(pkg.connections?.connections ?? {}).flatMap(([name, { kind }]) => (this.itself.has(kind) ? [name] : []))
    this.callConnections = this.name === CALL_PACKAGE ? Object.keys(pkg.connections?.connections ?? {}) : []
    this.baseConnections = new Map([...[...basesIn(pkg)].map(([name, base]) => [name, baseAccount(base)] as const), ...[...groupsIn(pkg)].map(([name, group]) => [name, groupAccount(group)] as const)])
  }

  /** Why this entry cannot be used today. Null: it can, by its own days or by those that the release of new runs gives it. */
  whyNotToday({ entry, valid }: Entry, day: string, active: () => Promise<AgentPackage | null>): Promise<string | null> {
    return whyNotToday(this.pkg, entry, valid, day, active)
  }

  /** Whether one of its files says this text, in small letters: what the company has written there itself, such as where copies go. */
  says(text: string): boolean {
    const { agents, workflows, actions, skills } = this.pkg
    return [agents, workflows, actions, skills].some((files) => Object.values(files).some((file) => JSON.stringify(file).toLowerCase().includes(text)))
  }

  /** What people call it. Null: it is not in this release. */
  titleOf(kind: 'workflow' | 'agent', id: string): string | null {
    const all: Readonly<Record<string, { title: string }>> = kind === 'agent' ? this.pkg.agents : this.pkg.workflows
    return Object.hasOwn(all, id) ? all[id]!.title : null
  }

  agent(id: string): Holder | null {
    const agent = own(this.pkg.agents, id)
    return agent && this.holder(`agent/${id}`, () => {
      const refs = [...agent.tools, ...(agent.knows ?? [])].map(toolOf)
      const prompts = promptReadsOf(agent).filter((ref) => !agent.tools.includes(ref))
      return { tools: new Set([...agent.tools, ...prompts]), prompts: new Set(prompts), mayAct: agent.mode === 'act', rules: this.rules(refs.filter(({ kind }) => kind === 'rule').map(({ id: rule }) => rule)), ...(agent.languages && { languages: agent.languages }), instructions: agent.instructions }
    })
  }

  /** What the company has told this agent: what it is, its instructions and its know-how. Null: every agent of the package, for a step that sends what one of them wrote. */
  told(id: string | null): string[] {
    const agents = id === null ? Object.values(this.pkg.agents) : [own(this.pkg.agents, id)].filter((one) => one !== null)
    const skills = new Set(agents.flatMap((one) => one.skills ?? []))
    return [...agents.flatMap(({ role, instructions }) => [role, instructions]), ...[...skills].flatMap((name) => own(this.pkg.skills, name)?.body ?? [])]
  }

  /** What the package says of an agent for people without an account (#2177). Null: it is for others, or there is no such agent. */
  forVisitors(id: string): PublicAgent | null {
    const agent = own(this.pkg.agents, id)
    return agent && isForVisitors(agent) ? agent.chat.public : null
  }

  /** What an agent may let this helper of its team do. Null: there is no such agent, or this is no helper of it. */
  caller(id: string, helper: string): Holder | null {
    const team = own(this.pkg.agents, id)?.team
    if (!team?.helpers.some(({ agent }) => agent === helper)) return null
    return this.holder(`caller/${id}`, () => {
      const itself = this.agent(id)!
      return { ...itself, tools: new Set([...itself.tools, ...(team.tools ?? [])]) }
    })
  }

  workflow(id: string): (Holder & { timeZone: string }) | null {
    const workflow = own(this.pkg.workflows, id)
    if (!workflow) return null
    const holder = this.holder(`workflow/${id}`, () => {
      const tools = new Set<string>()
      const rules: string[] = []
      walkSteps(workflow, (step) => {
        if (step.kind === 'read') tools.add(nameOf('read', step.read))
        if (step.kind === 'action') tools.add(nameOf('action', step.action))
        if (step.kind === 'rule') rules.push(step.rule)
      })
      const written = Object.values(this.pkg.agents).flatMap(({ languages }) => (languages ? [languages] : []))
      // what a step sends one of its agents has written, and nobody says here which one
      const languages = written.length > 0 && { languages: { only: [...new Set(written.flatMap(({ only }) => only))], others: written[0]!.others ?? written[0]!.only[0]! } }
      return { tools, mayAct: true, rules: this.rules(rules), ...languages, instructions: Object.values(this.pkg.agents).map(({ instructions }) => instructions).join('\n') }
    })
    return { ...holder, timeZone: workflow.time_zone }
  }

  /** The actions that this workflow does by itself, each as `id title`. Empty: there is no such workflow. */
  acts(id: string): string[] {
    const workflow = own(this.pkg.workflows, id)
    const ids = new Set<string>()
    if (workflow) walkSteps(workflow, (step) => void (step.kind === 'action' && ids.add(step.action)))
    return [...ids].map((action) => `${action} ${own(this.pkg.actions, action)?.title ?? ''}`)
  }

  /** The actions that go over this connection. */
  actionsOf(connection: string): string[] {
    return Object.entries(this.pkg.actions).flatMap(([id, action]) => (action.connection === connection ? [id] : []))
  }

  /** Whether an action takes files away over this connection, or puts others in their place. */
  takesFilesOf(connection: string): boolean {
    return Object.values(this.pkg.actions).some(({ connection: own, call }) => own === connection && ('remove_file' in call || ('put' in call && call.when_there === 'replace')))
  }

  /** The actions that name this one as what takes them back. */
  takenBackWith(id: string): string[] {
    return Object.entries(this.pkg.actions).flatMap(([other, { undo }]) => (undo === id ? [other] : []))
  }

  /** Null: the package has no such tool. */
  tool(ref: ToolRef): PreparedTool | null {
    const name = nameOf(ref.kind, ref.id)
    const known = this.tools.get(name)
    if (known) return known
    const made = ref.kind === 'read' ? this.makeRead(ref.id) : this.makeAction(ref.id)
    if (made) this.tools.set(name, made)
    return made
  }

  /**
   * What of the answer of a read an action rests on: the fields that `depends_on` names, or all fields of the object that it changes. A read
   * that does not name its object may still hold it. A read of documents holds none: what rests on it rests on its pages.
   */
  countsIn(action: PreparedAction, read: ToolRef): Counts[] {
    const tool = this.tool(read)
    if (tool?.kind !== 'read' || tool.use !== null) return []
    const wanted = new Map<string, string[] | null>()
    if (!action.action.depends_on) wanted.set(action.action.object, null)
    for (const name of action.action.depends_on ?? []) {
      const [object, field] = name.includes('.') ? (name.split('.') as [string, string]) : [action.action.object, name]
      wanted.set(object, [...(wanted.get(object) ?? []), field])
    }
    return [...wanted].flatMap(([object, fields]) => {
      const file = own(this.pkg.objects, object)
      if (!file || (tool.object !== null && tool.object !== object)) return []
      const { key } = file
      return [{
        object, key, fields, isKeyPersonal: key.some((name) => file.fields[name]?.personal === true), missing: (fields ?? []).filter((field) => !hasField(tool.output, field)),
        except: Object.entries(file.fields).flatMap(([name, field]) => (field.ignore_changes ? [name] : [])), isAboutIt: tool.object === object,
      }]
    })
  }

  /** The fields that tell one record of this read from the others, as far as the package says it. */
  keyOf(read: SeenThrough): readonly string[] {
    const tool = read.kind === 'code' ? null : this.tool(read)
    return tool?.kind === 'read' && tool.object !== null ? (own(this.pkg.objects, tool.object)?.key ?? []) : []
  }

  /** What a read is called, and what it reads: `find-customers customer`. */
  nameOf(read: SeenThrough): string {
    const tool = read.kind === 'code' ? null : this.tool(read)
    return [read.id, ...(tool?.kind === 'read' && tool.object !== null ? [tool.object] : [])].join(' ')
  }

  private holder(key: string, make: () => Holder): Holder {
    let holder = this.holders.get(key)
    if (!holder) this.holders.set(key, (holder = make()))
    return holder
  }

  private rules(ids: readonly string[]): Entry[] {
    return [...new Set(ids)].map((id) => this.entry('rule', id, own(this.pkg.rules, id)))
  }

  private entry(kind: Kind, id: string, file: Pick<Action, 'state' | 'valid' | 'approved'> | null): Entry {
    if (!file) throw new BrokenPackage(`There is no ${kind} "${id}" in the package.`)
    return { entry: `${kind}/${id}`, digest: file.approved?.digest ?? null, isApproved: file.state === 'approved', valid: file.valid }
  }

  private connection(name: string): Tool['connection'] {
    const connection = own(this.pkg.connections?.connections ?? {}, name)
    if (!connection) throw new BrokenPackage(`There is no connection "${name}" in the package.`)
    return { name, kind: connection.kind, access: connection.access, ...(connection.app !== undefined && { app: connection.app }), ...(connection.sites && { sites: connection.sites }) }
  }

  /** Where the records of a thing lie that documents can name (`../document-records`), with the entries of the map that say it. Null: there is no such thing, or no document can name it. `at`: in another part of it, or in a list whose rows name it. */
  thingToName(thing: string, at?: AroundRecord): { source: RecordSource; entries: Entry[]; connection: Tool['connection'] } | null {
    const source = sourceAt(thing, this.pkg, at)
    const entries = (from: RecordSource): Entry[] => [...this.entriesOfSource(from), ...(at !== undefined && 'link' in at ? [this.entry('link', at.link, own(this.pkg.links, at.link))] : [])]
    return source && { source, entries: entries(source), connection: this.connection(source.connection) }
  }

  private entriesOfSource({ thing, object }: RecordSource): Entry[] {
    return [this.entry('thing', thing, own(this.pkg.things, thing)), this.entry('object', object, own(this.pkg.objects, object))]
  }

  /** Whether a try of a draft reads documents of the package in place of this knowledge base. */
  hasStandIn(name: string): boolean {
    return this.standIn(name) !== null
  }

  private standIn(name: string): ToolConnector | null {
    const known = this.standIns.get(name)
    if (known !== undefined) return known
    const connection = own(this.pkg.connections?.connections ?? {}, name)
    const { owner } = this.pkg.manifest
    const made = connection?.kind === KNOWLEDGE && connection.test_documents !== undefined
      ? createStandIn({ base: connection.base ?? connection.bases?.[0] ?? connection.label!, isOneOfMany: connection.base === undefined, documents: connection.test_documents.flatMap((id) => own(this.pkg.documents, id) ?? []), owner: owner.startsWith('role:') ? owner.slice(5) : 'administrator' })
      : null
    this.standIns.set(name, made)
    return made
  }

  private makeRead(id: string): PreparedRead | null {
    const read = own(this.pkg.reads, id)
    if (!read) return null
    const connection = this.connection(read.connection)
    const others = connectionsOfRead(read).slice(1).map((name) => { const other = this.connection(name); return { ...other, own: this.itself.get(other.kind) ?? null } })
    const isSearch = 'search' in read.call
    return {
      kind: 'read',
      id,
      others: isSearch ? [] : others,
      beside: isSearch ? others : [],
      records: sourcesOf(thingsSearched(read, this.pkg), this.pkg).map((one) => ({ ...one, entries: this.entriesOfSource(one) })),
      title: read.title,
      object: read.object ?? null,
      input: read.input,
      output: mayFindNothing(read) ? { ...read.output, nullable: true } : read.output,
      use: useOf(read),
      needsAll: read.needs_all === true,
      connection,
      own: this.itself.get(connection.kind) ?? null,
      inTries: this.standIn(read.connection),
      asks: asksOf(read, this.pkg, (kind, name) => this.entry(kind, name, this.pkg[({ object: 'objects', link: 'links', number: 'numbers', thing: 'things', match: 'matches', word: 'words' } as const)[kind]][name] ?? null)),
      operation: operationFor(connection, read.call as Read['call'] & JsonObject),
      person: ofPersonIn(read),
      entries: [this.entry('read', id, read), ...(read.object === undefined ? [] : [this.entry('object', read.object, own(this.pkg.objects, read.object))])],
    }
  }

  private makeAction(id: string): PreparedAction | null {
    const action = own(this.pkg.actions, id)
    if (!action) return null
    const look = this.makeRead(action.check.read)
    if (!look) throw new BrokenPackage(`The check of the action "${id}" names the read "${action.check.read}", which is not there.`)

    const places = new Map(placesOfAction(action, this.pkg).map((place) => [place.path.join('.'), place]))
    const at = <F extends keyof Forms>(path: string, form: F): Forms[F] => read(id, path, places.get(path), form)
    const isList = Array.isArray(action.limit)
    const names = limitNames(this.name, id, limitsOf(action))
    const limits = limitsOf(action).map((limit, index): PreparedLimit => ({ limit, name: names[index]!, amount: 'sum_of' in limit ? at(isList ? `limit.${index}.sum_of` : 'limit.sum_of', 'expression') : null }))
    const added = addedUpIn(action.approval)
    const before = knownPlaceIn(action.approval)
    const late = action.check.late ?? factsOfCall(action.call, this.connection(action.connection))?.late
    return {
      kind: 'action',
      id,
      title: action.title,
      object: action.object,
      action,
      input: action.input,
      output: action.output ?? null,
      connection: this.connection(action.connection),
      // where the key goes is a part of how the system is called, and the connector puts it there
      operation: { ...operationFor(this.connection(action.connection), action.call as JsonObject), key_sent_as: action.key_sent_as },
      person: ofPersonIn(action, look),
      entries: [this.entry('action', id, action), this.entry('object', action.object, own(this.pkg.objects, action.object)), this.entry('read', look.id, own(this.pkg.reads, look.id))],
      key: action.key.map((_, index) => at(`key.${index}`, 'template')),
      takesKey: takesKey(action, this.connection(action.connection)),
      limits,
      approval: needsApproval(action.approval)
        ? {
            asks: action.approval, when: action.approval.when === 'always' ? 'always' : at('approval.when', 'expression'),
            parts: added && {
              amount: at('approval.in_parts.sum_of', 'expression'), same: added.same.map((_, index) => at(`approval.in_parts.same.${index}`, 'template')),
              currency: added.currency ?? null, over: added.over, withinMs: durationMs(added.within)!, name: `${this.name}/${added.name === undefined ? `action:${id}` : `name:${added.name}`}`,
            },
            place: before && {
              to: before.to.map((_, index) => at(`approval.as_before.to.${index}`, 'template')), for: before.for.map((_, index) => at(`approval.as_before.for.${index}`, 'template')),
              withinMs: durationMs(before.within)!, asksFirst: before.first !== 'fine', name: `${this.name}/${before.name === undefined ? `action:${id}` : `name:${before.name}`}`,
            },
            never: (action.approval.never_by ?? []).map((_, index) => at(`approval.never_by.${index}`, 'template')),
            words: new Map([...places.keys()].flatMap((path) => (/^approval\.(?:mail|outside)\./.test(path) ? [[path.slice('approval.'.length), at(path, 'template')] as const] : []))),
          }
        : null,
      check: { read: look, with: action.check.with ? at('check.with', 'value') : null, expect: at('check.expect', 'expression'), times: action.check.times === undefined ? null : at('check.times', 'expression'), lateMs: late === undefined ? null : durationMs(late), same: new Map(Object.keys(action.check.same ?? {}).map((name) => [name, at(`check.same.${name}`, 'expression')])), mayDiffer: new Set(Object.keys(action.check.may_differ ?? {})) },
    }
  }
}

/** A ready connection has to hear which system the package means: two systems can have an action of the same name. The web hears which sites it allows. */
export const operationFor = ({ app, sites }: Pick<Tool['connection'], 'app' | 'sites'>, call: JsonObject): JsonObject => (app === undefined && sites === undefined ? call : { ...call, ...(app !== undefined && { app }), ...(sites && { sites }) })

/** `look`: the read with which an action is looked at. It names the person as well, and what it cannot show nobody would know. */
function ofPersonIn(tool: Read | Action, look?: Pick<PreparedRead, 'person'>): OfPerson | null {
  const [fields, itself] = 'key' in tool ? [personFieldsOf(tool.input), personNeededBy(tool)] : [[], personIn(tool.call)]
  const ofLook = look?.person?.named ?? []
  // an approval, a check or the words of an email can speak of the person too, and do without them
  if (fields.length + ofLook.length === 0 && !/\brun\.person\b/.test(JSON.stringify(tool))) return null
  return { fields, named: [...new Set([...personIn(tool.call), ...ofLook])], needed: [...new Set([...itself, ...ofLook])] }
}

/**
 * The system can tell a repeat by our key. A function of a worker always gets it, and one attempt is one call of it. Of a ready connection the catalogue knows it.
 * A commit has a name of its own, so a Git server has it once, and the connector looks for a pull request of it before it opens one. An answer has nothing like that.
 */
function takesKey({ call, key_sent_as }: Action, connection: Tool['connection']): boolean {
  if (connection.kind === 'worker') return true
  if (connection.kind === 'git') return (call as { git?: string }).git !== 'answer_review'
  return connection.kind === 'app' ? factsOfCall(call, connection)?.takesKey === true : key_sent_as !== 'none'
}
/** What the catalogue knows of the action behind a call. Nothing for any other kind of connection. */
const factsOfCall = (call: Action['call'], { kind, app }: Tool['connection']) => (kind === 'app' && isAppCall(call) ? actionOf(appOf(ALL_FACTS, app), call) : undefined)

/** Whether an answer of this shape can have a field with this name, however deep. */
function hasField(shape: DataSchema, name: string): boolean {
  if (shape.type === 'array') return shape.items !== undefined && hasField(shape.items as DataSchema, name)
  if (shape.type !== 'object') return false
  const properties = shape.properties ?? {}
  return Object.hasOwn(properties, name) || Object.values(properties).some((field) => hasField(field as DataSchema, name))
}

interface Forms {
  expression: CheckedExpression
  template: CheckedTemplate
  value: CheckedValue
}

function read<F extends keyof Forms>(action: string, path: string, place: Place | undefined, form: F): Forms[F] {
  const result = place && checkPlace(place)
  if (result?.checked?.form === form) return result.checked.checked as Forms[F]
  throw new BrokenPackage(`"${path}" of the action "${action}" cannot be used: ${result?.errors[0]?.message ?? 'it is not there'}`)
}
