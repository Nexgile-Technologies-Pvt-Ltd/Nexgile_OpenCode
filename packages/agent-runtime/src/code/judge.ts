/**
 * A judge that is a program of the package, in its box (EVA-5, docs/agents/judges.md). It gets what the judge may see as one object and gives a mark. Only the mark, the reason and the places
 * leave the box; what else it has written or printed is for whoever tries it, and stands nowhere. What goes wrong is no mark, with a sentence that says why: nobody takes it for a bad answer.
 */
import { type CodeJudge, type ProgramMark, readMark, type ReadMark } from '@nexgile/agent-spec/judges'
import type { BoxFile, JsonObject, RunScope } from '../contracts/index.ts'
import { type CodeAnswer, type CodeCall, inBytes, LIMIT_WORDS, runAside } from './call.ts'
import type { KnownFiles } from './content.ts'
import type { CodeDesk } from './desk.ts'
import { errorIn, inputFile, ownErrors, programOf, RESULT_FILE, resultIn } from './script.ts'

export interface ProgramToJudge {
  how: CodeJudge
  /** The text of its file. */
  program: string
  seen: JsonObject
}

/**
 * `no_box`: this area has none, or nobody has allowed code here. `box_away`: none could be had now, and later there may be one. `code_failed`: a mistake, or a limit. `code_mark`: what it gave
 * is no mark. `refused_by_rules`: the content checks let nothing of it through.
 */
export type WhyNoMark = 'no_box' | 'box_away' | 'code_refused' | 'code_failed' | 'code_mark' | 'refused_by_rules'
interface Ran {
  /** The time of the program itself, and with the box around it. Null: none ran. */
  ms: number | null
  aroundMs: number | null
  /** What it printed, and what the language said about its mistake. */
  printed: string
  errors: string
}
export type JudgedByProgram = Ran & ({ kind: 'mark'; mark: ProgramMark } | { kind: 'none'; code: WhyNoMark; message: string; /** Of the file. */ line: number | null })

const fileOf = ({ language, script }: Pick<CodeJudge, 'language' | 'script'>): string => `scripts/${script}.${language === 'python' ? 'py' : 'js'}`
const BYTES = new TextEncoder()

/** What the box gets. Everything of the file is in the input, so the call says what the program saw. */
export function callOfJudge({ how, program, seen }: ProgramToJudge): Pick<CodeCall, 'language' | 'program' | 'files' | 'limits' | 'writtenBy' | 'known'> {
  const files = [inputFile({ seen, values: how.values as JsonObject })]
  const known: KnownFiles = {
    files,
    taken: (made) => made.flatMap(({ name, bytes }): BoxFile[] => (name === RESULT_FILE ? [{ name, bytes: BYTES.encode(JSON.stringify(markIn(bytes, how))) }] : [])),
    said: (errors) => ownErrors(how.language, errors, { file: fileOf(how), text: program }),
    hide: (made) => made,
  }
  return { writtenBy: 'people', language: how.language, program: programOf(how.language, program, 'judge'), files, limits: { seconds: how.limits.seconds, memory: how.limits.memory_mb * 1024 * 1024 }, known: async () => known }
}

/** Beside a mark, nothing of what the function gave is kept: not in the answer, not in a saved step, and not in the record. */
function markIn(bytes: Uint8Array, { scale }: CodeJudge): ReadMark | null {
  const written = resultIn(bytes)
  if (written === null) return null
  return 'problem' in written ? { ok: false, says: `What the program gave cannot be used${written.problem}` } : readMark(scale, written.result)
}

/** What became of it, in the words of a judge. */
export function markOf(answer: CodeAnswer, { how, program }: Pick<ProgramToJudge, 'how' | 'program'>): JudgedByProgram {
  const ran = answer.kind === 'ended' || answer.kind === 'broke_off' ? answer : null
  const of: Ran = { ms: ran?.times.tookMs ?? null, aroundMs: ran ? ran.times.waitedMs + ran.times.startMs + ran.times.tookMs : null, printed: ran?.output ?? '', errors: ran?.errors ?? '' }
  const none = (code: WhyNoMark, message: string, line: number | null = null): JudgedByProgram => ({ ...of, kind: 'none', code, message, line })
  switch (answer.kind) {
    case 'refused':
      if (answer.code === 'not_here' || answer.code === 'not_allowed') return none('no_box', `There is no box here. ${answer.message}`)
      if (answer.code === 'no_box' || answer.code === 'busy') return none('box_away', answer.message)
      return none(answer.code === 'content' ? 'refused_by_rules' : 'code_refused', answer.message)
    case 'lost': return none('code_failed', answer.message)
    case 'broke_off': return none('code_failed', `The program was broken off: ${LIMIT_WORDS[answer.limit](answer.most)}.`)
  }
  if (answer.exit !== 0) {
    const { line, says } = mistakeIn(how, program, answer.errors)
    return none('code_failed', `The program has a mistake${line === null ? '' : ` in line ${line}`}: ${says}.`, line)
  }
  const file = answer.files.find(({ name }) => name === RESULT_FILE)
  const read = file ? (JSON.parse(new TextDecoder().decode(inBytes(file).bytes)) as ReadMark | null) : null
  if (read === null) return none('code_failed', 'The program ended before it gave a mark.')
  return read.ok ? { ...of, kind: 'mark', mark: read.mark } : none('code_mark', read.says)
}

/** So often, and so long, an answer waits for a free box when all of them are at work. Behind it, nobody can say when there is one. */
const BUSY = { firstMs: 200, mostMs: 5_000, longestMs: 300_000 }

