/**
 * The tool "open-file" of an agent whose tools bring files (CNX-5): a letter on a mail, a contract in a store. The answer of such a tool holds only
 * the number of each file, and with this tool the agent reads the text. It changes nothing outside, so like a rule it does not go through the gateway:
 * the file came through it, and lies with the case since then.
 *
 * A file can open only with a password, and the password can stand in a second email (`../locked-files`). The agent hears that first, and opens the file with the one that it has read. When
 * it comes back without one, somebody is asked, where the area has said who.
 */
import type { DataSchema } from '@nexgile/agent-spec/schema'
import { type ContentNote, noteEvent, saysSomething } from '../content-checks/note.ts'
import type { Actor, ContentAbout, ContentChecks, ContentRequest, DurableContext, Json, JsonObject, RunRecord, RunScope } from '../contracts/index.ts'
import { tellOfDanger } from '../danger/told.ts'
import type { HeardInFile } from '../letter-files/look.ts'
import { toldToAgent } from '../person-requests/told.ts'
import { promisesForAgent } from '../promises/told.ts'
import { whyFileHeld } from './content-step.ts'
import { markAsData, MAX_TOOL_TEXT } from './data-text.ts'
import { type CaseFiles, type FileOfCase, isLockedFile, type PasswordTried, readEvent, readKey, textFrom } from './input-files.ts'
import type { SourceText } from './prompt.ts'
import { FILE_OVERDUE, stepWithFile } from './long-file.ts'
import { TOOL_OPTIONS } from './steps.ts'
import type { ToolOutcome } from './tool-step.ts'
import type { AgentStepServices } from './types.ts'

/** Whether a file can stand in such a value. */
export const holdsFile = (schema: DataSchema): boolean =>
  schema.type === 'string' ? schema.format === 'file' : schema.type === 'array' ? holdsFile(schema.items) : schema.type === 'object' && Object.values(schema.properties).some(holdsFile)

export const FILE = 'A file'

const BROUGHT = 'Gives the text of a file that one of your tools has brought, such as a letter as PDF, a Word file or a table. The answer of that tool holds only the number of the file. Open a file before you say what stands in it. It changes nothing.'
const GIVEN = 'Opens a file of this case that needs a password, and gives its text. It changes nothing.'

