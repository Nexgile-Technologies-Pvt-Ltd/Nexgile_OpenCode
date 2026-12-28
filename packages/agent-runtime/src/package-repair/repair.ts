/**
 * A model repairs a package from the findings of `checkPackage` alone: it gets the files and the findings, changes files, and the check
 * runs again, at most three rounds. A round is one answer of the model.
 *
 * Whether it is repaired is decided by code and not by the model. No finding is not enough, because some mistakes also go away when
 * somebody takes a decision that is not theirs to take (`forbiddenIn`).
 */
import * as cedar from '@cedar-policy/cedar-wasm/nodejs'
import { ALL_FACTS } from '@nexgile/agent-connectors/all'
import { checkPackage, type Finding, type PackageCheck } from '@nexgile/agent-spec/check'
import { readPackage, valueOfFile, type PackageFiles, type PackageModel } from '@nexgile/agent-spec/files'
import { policyHeads, type PolicyHead } from '@nexgile/agent-spec/policy'
import { partOfPath, pathText, walkSteps } from '@nexgile/agent-spec/schema'
import type { JsonObject, ModelClient, ModelMessage, ModelTool, ModelToolCall } from '../contracts/index.ts'
import { sum } from '../models/decimal.ts'

export const MOST_ROUNDS = 3
const MOST_OUTPUT_TOKENS = 16_000

const INSTRUCTIONS = `You repair a package of files that describe business workflows and agents. A check has read the package and lists what is wrong. Each finding names its file, its line, what is wrong and how it is repaired.

- Repair every finding, and change nothing else. The package must do the same work as before.
- Follow the repair that the finding names. Where it offers several, take the one that keeps the work of the package.
- Other files of the package show how something is written. Use only fields that you see there or in a finding.
- What a finding calls the decision of a person is not yours to take.
- Make all changes with the tools, in one answer, with as many calls as you need. After it the check runs again, and you get what is still wrong.`

const TOOLS: ModelTool[] = [
  {
    name: 'replace_text',
    description: 'Replaces a piece of a file. "old" has to stand in the file exactly once, with the same spaces and lines: add the lines around it when it stands there more often.',
    input: {
      type: 'object',
      properties: { file: { type: 'string', description: 'The path in the package, such as workflows/refund.yaml.' }, old: { type: 'string' }, new: { type: 'string', description: 'Empty to take the piece out.' } },
      required: ['file', 'old', 'new'],
      additionalProperties: false,
    },
  },
  {
    name: 'write_file',
    description: 'Writes a whole file: a new one, or one that is there already.',
    input: { type: 'object', properties: { file: { type: 'string' }, text: { type: 'string' } }, required: ['file', 'text'], additionalProperties: false },
  },
]

export interface Repair {
  /** `repaired`: no error is left, and nothing was done that only a person may do. `model_failed`: the model gave no answer that can be used. */
  result: 'repaired' | 'findings_left' | 'not_allowed' | 'model_failed'
  /** What is left, what was not allowed, or why the model gave no answer. */
  why: string[]
  /** How many answers of the model were used. */
  rounds: number
  files: PackageFiles
  /** In US dollars, or null when nobody set a price for the model. */
  costUsd: string | null
  /** The version of the model that the vendor named. */
  answeredBy: string | null
}

export interface RepairInput {
  files: PackageFiles
  model: ModelClient
  /** Which model of the settings: its area and its role. */
  areaId: string
  role: string
  rounds?: number
  signal?: AbortSignal
}

export async function repairPackage({ files: before, model, areaId, role, rounds: most = MOST_ROUNDS, signal }: RepairInput): Promise<Repair> {
  const files = new Map(before)
  let check = checkPackage(files, { cedar, apps: ALL_FACTS })
  const messages: ModelMessage[] = [{ role: 'user', text: `${allFiles(files)}\n\n${allFindings(check, files)}` }]
  const costs: Array<string | null> = []
  let name: string | null = null
  let rounds = 0
  const end = (result: Repair['result'], why: string[]): Repair => ({ result, why, rounds, files, costUsd: addUp(costs), answeredBy: name })

  while (!check.ok && rounds < most) {
    const answer = await model.call({ areaId, role, releaseDigest: '', instructions: INSTRUCTIONS, messages, tools: TOOLS, maxOutputTokens: MOST_OUTPUT_TOKENS }, signal)
    costs.push(answer.costUsd)
    if (answer.model) name = answer.model.version ?? answer.model.model
    if (answer.kind === 'failed') return end('model_failed', [`${answer.code}: ${answer.message}`])
    rounds++
    messages.push(answer.message)
    // The last call of an answer that was cut is not whole, and nobody knows which other ones would have come
    const isCut = answer.ended === 'length'
    for (const call of answer.message.toolCalls) {
      const said = isCut ? { isError: true, text: 'Your answer was too long and was cut, so nothing of it was done. Change less at once.' } : change(files, call)
      messages.push({ role: 'tool', callId: call.callId, name: call.name, ...said })
    }
    check = checkPackage(files, { cedar, apps: ALL_FACTS })
    messages.push({ role: 'user', text: answer.message.toolCalls.length === 0 ? `You changed nothing. Make the changes with the tools.\n\n${allFindings(check, files)}` : allFindings(check, files) })
  }

  const left = check.findings.filter(({ severity }) => severity === 'error')
  if (left.length > 0) return end('findings_left', left.map(sayShort))
  const forbidden = forbiddenIn(before, files)
  return forbidden.length > 0 ? end('not_allowed', forbidden) : end('repaired', [])
}

