/**
 * The tool "calculate" of an agent (SBX-3): the model writes a Python program, a sealed box runs it, and the model hears what it printed and
 * which files it wrote. All programs of a step work in one folder. A program changes nothing outside, so like a rule it does not go through the
 * gateway; the switch of the area, the stops, the checks of the content and the record hold for it in `runCode`.
 */
import { bytesOfValue, type Calculations, type CaseFileInFolder, endingOf, type FolderFile, INPUT_NAME, type KeptRun, nameInFolder, ONLY_FOR_PROGRAMS, withFiles, withReadable, type Written } from '../calculations/index.ts'
import { type CodeAnswer, type KnownFiles, problemOf, runCode } from '../code/index.ts'
import { type Actor, asHelper, type AskedAsHelper, type CodeRefusal, type DurableContext, type Json, type JsonObject, type RunEvent, type RunRecord, type RunScope } from '../contracts/index.ts'
import { fileIdsIn } from '../files/index.ts'
import { sha256 } from '../store/index.ts'
import { markAsData, shorten } from './data-text.ts'
import type { InputFile } from './input-files.ts'
import { RECORD_OPTIONS } from './steps.ts'
import type { ToolOutcome } from './tool-step.ts'

/** What its file says about its programs. */
export interface StepCalculate {
  /** Of one program. */
  seconds: number
  memoryMb?: number
}

const MB = 1024 * 1024
const MOST_CODE = 100_000
/** Less than a second is no time for a program, also when the step has nearly none left. */
const LEAST_SECONDS = 1
/** All files of the case together, or a box would have no room for what a program writes. */
const MOST_OF_CASE_FILES = 60 * MB

export const calculateTool = ({ seconds }: StepCalculate): { description: string; input: JsonObject } => ({
  description:
    'Runs one Python 3 program in a sealed box and gives you what it prints. Use it for every number that you do not read as it stands: sums, shares, averages, differences, days between dates, counting, sorting, and tables with many rows. ' +
    'It can also draw charts and write tables. numpy, pandas, matplotlib, openpyxl, xlsxwriter, python-docx and pypdf are there. There is no network, and nothing can be installed. ' +
    `A program may take ${seconds} ${seconds === 1 ? 'second' : 'seconds'}. It changes nothing in any system.`,
  input: {
    type: 'object',
    properties: { code: { type: 'string', minLength: 1, maxLength: MOST_CODE, pattern: '\\S', description: 'The whole program. Print what you want to know.' } },
    required: ['code'],
    additionalProperties: false,
  },
})

/** What the instructions say to an agent that has this tool. */
export function calculateRules(tool: string, isChat: boolean): string {
  const files = isChat ? 'the files that came with the messages' : `"${INPUT_NAME}" with what you work on, the files that the input names`
  return [
    `# Calculating\n\nWork out no number in your head. Call "${tool}" with a program, and take the number from what it prints.`,
    [
      '- Each program begins anew: no variable is left from the one before. The files are: all your programs of this task work in the same folder.',
      `- In this folder are ${files}, and the whole answer of each read of yours. You hear their names. Open them by name instead of copying numbers into a program.`,
      '- Print only what you need, with a word that says what it is, and not whole tables.',
      '- For a chart, use matplotlib and save it as PNG. For a table that somebody goes on with, write CSV or XLSX, with values and no formulas. People get these files with the case, so give them a name that says what is in them, and give the chart a title and its axes a unit. Write each once.' + (isChat ? ' The person sees them below your answer: name them there, and write no link.' : ''),
      `- What only your next program needs goes into the folder "${ONLY_FOR_PROGRAMS}".`,
      '- Money is exact: use the type Decimal, and round only at the end, as the rules say it.',
      '- When a program fails, read the error and try it once more with a better one. When it cannot be done, say which number you do not have. Never guess it.',
      '- What your program gives is your own calculation. It is no rule, and no system has said it. An action takes its amount from a rule or from a system where one says it. An amount that only your program gives waits for a person.',
    ].join('\n'),
  ].join('\n\n')
}

/** The files with which the folder begins, and a sentence for each that is not in it. */
export interface FirstFolder {
  files: FolderFile[]
  /** As the first message says them. */
  lines: string[]
}

