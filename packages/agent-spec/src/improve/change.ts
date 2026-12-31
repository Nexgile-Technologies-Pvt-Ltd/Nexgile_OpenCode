/**
 * What a proposal may change in a package (QUA-5, docs/agents/improve.md). A model writes it out of real cases, so it never writes files. It can only
 * name one of the edits below, and a program lays them over the package. None of them can touch a right, a policy, an approval, an address, a
 * connection or a test, whatever stood in the cases.
 */
import { z } from 'zod'
import { edit } from '../edit/index.ts'
import { lookAt } from '../files/look.ts'
import type { PackageFiles } from '../files/read.ts'
import { SEARCH_WAYS } from '../schema/calls.ts'
import { PACKAGE_LIMITS } from '../schema/limits.ts'
import { filePath } from '../schema/package.ts'
import { ID_PATTERN } from '../schema/text.ts'

export const CHANGE_LIMITS = {
  edits: 5,
  /** Characters that one edit writes into the instructions. */
  text: 1_500,
  /** The columns after which a line is broken, as in a file that somebody writes by hand. */
  columns: 100,
  why: 600,
  /** Parts of documents that a search may give after a change, when nothing says how many it gives now. */
  parts: 20,
} as const
const L = CHANGE_LIMITS

const Id = z.string().max(100).regex(ID_PATTERN)
const Text = z.string().trim().min(1).max(L.text)

/** Limits of one step of an agent that a proposal may raise, each to at most twice what it is. None of them is about money or about what an action may do. */
export const STEP_LIMITS = { max_model_calls: PACKAGE_LIMITS.modelCalls, max_tool_calls: PACKAGE_LIMITS.toolCalls, max_answer_tokens: PACKAGE_LIMITS.answerTokens } as const
export type StepLimit = keyof typeof STEP_LIMITS
/** What holds when the file of the agent says nothing. */
const WITHOUT: Record<StepLimit, number> = { max_model_calls: 0, max_tool_calls: 50, max_answer_tokens: 4_096 }

/** The parts of a package that an agent has as tools, and where the file of each is. */
const TOOL_PARTS = { read: 'reads', action: 'actions', rule: 'rules' } as const
const ToolOfAgent = z.string().regex(/^(?:read|action|rule):[a-z0-9-]{1,100}$/)

export const EditSchema = z.discriminatedUnion('do', [
  /** Sentences for the instructions. `insteadOf`: a part of them, word for word, whose place they take. Without it they stand at the end. */
  z.object({ do: z.literal('say'), agent: Id, text: Text, insteadOf: Text.optional() }),
  /** An example for the instructions. */
  z.object({ do: z.literal('example'), agent: Id, asked: Text, answer: Text }),
  /** An object or a rule of the package that the agent is told about from now on. */
  z.object({ do: z.literal('know'), agent: Id, what: z.string().regex(/^(?:object|rule):[a-z0-9-]{1,100}$/) }),
  z.object({ do: z.literal('limit'), agent: Id, limit: z.enum(Object.keys(STEP_LIMITS) as [StepLimit, ...StepLimit[]]), to: z.int().min(1) }),
  /** What a tool of the agent says about itself: the model reads there when to take it. Whoever answers for the entry approves it again before a release. */
  z.object({ do: z.literal('describe'), agent: Id, tool: ToolOfAgent, text: Text }),
  /** How a search of the agent compares, and how many parts of documents it gives. Which documents it may find is not touched. */
  z.object({ do: z.literal('search'), agent: Id, tool: ToolOfAgent, by: z.enum(SEARCH_WAYS).optional(), limit: z.int().min(1).optional() }).refine(({ by, limit }) => by !== undefined || limit !== undefined, 'Say "by" or "limit".'),
])
export type ProposedEdit = z.infer<typeof EditSchema>
export const EditsSchema = z.array(EditSchema).min(1).max(L.edits)

