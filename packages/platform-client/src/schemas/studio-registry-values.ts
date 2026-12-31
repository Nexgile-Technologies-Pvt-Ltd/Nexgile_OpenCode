/**
 * Notes of one's own about agents (BLD-3, docs/agents/agents-list.md): a name and a value, such as "SAP module: FI". The organisation can fix a
 * name for every agent: which kind of value it has, whether it must be there, and who changes it. A note belongs to the agent, not to a version.
 *
 * Every route needs the switch `studio.gaps.lib` beside `studio.enabled`. Under /api/v1/orgs/:orgId/studio/registry:
 *
 * GET    /fields                               studio.registry.fields          studio.project.view
 * POST   /fields                               studio.registry.makeField       studio.runtime.manage (people only)
 * PATCH  /fields/:fieldId                      studio.registry.changeField     studio.runtime.manage (people only)
 * DELETE /fields/:fieldId                      studio.registry.deleteField     studio.runtime.manage (people only)
 * GET    /agents/:projectId/:agent/notes       studio.registry.agentNotes      studio.project.view
 * GET    /outside/:outsideId/notes             studio.registry.outsideNotes    studio.project.view
 * GET    /values                               studio.registry.offerValues     studio.project.view
 * POST   /values                               studio.registry.setValues       studio.package.edit, and who may change the field
 * POST   /values-file/look                     studio.registry.lookValuesFile  studio.package.edit
 * POST   /values-file                          studio.registry.takeValuesFile  studio.package.edit, and who may change the fields
 */
import { z } from 'zod'
import { Id, Timestamp } from './common.ts'
import { StudioPerson } from './studio-projects.ts'
import { line, NoControls, words } from './studio-registry-line.ts'

export const STUDIO_VALUES_LIMITS = {
  /** Fields that the organisation fixes, and notes of its own that one agent has beside them. */
  fields: 30,
  own: 30,
  /** Characters of a name, and of a value. */
  name: 100,
  text: 2_000,
  /** Choices of a field, characters of one, and how many of them an agent can have at once. */
  choices: 100,
  choice: 200,
  chosen: 20,
  /** Changes in one request. */
  atOnce: 1_000,
  /** Values of one note that are remembered. */
  history: 50,
  /** Characters of a value in the list. The page of an agent has all of them. */
  shown: 200,
  /** Names and values that a filter offers. */
  names: 200,
  offered: 100,
  /** Columns that a person chooses for the list. */
  columns: 12,
  /** A file with notes, and how many of its wrong rows are named. */
  fileBytes: 4 * 1024 * 1024,
  fileRows: 10_000,
  fileColumns: 100,
  fileWrong: 200,
} as const
const V = STUDIO_VALUES_LIMITS
const Count = z.number().int().min(0)

export const STUDIO_FIELD_KINDS = ['text', 'number', 'day', 'choice', 'person'] as const
export type StudioFieldKind = (typeof STUDIO_FIELD_KINDS)[number]
/**
 * Who changes the values of a field, among those who may change the project of the agent: `edit` all of them, `answers` the person who answers
 * for the agent, `manages` Owners and Admins. Owners and Admins may change those of `answers` too, because a role or nobody can answer for an agent.
 */
export const STUDIO_FIELD_CHANGERS = ['edit', 'answers', 'manages'] as const
export type StudioFieldChanger = (typeof STUDIO_FIELD_CHANGERS)[number]

/** A colon parts the name from the value in the address of a list, `note=SAP module:FI`. */
export const StudioNoteName = line(V.name).refine((name) => !name.includes(':'), { message: 'must not have a colon' }).transform((name) => name.replace(/\s+/g, ' '))

