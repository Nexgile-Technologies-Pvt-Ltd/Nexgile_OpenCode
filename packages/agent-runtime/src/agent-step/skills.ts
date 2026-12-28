/**
 * The know-how of an agent (RTM-4, LIB-2): the model knows the name and the sentence of each skill, reads its text when it needs it, then the
 * files that the text names, and starts the programs of the skill. All of it belongs to the signed package, like the instructions, so none of
 * it is marked as data. What a program prints is: it can hold what a customer wrote.
 */
import { bytesOfWords, isNoText, sizeOfWords } from '@nexgile/agent-spec/files'
import { languageOfProgram } from '@nexgile/agent-spec/skills'
import { signsIn } from '../content-checks/signs.ts'
import { type CodeAnswer, type CodeCall, type CodeDesk, inBytes, LIMIT_WORDS, runCode } from '../code/index.ts'
import type { BoxFile, BoxLanguage, Json, JsonObject } from '../contracts/index.ts'
import { knownValues } from '../interpreter/hidden.ts'
import { MAX_TOOL_TEXT, markAsData, shorten } from './data-text.ts'
import type { ToolOutcome } from './tool-step.ts'

export interface StepSkillFile {
  /** Below the folder of the skill: `references/tone.md`. */
  path: string
  /** As the package holds it: a text, or bytes behind a mark (`isNoText` of `@nexgile/agent-spec/files`). */
  content: string
}
/** Know-how that the agent reads when it needs it. */
export interface StepSkill {
  name: string
  description: string
  body: string
  /** What stands beside the text in its folder, by path. */
  files: readonly StepSkillFile[]
}

/** The programs of a skill that a sealed box can run, by their paths. Every other one can be read. */
export const programsOf = ({ files }: Pick<StepSkill, 'files'>): Array<{ path: string; language: BoxLanguage; content: string }> =>
  files.flatMap(({ path, content }) => {
    const language = isNoText(content) ? null : languageOfProgram(path)
    return language === null ? [] : [{ path, language, content }]
  })

const PROGRAM_MOST = { arguments: 50, argument: 4_000, input: 100_000, files: 10, fileText: 100_000 } as const
const LANGUAGE_WORDS: Record<BoxLanguage, string> = { python: 'Python', javascript: 'JavaScript' }

const told = (text: string, ms = 0): ToolOutcome => ({ kind: 'told', text, isError: false, receipt: null, ms })
const refused = (text: string, ms = 0): ToolOutcome => ({ kind: 'told', text, isError: true, receipt: null, ms })
const sizeInWords = (bytes: number): string => (bytes < 1024 ? `${bytes} bytes` : bytes < 1024 * 1024 ? `${Math.ceil(bytes / 1024)} KB` : `${(bytes / 1024 / 1024).toFixed(1)} MB`)
const lineOf = (text: string, at: number): number => text.slice(0, at).split('\n').length

/** What `read-skill` takes. Without a file in any skill it is as it was before there were files. */
export function readInput(skills: readonly StepSkill[]): JsonObject {
  const name = { type: 'string', enum: skills.map((skill) => skill.name) }
  if (skills.every(({ files }) => files.length === 0)) return { type: 'object', properties: { name }, required: ['name'], additionalProperties: false }
  return {
    type: 'object',
    properties: {
      name,
      file: { type: 'string', description: 'The path of one of its files, as the list below its text says. Leave it out for the text itself.' },
      from_line: { type: 'integer', minimum: 1, description: 'For a file that was too long to show at once: the line to go on with.' },
    },
    required: ['name'],
    additionalProperties: false,
  }
}

