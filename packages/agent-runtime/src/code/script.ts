/**
 * The script of a step in its box (SBX-2). The program is the text of the package itself, with a few lines of ours below it that read the
 * input, call "run" (of a judge: "judge", EVA-5) and write down what it gives. So a line in an error is the line of the file, and the record shows what a person has written.
 */
import { type DataSchema, fitAnswer, type ScriptLanguage } from '@nexgile/agent-spec/schema'
import { MARK_FIELDS } from '@nexgile/agent-spec/judges'
import type { FunctionName } from '@nexgile/agent-spec/scripts'
import type { BoxFile, Json, JsonObject, Problem } from '../contracts/index.ts'
import { type CodeAnswer, type FileOut, inBytes, problemOf } from './call.ts'

export const INPUT_FILE = 'input.json'
export const RESULT_FILE = 'result.json'

/** Why a value of the result is no JSON. */
export const NO_JSON = ['nan', 'large', 'naive', 'type', 'name', 'deep', 'nothing', 'text'] as const
type NoJson = (typeof NO_JSON)[number]
/** What our lines write into `RESULT_FILE`. `kind`: the type of the value, as the language calls it. */
type Written = { result: Json } | { refused: { path: Array<string | number>; why: NoJson; kind: string } }
/** What is kept of it, in the same file: the script can write into that one too, so nothing in it is believed before `takenFrom` has looked at it. */
type Kept = { result: Json } | { problem: string } | { nothing: true }

/** Deeper than any shape of a package goes. */
const DEEPEST = 64

/** Everything is taken from the language itself: a script may call something of its own `list` or `open`. */
const python = (call: string): string => `

def _give_result_of_run():
    import asyncio, builtins as b, datetime, decimal, inspect, io, json, math

    class Refused(b.Exception):
        pass

    def plain(value, path):
        def no(why):
            raise Refused(path, why, b.type(value).__name__)

        if b.len(path) > ${DEEPEST}:
            no("deep")
        if b.type(value).__module__ == "numpy":
            value = value.tolist()
        if value is None or b.isinstance(value, b.bool):
            return value
        if b.isinstance(value, b.str):
            try:
                value.encode("utf-8")
            except b.UnicodeError:
                no("text")
            return b.str(value) if "\\0" not in value else no("text")
        if b.isinstance(value, b.int):
            return b.int(value) if b.abs(value) < 2 ** 53 else no("large")
        if b.isinstance(value, b.float):
            return b.float(value) if math.isfinite(value) else no("nan")
        if b.isinstance(value, decimal.Decimal):
            if not value.is_finite():
                no("nan")
            return b.format(value if value else decimal.Decimal(0).quantize(decimal.Decimal(1).scaleb(b.max(b.min(value.as_tuple().exponent, 0), -6))), "f")
        if b.isinstance(value, datetime.date) and value != value:
            no("nan")
        if b.isinstance(value, datetime.datetime):
            return value.isoformat() if value.utcoffset() is not None else no("naive")
        if b.isinstance(value, (datetime.date, datetime.time)):
            return value.isoformat()
        if b.isinstance(value, (b.list, b.tuple)):
            return [plain(item, [*path, index]) for index, item in b.enumerate(value)]
        if b.isinstance(value, b.dict):
            for name in value:
                if not b.isinstance(name, b.str):
                    no("name")
            return {plain(name, path): plain(item, [*path, b.str(name)]) for name, item in value.items()}
        no("type")

    with io.open("${INPUT_FILE}", encoding="utf-8") as file:
        given = json.load(file)
    result = ${call}
    if inspect.isawaitable(result):
        async def wait():
            return await result
        result = asyncio.run(wait())
    try:
        written = {"result": plain(result, [])}
    except Refused as refused:
        path, why, kind = refused.args
        written = {"refused": {"path": path, "why": why, "kind": kind}}
    with io.open("${RESULT_FILE}", "w", encoding="utf-8") as file:
        json.dump(written, file, ensure_ascii=True, allow_nan=False)


_give_result_of_run()
`

