/**
 * Ready code for one workflow or one agent (TLK-3, docs/agents/ready-code.md): a whole program in each language, and the same as requests with cURL. It has the
 * real address and names, and values that fit the fields. It is made where it is shown, from what the Runtime says about the active release
 * (`ready_code.get`), so it is as new as that. A key never stands in it, only the variable that holds one. `bun run test:clients ready` runs every one of
 * them against a real Runtime.
 */
import { fileFieldsIn } from './fields.ts'
import type { ProgramLibrary } from '../program-libraries/index.ts'
import { jsonSchemaOf } from '../schema/json-schema.ts'
import type { ObjectData } from '../schema/index.ts'
import { type Call, CHOICES_HEADER, choicesText, type CodeWay } from './call.ts'
import { csharpCode } from './csharp.ts'
import { curlCode, type Shell } from './curl.ts'
import { madeUpFile } from './files.ts'
import { javaClass, javaCode } from './java.ts'
import { pythonCode } from './python.ts'
import { typescriptCode } from './typescript.ts'
import { CODE_VARIABLES, type CodeLanguage } from './names.ts'
import { type ExampleFile, holdsFile, treeOf } from './values.ts'

export { CHOICES_HEADER, choicesText, CODE_WAYS, type CodeWay } from './call.ts'
export { type Chosen, chosenIn, kitLine, projectLine, queryOf, runLine, setLine, SHELLS } from './chosen.ts'
export { type Shell } from './curl.ts'
export { bytesOf, madeUpFile } from './files.ts'
export { CODE_LANGUAGES, CODE_VARIABLES, type CodeLanguage, MCP_KITS } from './names.ts'
export { type ExampleFile, holdsFile, jsonOf, type Json, sampleText, treeOf, type Tree, withoutFiles } from './values.ts'

/** What a key for one example may do with it: the words of `may` when a key is made. */
export type CodeRight = 'start' | 'files' | 'ask' | 'answer' | 'talk' | 'tool'

/** What `ready_code.get` says, as far as an example needs it. */
export interface CodeFacts {
  kind: 'workflow' | 'agent'
  area: string
  package: string
  name: string
  title: string
  description: string | null
  version: string
  address: string
  input: ObjectData | null
  output: ObjectData | null
  isNameTwice: boolean
  starts: { api: readonly string[]; manual: readonly string[] }
  needsPerson: boolean
  question: { title: string; to: string; form: ObjectData } | null
  a2a: { isPartOn: boolean; isOpen: boolean; address: string | null; card: string | null }
  tool: string
  webhookHosts: readonly string[] | null
  hasFiles: boolean
  hasChat: boolean
  /** What its package gives people to begin with. */
  examples: readonly string[]
  /** Where the area has several connections under one name: the choice that an example names. Missing: a Runtime from before it. */
  connections?: Readonly<Record<string, string>>
}

/** What a person has chosen on the page. */
export interface CodeWish {
  way: CodeWay
  language: CodeLanguage
  /** For cURL. */
  shell?: Shell
  /** The input as it was typed. */
  values?: Readonly<Record<string, unknown>>
  /** What is said to an agent, and what goes into the same conversation after it. */
  text?: string
  reply?: string
  /** The fields of the answer to a question. */
  answer?: Readonly<Record<string, unknown>>
  /** Where the Runtime calls back. */
  hook?: string
  /** The connections that somebody has chosen. */
  connections?: Readonly<Record<string, string>>
}

/**
 * Why there is no example, so that nobody copies one that cannot work. `no_start_for_programs`: only people start it. `needs_person`: it works for a person,
 * so an access key alone does not start it. `asks_nothing`: no question is in it. `takes_no_file`. `files_off`, `a2a_off`: the part is off in the area.
 * `not_open`: an administrator opens it for programs first. `no_host`: no address may be called back. `no_chat`: nobody talks with this agent.
 * `file_in_list`: a file for one entry of a list of groups cannot come over A2A.
 */
export const CODE_CANNOT = ['no_start_for_programs', 'needs_person', 'asks_nothing', 'takes_no_file', 'files_off', 'a2a_off', 'not_open', 'no_host', 'no_chat', 'file_in_list'] as const
export type CodeCannot = (typeof CODE_CANNOT)[number]