/** Judges outside of a run: in a test, in a round over real work, or for whoever tries it. It waits for a free box, and changes nothing. */
export async function judgeInBox(desk: CodeDesk, asked: ProgramToJudge, { scope, workflowId, key }: { scope: RunScope; workflowId: string; key: string }, signal: AbortSignal): Promise<JudgedByProgram> {
  const call = { scope, workflowId, agentId: null, key, ...callOfJudge(asked) }
  for (let times = 0, waited = 0; ; times++) {
    const answer = await runAside(desk, call, signal)
    if (answer.kind !== 'not_now') return markOf(answer, asked)
    if (answer.why !== 'busy' || waited >= BUSY.longestMs) return { kind: 'none', code: 'box_away', message: NOT_NOW[answer.why], line: null, ms: null, aroundMs: null, printed: '', errors: '' }
    const pause = Math.min(BUSY.firstMs * 2 ** times, BUSY.mostMs) * (0.5 + Math.random() / 2)
    await new Promise<void>((resolve, reject) => {
      const stop = () => {
        clearTimeout(timer)
        reject(signal.reason as Error)
      }
      const timer = setTimeout(() => {
        signal.removeEventListener('abort', stop)
        resolve()
      }, pause)
      if (signal.aborted) stop()
      else signal.addEventListener('abort', stop, { once: true })
    })
    waited += pause
  }
}
/** The same for one run of real work, for the judges of the daily sample and of a round. */
export const judgesInBox = (desk: CodeDesk, scope: RunScope, of: { workflowId: string; key: string }) => (asked: ProgramToJudge, signal: AbortSignal): Promise<JudgedByProgram> => judgeInBox(desk, asked, { scope, ...of }, signal)

const NOT_NOW = {
  stopped: 'A person has stopped the work here, so no program runs.',
  busy: 'All boxes were at work for a long time.',
  away: 'The service of the sealed boxes does not answer.',
} as const

// ── a mistake, in words that hold no value of the case ───────────────────────

const NETWORK = /(?:URLError|gaierror|ConnectionError|ConnectionRefusedError|ConnectTimeout|NewConnectionError|MaxRetryError|Network is unreachable|Name or service not known|Temporary failure in name resolution|fetch failed|ENETUNREACH|ENOTFOUND|EAI_AGAIN|ECONNREFUSED)/

/** The line in which it failed, and why. A name is said only when it stands in the program or in its values: an error can also name something of the case. */
export function mistakeIn({ language, values }: Pick<CodeJudge, 'language' | 'values'>, program: string, errors: string): { line: number | null; says: string } {
  const { line, kind } = errorIn(language, errors, program)
  const text = line === null ? '' : (program.split('\n')[line - 1] ?? '')
  const known = `${program}\n${JSON.stringify(values)}`
  const own = (name: string | undefined): string | null => (name !== undefined && name.length <= 80 && new RegExp(`(?<![\\w$])${RegExp.escape(name)}(?![\\w$])`).test(known) ? name : null)
  const missing = own(language === 'python' ? missingInPython(errors) : missingInJavaScript(errors, text))
  if (missing !== null) return { line, says: `“${missing}” is not there` }
  const module = own(/^ModuleNotFoundError: No module named '([\w.]+)'/m.exec(errors)?.[1]) ?? own(/Cannot find (?:package|module) '([^'\n]+)'/.exec(errors)?.[1])
  if (module !== null) return { line, says: `there is no “${module}” in the box` }
  if (NETWORK.test(errors)) return { line, says: 'it wants a network, and the box has none' }
  return { line, says: kind === null ? 'it ended by itself' : (KINDS[kind.split('.').at(-1)!] ?? kind) }
}
/** Those that somebody meets who is no programmer. The others stand with their own name. */
const KINDS: Readonly<Record<string, string>> = {
  InvalidOperation: 'something is no number (InvalidOperation)', ValueError: 'a value is not as it has to be (ValueError)', RangeError: 'a value is not as it has to be (RangeError)', ZeroDivisionError: 'it divides by 0 (ZeroDivisionError)',
  RecursionError: 'it calls itself without an end (RecursionError)', IndexError: 'a list is shorter (IndexError)', SyntaxError: 'it cannot be read (SyntaxError)', IndentationError: 'its lines are not indented as they have to be (IndentationError)',
}

const missingInPython = (errors: string): string | undefined =>
  /^KeyError: (['"])(.*)\1$/m.exec(errors)?.[2] ?? /^NameError: name '([^'\n]+)'/m.exec(errors)?.[1] ?? /^(?:TypeError|AttributeError): .*(?:has no attribute|missing \d+ required [\w -]+arguments?:) '([^'\n]+)'/m.exec(errors)?.[1]

/** `seen.output.lines.map(…)` fails with the name behind the one that is missing, so that one is looked for in the line. */
function missingInJavaScript(errors: string, line: string): string | undefined {
  const absent = /^(?:Uncaught )?ReferenceError: ([\w$]+) is not defined$/m.exec(errors)?.[1]
  if (absent !== undefined) return absent
  const after = /^(?:Uncaught )?TypeError: Cannot (?:read|set) properties of (?:undefined|null) \((?:reading|setting) '([^'\n]+)'\)$/m.exec(errors)?.[1]
  if (after === undefined) return undefined
  const name = RegExp.escape(after)
  return new RegExp(`(?:\\.|\\b|\\[['"])([A-Za-z_$][\\w$]*)(?:['"]\\])?(?:\\.${name}(?![\\w$])|\\[['"]${name}['"]\\])`).exec(line)?.[1]
}
