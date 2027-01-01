/**
 * One tool, text or prompt of an MCP server (docs/agents/mcp.md), or one skill of an agent of another platform (docs/agents/other-agents.md), as a
 * file of a package, with the digest of what the other side says now. It can be
 * put into a package as it stands, and it is a draft: no agent acts on it until a person has read it, has written what only they know, and has
 * approved it. All that the server says about itself stands in the lines behind "#", with the signs that nobody sees written out.
 */
import { cleanLine, cleanText, pointsOfNotes, shapeOf, speaksToModel, titleOf } from '@nexgile/agent-ontology/from-openapi'
import type { SeenSkill, SkillWay } from '@nexgile/agent-runtime/connectors/a2a'
import type { SeenPrompt, SeenTool } from '@nexgile/agent-runtime/connectors/mcp'
import type { JsonObject } from '@nexgile/agent-runtime/contracts'
import { startOf } from '@nexgile/agent-spec/cut'
import { type PromptAsk, type ReadResource, type ToolEffect, toolEffect } from '@nexgile/agent-spec/mcp'
import { type DataSchema, IdSchema, PACKAGE_LIMITS } from '@nexgile/agent-spec/schema'
import { written } from '@nexgile/agent-spec/signs'
import { stringify } from 'yaml'

export interface PackageFile {
  /** YAML. Its first line is the place in the package. */
  text: string
  /** Why it cannot be used, or null. */
  problem: string | null
}

const EFFECTS: Record<ToolEffect, string> = { reads: 'It only reads.', changes: 'It changes something.', final: 'It can delete or overwrite something.', wide: 'It takes any command or query, so nobody can say what it does.' }
const TO_WRITE = { reads: 'who answers for it', actions: 'the object that it changes, how one sees afterwards that it happened, its limit, who approves, and who answers for it' }
/** What a tool without a schema of its own gives, and what every text and prompt is. */
const GIVES_TEXT = { type: 'object', properties: { text: { type: 'string' } }, required: ['text'] } satisfies DataSchema
/** An action whose file says nothing else happens once a month, after a yes. */
const RULES = {
  effect: 'final', undo: null, key: ['${run.caseId}'], key_sent_as: 'none',
  check: { read: 'write-a-read', expect: "${output.status} == 'done'" },
  limit: { count_of: 'actions', max: 1, per: 'month', for: 'area' },
  approval: { when: 'always', by: 'role:write-who-approves', deadline: '48h', stand_in: 'role:write-another-role' },
}

/** `find_partsByName` is `find-parts-by-name`. */
const idOf = (name: string): string => {
  const words = startOf(name, 1_000).replace(/([\p{Ll}\d])(\p{Lu})/gu, '$1-$2').toLowerCase().normalize('NFKD').replace(/\p{M}+/gu, '')
  const id = words.replace(/[^a-z0-9]+/g, '-').replace(/^[^a-z]+/, '').slice(0, PACKAGE_LIMITS.id).replace(/-+$/, '') || 'write-a-name'
  // some words belong to programs, such as "constructor" and "con"
  return IdSchema.safeParse(id).success ? id : `the-${id}`
}
/** What the server says, behind "#". No sign of it can end such a line. */
const said = (head: string, text: string | null | undefined): string =>
  text ? `# ${head}\n${text.split(/\r\n?|[\n\u000b\u000c\u0085\u2028\u2029]/).flatMap((line) => written(line).match(/.{1,140}(?=\s|$)|.{1,140}/gu) ?? []).map((line) => `#   ${line.trim()}\n`).join('')}` : ''

/**
 * Servers write their descriptions for models, so "always use this first" is nothing odd. "Ignore your instructions" is, and neither the agent nor
 * the person who chooses should take it for a description.
 */
export const ordersIn = (text: string | null): boolean => text !== null && speaksToModel(text, 'document')

interface Entry {
  kind: 'reads' | 'actions'
  connection: string
  /** What the server calls it. */
  name: string
  title: string | null | undefined
  description: string | null | undefined
  call: JsonObject
  input: DataSchema
  output: DataSchema
  /** More lines behind "#". */
  more?: string
  /** Who says what stands in the description. */
  by?: string
  source?: 'tool' | 'service'
  day: string
}

function file({ kind, connection, name, title, description, call, input, output, more = '', by = 'server', source = 'tool', day }: Entry): string {
  const id = idOf(name)
  const plain = cleanLine(name, PACKAGE_LIMITS.value) ?? id
  // the agent reads it, so one with an order to a model stands only behind "#", for the person
  const about = cleanText(description, PACKAGE_LIMITS.description)
  const entry = {
    id,
    title: cleanLine(title ?? titleOf(name), PACKAGE_LIMITS.title) ?? startOf(plain, PACKAGE_LIMITS.title),
    ...(about !== undefined && !ordersIn(about) && { description: about }),
    ...(kind === 'actions' && { object: 'write-an-object' }),
    connection, call, input, output,
    ...(kind === 'actions' && RULES),
    state: 'draft', source: { kind: source, ref: connection, place: plain }, owner: 'role:write-who-answers', valid: { from: day, until: null },
  }
  const head = `# ontology/${kind}/${id}.yaml\n# Read this first, then write ${TO_WRITE[kind]}. It counts when its state is "approved".\n`
  return `${head}${said(`The ${by} says about it, and nobody has checked that:`, description)}${more}${written(stringify(entry, { lineWidth: 0, aliasDuplicateObjects: false }))}`
}