/** `input`: undefined in a conversation, where nobody gives one. */
export async function firstFolder(calculations: Calculations, scope: RunScope, input: Json | undefined, named: readonly InputFile[]): Promise<FirstFolder> {
  const files: FolderFile[] = []
  const lines: string[] = []
  if (input !== undefined) {
    const bytes = bytesOfValue(input)
    files.push({ name: INPUT_NAME, bytes: bytes.length, digest: sha256(bytes), from: { kind: 'input', value: input } })
    lines.push(`${INPUT_NAME}: the input`)
  }
  const more = withCaseFiles(files, await calculations.filesOf(scope, [...new Set(named.map((file) => file.id))]))
  return { files: more.files, lines: [...lines, ...more.lines] }
}

/** The folder with these files of the case, and a sentence for each. One that is there already does not come twice. */
export function withCaseFiles(folder: readonly FolderFile[], coming: readonly CaseFileInFolder[]): FirstFolder {
  const files = [...folder]
  const lines: string[] = []
  const taken = new Set([INPUT_NAME, ...files.map(({ name }) => name)])
  const ofCase = files.flatMap(({ from, bytes }) => (from.kind === 'case' ? [{ id: from.id, bytes }] : []))
  const there = new Set(ofCase.map(({ id }) => id))
  let room = MOST_OF_CASE_FILES - ofCase.reduce((all, { bytes }) => all + bytes, 0)
  for (const { id, name: given, bytes, digest, isTold, staysIn } of coming) {
    if (there.has(id)) continue
    there.add(id)
    if (staysIn !== undefined) {
      lines.push(`not here: the file "${given}" (${sizeOf(bytes)}), because it stays in "${staysIn}". Read it by its number`)
      continue
    }
    if (bytes > room) {
      lines.push(`not here: the file "${given}" (${sizeOf(bytes)}), because the files are too large together`)
      continue
    }
    room -= bytes
    const name = nameInFolder(given, taken, isTold)
    taken.add(name)
    files.push({ name, bytes, digest, from: { kind: 'case', id } })
    lines.push(`${name}${name === given ? '' : `: the file "${given}"${isTold ? ', only its text' : ''}`} (${sizeOf(bytes)})`)
  }
  return { files, lines }
}

/** Names of files come from outside. */
export const tellFolder = ({ lines }: FirstFolder): string | null => (lines.length === 0 ? null : markAsData('the folder of your programs', lines.join('\n')))

/** The whole answer of a read as a file: what the model reads can be shortened. `number`: of the reads of this step. */
export function fileOfAnswer(number: number, tool: string, receipt: string, { bytes, digest, ending }: AnswerFile): FolderFile {
  return { name: `answers/${number}-${tool}.${ending}`, bytes, digest, from: { kind: 'answer', id: receipt } }
}
export interface AnswerFile {
  bytes: number
  digest: string
  ending: 'txt' | 'json'
  /** The files of the case whose numbers stand in the answer: the system gave them with it (CNX-5). */
  came?: CaseFileInFolder[]
}
export async function answerFile(calculations: Calculations, scope: RunScope, output: Json): Promise<AnswerFile> {
  const bytes = bytesOfValue(output)
  const came = await calculations.filesOf(scope, fileIdsIn(output))
  return { bytes: bytes.length, digest: sha256(bytes), ending: endingOf(output), ...(came.length > 0 && { came }) }
}

export interface CalculateCall extends AskedAsHelper {
  ctx: DurableContext
  calculations: Calculations
  record: RunRecord
  scope: RunScope
  actor: Actor
  workflowId: string
  agentId: string
  /** The step that asks. */
  step: string
  /** Unique in the run, and the key of the durable steps. */
  key: string
  of: StepCalculate
  code: string
  folder: readonly FolderFile[]
  /** How long the step may still work. */
  leftMs: number
  until: Date | null
  /** The model has read something that a step has opened. */
  reads?: boolean
}

export interface Calculated {
  outcome: ToolOutcome
  /** What the next program finds in the folder. */
  folder: FolderFile[]
}