/** `runs`: how the tool is called that starts a program, or null when there is none. */
export function readSkill(skills: readonly StepSkill[], { name, file, from_line: fromLine }: { name?: unknown; file?: unknown; from_line?: unknown }, runs: string | null): ToolOutcome {
  const skill = skills.find((candidate) => candidate.name === name)
  if (!skill) return refused(`There is no know-how ${JSON.stringify(name)}. There is: ${skills.map((candidate) => candidate.name).join(', ')}.`)
  if (file === undefined || file === '' || file === 'SKILL.md') return told(skill.files.length === 0 ? skill.body : `${skill.body.trimEnd()}\n\n${filesOf(skill, runs)}`)
  const path = String(file).replace(/^\.\//, '')
  const found = skill.files.find((one) => one.path === path)
  if (!found) return refused(`The know-how "${skill.name}" has no file ${JSON.stringify(file)}. ${filesOf(skill, runs)}`)
  if (isNoText(found.content)) return refused(`The file "${path}" is no text (${sizeInWords(sizeOfWords(found.content))}), so it cannot be read here.${runs === null || programsOf(skill).length === 0 ? '' : ' A program of this know-how can open it.'}`)
  return told(pieceOf(found.content, typeof fromLine === 'number' ? fromLine : 1))
}

function filesOf(skill: StepSkill, runs: string | null): string {
  const programs = new Map(programsOf(skill).map(({ path, language }) => [path, language]))
  const lines = skill.files.map(({ path, content }) => {
    const language = programs.get(path)
    const what = language !== undefined && runs !== null ? `, a program in ${LANGUAGE_WORDS[language]} that "${runs}" can start` : isNoText(content) ? ', no text' : ''
    return `- ${path} (${sizeInWords(sizeOfWords(content))}${what})`
  })
  return `Its files, which this tool gives you by their path in "file":\n\n${lines.join('\n')}`
}

/** A file can be longer than a model reads at once, so it comes in pieces of whole lines. */
function pieceOf(content: string, fromLine: number): string {
  if (fromLine === 1 && content.length <= MAX_TOOL_TEXT) return content
  const lines = content.split('\n')
  if (fromLine > lines.length) return `[The file has ${lines.length} lines.]`
  const shown: string[] = []
  let length = 0
  for (const line of lines.slice(fromLine - 1)) {
    if (shown.length > 0 && length + line.length + 1 > MAX_TOOL_TEXT) break
    shown.push(line)
    length += line.length + 1
  }
  const next = fromLine + shown.length
  // one line that is longer than all that can be shown
  const text = shorten(shown.join('\n')).text
  return next > lines.length ? text : `${text}\n[Lines ${fromLine} to ${next - 1} of ${lines.length}. Go on with "from_line": ${next}.]`
}

/** What `run-skill-program` takes. Null: no skill of the agent has a program. */
export function programInput(skills: readonly StepSkill[]): JsonObject | null {
  const having = skills.filter((skill) => programsOf(skill).length > 0)
  if (having.length === 0) return null
  return {
    type: 'object',
    properties: {
      name: { type: 'string', enum: having.map((skill) => skill.name) },
      program: { type: 'string', description: `Its path, such as "${programsOf(having[0]!)[0]!.path}".` },
      arguments: { type: 'array', items: { type: 'string', maxLength: PROGRAM_MOST.argument }, maxItems: PROGRAM_MOST.arguments, description: 'What stands behind the name of the program, each part by itself. No shell reads it.' },
      input: { type: 'string', maxLength: PROGRAM_MOST.input, description: 'What the program reads from its standard input.' },
      files: {
        type: 'array', maxItems: PROGRAM_MOST.files, description: 'Texts that the program is to find as files beside the files of the know-how.',
        items: { type: 'object', properties: { name: { type: 'string', maxLength: 200 }, text: { type: 'string', maxLength: PROGRAM_MOST.fileText } }, required: ['name', 'text'], additionalProperties: false },
      },
    },
    required: ['name', 'program'],
    additionalProperties: false,
  }
}
export const PROGRAM_WORDS =
  'Starts a program that belongs to a piece of know-how, as its text says, and gives what the program prints. It runs in a sealed box: it reaches no network and no system and changes nothing, and what it writes is gone afterwards.'

export interface ProgramAsked {
  name?: unknown
  program?: unknown
  arguments?: unknown
  input?: unknown
  files?: unknown
}
/** What the model wrote for the program. A value that the area hides from it stands there as its sign. */
type Given = { arguments: string[]; input: string | null; files: Array<{ name: string; text: string }> }

export type ProgramCall = Omit<CodeCall, 'language' | 'program' | 'files' | 'writtenBy' | 'sites'>

/** The name under which the standard input lies until the program begins. */
const INPUT = '.standard-input'

export async function runSkillProgram(desk: CodeDesk | undefined, skills: readonly StepSkill[], asked: ProgramAsked, call: ProgramCall): Promise<ToolOutcome> {
  const skill = skills.find((candidate) => candidate.name === asked.name)
  const programs = skill ? programsOf(skill) : []
  const path = String(asked.program).replace(/^\.\//, '')
  const program = programs.find((one) => one.path === path)
  if (!skill || !program) return refused(`The know-how ${JSON.stringify(asked.name)} has no program ${JSON.stringify(asked.program)}. It has: ${programs.map((one) => one.path).join(', ')}.`)
  if (!desk) return refused(notRun(path, 'There is no sealed box on this server, and code never runs without one.'))
  const given: Given = { arguments: (asked.arguments ?? []) as string[], input: typeof asked.input === 'string' ? asked.input : null, files: (asked.files ?? []) as Given['files'] }
  const problem = whyNotGiven(skill, given.files)
  if (problem !== null) return refused(problem)
  const own = skill.files.map(({ path: name, content }) => ({ name, bytes: bytesOfWords(content) }))
  const boxOf = ({ arguments: words, input, files }: Given): { program: string; files: BoxFile[] } => ({
    program: starts(program.language, [path, ...words], input !== null),
    files: [...own, ...[...files, ...(input === null ? [] : [{ name: INPUT, text: input }])].map(({ name, text }) => ({ name, bytes: new TextEncoder().encode(text) }))],
  })
  const known = async () => {
    const { value, hide } = await knownValues(desk.options.content, call.scope, given)
    return { ...boxOf(value), taken: (made: readonly BoxFile[]) => made, said: (errors: string) => errors, hide: <Made extends Json>(made: Made) => hide(made, 'names too') }
  }
  const answer = await runCode(desk, { ...call, ...boxOf(given), language: program.language, writtenBy: 'people', ...(signsIn(JSON.stringify(given)).length > 0 && { known }) })
  return outcomeOf(`${skill.name}/${path}`, path, program.content, answer)
}

/** Text that a model wrote never becomes a part of the skill, and never stands where a program of it would load it as code. */
function whyNotGiven(skill: StepSkill, given: ReadonlyArray<{ name: string }>): string | null {
  const own = new Set(skill.files.map(({ path }) => path.toLowerCase()))
  const seen = new Set<string>()
  for (const { name } of given) {
    const plain = name.toLowerCase()
    if (name.split('/').some((part) => part === '' || part.startsWith('.')) || name.includes('\\')) return `The file ${JSON.stringify(name)} cannot be made: its name has to be like "orders.csv" or "data/orders.csv".`
    if (plain.startsWith('scripts/') || /\.(?:py[cdiowz]?|[cm]?[jt]sx?|so|node|pth)$/.test(plain) || plain === 'package.json') return `The file ${JSON.stringify(name)} cannot be made: only the know-how itself brings programs.`
    if (own.has(plain) || [...own].some((path) => path.startsWith(`${plain}/`) || plain.startsWith(`${path}/`))) return `The file ${JSON.stringify(name)} cannot be made: the know-how has a file with this name.`
    if (seen.has(plain)) return `The file ${JSON.stringify(name)} stands twice in "files".`
    seen.add(plain)
  }
  return null
}

/**
 * The few lines that start the program as a person would: from the folder of the skill, with what stands behind its name, and what it reads
 * from its standard input. A list of texts in JSON is written the same in both languages.
 */
export function starts(language: BoxLanguage, command: readonly string[], hasInput: boolean): string {
  const words = JSON.stringify(command)
  if (language === 'python') {
    return `import os, sys\n${hasInput ? `os.dup2(os.open("${INPUT}", os.O_RDONLY), 0)\nos.remove("${INPUT}")\n` : ''}os.execv(sys.executable, [sys.executable, *${words}])\n`
  }
  return `const { spawnSync } = require('node:child_process')
const { openSync, unlinkSync } = require('node:fs')
${hasInput ? `const input = openSync('${INPUT}')\nunlinkSync('${INPUT}')\n` : "const input = 'ignore'\n"}const { status } = spawnSync(process.execPath, [...process.execArgv, ...${words}], { stdio: [input, 'inherit', 'inherit'] })
process.exitCode = status ?? 1
`
}

const notRun = (path: string, why: string): string => `The program "${path}" did not run. ${why} Do not guess what it would have given: do what it does another way that you can show, or say in your answer that this is not done.`

/** Of what a program writes, only texts can be shown. */
const TEXT_FILE = /\.(?:txt|md|csv|tsv|json|jsonl|ya?ml|xml|html?|log|sql|svg)$/i

function outcomeOf(source: string, path: string, content: string, answer: CodeAnswer): ToolOutcome {
  if (answer.kind === 'refused') return refused(notRun(path, answer.message))
  if (answer.kind === 'lost') return refused(notRun(path, answer.message))
  const { output, errors, times: { tookMs } } = answer
  const parts = [output === '' ? '' : output.trimEnd()]
  if (answer.kind === 'broke_off') {
    return refused(`The program "${path}" was broken off: ${LIMIT_WORDS[answer.limit](answer.most)}.${said(source, output, errors)}`, tookMs)
  }
  if (answer.exit !== 0) return refused(`The program "${path}" ended with an error (${answer.exit}${lineIn(errors, path, content)}).${said(source, output, errors)}`, tookMs)
  let room = MAX_TOOL_TEXT / 2
  const listed = answer.files.map((file) => {
    const text = TEXT_FILE.test(file.name) && file.bytes <= room ? new TextDecoder().decode(inBytes(file).bytes) : null
    if (text === null) return `- ${file.name} (${sizeInWords(file.bytes)})`
    room -= file.bytes
    return `- ${file.name}:\n${text.trimEnd()}`
  })
  if (errors.trim() !== '') parts.push(`What it said beside its result:\n${shorten(errors.trimEnd(), '', 4_000).text}`)
  if (listed.length > 0) parts.push(`Files that it wrote. They are gone now:\n${listed.join('\n')}`)
  const text = parts.filter((part) => part !== '').join('\n\n')
  return told(text === '' ? `The program "${path}" ended without an error and printed nothing.` : markAsData(`program ${source}`, shorten(text, 'The record of the run has all of it.').text), tookMs)
}

const said = (source: string, output: string, errors: string): string => {
  const text = [errors.trimEnd(), output.trimEnd()].filter((part) => part !== '').join('\n\n')
  return text === '' ? '' : ` It said:\n${markAsData(`program ${source}`, shorten(text, 'The record of the run has all of it.', MAX_TOOL_TEXT / 4).text)}`
}

/** ", line 12": where in the program itself it failed, when it says so. */
function lineIn(errors: string, path: string, content: string): string {
  const places = [...errors.matchAll(/^ {2}File "([^"\n]+)", line (\d+)/gm)].filter(([, file]) => file!.endsWith(path)).map(([, , line]) => Number(line))
  const line = places.at(-1)
  return line !== undefined && line <= lineOf(content, content.length) ? `, line ${line}` : ''
}
