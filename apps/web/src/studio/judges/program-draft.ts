/**
 * A judge that is a program (EVA-5), as somebody writes it on its page: the fields of its file in `judges/`, and the text of its program in each language that they have looked at. Which files of
 * the project that makes is said here; whether the program is right is said by the check of the package and by the sealed box.
 */
import { idFrom, usesOfThing } from '@nexgile/agent-spec/edit'
import { bytesOfDraft, valueOfFile, wordsOf, type PackageFiles, type PackageModel } from '@nexgile/agent-spec/files'
import { BEGINNINGS, beginWith, type AboutAnswer, type BeginningId } from '@nexgile/agent-spec/judges'
import { fieldNameProblem, filePath, PACKAGE_LIMITS, type JudgeValue, type ScriptLanguage } from '@nexgile/agent-spec/schema'
import { cleaned, draftOf, isSame, type Draft } from './fields'

export type CodeDraft = Draft & Required<Pick<Draft, 'code'>>
/** What stands on the page. `texts`: whoever looks at the other language and comes back finds their own text again. */
export interface Program {
  draft: CodeDraft
  texts: Partial<Record<ScriptLanguage, string>>
}
export const isProgram = (draft: Draft): draft is CodeDraft => draft.code !== undefined
export const textNow = ({ draft, texts }: Program): string => texts[draft.code.language] ?? ''
/** Which of the six it still is, word for word. */
export const beginningOf = (program: Program, about: AboutAnswer): BeginningId | null => BEGINNINGS.find((id) => beginWith(id, about).programs[program.draft.code.language] === textNow(program)) ?? null

/** One of the six, with the names of the fields of the answer in it. The name of its file is given when it is saved. */
export function begin(id: BeginningId, language: ScriptLanguage, about: AboutAnswer): Program {
  const { title, description, sees, scale, goodFrom, values, programs } = beginWith(id, about)
  return {
    draft: { title, description, code: { language, script: id, values }, sees: [...sees], ...(scale && { scale }), ...(goodFrom !== undefined && { good_from: goodFrom }) },
    texts: { ...programs },
  }
}

/** The other language. One of the six is there in both; of any other the text of the person stays in the first one, and the new one begins with what every program needs. */
export function inLanguage(program: Program, language: ScriptLanguage, about: AboutAnswer): Program {
  const { draft, texts } = program
  const one = beginningOf(program, about)
  const next = { ...draft, code: { ...draft.code, language } }
  const text = one ? beginWith(one, about).programs[language] : (texts[language] ?? emptyProgram(language, Object.keys(draft.code.values ?? {})))
  return { draft: next, texts: { ...texts, [language]: text } }
}

/** The line with which its function begins when it takes these values. */
export const firstLine = (language: ScriptLanguage, values: readonly string[]): string => (language === 'python' ? `def judge(${['seen', ...values].join(', ')}):` : `export function judge(seen${values.length > 0 ? `, { ${values.join(', ')} }` : ''}) {`)
/** Whether a program speaks of a value at all: one that it does not take is a mistake in Python, and nothing in JavaScript. */
export const usesName = (text: string, name: string): boolean => new RegExp(`(?<![\\w$])${name.replaceAll(/\W/g, '\\$&')}(?![\\w$])`).test(text) || /\*\*\s*\w+\s*\)\s*:/.test(text)

/** The least that runs. */
export const emptyProgram = (language: ScriptLanguage, values: readonly string[] = []): string => (language === 'python'
  ? `${firstLine(language, values)}\n    output = seen["output"]\n    return {"mark": "right", "reason": ""}\n`
  : `${firstLine(language, values)}\n  const { output } = seen\n  return { mark: 'right', reason: '' }\n}\n`)

export const withText = ({ draft, texts }: Program, text: string): Program => ({ draft, texts: { ...texts, [draft.code.language]: text } })

// ── its own values ───────────────────────────────────────────────────────────

export const VALUE_KINDS = ['text', 'number', 'yes_no', 'list'] as const
export type ValueKind = (typeof VALUE_KINDS)[number]
/** A number with a point is a text in the file, so that no digit is lost on the way. */
export const kindOfValue = (value: JudgeValue): ValueKind => (typeof value === 'boolean' ? 'yes_no' : typeof value === 'number' ? 'number' : Array.isArray(value) ? 'list' : 'text')
export const FIRST_VALUE: Readonly<Record<ValueKind, JudgeValue>> = { text: '', number: 0, yes_no: false, list: [''] }

/** What somebody typed as a whole number. A number with a point stays the text that it is. */
export function numberOf(typed: string): JudgeValue {
  const text = typed.trim()
  return /^[+-]?\d{1,15}$/.test(text) ? Number(text) : text
}

/** Why a value cannot have this name: a key of ours. */
export function nameProblem(name: string, taken: readonly string[]): string | null {
  if (name === '') return 'studio.judges.program.value.nameMissing'
  if (taken.includes(name)) return 'studio.judges.program.value.nameTaken'
  return fieldNameProblem(name) === null && name !== 'seen' ? null : 'studio.judges.program.value.nameWrong'
}

export function withValue(program: Program, name: string, value: JudgeValue | undefined): Program {
  const { [name]: _, ...others } = program.draft.code.values ?? {}
  const before = program.draft.code.values ?? {}
  // a value that changes keeps its place
  const values = value === undefined ? others : Object.hasOwn(before, name) ? { ...before, [name]: value } : { ...others, [name]: value }
  return { ...program, draft: { ...program.draft, code: { ...program.draft.code, values } } }
}