const javascript = (call: string): string => `
;export {}
await (async () => {
  const { readFileSync, writeFileSync } = await import('node:fs')
  const { Object, Array, Number, String, Math, JSON, Date } = globalThis
  class Refused { constructor(path, why, kind) { this.path = path; this.why = why; this.kind = kind } }
  const plain = (value, path) => {
    const no = (why) => { throw new Refused(path, why, value === null || typeof value !== 'object' ? typeof value : String(value.constructor?.name ?? 'object')) }
    if (path.length > ${DEEPEST}) no('deep')
    if (value === null || typeof value === 'boolean') return value
    if (typeof value === 'string') return value.isWellFormed() && !value.includes('\\0') ? value : no('text')
    if (typeof value === 'number') return !Number.isFinite(value) ? no('nan') : Number.isInteger(value) && !Number.isSafeInteger(value) ? no('large') : value
    if (typeof value === 'bigint') return value > -(2n ** 53n) && value < 2n ** 53n ? Number(value) : no('large')
    if (value === undefined) no('nothing')
    if (typeof value !== 'object') no('type')
    if (value instanceof Date) return Number.isNaN(value.getTime()) ? no('nan') : value.toISOString()
    if (Array.isArray(value)) return Array.from(value, (item, index) => plain(item, [...path, index]))
    if (typeof value.toJSON === 'function') return plain(value.toJSON(), path)
    const above = Object.getPrototypeOf(value)
    if (value[Symbol.iterator] || (above !== null && above !== Object.prototype && Object.keys(value).length === 0)) no('type')
    return Object.fromEntries(Object.entries(value).filter(([, item]) => item !== undefined).map(([name, item]) => [plain(name, path), plain(item, [...path, name])]))
  }
  const given = JSON.parse(readFileSync('${INPUT_FILE}', 'utf8'))
  const result = await ${call}
  let written
  try {
    written = { result: plain(result, []) }
  } catch (error) {
    if (!(error instanceof Refused)) throw error
    written = { refused: { path: error.path, why: error.why, kind: error.kind } }
  }
  writeFileSync('${RESULT_FILE}', JSON.stringify(written))
})()
`

/** A judge gets what it sees, and its own values by their names. */
const CALLS: Readonly<Record<FunctionName, Record<ScriptLanguage, string>>> = {
  run: { python: python('run(given)'), javascript: javascript('run(given)') },
  judge: { python: python('judge(given["seen"], **given["values"])'), javascript: javascript('judge(given.seen, given.values)') },
}
/** What the box runs. */
export const programOf = (language: ScriptLanguage, text: string, name: FunctionName = 'run'): string => text + (text.endsWith('\n') ? '' : '\n') + CALLS[name][language]

export const inputFile = (input: JsonObject): BoxFile => ({ name: INPUT_FILE, bytes: new TextEncoder().encode(JSON.stringify(input)) })

const WHY: Record<NoJson, (kind: string) => string> = {
  nan: () => 'is no number and no day (NaN)',
  large: () => 'has more than 15 digits, and JSON would lose some. Give it as a text',
  naive: () => 'is a moment without a time zone. Give it one, such as "timezone.utc"',
  type: (kind) => `is of the type "${kind}", which is no JSON. Give a text, a number, true or false, a list or a group of fields`,
  name: (kind) => `is of the type "${kind}" with a name that is no text`,
  deep: () => `goes deeper than ${DEEPEST} levels`,
  nothing: () => 'is nothing (undefined). Give null, or leave the field out',
  text: () => 'holds a sign that no text can hold',
}

export type ScriptAnswer = { ok: true; result: Json } | { ok: false; problem: Problem; /** The box could not be had: another attempt may go better. */ again: boolean }

/** Why the box itself gave nothing, and not the script. */
const OF_THE_BOX: ReadonlySet<string> = new Set(['code_no_box', 'code_busy', 'code_lost'])

/**
 * What became of the script. A problem never holds a value of the case: what the script itself said stands in the record, for those who may
 * see it.
 */
export function answerOf(answer: CodeAnswer, { script, language, text }: { script: string; language: ScriptLanguage; text: string }): ScriptAnswer {
  const fails = (code: string, message: string, details?: JsonObject): ScriptAnswer => ({ ok: false, problem: { code, message, ...(details && { details }) }, again: OF_THE_BOX.has(code) })
  if (answer.kind !== 'ended') {
    const { code, message, details } = problemOf(answer)!
    if (code === 'code_files') return fails(code, `The script "${script}" wrote a file. A script gives its result with "return" and leaves no files behind.`, details as JsonObject)
    return fails(code, message.replace(/^The program /, `The script "${script}" `), details as JsonObject | undefined)
  }
  if (answer.exit !== 0) {
    const { line, kind } = errorIn(language, answer.errors, text)
    return fails('script_failed', `The script "${script}" failed${line === null ? '' : ` in line ${line}`}${kind === null ? '' : ` (${kind})`}.`, { exit: answer.exit, ...(line !== null && { line }), ...(kind !== null && { error: kind }) })
  }
  const file = answer.files.find(({ name }) => name === RESULT_FILE)
  const kept = file ? (JSON.parse(new TextDecoder().decode(inBytes(file).bytes)) as Kept) : { nothing: true as const }
  if ('result' in kept) return { ok: true, result: kept.result }
  return 'problem' in kept ? fails('script_result', `The result of the script "${script}" cannot be used${kept.problem}`) : fails('script_no_result', `The script "${script}" ended before it gave a result.`)
}