/** `brings`: tools of the agent bring files. `opens`: it can open one with a password. */
export const fileTool = ({ isChat, brings, opens }: { isChat: boolean; brings: boolean; opens: boolean }): { description: string; input: JsonObject } => ({
  description: (brings ? BROUGHT : GIVEN) + (isChat ? ' Its source is the answer with the number: use the sign of that one.' : ''),
  input: {
    type: 'object',
    properties: {
      file: { type: 'string', minLength: 1, maxLength: 200, description: 'The number of the file, exactly as it stands in the answer of the tool.' },
      from: { type: 'integer', minimum: 1, description: 'For a long file: the part with which to go on. The text before says which one.' },
      ...(opens && { password: { type: 'string', minLength: 1, maxLength: 500, description: 'Only when you have heard that the file needs one: the password, exactly as you have read it. Never guess one, and never write it anywhere else.' } }),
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
  isChat: boolean
  /** What the agent has heard of the lock of this file before. */
  before: LockHeard
  /** The step of the agent, for the record. */
  step: string
  letters?: AgentStepServices['letters'] | undefined
}

export interface LockHeard {
  /** That it needs a password. */
  told: boolean
  /** So many passwords of this agent were wrong. */
  wrong: number
}
export const NOTHING_HEARD: LockHeard = { told: false, wrong: 0 }
/** An agent has read the password or it has not. Nobody tries more of them for it, because people may need the other tries. */
const MOST_WRONG = 3
/** `lock`: the file needs a password, or this one was wrong. */
export type FileOpened = ToolOutcome & { lock?: 'closed' | 'wrong' }

/** What an agent hears of a file that needs a password. `given`: of one that came with its input, the tool that opens it, and its number, which may stand nowhere else. */
export function lockedText({ given, isChat }: { given?: { tool: string; id: string }; isChat: boolean }): string {
  const ask = isChat ? 'If you find none, ask the person for it.' : 'If you find none, open the file once more without a password: where this area has said who is asked, somebody opens it then, and you get its text.'
  const how = given ? `open it with the tool "${given.tool}", its number ${JSON.stringify(given.id)} and that password` : 'open it again with that password'
  return `This file opens only with a password, and nobody has given it yet, so nothing of it is here. Look whether the password stands in something that you can read, such as a second email, and ${how}. Do not guess one. ${ask}`
}
const NOBODY = ' Nobody here has given the password of this file. Say in your answer that it is missing. Do not guess what stands in the file.'

/** Null: it is open, or reading it says why it is not. */
function whyClosed(tried: PasswordTried): string | null {
  switch (tried.is) {
    case 'wrong': return 'This is not the password of this file. Copy it exactly as it stands where you have read it, with its large and small letters. Do not guess.'
    case 'too_many': return `Too many passwords for this file were wrong. Nobody can try another one before ${tried.until}. Say in your answer that the file could not be opened.`
    case 'rights': return 'A service of the company that has made this file says who may open it, and no password opens it. Say so in your answer.'
    case 'other_way': return 'This file is locked in a way that no program here can open. Say so in your answer: somebody has to open it on their own computer.'
    case 'elsewhere': return 'This file cannot be opened with a password here. Say so in your answer: somebody has to open it on their own computer and hand it in again.'
    case 'not_now': return 'The password is right, but nobody can look for viruses in the open file at the moment. Say so in your answer.'
    case 'refused': return 'The password is right, but the open file has a virus, so nobody gets it. Say so in your answer.'
    default: return null
  }
}

/** What the area hides in some words of a letter, as in the letter itself. */
export const hiding = (content: ContentChecks, { scope: { areaId, caseId }, forChecks }: Pick<FileCall, 'scope' | 'forChecks'>, signal: AbortSignal) => async (texts: string[]): Promise<string[] | null> => {
  const { value, verdict } = await content.check({ areaId, caseId, place: 'from_outside', value: { texts }, ...forChecks }, signal)
  return verdict === 'refuse' ? null : (value as { texts: string[] }).texts
}
/** In no word of a letter: so it stands outside of what is marked as data. */
const toldOfLetters = ({ danger = [], ownData = [], promised, wishes = [], claims = [] }: HeardInFile): string[] =>
  [...(danger.length > 0 ? [tellOfDanger(danger)] : []), ...(ownData.length > 0 ? [toldToAgent(ownData)] : []), ...(promised ? [promisesForAgent(promised.promised, promised.today)] : []), ...wishes, ...claims]

export async function openFile({ ctx, files, content, record, scope, actor, key, input, until, forChecks, isChat, before, step, letters }: FileCall): Promise<FileOpened> {
  const { file: id, from = 1, password } = input as { file: string; from?: number; password?: string }
  if (password !== undefined && files.openWith) {
    const closed = (text: string): FileOpened => ({ kind: 'told', text, isError: true, receipt: null, ms: 0, lock: 'wrong' })
    if (before.wrong >= MOST_WRONG) return closed('Too many of your passwords for this file were wrong, so this one was not tried. Say in your answer that the file could not be opened.')
    const tried = (await ctx.step(`${key}/password`, async () => (await files.openWith!(scope, id, password, { step, actor })) as unknown as Json, TOOL_OPTIONS)) as unknown as PasswordTried
    const why = whyClosed(tried)
    if (why !== null) return closed(why)
  }
  const read = await stepWithFile(
    { ctx, files, scope, id, key, until, asksNobody: isChat || !before.told || password !== undefined },
    async (file, signal): Promise<Json> => {
      const started = performance.now()
      const told = (text: string, isError: boolean, title?: string): Json => ({ kind: 'told', text, isError, receipt: null, ms: Math.round(performance.now() - started), ...(title !== undefined && { title }) })
      if (file === null) return told(`This case has no file with the number ${JSON.stringify(id)}. The number stands in the answer of the tool that brought the file. Copy it exactly.`, true)
      await record.append({ scope, eventKey: readKey(id, file), actor: { kind: 'system' }, event: readEvent(id, file) })
      if (isLockedFile(file) && files.openWith) return { ...(told(lockedText({ isChat }) + (before.told ? NOBODY : ''), true, file.name) as JsonObject), lock: 'closed' }
      const found = textFrom(file, from, MAX_TOOL_TEXT)
      if (found === null) return told(`The file has only ${file.kind === 'text' ? file.parts.length : 0} parts, so nothing begins at part ${from}.`, true, file.name)
      const { value, ...note } = await content.check({ areaId: scope.areaId, caseId: scope.caseId, place: 'from_outside', value: { ...found }, ...forChecks }, signal)
      if (saysSomething(note)) await record.append({ scope, actor, ...noteEvent(key, 'from_outside', note) })
      if (note.found.length > 0) await files.noteFound?.(scope, id, note.found.map(({ kind }) => kind))
      if (note.verdict === 'refuse') return told(whyFileHeld('this file', note), true, file.name)
      const { source, text } = value as unknown as SourceText
      const heard = (await letters?.look({ scope, id, file, hide: hiding(content, { scope, forChecks }, signal) })) ?? {}
      return told([markAsData(source, text), ...toldOfLetters(heard)].join('\n\n'), false, file.name)
    },
  )
  return ('overdue' in read ? { kind: 'told', text: FILE_OVERDUE[read.overdue], isError: true, receipt: null, ms: 0 } : read.saved) as unknown as FileOpened
}