export type Code =
  | { kind: 'cannot'; why: CodeCannot }
  | {
      kind: 'code'
      text: string
      /** How the file is named into which it goes. Null: it goes into a shell as it is. */
      file: string | null
      needs: CodeRight[]
      /** It reads files that nobody can make up: these names. */
      ownFiles: string[]
      /** It listens, so a web server passes the calls on, and the secret of the host is a second variable. */
      listens: boolean
      /** What has to be there beside the language. */
      uses: { library: boolean; mcp: boolean }
    }

/** The rights that a key needs for this, no more. */
export function rightsFor(facts: CodeFacts, way: CodeWay): CodeRight[] {
  if (facts.kind === 'agent') return [way === 'mcp' ? 'tool' : 'talk']
  const files: CodeRight[] = way === 'file' || (facts.input !== null && treeOf(facts.input).files.length > 0) ? ['files'] : []
  switch (way) {
    case 'answer': return ['answer']
    // what works for a person comes in the name of the one who has made the key
    case 'a2a': return [asksForItself(facts) ? 'ask' : 'answer']
    case 'mcp': return files.length > 0 ? ['tool', 'start', 'files'] : ['tool']
    default: return ['start', ...files]
  }
}
const asksForItself = ({ starts, needsPerson }: CodeFacts): boolean => starts.api.length > 0 && !needsPerson

function whyNot(facts: CodeFacts, way: CodeWay): CodeCannot | null {
  const overA2a = facts.kind === 'agent' ? way !== 'mcp' : way === 'answer' || way === 'a2a'
  if (facts.kind === 'agent') {
    if (!facts.hasChat) return 'no_chat'
  } else {
    if (!overA2a) {
      if (facts.starts.api.length === 0) return 'no_start_for_programs'
      if (facts.needsPerson) return 'needs_person'
    }
    if (way === 'answer' && !facts.question) return 'asks_nothing'
    if (way === 'file' && !holdsFile(facts.input!)) return 'takes_no_file'
  }
  const { files } = facts.input ? treeOf(facts.input, { withFile: way === 'file' }) : { files: [] }
  if ((way === 'file' || files.length > 0) && !facts.hasFiles) return 'files_off'
  if (overA2a) {
    if (files.some(({ field }) => field === null)) return 'file_in_list'
    if (!facts.a2a.isPartOn) return 'a2a_off'
    if (!facts.a2a.isOpen || facts.a2a.address === null) return 'not_open'
  }
  return way === 'told' && facts.webhookHosts?.length === 0 ? 'no_host' : null
}

/** What is said to an agent when nobody has said anything yet. */
const SAID = 'Hello! What can you do for me?'
const REPLIED = 'Please tell me more about the first one.'
/** Where a program could listen, at the first host that is allowed. */
export const hookFor = ({ webhookHosts, name }: Pick<CodeFacts, 'webhookHosts' | 'name'>): string => `https://${webhookHosts?.[0] ?? 'your-program.example.com'}/nexgile/${name}`

/** What the example says to an agent: what somebody has typed, or what the package gives people to begin with. */
export const saidTo = ({ examples }: Pick<CodeFacts, 'examples'>, { text, reply }: Pick<CodeWish, 'text' | 'reply'>): { text: string; reply: string } => ({ text: text?.trim() || examples[0] || SAID, reply: reply?.trim() || REPLIED })

