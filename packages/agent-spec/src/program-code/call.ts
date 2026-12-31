/** What the example of each language is made of (TLK-3), after it was looked at what cannot be. */
import type { ExampleFile, ObjectTree } from './values.ts'

export const CODE_WAYS = ['stream', 'wait', 'told', 'file', 'answer', 'a2a', 'mcp'] as const
export type CodeWay = (typeof CODE_WAYS)[number]

interface AnyCall {
  /** Of the Runtime, without a `/` at its end. */
  address: string
  area: string
  package: string
  /** Of the workflow or the agent. */
  name: string
  /** `https://agents.acme.example/a2a/finance/refund`. Empty where the example does not go there. */
  offer: string
  /** Where it is a tool over MCP. */
  tool: string
  /** Where the Runtime calls back. */
  hook: string
  /** With which connection it works, where the area has several under one name (docs/agents/connection-choices.md): the name, and the key of the choice. */
  connections: ReadonlyArray<readonly [name: string, key: string]>
}
export interface WorkflowCall extends AnyCall {
  kind: 'workflow'
  way: CodeWay
  input: ObjectTree
  files: readonly ExampleFile[]
  /** Fields for a file that can be left out: a call over A2A brings files beside the data, and there is no place for a remark in between. */
  optionalFiles: readonly string[]
  answer: ObjectTree
  /** Null: the name says enough. */
  packageName: string | null
  trigger: string | null
}
export interface AgentCall extends AnyCall {
  kind: 'agent'
  way: CodeWay
  text: string
  /** What goes into the same conversation after the first answer. */
  reply: string
  file: ExampleFile
}
export type Call = WorkflowCall | AgentCall

/** The name of the agent for a library: the end of its address. */
export const offerName = ({ offer }: AnyCall): string => offer.slice(offer.lastIndexOf('/') + 1)
/** The choices for a way that has no field for them. */
export const CHOICES_HEADER = 'Nexgile-Connections'
export const choicesText = ({ connections }: Pick<AnyCall, 'connections'>): string => connections.map((one) => one.join('=')).join(', ')
/** The port at which the example listens, when `PORT` says no other. */
export const PORT = 8080
/** Fields of files at a call over A2A. */
export const sentBeside = (files: readonly ExampleFile[]): Array<ExampleFile & { field: string }> => files.filter((one): one is ExampleFile & { field: string } => one.field !== null)
/** `example`, `example2`: the variables of the files. */
export const nameOfFile = (files: readonly ExampleFile[], file: ExampleFile, stem: string): string => {
  const at = files.indexOf(file)
  return at <= 0 ? stem : `${stem}${at + 1}`
}
/** `find-order`: "FindOrder". */
export const pascal = (name: string): string => name.split('-').map((one) => `${one.charAt(0).toUpperCase()}${one.slice(1)}`).join('')