const Choice = line(V.choice)
const fieldInput = {
  name: StudioNoteName,
  kind: z.enum(STUDIO_FIELD_KINDS),
  /** Only for the kind `choice`, which needs at least one. */
  choices: z.array(Choice).max(V.choices).default([]),
  /** Several of the choices can hold at once: "FI, HR". Only for the kind `choice`. */
  several: z.boolean().default(false),
  isRequired: z.boolean().default(false),
  changedBy: z.enum(STUDIO_FIELD_CHANGERS).default('edit'),
}
const fits = (input: { kind: StudioFieldKind; choices: string[]; several: boolean }, ctx: { addIssue(issue: { code: 'custom'; message: string; path: string[] }): void }): void => {
  if (input.kind === 'choice' && input.choices.length === 0) ctx.addIssue({ code: 'custom', path: ['choices'], message: 'Write at least one choice.' })
  if (input.kind !== 'choice' && input.choices.length > 0) ctx.addIssue({ code: 'custom', path: ['choices'], message: 'Only a field of the kind "choice" has choices.' })
  if (input.kind !== 'choice' && input.several) ctx.addIssue({ code: 'custom', path: ['several'], message: 'Only a field of the kind "choice" can have several.' })
  const seen = new Set<string>()
  for (const choice of input.choices) {
    const key = choice.toLowerCase()
    if (seen.has(key)) ctx.addIssue({ code: 'custom', path: ['choices'], message: `"${choice}" stands there twice.` })
    seen.add(key)
  }
}
export const StudioFieldInput = z.strictObject(fieldInput).superRefine(fits)
export type StudioFieldInput = z.input<typeof StudioFieldInput>
/** All of it, as the person wants it now. `revision`: of the field that the person saw. */
export const StudioFieldChange = z.strictObject({ ...fieldInput, revision: Count }).superRefine(fits)
export type StudioFieldChange = z.input<typeof StudioFieldChange>

const field = { id: Id, name: z.string(), kind: z.enum(STUDIO_FIELD_KINDS), choices: z.array(z.string()).max(V.choices), several: z.boolean(), isRequired: z.boolean(), changedBy: z.enum(STUDIO_FIELD_CHANGERS), revision: Count }
/** `filled`, `empty`, `misfits`: of the agents that the person may see, those with a value, without one, and with one that does not fit any more. */
export const StudioField = z.strictObject({ ...field, filled: Count, empty: Count, misfits: Count })
export type StudioField = z.infer<typeof StudioField>
/** The answer to a change: the field alone. */
export const StudioFieldKept = z.strictObject(field)
export type StudioFieldKept = z.infer<typeof StudioFieldKept>
export const StudioFields = z.strictObject({ fields: z.array(StudioField).max(V.fields), /** Files that were not read yet: ask again. */ waiting: Count })
export type StudioFields = z.infer<typeof StudioFields>

/** Why a value does not fit its field: somebody noted it before the field was fixed, took its choice out, or it names a person who is no member any more. */
export const STUDIO_VALUE_PROBLEMS = ['no_number', 'no_day', 'no_choice', 'one_choice', 'no_member'] as const
export type StudioValueProblem = (typeof STUDIO_VALUE_PROBLEMS)[number]

/** A value: a text, a number as `1250.5`, a day as `2026-05-12`, one or several choices, or the id of a member. */
export const StudioNoteValue = z.strictObject({
  values: z.array(z.string()).max(V.chosen),
  /** The member whom it names. */
  person: StudioPerson.nullable(),
  problem: z.enum(STUDIO_VALUE_PROBLEMS).nullable(),
  /** It is longer than a list shows (`shown`). */
  isCut: z.boolean(),
  changedBy: StudioPerson.nullable(),
  changedAt: Timestamp,
})
export type StudioNoteValue = z.infer<typeof StudioNoteValue>

const note = {
  /** Null: a note of this agent alone. */
  field: Id.nullable(),
  name: z.string(),
  kind: z.enum(STUDIO_FIELD_KINDS),
  /** Null: empty. */
  value: StudioNoteValue.nullable(),
  /** Goes up with each change. 0: nobody has noted anything there yet. */
  revision: Count,
}
/** In a row of the list: every field of the organisation, and those of the other notes that the person has chosen as columns. */
export const StudioRowNote = z.strictObject(note)
export type StudioRowNote = z.infer<typeof StudioRowNote>

/** What a note of an agent was before. An empty `values` without a person: somebody took it away. `byFile`: it came in with a file. */
export const StudioNotePast = z.strictObject({ field: Id.nullable(), name: z.string(), kind: z.enum(STUDIO_FIELD_KINDS), values: z.array(z.string()).max(V.chosen), person: StudioPerson.nullable(), by: StudioPerson.nullable(), at: Timestamp, byFile: z.boolean() })
export type StudioNotePast = z.infer<typeof StudioNotePast>