function callFor(facts: CodeFacts, wish: CodeWish): Call {
  const { way, values, answer, hook } = wish
  const place = {
    address: facts.address, area: facts.area, package: facts.package, name: facts.name, way, offer: facts.a2a.address ?? '', tool: facts.tool,
    // the end of a line would end the remark in which it stands
    hook: (hook?.trim() || hookFor(facts)).replace(/[\0-\x20\u0085\u2028\u2029]/g, ''),
    connections: Object.entries({ ...facts.connections, ...wish.connections }),
  }
  if (facts.kind === 'agent') {
    return { ...place, kind: 'agent', ...saidTo(facts, wish), file: { field: null, ...madeUpFile(undefined, 1) } }
  }
  const { tree, files } = treeOf(facts.input!, { ...(values && { values }), withFile: way === 'file' })
  const overA2a = way === 'answer' || way === 'a2a'
  const taken = new Set(files.map(({ field }) => field))
  return {
    ...place, kind: 'workflow', files, answer: treeOf(facts.question?.form ?? { type: 'object', properties: {} }, { ...(answer && { values: answer }) }).tree,
    input: overA2a ? withoutFiles(tree) : tree, optionalFiles: overA2a ? fileFieldsIn(facts.input!).filter((field) => !taken.has(field)) : [],
    packageName: facts.isNameTwice ? facts.package : null, trigger: facts.starts.api.length > 1 ? facts.starts.api[0]! : null,
  }
}
/** Over A2A the bytes of a file come beside the data. */
function withoutFiles({ fields }: Extract<ReturnType<typeof treeOf>['tree'], { is: 'object' }>): ReturnType<typeof treeOf>['tree'] {
  const holds = (value: (typeof fields)[number]['value']): boolean => value.is === 'file' || (value.is === 'list' && value.items.some(holds))
  return {
    is: 'object',
    fields: fields.filter(({ value }) => !holds(value)).map((one) => (one.value.is === 'object' ? { ...one, value: withoutFiles(one.value) } : one)),
  }
}

const WRITES: Readonly<Record<ProgramLibrary, (call: Call) => string>> = { python: pythonCode, typescript: typescriptCode, java: javaCode, csharp: csharpCode }

export function readyCode(facts: CodeFacts, wish: CodeWish): Code {
  const { way, language, shell = 'sh' } = wish
  const why = whyNot(facts, way)
  if (why !== null) return { kind: 'cannot', why }
  const call = callFor(facts, wish)
  const files: readonly ExampleFile[] = call.kind === 'workflow' ? call.files : way === 'file' ? [call.file] : []
  const isMcp = way === 'mcp' && language !== 'curl'
  const names = { python: `use_${facts.name.replaceAll('-', '_')}.py`, typescript: `use-${facts.name}.mjs`, java: `${javaClass(call)}.java`, csharp: 'Program.cs' }
  return {
    kind: 'code', text: language === 'curl' ? curlCode(call, shell) : WRITES[language](call), file: language === 'curl' ? null : names[language], needs: rightsFor(facts, way),
    ownFiles: files.filter(({ bytes }) => bytes === null).map(({ name }) => name), listens: way === 'told' && language !== 'curl',
    uses: { library: language !== 'curl' && (!isMcp || files.length > 0), mcp: isMcp },
  }
}

/** What a program of another platform needs, as JSON: where it is, how one signs in, and which fields go in and come out. */
export function settingsOf(facts: CodeFacts): Record<string, unknown> {
  const { kind, area, package: name, name: id, title, description, version, a2a, tool, address } = facts
  const base = `${address}/api/v1/areas/${area}`
  const chosen = Object.entries(facts.connections ?? {})
  const talks: ObjectData = { type: 'object', properties: { message: { type: 'string', description: 'What is said to the agent.' } }, required: ['message'] }
  return {
    name: title, ...(description !== null && { description }), id, kind, area, package: name, version,
    signIn: { header: 'Authorization', value: `Bearer \${${CODE_VARIABLES.key}}` },
    ...(chosen.length > 0 && { connections: { header: CHOICES_HEADER, value: choicesText({ connections: chosen }) } }),
    ...(a2a.isOpen && a2a.address !== null && { card: a2a.card, a2a: { address: a2a.address, version: '1.0' } }),
    ...((kind === 'agent' ? facts.hasChat : asksForItself(facts)) && { mcp: { address: tool, transport: 'streamable-http', tool: id } }),
    ...(kind === 'workflow' && asksForItself(facts) && { rest: { start: `POST ${base}/workflows/${id}/runs`, result: `GET ${base}/runs/{run}`, events: `GET ${base}/runs/{run}/events` } }),
    input: jsonSchemaOf(facts.input ?? talks), ...(facts.output && { output: jsonSchemaOf(facts.output) }),
  }
}