/** The files of the box with the result in the shape that the step says. Of the fields that it does not name, nothing is kept. */
export function takenFrom(files: readonly BoxFile[], output: DataSchema): BoxFile[] {
  return files.map((file) => (file.name === RESULT_FILE ? { name: RESULT_FILE, bytes: new TextEncoder().encode(JSON.stringify(keptOf(file.bytes, output))) } : file))
}

/** Why a value is no JSON. The name of a field that nobody knows can be a value of the case. */
function whyRefused({ path, why, kind }: Extract<Written, { refused: unknown }>['refused'], names: ReadonlySet<string>): string {
  const place = path.map((name) => (typeof name === 'number' || names.has(name) ? String(name) : '…')).join('.')
  return `: ${place === '' ? 'it' : `"${place}"`} ${WHY[why](kind.replace(/[^\w.]/g, '').slice(0, 40))}.`
}

/** What a program gave, for whoever reads it in a way of its own. Null: nothing. */
export function resultIn(bytes: Uint8Array): { result: Json } | { problem: string } | null {
  const written = writtenIn(bytes)
  return written !== null && 'refused' in written ? { problem: whyRefused(written.refused, new Set(MARK_FIELDS)) } : written
}

function keptOf(bytes: Uint8Array, output: DataSchema): Kept {
  const written = writtenIn(bytes)
  if (written === null) return { nothing: true }
  if ('refused' in written) return { problem: whyRefused(written.refused, namesIn(output)) }
  const fits = fitAnswer(output, written.result)
  if (fits.ok) return { result: fits.value }
  const { path, message } = fits.problems[0]!
  return { problem: `${path.length === 0 ? '' : `, at "${path.join('.')}"`}. ${message}` }
}

function writtenIn(bytes: Uint8Array): Written | null {
  try {
    const written = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)) as Record<string, unknown>
    if (Object.hasOwn(written, 'result')) return { result: written.result as Json }
    const { path, why, kind } = written.refused as { path: unknown; why: unknown; kind: unknown }
    const isRight = Array.isArray(path) && path.every((name) => typeof name === 'string' || typeof name === 'number') && NO_JSON.includes(why as NoJson) && typeof kind === 'string'
    return isRight ? { refused: { path, why: why as NoJson, kind } } : null
  } catch {
    return null
  }
}

function namesIn(schema: DataSchema): Set<string> {
  if (schema.type === 'array') return namesIn(schema.items)
  return new Set(schema.type === 'object' ? Object.entries(schema.properties).flatMap(([name, inner]) => [name, ...namesIn(inner)]) : [])
}

const linesOf = (text: string): number => text.split('\n').length

/**
 * What the language says about an error, without the lines below the script, which are ours: they would only stand before those of the person.
 * The script has the name that it has in the package.
 */
export function ownErrors(language: ScriptLanguage, errors: string, { file, text }: { file: string; text: string }): string {
  const lines = linesOf(text)
  if (language === 'python') {
    return errors.replace(/^ {2}File "[^"\n]*\/program\.py", line (\d+)(.*\n(?: {4}.*(?:\n|$))*)/gm, (_, line: string, rest: string) => (Number(line) > lines && rest.startsWith(', in ') ? '' : `  File "${file}", line ${line}${rest}`))
  }
  return errors.replace(/^ {4}at .*\/program\.js:(\d+):\d+\)?(?:\n|$)/gm, (all, line: string) => (Number(line) > lines ? '' : all)).replace(/(?:file:\/\/)?\/[^\s():]*\/program\.js(?=:\d)/g, file)
}

/** The line of the script in which it failed, and the kind of the error: `KeyError`, `TypeError`. Its words can hold values of the case. */
export function errorIn(language: ScriptLanguage, errors: string, text: string): { line: number | null; kind: string | null } {
  const lines = linesOf(text)
  const places = [...errors.matchAll(language === 'python' ? /^ {2}File "(?:[^"\n]*\/program|scripts\/[\w-]+)\.py", line (\d+)/gm : /(?:\/program|\bscripts\/[\w-]+)\.js:(\d+)/g)].map((match) => Number(match[1]))
  const own = places.filter((line) => line > 0 && line <= lines)
  const kinds = [...errors.matchAll(language === 'python' ? /^((?:[A-Za-z_][\w.]{0,60})?(?:Error|Exception|Exit|Interrupt|Warning|Iteration|Group|Operation))(?::|$)/gm : /^(?:Uncaught )?([A-Za-z_$][\w$]{0,60}(?:Error|Exception))(?: \[\w+\])?(?::|$)/gm)].map((match) => match[1]!)
  // Python tells the innermost place last, JavaScript first
  return { line: (language === 'python' ? own.at(-1) : own[0]) ?? null, kind: (language === 'python' ? kinds.at(-1) : kinds[0]) ?? null }
}