/** Null when one of them is not known. */
export const addUp = (costs: ReadonlyArray<string | null>): string | null => (costs.includes(null) ? null : sum(costs as string[]))

const decoder = new TextDecoder()
const textOf = (files: PackageFiles, file: string) => decoder.decode(files.get(file))
const sayShort = ({ code, file, path }: Finding) => [code, file, ...(path.length > 0 ? [pathText(path)] : [])].join(' ')

const allFiles = (files: PackageFiles) => `The files of the package:\n\n${[...files.keys()].sort().map((file) => `<file path="${file}">\n${textOf(files, file).trimEnd()}\n</file>`).join('\n')}`

/** Each finding with the text of its line, because models count lines badly. */
function allFindings({ findings, rest }: PackageCheck, files: PackageFiles): string {
  if (findings.length === 0) return 'The check has no finding.'
  const said = findings.map(({ severity, code, file, line, message, fix }, at) => {
    const quoted = line === undefined ? '' : textOf(files, file).split('\n')[line - 1]?.trim()
    return `${at + 1}. ${file}${line === undefined ? '' : `, line ${line}`}: ${severity} ${code}${quoted ? `\n   The line: ${quoted}` : ''}\n   What is wrong: ${message}\n   The repair: ${fix}`
  })
  return `The findings of the check:\n\n${said.join('\n')}${rest > 0 ? `\n... and ${rest} more.` : ''}`
}

function change(files: Map<string, Uint8Array>, { name, input, inputProblem }: ModelToolCall): { text: string; isError: boolean } {
  const wrong = (text: string) => ({ text, isError: true })
  if (inputProblem !== undefined) return wrong(`This call could not be read: ${inputProblem}`)
  const tool = TOOLS.find((one) => one.name === name)
  if (!tool) return wrong(`There is no tool "${name}". There are "replace_text" and "write_file".`)
  const missing = (tool.input.required as string[]).filter((field) => typeof (input as JsonObject)[field] !== 'string')
  if (missing.length > 0) return wrong(`These fields have to be texts: ${missing.join(', ')}.`)
  const { file, old, new: next, text } = input as Record<string, string>
  if (tool.name === 'write_file') {
    files.set(file!, new TextEncoder().encode(text))
    return { text: `${file} is written.`, isError: false }
  }
  if (!files.has(file!)) return wrong(`There is no file ${file}. The files are ${[...files.keys()].sort().join(', ')}.`)
  const parts = old === '' ? [] : textOf(files, file!).split(old!)
  if (parts.length !== 2) return wrong(old === '' ? '"old" is empty.' : `"old" stands in ${file} ${parts.length - 1} times, not once. Nothing was changed.`)
  files.set(file!, new TextEncoder().encode(parts.join(next)))
  return { text: `${file} is changed.`, isError: false }
}

/**
 * What nobody may do to make a finding go away, although the check cannot see it, because it reads one state of the package and not the way to it:
 * approve something, let everybody do something, take a prohibition away, or take work out of the package.
 */
export function forbiddenIn(before: PackageFiles, after: PackageFiles): string[] {
  const old = readPackage(before).package.model
  const now = readPackage(after).package.model
  return [
    ...without(approvedIn(after), approvedIn(before)).map((file) => `${file} was approved, and only a person may do that.`),
    ...without(openPoliciesOf(now), openPoliciesOf(old)).map((file) => `${file} allows more than one named agent or workflow, or more than named actions.`),
    ...without(workIn(old), workIn(now)).map((what) => `${what} was taken out.`),
  ]
}

const without = (all: ReadonlySet<string>, known: ReadonlySet<string>) => [...all].filter((one) => !known.has(one))

/** The files are asked and not the model of the package: a file that has another mistake has a state too. */
const approvedIn = (files: PackageFiles) => new Set([...files].flatMap(([file, bytes]) => ((partOfPath(file) && (valueOfFile(file, bytes) as { state?: unknown } | null | undefined))?.state === 'approved' ? [file] : [])))

const openPoliciesOf = ({ policies }: PackageModel) =>
  new Set(Object.entries(policies).flatMap(([id, text]) => (policiesIn(text).some(({ effect, principal, action }) => effect === 'permit' && [principal, action].some(({ kind }) => kind === 'any' || kind === 'is')) ? [`policies/${id}.cedar`] : [])))

/** Each step by its name, and each prohibition. A tool of an agent is not in it, because some repairs take one out. */
const workIn = (model: PackageModel) =>
  new Set([
    ...Object.values(model.workflows).flatMap((workflow) => {
      const steps: string[] = []
      walkSteps(workflow, ({ id }) => steps.push(`step ${id} of workflows/${workflow.id}.yaml`))
      return steps
    }),
    ...Object.entries(model.policies).flatMap(([id, text]) => policiesIn(text).filter(({ effect }) => effect === 'forbid').map((_, at) => `"forbid" ${at + 1} of policies/${id}.cedar`)),
  ])

function policiesIn(text: string): PolicyHead[] {
  const read = policyHeads(text)
  return read.ok ? read.policies : []
}