export async function calculate(call: CalculateCall): Promise<Calculated> {
  const { ctx, calculations, scope, actor, workflowId, agentId, step, key, of, code, folder, leftMs, until, reads } = call
  const by = { scope, agentId, step: step.replace(/\/attempt-\d+$/, ''), requestKey: key }
  let holds = false
  const known = async (): Promise<KnownFiles> => {
    const open = await withReadable(calculations.desk.options.content, scope, { program: code, folder, files: await calculations.open(scope, folder) })
    holds = open.holds
    return open
  }
  const answer = await runCode(calculations.desk, {
    ctx, scope, actor, workflowId, agentId, ...asHelper(call), step, key, writtenBy: 'agent', language: 'python', program: code,
    folder: { list: folder.map(({ name, bytes, digest }) => ({ name, bytes, digest })), open: () => calculations.open(scope, folder) },
    ...(reads && { known }),
    keep: async (ran) => (await calculations.keep({ ...by, ...(holds && { opened: { agents: true } }) }, { ...ran, program: code, folder })) as unknown as Json,
    limits: { seconds: Math.max(LEAST_SECONDS, Math.min(of.seconds, Math.floor(leftMs / 1000))), ...(of.memoryMb !== undefined && { memory: of.memoryMb * MB }) }, takesLess: true, until,
  })
  const ran = answer.kind === 'ended' || answer.kind === 'broke_off' ? answer : null
  const kept = (ran?.kept ?? null) as unknown as KeptRun | null
  if (kept) await write(call, kept)
  const ms = ran ? ran.times.startMs + ran.times.tookMs : 0
  const isDone = answer.kind === 'ended' && answer.exit === 0
  const onlyPrints = isDone && answer.output.trim() !== '' && (kept?.written ?? []).length === 0
  const outcome: ToolOutcome = { kind: 'told', text: tell(answer, kept?.written ?? []), isError: !isDone, receipt: kept?.receipt ?? null, ms: Math.round(ms), ...(onlyPrints && { onlyPrints }) }
  return { outcome, folder: withFiles(folder, (kept?.written ?? []).flatMap(({ name, bytes, digest, from }) => (from ? [{ name, bytes, digest, from }] : []))) }
}

/** The files that people get, and the number by which a decision names this calculation. */
async function write({ ctx, record, scope, actor, step, key }: CalculateCall, { receipt, written }: KeptRun): Promise<void> {
  const events: Array<{ eventKey: string; event: RunEvent }> = [
    { eventKey: `${key}/code.kept`, event: { type: 'code.kept', v: 1, step, requestKey: key, receipt } },
    ...written.flatMap(({ made }) => (made ? [{ eventKey: `${key}/file.made/${made.id}`, event: { type: 'file.made' as const, v: 1 as const, step, requestKey: key, file: made.id, name: made.name, mediaType: made.type, size: made.size, digest: made.digest, lookedBy: made.lookedBy, replaces: made.replaces } }] : [])),
  ]
  await ctx.step(`${key}/code-kept`, async () => {
    for (const { eventKey, event } of events) await record.append({ scope, eventKey, actor, event })
    return null
  }, RECORD_OPTIONS)
}

const WITHOUT = 'Go on without it. Say which numbers you could not calculate, and do not guess them.'
/** Whether another program could go better, or no program runs at all. */
const FOR_GOOD: ReadonlySet<CodeRefusal> = new Set(['not_here', 'not_allowed', 'no_box', 'too_weak', 'busy', 'overdue'])

function tell(answer: CodeAnswer, written: readonly Written[]): string {
  if (answer.kind === 'refused') return `No program was run. ${answer.message}${FOR_GOOD.has(answer.code) ? ` ${WITHOUT}` : ''}`
  if (answer.kind === 'lost') return `${answer.message} ${WITHOUT}`
  const said = [answer.kind === 'broke_off' ? `${problemOf(answer)!.message} Nothing that it wrote is here. You may try it once more with a program that needs less.` : answer.exit === 0 ? 'The program is done.' : `The program ended with an error (${answer.exit}).`]
  if (answer.output.trim() !== '') said.push(`What it printed:\n${markAsData('output of your program', shorten(answer.output, PRINT_LESS).text)}`)
  else if (answer.kind === 'ended' && answer.exit === 0) said.push('It printed nothing.')
  if (answer.errors.trim() !== '') said.push(`${answer.kind === 'ended' && answer.exit === 0 ? 'Its warnings' : 'Its errors'}:\n${markAsData('errors of your program', shorten(answer.errors, '', 8_000).text)}`)
  if (written.length > 0) said.push(`Files that it wrote:\n${markAsData('files of your program', written.map(lineOf).join('\n'))}`)
  return said.join('\n')
}
const PRINT_LESS = 'Print less, or write it into a file.'

const lineOf = ({ name, bytes, from, note }: Written): string =>
  `${name} (${sizeOf(bytes)}): ${[from?.kind === 'case' ? `people get it with the case, and a tool that asks for a file takes it as ${from.id}` : from ? 'for your next programs' : 'not kept', ...(note ? [`it ${note}`] : [])].join('; ')}`

const sizeOf = (bytes: number): string => (bytes < 1024 ? `${bytes} ${bytes === 1 ? 'byte' : 'bytes'}` : bytes < MB ? `${Math.round(bytes / 1024)} KB` : `${(bytes / MB).toFixed(1)} MB`)