export const StudioAgentNotes = z.strictObject({
  notes: z.array(z.strictObject({
    ...note,
    /** Of a field. Of a note of this agent alone: no choices, not required, `edit`. */
    choices: z.array(z.string()).max(V.choices), several: z.boolean(), isRequired: z.boolean(), changedBy: z.enum(STUDIO_FIELD_CHANGERS),
    /** Whether the signed-in person may change it. */
    mayChange: z.boolean(),
  })),
  /** The signed-in person may add a note of this agent alone. */
  mayAdd: z.boolean(),
  /** The last changes, the newest first. */
  history: z.array(StudioNotePast).max(200),
})
export type StudioAgentNotes = z.infer<typeof StudioAgentNotes>

/** `agent`: the name of its file. */
const AgentId = z.string().min(1).max(200).regex(NoControls)
export const StudioAgentRef = z.union([z.strictObject({ projectId: Id, agent: AgentId }), z.strictObject({ outsideId: Id })])
export type StudioAgentRef = z.infer<typeof StudioAgentRef>

/** The id of a field, or the name of a note. */
const NoteKey = z.union([Id, StudioNoteName])
export const StudioValueChange = z.strictObject({
  of: StudioAgentRef,
  note: NoteKey,
  /** What is there from now on. Empty: nothing. Several only for a field that takes several choices. */
  values: z.array(words(V.text)).max(V.chosen),
  /** `revision` of the note that the person saw. 0: there was none. */
  revision: Count,
})
export type StudioValueChange = z.input<typeof StudioValueChange>
/** All of them or none. */
export const StudioValuesInput = z.strictObject({ changes: z.array(StudioValueChange).min(1).max(V.atOnce) })
export type StudioValuesInput = z.input<typeof StudioValuesInput>
/** `changed`: how many are different now. */
export const StudioValuesSet = z.strictObject({ changed: Count })
export type StudioValuesSet = z.infer<typeof StudioValuesSet>

// ── filters ──────────────────────────────────────────────────────────────────

/**
 * What a list asks of a note: the id of its field or its name, a colon, and one of these. Nothing: it is empty. `*`: something is there. `!`: what
 * is there does not fit. `~words`: it has these words. `10..100`, `2026-01-01..`: a number or a day between two. `=text`: exactly this, also when
 * it begins with one of these signs. Everything else: exactly this.
 */
export const StudioNoteFilter = z.string().min(2).max(V.name + V.choice + 2).regex(NoControls).regex(/^[^:]*[^:\s][^:]*:/, { message: 'Write the name of the note, a colon and the value: "SAP module:FI".' })

export type StudioNoteAsk =
  | { is: 'empty' | 'there' | 'misfit' }
  | { is: 'words'; text: string }
  | { is: 'between'; from: string | null; to: string | null }
  | { is: 'exactly'; text: string }

const BETWEEN = /^(-?[0-9][0-9.-]*)?\.\.(-?[0-9][0-9.-]*)?$/
/** The note that a filter is about, and what it asks of it. */
export function noteFilterOf(filter: string): { note: string; ask: StudioNoteAsk } {
  const colon = filter.indexOf(':')
  const [note, said] = [filter.slice(0, colon).trim(), filter.slice(colon + 1).trim()]
  const between = BETWEEN.exec(said)
  const ask: StudioNoteAsk =
    said === '' ? { is: 'empty' }
    : said === '*' ? { is: 'there' }
    : said === '!' ? { is: 'misfit' }
    : said.startsWith('~') && said.length > 1 ? { is: 'words', text: said.slice(1).trim() }
    : said.startsWith('=') ? { is: 'exactly', text: said.slice(1) }
    : between && (between[1] ?? between[2]) !== undefined ? { is: 'between', from: between[1] ?? null, to: between[2] ?? null }
    : { is: 'exactly', text: said }
  return { note, ask }
}
/** The other way round. */
export function noteFilter(note: string, ask: StudioNoteAsk): string {
  const said = { empty: '', there: '*', misfit: '!' } as const
  if (ask.is === 'words') return `${note}:~${ask.text}`
  if (ask.is === 'between') return `${note}:${ask.from ?? ''}..${ask.to ?? ''}`
  if (ask.is !== 'exactly') return `${note}:${said[ask.is]}`
  return `${note}:${/^[*!~=]/.test(ask.text) || BETWEEN.test(ask.text) || ask.text === '' ? '=' : ''}${ask.text}`
}