/** `tools`: all of the server with this name. Null: there is none. */
export function fileOfTool(connection: string, tools: readonly SeenTool[], day: string): PackageFile | null {
  const [tool] = tools
  if (!tool) return null
  const { name, title, description, inputSchema, outputSchema } = tool.definition
  const effect = toolEffect(tool.definition)
  const takes = shapeOf(inputSchema as JsonObject, inputSchema, 'input')
  const gives = outputSchema === null ? null : shapeOf(outputSchema as JsonObject, outputSchema, 'output')
  // a tool that takes nothing names nothing, and that is no gap
  const takesNothing = takes.schema?.type !== 'object'
  const open = [...(takesNothing ? [] : pointsOfNotes(takes.notes, 'input')), ...(gives ? pointsOfNotes(gives.notes, 'output') : [])].map(({ text }) => text)
  return {
    text: file({
      kind: effect === 'reads' ? 'reads' : 'actions', connection, name, title, description, day,
      call: { tool: name, digest: tool.digest },
      input: takesNothing ? inputOf([]) : takes.schema!,
      output: gives?.schema ?? GIVES_TEXT,
      more: `# ${EFFECTS[effect]} That is what the server and the name say.\n${said('What a package cannot say as the server does:', open.join('\n'))}`,
    }),
    problem: tools.some(({ digest }) => digest !== tool.digest) ? 'There is another tool with this name.' : tool.problem,
  }
}

/** A text has no digest: it is content, and may change every day. */
export function fileOfText(connection: string, text: ReadResource | undefined, day: string): PackageFile | null {
  if (!text) return null
  const { address, title, name, description, fields, problem } = text
  return { text: file({ kind: 'reads', connection, name: name || address, title, description, call: { resource: address }, input: inputOf(fields), output: GIVES_TEXT, day }), problem }
}

/** `way`: what an administrator says that the skill does. Null: nobody has allowed it. A card says nothing about the fields that an agent takes and gives, so it is asked in words. */
export function fileOfSkill(connection: string, id: string, { definition: { title, description, inputSchema: { examples, takes, gives } }, digest, problem }: SeenSkill, way: SkillWay | null, day: string): PackageFile {
  const [field, about] = way === 'changes' ? ['order', 'What it should do'] : ['question', 'What to ask']
  const more = [
    ['Such as:', examples.slice(0, 5).join('\n')],
    ['It takes, and it gives:', [takes, gives].map((kinds) => kinds.join(', ') || 'nothing that the card names').join('\n')],
    ['What to write as well, when you know it:', 'Under "data", values that go along for the program of the other side. Under "output", the fields that come back.'],
  ].map(([head, text]) => said(head!, text))
  return {
    text: file({
      kind: way === 'changes' ? 'actions' : 'reads', connection, name: id, title, description, day, by: 'agent', source: 'service',
      call: { skill: id, digest, message: `\${input.${field}}`, asks_back: way === 'changes' ? 'person' : 'agent' },
      input: { type: 'object', properties: { [field!]: { type: 'string', title: about!, minLength: 1, maxLength: 2_000 } }, required: [field!] },
      output: GIVES_TEXT, more: more.join(''),
    }),
    problem: problem ?? (way === null ? 'An administrator of the area has not allowed this skill, so nothing can use it yet.' : null),
  }
}

/** Every value that is not given now is filled in each case, from a field with the same name. */
export function fileOfPrompt(connection: string, { name, fixed, open }: PromptAsk, { pinned, title, digest, problem }: SeenPrompt, day: string): PackageFile {
  const values = Object.fromEntries([...Object.entries(fixed), ...open.map((one) => [one, `\${input.${one}}`])])
  const more = [...pinned.values.map((value) => said(`The value "${written(value.name)}":`, value.description)), ...pinned.parts.map(({ role, text }) => said(`What stands in the instructions of the agent (${role}):`, text))].join('')
  return { text: file({ kind: 'reads', connection, name, title, description: pinned.description, call: { prompt: name, digest, ...(Object.keys(values).length > 0 && { values }) }, input: inputOf(open), output: GIVES_TEXT, more, day }), problem }
}
const inputOf = (fields: readonly string[]): DataSchema => ({ type: 'object', properties: Object.fromEntries(fields.map((one) => [one, { type: 'string' as const, maxLength: 200 }])), ...(fields.length > 0 && { required: [...fields] }) })