/** Lines that are empty are left out when it is saved, and stand on the page until then. */
const withoutEmptyLines = (draft: CodeDraft): CodeDraft => ({
  ...draft,
  code: { ...draft.code, ...(draft.code.values && { values: Object.fromEntries(Object.entries(draft.code.values).map(([name, value]) => [name, Array.isArray(value) ? value.map((one) => one.trim()).filter((one) => one !== '') : typeof value === 'string' ? value.trim() : value])) }) },
})

/** As it is saved, and as it is tried: with the values that the person sees. */
export const whole = ({ draft }: Program): CodeDraft => withoutEmptyLines(draft)
export const isSameProgram = (a: Program, b: Program): boolean => isSame(whole(a), whole(b)) && textNow(a) === textNow(b)
/** A short sign of the program and its judge: another one says that something has changed since. */
export function signOf(program: Program): string {
  const { title: _, description: _about, ...rest } = cleaned(whole(program))
  let sign = 0x811c9dc5
  for (const char of JSON.stringify([rest, textNow(program)])) sign = Math.imul(sign ^ char.codePointAt(0)!, 0x01000193) >>> 0
  return sign.toString(36)
}

// ── the files ────────────────────────────────────────────────────────────────

export const judgePath = (name: string): string => filePath('judges', name)
export const scriptPath = ({ code }: Pick<CodeDraft, 'code'>): string => filePath(code.language, code.script)

/** What the project has of a judge that is a program, as the page shows it. Null: it has none, or nobody can read it. */
export function programIn(files: PackageFiles, model: Pick<PackageModel, 'judges'>, name: string): Program | null {
  const file = Object.hasOwn(model.judges, name) ? model.judges[name]! : null
  const draft = file && draftOf(file as Record<string, unknown>)
  if (!draft || !isProgram(draft)) return null
  const bytes = files.get(scriptPath(draft))
  return { draft, texts: { [draft.code.language]: bytes === undefined ? '' : wordsOf(bytes) } }
}

const judgeFields = (files: PackageFiles, name: string): Record<string, unknown> => {
  const bytes = files.get(judgePath(name))
  const value = bytes === undefined ? undefined : valueOfFile(judgePath(name), bytes)
  return typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : {}
}

/** Another judge or a step of a workflow has the same program. */
const isElsewhere = (files: PackageFiles, name: string, { language, script }: CodeDraft['code']): boolean => usesOfThing(files, language, script).some(({ file }) => file !== judgePath(name))

export interface ProgramFiles {
  /** With the name of its program. */
  draft: CodeDraft
  /** All files of the project with this judge in it. */
  files: PackageFiles
  changed: Array<{ path: string; content: string }>
  deleted: string[]
}

/**
 * The project with the judge as it stands on the page. `name`: of its file, which stays when the title is another one. `isOn`: it judges every test in which an agent works; left out, that stays
 * as it is. A program that something else uses too is not written over: the judge gets one of its own.
 */
export function filesWith(files: PackageFiles, name: string, program: Program, isOn?: boolean): ProgramFiles {
  const before = judgeFields(files, name)
  const had = before.code as CodeDraft['code'] | undefined
  const { language } = program.draft.code
  const wasHere = had?.language === language && !isElsewhere(files, name, had) ? had.script : null
  const script = wasHere ?? idFrom(name, name, new Set([...files.keys()].flatMap((path) => (path === filePath(language, scriptIn(path, language)) ? [scriptIn(path, language)] : []))))
  const draft = cleaned(withoutEmptyLines({ ...program.draft, code: { ...program.draft.code, script } })) as CodeDraft
  const kept = Object.fromEntries(['version', 'for'].flatMap((field) => (before[field] === undefined ? [] : [[field, before[field]]])))
  if (isOn === true) kept.for = 'every_test'
  const [path, code] = [judgePath(name), scriptPath(draft)]
  const next = new Map(files)
  next.set(path, bytesOfDraft(path, { id: name, ...kept, ...draft }, files.get(path)))
  next.set(code, bytesOfDraft(code, textNow(program), files.get(code)))
  const old = had ? filePath(had.language, had.script) : null
  const deleted = old !== null && old !== code && files.has(old) && !isElsewhere(files, name, had!) ? [old] : []
  for (const one of deleted) next.delete(one)
  const changed = [path, code].flatMap((one) => {
    const content = wordsOf(next.get(one)!)
    return files.has(one) && wordsOf(files.get(one)!) === content ? [] : [{ path: one, content }]
  })
  return { draft, files: next, changed, deleted }
}
const scriptIn = (path: string, language: ScriptLanguage): string => {
  const [head, tail] = filePath(language, '\n').split('\n') as [string, string]
  return path.startsWith(head) && path.endsWith(tail) ? path.slice(head.length, -tail.length) : ''
}

/** The name of a new judge, out of its title. `taken`: those of the project, and those of the library, which are other judges. */
export const newName = (title: string, taken: ReadonlySet<string>): string => idFrom(title, 'judge', taken).slice(0, PACKAGE_LIMITS.id)

/** The title of the picture beside each of the six. */
export const BEGINNING_WORDS: Readonly<Record<BeginningId, string>> = Object.fromEntries(BEGINNINGS.map((one) => [one, `studio.judges.program.begin.${one}`])) as Record<BeginningId, string>

/** What is known of the answers of an agent, and of its tools. */
export function aboutAgent(model: Pick<PackageModel, 'agents'>, agent: string | null): AboutAnswer {
  const one = agent !== null && Object.hasOwn(model.agents, agent) ? model.agents[agent]! : null
  return one ? { shape: one.output, tools: one.tools } : {}
}