/** The names of notes that a filter offers: every field, and those that agents have of their own, the most used first. */
export const StudioNoteOffer = z.strictObject({
  /** The id of its field, or its name as the filter wants it. */
  note: z.string(), field: Id.nullable(), name: z.string(), kind: z.enum(STUDIO_FIELD_KINDS),
  filled: Count, empty: Count, misfits: Count,
})
export type StudioNoteOffer = z.infer<typeof StudioNoteOffer>

export const StudioValuesQuery = z.strictObject({ note: NoteKey, search: z.string().trim().max(200).regex(NoControls).default('') })
export type StudioValuesQuery = z.input<typeof StudioValuesQuery>
/** The values that agents have, the most used first. `label`: the name of the person. */
export const StudioValuesOffered = z.strictObject({ values: z.array(z.strictObject({ value: z.string(), label: z.string(), count: Count })).max(V.offered), isCut: z.boolean(), waiting: Count })
export type StudioValuesOffered = z.infer<typeof StudioValuesOffered>

// ── a file ───────────────────────────────────────────────────────────────────

/** An Excel file (.xlsx) or a CSV file, as base64. The first row has the names of the columns. */
const Content = z.base64().min(4).max(Math.ceil(V.fileBytes / 3) * 4)
const FileName = line(255)
export const StudioValuesFileLook = z.strictObject({
  fileName: FileName, content: Content,
  /** The columns whose values are taken in, by their names. Without it: those of the fields and of notes that are there already. */
  columns: z.array(line(200)).max(V.fileColumns).optional(),
})
export type StudioValuesFileLook = z.input<typeof StudioValuesFileLook>

/**
 * `agent`, `project`: say which agent a row is about. `note`: its values can be taken in, as those of a field or of a note that is there. `new`:
 * nobody has noted anything under this name yet. `not_yours`: only others change this field. `no_name`: this cannot be the name of a note.
 * `known`: the list writes this column itself.
 */
export const STUDIO_FILE_COLUMNS = ['agent', 'project', 'note', 'new', 'not_yours', 'no_name', 'known'] as const
/** What is wrong with a row. `problem` of `StudioNoteValue` for a cell; the others are about the agent, `no_name` a row without one. */
export const STUDIO_ROW_PROBLEMS = [...STUDIO_VALUE_PROBLEMS, 'several_members', 'too_long', 'hidden_signs', 'secret', 'no_name', 'no_agent', 'several_agents', 'twice', 'only_look', 'not_yours', 'too_many'] as const
export type StudioRowProblem = (typeof STUDIO_ROW_PROBLEMS)[number]

export const StudioValuesFileLooked = z.strictObject({
  columns: z.array(z.strictObject({ name: z.string(), is: z.enum(STUDIO_FILE_COLUMNS), isTaken: z.boolean() })).max(V.fileColumns),
  /** Rows with something in them, those that can be taken in, and those with something wrong. */
  rows: Count, right: Count, wrong: Count,
  /** `row`: its number in the file, as a spreadsheet counts. `column`, `value`: where it is, for a cell. */
  wrongRows: z.array(z.strictObject({ row: Count, agent: z.string(), column: z.string().nullable(), value: z.string().nullable(), problem: z.enum(STUDIO_ROW_PROBLEMS) })).max(V.fileWrong),
  /** Values that would be different, and those that would write over something. */
  changes: Count, writesOver: Count, agents: Count,
  /** The first changes, to look at. */
  first: z.array(z.strictObject({ agent: z.string(), note: z.string(), before: z.string().nullable(), after: z.string() })).max(20),
  /** Goes with the taking in, so that nothing else is written than what the person saw. Null: the file changes nothing. */
  seen: z.string().nullable(),
})
export type StudioValuesFileLooked = z.infer<typeof StudioValuesFileLooked>

/** The rows that are wrong are left out. */
export const StudioValuesFileTake = z.strictObject({ fileName: FileName, content: Content, columns: z.array(line(200)).min(1).max(V.fileColumns), seen: z.string().min(1).max(100) })
export type StudioValuesFileTake = z.input<typeof StudioValuesFileTake>
export const StudioValuesFileTaken = z.strictObject({ changed: Count, agents: Count, wrong: Count })
export type StudioValuesFileTaken = z.infer<typeof StudioValuesFileTaken>
