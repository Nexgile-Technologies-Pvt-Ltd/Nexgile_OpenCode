/**
 * The tool "open-file" of an agent whose tools bring files (CNX-5): a letter on a mail, a contract in a store. The answer of such a tool holds only
 * the number of each file, and with this tool the agent reads the text. It changes nothing outside, so like a rule it does not go through the gateway:
 * the file came through it, and lies with the case since then.
 */
import type { DataSchema } from '@nexgile/agent-spec/schema'
import { type ContentNote, noteEvent, saysSomething } from '../content-checks/note.ts'
import type { Actor, ContentAbout, ContentChecks, ContentRequest, DurableContext, Json, JsonObject, RunRecord, RunScope } from '../contracts/index.ts'
import { whyFileHeld } from './content-step.ts'
import { markAsData, MAX_TOOL_TEXT } from './data-text.ts'
import { type CaseFiles, type FileOfCase, readEvent, textFrom } from './input-files.ts'
import type { SourceText } from './prompt.ts'
import { PAGES_OVERDUE, stepWithFile } from './long-file.ts'
import type { ToolOutcome } from './tool-step.ts'

/** Whether a file can stand in such a value. */
export const holdsFile = (schema: DataSchema): boolean =>
  schema.type === 'string' ? schema.format === 'file' : schema.type === 'array' ? holdsFile(schema.items) : schema.type === 'object' && Object.values(schema.properties).some(holdsFile)

export const FILE = 'A file'

export const fileTool = (isChat: boolean): { description: string; input: JsonObject } => ({
  description:
    'Gives the text of a file that one of your tools has brought, such as a letter as PDF, a Word file or a table. The answer of that tool holds only the number of the file. Open a file before you say what stands in it. It changes nothing.' +
    (isChat ? ' Its source is the answer with the number: use the sign of that one.' : ''),
  input: {
    type: 'object',
    properties: {
      file: { type: 'string', minLength: 1, maxLength: 200, description: 'The number of the file, exactly as it stands in the answer of the tool.' },
      from: { type: 'integer', minimum: 1, description: 'For a long file: the part with which to go on. The text before says which one.' },
    },
    required: ['file'],
    additionalProperties: false,
  },
})

export interface FileCall {
  ctx: DurableContext
  files: CaseFiles
  content: ContentChecks
  record: RunRecord
  scope: RunScope
  actor: Actor
  /** Unique in the run, and also the key of the durable step. */
  key: string
  input: JsonObject
  /** When the time of the run is over. */
  until: Date | null
  /** What the checks of the content hear about the step. */
  forChecks: Pick<ContentRequest, 'modelLabels'> & { about: ContentAbout }
}

export async function openFile({ ctx, files, content, record, scope, actor, key, input, until, forChecks }: FileCall): Promise<ToolOutcome> {
  const { file: id, from = 1 } = input as { file: string; from?: number }
  const read = await stepWithFile(
    { ctx, files, scope, id, key, until },
    async (file, signal): Promise<Json> => {
      const started = performance.now()
      const told = (text: string, isError: boolean, title?: string): Json => ({ kind: 'told', text, isError, receipt: null, ms: Math.round(performance.now() - started), ...(title !== undefined && { title }) })
      if (file === null) return told(`This case has no file with the number ${JSON.stringify(id)}. The number stands in the answer of the tool that brought the file. Copy it exactly.`, true)
      await record.append({ scope, eventKey: `file.read:${id}`, actor: { kind: 'system' }, event: readEvent(id, file) })
      const found = textFrom(file, from, MAX_TOOL_TEXT)
      if (found === null) return told(`The file has only ${file.kind === 'text' ? file.parts.length : 0} parts, so nothing begins at part ${from}.`, true, file.name)
      const { value, ...note } = await content.check({ areaId: scope.areaId, caseId: scope.caseId, place: 'from_outside', value: { ...found }, ...forChecks }, signal)
      if (saysSomething(note)) await record.append({ scope, actor, ...noteEvent(key, 'from_outside', note) })
      if (note.found.length > 0) await files.noteFound?.(scope, id, note.found.map(({ kind }) => kind))
      if (note.verdict === 'refuse') return told(whyFileHeld('this file', note), true, file.name)
      const { source, text } = value as unknown as SourceText
      return told(markAsData(source, text), false, file.name)
    },
  )
  return (read === null ? { kind: 'told', text: PAGES_OVERDUE, isError: true, receipt: null, ms: 0 } : read.saved) as unknown as ToolOutcome
}