/** What only a person can add, because nobody may make it up: a document, a rule, something that a system has to say, or a tool that the agent does not have. */
export const MISSING = ['document', 'rule', 'system', 'tool'] as const
/** `at`: the entry of the package where it is missing, such as the search that finds nothing. Whoever answers for that entry is the one to ask. */
export const MissingSchema = z.object({ kind: z.enum(MISSING), what: z.string().trim().min(1).max(L.why), at: z.string().regex(/^(?:read|action|rule|object):[a-z0-9-]{1,100}$/).optional() })
export type Missing = z.infer<typeof MissingSchema>

/** The heading above the examples, in the instructions of an agent. */
const EXAMPLES = 'Examples:'

export interface ChangedFile {
  path: string
  before: string
  after: string
}
/**
 * - `agent_unknown`, `not_there`: what the edit names is not in this version;
 * - `twice`: the part that it takes the place of stands there several times;
 * - `nothing_new`: the package says it already;
 * - `too_much`: more than an edit may do, or than a file may hold;
 * - `unreadable`: the file has a mistake that a person has to repair first.
 */
export type ChangeProblem = { code: 'agent_unknown' | 'not_there' | 'twice' | 'nothing_new' | 'too_much' | 'unreadable'; edit: number }
export type Applied = { ok: true; files: PackageFiles; changed: ChangedFile[] } | { ok: false; problem: ChangeProblem }

class Wrong extends Error {
  readonly code: ChangeProblem['code']

  constructor(code: ChangeProblem['code']) {
    super(code)
    this.code = code
  }
}

/** Lays the edits over a package, one after the other. All of them or none. Comments and everything else in the files stay as they are. */
export function applyEdits(files: PackageFiles, edits: readonly ProposedEdit[]): Applied {
  let now = files
  for (const [at, one] of edits.entries()) {
    const file = fileOf(one)
    try {
      for (const [path, value] of fieldsAfter(now, one)) {
        const done = edit(now, { do: 'setField', file, path, value })
        if (!done.ok) throw new Wrong(done.problem.code === 'not_there' ? 'agent_unknown' : 'unreadable')
        now = done.files
      }
    } catch (error) {
      if (error instanceof Wrong) return { ok: false, problem: { code: error.code, edit: at } }
      throw error
    }
  }
  const text = (from: PackageFiles, path: string) => new TextDecoder().decode(from.get(path))
  const changed = [...new Set(edits.map(fileOf))].map((path) => ({ path, before: text(files, path), after: text(now, path) }))
  return { ok: true, files: now, changed: changed.filter(({ before, after }) => before !== after) }
}

/** `read:find-rules` as its file. */
export function fileOfTool(tool: string): string {
  const [kind, id] = tool.split(':') as [keyof typeof TOOL_PARTS, string]
  return filePath(TOOL_PARTS[kind], id)
}
/** The file that an edit changes. */
const fileOf = (one: ProposedEdit): string => (one.do === 'describe' || one.do === 'search' ? fileOfTool(one.tool) : filePath('agents', one.agent))
/** All files that somebody needs who lays these edits over a package. */
export const filesOfEdits = (edits: readonly ProposedEdit[]): string[] =>
  [...new Set(edits.flatMap((one) => [filePath('agents', one.agent), fileOf(one), ...(one.do === 'know' ? [filePath(one.what.startsWith('rule:') ? 'rules' : 'objects', one.what.split(':')[1]!)] : [])]))]

type Field = [path: string[], value: string | number | string[]]
function readFields(files: PackageFiles, file: string): Record<string, unknown> {
  const value = lookAt(files, file)?.value
  if (typeof value !== 'object' || value === null || Array.isArray(value)) throw new Wrong('unreadable')
  return value as Record<string, unknown>
}

function fieldsAfter(files: PackageFiles, one: ProposedEdit): Field[] {
  const file = filePath('agents', one.agent)
  if (!files.has(file)) throw new Wrong('agent_unknown')
  const has = readFields(files, file)
  if (one.do !== 'describe' && one.do !== 'search') {
    const [field, value] = fieldAfter(files, has, one)
    return [[[field], value]]
  }
  // a tool of somebody else is not this agent's to change
  if (!Array.isArray(has.tools) || !has.tools.includes(one.tool) || !files.has(fileOfTool(one.tool))) throw new Wrong('not_there')
  const tool = readFields(files, fileOfTool(one.tool))
  return one.do === 'describe' ? [described(tool, one.text)] : searched(tool, one)
}

function described(tool: Record<string, unknown>, text: string): Field {
  const value = oneLine(text)
  if (words(value) === words(typeof tool.description === 'string' ? tool.description : '')) throw new Wrong('nothing_new')
  if (value.length > PACKAGE_LIMITS.description) throw new Wrong('too_much')
  return [['description'], value]
}

function searched(tool: Record<string, unknown>, { by, limit }: Extract<ProposedEdit, { do: 'search' }>): Field[] {
  const call = tool.call as Record<string, unknown> | undefined
  if (typeof call !== 'object' || call === null || !('search' in call)) throw new Wrong('not_there')
  const fields: Field[] = []
  if (by !== undefined && by !== call.by) fields.push([['call', 'by'], by])
  if (limit !== undefined && limit !== call.limit) {
    if (limit > (typeof call.limit === 'number' ? Math.min(100, 2 * call.limit) : L.parts)) throw new Wrong('too_much')
    fields.push([['call', 'limit'], limit])
    // the form of the answer lets all of them through
    const output = tool.output as { type?: unknown; maxItems?: unknown } | undefined
    if (output?.type === 'array' && typeof output.maxItems === 'number' && output.maxItems < limit) fields.push([['output', 'maxItems'], limit])
  }
  if (fields.length === 0) throw new Wrong('nothing_new')
  return fields
}

function fieldAfter(files: PackageFiles, has: Record<string, unknown>, one: Exclude<ProposedEdit, { do: 'describe' | 'search' }>): [field: string, value: string | number | string[]] {
  switch (one.do) {
    case 'know': {
      const knows = Array.isArray(has.knows) ? (has.knows as string[]) : []
      const [kind, id] = one.what.split(':') as ['object' | 'rule', string]
      if (!files.has(filePath(kind === 'object' ? 'objects' : 'rules', id))) throw new Wrong('not_there')
      if (knows.includes(one.what)) throw new Wrong('nothing_new')
      return ['knows', [...knows, one.what]]
    }
    case 'limit': {
      const is = typeof has[one.limit] === 'number' ? (has[one.limit] as number) : WITHOUT[one.limit]
      if (one.to <= is) throw new Wrong('nothing_new')
      if (one.to > 2 * is || one.to > STEP_LIMITS[one.limit]) throw new Wrong('too_much')
      return [one.limit, one.to]
    }
    default: {
      if (typeof has.instructions !== 'string') throw new Wrong('unreadable')
      const next = one.do === 'say' ? said(has.instructions, one) : withExample(has.instructions, one)
      if (next.length > PACKAGE_LIMITS.instructions) throw new Wrong('too_much')
      return ['instructions', next]
    }
  }
}

function said(instructions: string, { text, insteadOf }: Extract<ProposedEdit, { do: 'say' }>): string {
  if (words(instructions).includes(words(text)) && insteadOf === undefined) throw new Wrong('nothing_new')
  if (insteadOf === undefined) return `${instructions.trimEnd()}\n${broken(text)}\n`
  const place = placeOf(instructions, insteadOf)
  if (words(insteadOf) === words(text)) throw new Wrong('nothing_new')
  const [before, after] = [instructions.slice(0, place.from), instructions.slice(place.to)]
  // in the middle of a line, only the paragraph around it is broken anew
  const from = before.lastIndexOf('\n\n') + 1 && before.lastIndexOf('\n\n') + 2
  const end = after.indexOf('\n\n')
  const paragraph = `${before.slice(from)}${text}${end === -1 ? after : after.slice(0, end)}`
  return `${before.slice(0, from)}${broken(paragraph)}${end === -1 ? '\n' : after.slice(end)}`
}

function withExample(instructions: string, { asked, answer }: Extract<ProposedEdit, { do: 'example' }>): string {
  const example = `- Asked: “${oneLine(asked)}” Answer: “${oneLine(answer)}”`
  if (words(instructions).includes(words(example))) throw new Wrong('nothing_new')
  const has = instructions.trimEnd()
  const lines = has.split('\n')
  const at = lines.lastIndexOf(EXAMPLES)
  // only when nothing but examples stands behind the heading, else the example would end up below something else
  const isLast = at !== -1 && lines.slice(at + 1).every((line) => line.startsWith('- ') || line.startsWith('  '))
  return `${has}${isLast ? '\n' : `\n\n${EXAMPLES}\n`}${broken(example, '  ')}\n`
}

/** Where a part of the instructions stands. The lines can be broken elsewhere than in what the model has read. */
function placeOf(instructions: string, part: string): { from: number; to: number } {
  const pattern = new RegExp(part.trim().split(/\s+/).map((word) => word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('\\s+'), 'gu')
  const found = [...instructions.matchAll(pattern)]
  if (found.length === 0) throw new Wrong('not_there')
  if (found.length > 1) throw new Wrong('twice')
  return { from: found[0]!.index, to: found[0]!.index + found[0]![0].length }
}

const oneLine = (text: string): string => text.replace(/\s+/g, ' ').trim()
const words = (text: string): string => (text.normalize('NFKC').toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []).join(' ')

/** Breaks each line at a space. Lines of a list and empty ones stay lines of their own. */
function broken(text: string, indent = ''): string {
  const lines = text.trim().split('\n').reduce<string[]>((all, line) => {
    const isOwn = all.length === 0 || line.trim() === '' || all.at(-1)!.trim() === '' || /^\s*(?:[-*•]|\d+[.)])\s/.test(line)
    if (isOwn) all.push(line.trimEnd())
    else all[all.length - 1] += ` ${line.trim()}`
    return all
  }, [])
  return lines.flatMap((line) => {
    const out: string[] = []
    let now = ''
    for (const word of line.split(' ')) {
      if (now !== '' && now.length + 1 + word.length > L.columns) {
        out.push(now)
        now = `${indent}${word}`
      } else now = now === '' ? word : `${now} ${word}`
    }
    return [...out, now]
  }).join('\n')
}

// ── what was refused does not come back ──────────────────────────────────────

/** From this share of common words on, two sentences say the same. */
const SAME = 0.7

/** Whether an edit does what another one does, with other words perhaps. */
export function isSameEdit(one: ProposedEdit, other: ProposedEdit): boolean {
  if (one.agent !== other.agent) return false
  if (one.do === 'limit') return other.do === 'limit' && one.limit === other.limit
  if (one.do === 'know') return other.do === 'know' && one.what === other.what
  if (one.do === 'search') return other.do === 'search' && one.tool === other.tool && one.by === other.by && one.limit === other.limit
  if (one.do === 'describe') return other.do === 'describe' && one.tool === other.tool && alike(one.text, other.text) >= SAME
  if (other.do !== 'say' && other.do !== 'example') return false
  return alike(textOf(one), textOf(other)) >= SAME
}

/** Whether a proposal has nothing that the refused one did not have. */
export const isRefused = (edits: readonly ProposedEdit[], refused: readonly ProposedEdit[]): boolean => edits.every((one) => refused.some((other) => isSameEdit(one, other)))

const textOf = (one: Extract<ProposedEdit, { do: 'say' | 'example' }>): string => (one.do === 'say' ? one.text : `${one.asked} ${one.answer}`)

/** How many of the words of the shorter text the longer one has too, from 0 to 1. */
export function alike(one: string, other: string): number {
  const [a, b] = [one, other].map((text) => new Set(words(text).split(' '))) as [Set<string>, Set<string>]
  const [small, large] = a.size <= b.size ? [a, b] : [b, a]
  if (words(one) === '' || words(other) === '') return words(one) === words(other) ? 1 : 0
  return [...small].filter((word) => large.has(word)).length / Math.max(small.size, large.size / 2)
}
