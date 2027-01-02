/**
 * What a person types while `dev` runs: they start a run, and say yes or no, or fill in a form, as one of the made-up people who may. The
 * Console can do the same at any time, and whoever is first counts.
 */
import { homedir } from 'node:os'
import { basename } from 'node:path'
import { CHECKED_NUMBERS, NUMBER_EXAMPLES, NUMBER_WORDS } from '@nexgile/agent-spec/checked-numbers'
import { mediaTypeOf, PACKAGE_LIMITS } from '@nexgile/agent-spec/schema'
import type { Surroundings, Typing } from '../command.ts'
import { CommandError } from '../exit.ts'
import { readNamed } from '../named-file.ts'
import type { Person } from './people.ts'
import type { Waiting } from './runs.ts'

const HELP = 'Type "run <test>" to start a run with the input of a test, "run" for the same again, "answer" for what waits for a person, or "event <name> <key>" for what a step waits for.'
const EVENT_HELP = 'Type event, its name, its key and what it brings, such as: event invoice-paid INV-1 {"amount": "10.00"}'
const IDLE = '> '
const NOT_TAKEN = 'The Runtime does not take this answer.'

/** A field of a form, as the package has it. */
interface Field {
  type: string
  format?: string
  enum?: Array<string | number>
  items?: { enum?: string[] }
}
/** What came later for the case, such as a second letter about the same invoice. A value that is left out was not there. */
interface CameAgain {
  came: number
  last: { differs: Array<{ path: string[]; before?: unknown; now?: unknown }> | null; hasMore: boolean }
}
/** Somebody wants something by a day in the same matter. */
interface Wanted {
  what: string
  day: string
  isOver: boolean
  isLast: boolean
}
interface Approval {
  state: string
  title: string
  input: Record<string, unknown>
  because: string | null
  limits: Array<{ per: string; max: string; takes: string; left: string; currency: string | null }>
  peopleNeeded: number
  cameAgain?: CameAgain | null
  wanted?: Wanted | null
  you: { may: boolean }
}
interface Question {
  state: string
  title: string
  text: string
  form: { properties: Record<string, Field>; required?: string[] }
  cameAgain?: CameAgain | null
  wanted?: Wanted | null
  you: { may: boolean }
}
interface Outcome {
  outcome: 'taken' | 'late' | 'refused'
  problem: { code?: string; message: string; fields?: Array<{ field: string; message: string }> } | null
}

/** What stands before the person now. In `answer`, a file is the number that the Runtime has given it. */
type Asked = { waiting: Waiting; person: Person } & ({ kind: 'approval'; /** So many things that came later for the case stood there. */ came: number } | { kind: 'question'; form: Question['form']; left: string[]; answer: Record<string, unknown> })

export interface DeskOptions {
  /** The one who starts the runs comes first. */
  people: readonly Person[]
  waiting: ReadonlyMap<string, Waiting>
  /** Where the paths of files begin. */
  around: Pick<Surroundings, 'cwd' | 'windows'>
  tell(line: string): void
  /** Starts a run with the input of this test, or of the last one. */
  start(test: string | undefined): Promise<void>
}

export class Desk {
  private typing: Typing | null = null
  private asked: Asked | null = null
  /** What the person wants to leave open. */
  private readonly later = new Set<string>()
  private work: Promise<void> = Promise.resolve()

  constructor(private readonly options: DeskOptions) {}

  /** `listen`: null when nobody types. What waits for a person is only printed then. */
  open(listen: (onLine: (line: string) => void) => Typing): () => void {
    const { tell } = this.options
    this.typing = listen((line) => this.next(() => this.take(line.trim())))
    tell(HELP)
    this.look()
    return () => {
      this.typing?.close()
      this.typing = null
    }
  }

  /** Something else waits now. */
  look(): void {
    this.next(async () => {
      // somebody answered in the Console
      if (this.asked && !this.options.waiting.has(this.asked.waiting.id)) this.asked = null
      if (!this.asked) await this.ask()
    })
  }

  /** One after the other: a line that is typed ahead is for the question that comes then. */
  private next(what: () => Promise<void>): void {
    this.work = this.work.then(async () => {
      if (!this.typing) return
      try {
        await what()
      } catch (err) {
        if (!(err instanceof CommandError)) throw err
        this.options.tell(err.message)
      }
      this.typing?.prompt(this.asked ? questionOf(this.asked) : IDLE)
    })
  }

  private async take(line: string): Promise<void> {
    const { asked } = this
    if (asked && line === '' && !(asked.kind === 'question' && isOptional(asked))) {
      this.later.add(asked.waiting.id)
      this.asked = null
      this.options.tell('It stays open. "answer" asks again, and the Console has it too.')
      return this.ask()
    }
    if (asked?.kind === 'approval') return this.decide(asked, line)
    if (asked) return this.fillIn(asked, line)
    const [, word, rest] = /^(\S*)\s*(.*)$/.exec(line)!
    if (word === 'run') return this.options.start(rest === '' ? undefined : rest)
    if (word === 'answer') {
      this.later.clear()
      if (this.options.waiting.size === 0) this.options.tell('Nothing waits for a person.')
      return this.ask()
    }
    if (word === 'event') return this.bring(rest!)
    if (line !== '') this.options.tell(HELP)
  }

  /** An event of another system, to the steps that wait for it. */
  private async bring(typed: string): Promise<void> {
    const { people, tell } = this.options
    const [, event, key, json] = /^(\S+)\s+(.+?)(?:\s+(\{.*\}))?$/.exec(typed) ?? []
    if (event === undefined || key === undefined) return tell(EVENT_HELP)
    let value: unknown = {}
    try {
      if (json !== undefined) value = JSON.parse(json)
    } catch {
      return tell(`What it brings is no JSON. ${EVENT_HELP}`)
    }
    const { heard } = await people[0]!.call<{ heard: number }>('/api/v1/areas/:area/events', { method: 'POST', body: { event, key, value } })
    // whoever heard it goes on, and that stands in the lines of the run
    if (heard === 0) tell(`No step waits for the event ${event} with the key ${key}. Nobody keeps it: bring it again when one does.`)
  }

  /** Takes the oldest thing that somebody here may answer. */
  private async ask(): Promise<void> {
    const { people, waiting, tell } = this.options
    for (const one of [...waiting.values()]) {
      if (this.later.has(one.id)) continue
      const route = one.about === 'approval' ? '/api/v1/areas/:area/approvals/:id' : '/api/v1/areas/:area/questions/:id'
      const views = await Promise.all(people.map((person) => person.call<Approval | Question>(route, { params: { id: one.id } }).then((view) => ({ person, view }), noView)))
      const found = views.find((view) => view?.view.you.may)
      if (!found) {
        // it is over, or the news of its end is still on the way
        if (views.some((view) => view?.view.state === 'open')) tell(`${one.place}: nobody here may answer this now. The Console says why.`)
        this.later.add(one.id)
        continue
      }
      const { person, view } = found
      if ('text' in view) {
        tell(`${one.place}: ${view.text}`)
        this.tellWanted(view)
        this.tellWhatCame(view)
        this.asked = { waiting: one, person, kind: 'question', form: view.form, left: Object.keys(view.form.properties), answer: {} }
        return
      }
      tell(`${one.place}: ${view.title}`)
      for (const [name, value] of Object.entries(view.input)) tell(`  ${name}: ${typeof value === 'string' ? value : JSON.stringify(value)}`)
      if (view.because) tell(`  A person decides, because ${view.because}`)
      for (const { per, takes, max, left, currency } of view.limits) tell(`  It takes ${takes} of ${max}${currency ? ` ${currency}` : ''} for each ${per}, and ${left} is left`)
      if (view.peopleNeeded > 1) tell(`  It needs the yes of ${view.peopleNeeded} people`)
      this.tellWanted(view)
      this.tellWhatCame(view)
      this.asked = { waiting: one, person, kind: 'approval', came: view.cameAgain?.came ?? 0 }
      return
    }
  }

  /** The day by which whoever wrote the letter wants it. */
  private tellWanted({ wanted }: Approval | Question): void {
    if (!wanted) return
    const { what, day, isOver, isLast } = wanted
    const words = what === 'offer' ? 'An offer holds until' : `${what === 'answer' ? 'An answer is wanted' : what === 'money' ? 'Money is wanted' : `Something is to be ${what === 'send' ? 'sent' : 'done'}`} by`
    this.options.tell(`  ${words} ${day}${isLast ? ', and it was said what happens otherwise' : ''}${isOver ? '. That day is over' : ''}`)
  }

  /** What is different in it stands before the person, right above the place where they type their yes. */
  private tellWhatCame({ cameAgain }: Approval | Question): void {
    if (!cameAgain) return
    const { came, last: { differs, hasMore } } = cameAgain
    const head = came === 1 ? 'Something else came for this case later' : `${came} more things came for this case later`
    this.options.tell(`  ${head}${!differs ? '' : differs.length === 0 ? `, and ${came === 1 ? 'it' : 'the last one'} says again what stands here` : `. ${came === 1 ? 'It' : 'The last one'} says something else:`}`)
    const side = (value: unknown) => (value === undefined ? 'not there' : typeof value === 'string' ? value : JSON.stringify(value))
    for (const { path, before, now } of differs ?? []) this.options.tell(`    ${path.join('.')}: ${side(before)} → ${side(now)}`)
    if (hasMore) this.options.tell('    There is more. The Console shows all of it.')
  }

  private async decide({ waiting, person, came }: Extract<Asked, { kind: 'approval' }>, line: string): Promise<void> {
    const { tell } = this.options
    const isYes = /^y(?:es)?$/i.test(line)
    const no = /^no?(?:[\s:,.;-]+(.*))?$/i.exec(line)
    if (!isYes && !no) return tell('Type yes, or no and why. An empty line leaves it open.')
    if (no && !no[1]) return tell('Say why after the no, such as: no the delay was agreed')
    const { outcome, problem } = await person.call<Outcome>('/api/v1/areas/:area/approvals/:id/decide', { method: 'POST', params: { id: waiting.id }, body: no ? { answer: 'no', reason: no[1] } : { answer: 'yes', ...(came > 0 && { cameAgain: came }) } })
    if (outcome === 'refused') {
      tell(problem?.message ?? NOT_TAKEN)
      // it is read before it is asked again
      return problem?.code === 'came_again' ? this.ask() : undefined
    }
    // when it needs two people, the next one is asked now
    this.asked = null
    await this.ask()
  }

  private async fillIn(asked: Extract<Asked, { kind: 'question' }>, line: string): Promise<void> {
    const { tell } = this.options
    const { waiting, person, form, left, answer } = asked
    const name = left[0]!
    if (line === '') delete answer[name]
    else if (form.properties[name]!.format === 'file') {
      const id = await this.give(asked, name, line)
      if (id === null) return
      answer[name] = id
    } else {
      const value = valueOf(form.properties[name]!, line)
      if (value === undefined) return tell(`This is not possible. ${hintOf(form.properties[name]!)}`)
      answer[name] = value
    }
    left.shift()
    if (left.length > 0) return
    const { outcome, problem } = await person.call<Outcome>('/api/v1/areas/:area/questions/:id/answer', { method: 'POST', params: { id: waiting.id }, body: { answer } })
    if (outcome === 'refused') {
      const wrong = problem?.fields ?? []
      for (const { field, message } of wrong) tell(`${field}: ${message}`)
      if (wrong.length === 0) tell(problem?.message ?? NOT_TAKEN)
      left.push(...Object.keys(form.properties).filter((field) => wrong.length === 0 || wrong.some((one) => one.field === field)))
      return
    }
    this.asked = null
    await this.ask()
  }

  /** Reads the file at this path and gives it to the question. Null: it is not taken, and the person has read why. */
  private async give({ waiting, person }: Asked, field: string, typed: string): Promise<string | null> {
    const { around, tell } = this.options
    const { bytes, name } = readNamed(pathIn(typed, around.windows), around, 'the path of a file', PACKAGE_LIMITS.answerFileBytes)
    const query = { field, name: basename(name), type: mediaTypeOf(name) }
    const { file, problem } = await person.call<Outcome & { file: { id: string } | null }>('/api/v1/areas/:area/questions/:id/files', { method: 'POST', params: { id: waiting.id }, query, body: bytes, contentType: 'application/octet-stream' })
    if (file === null) tell(problem?.message ?? NOT_TAKEN)
    return file?.id ?? null
  }
}

const noView = (err: unknown): null => {
  // this person has nothing to do with it
  if (err instanceof CommandError && err.code === 'not_found') return null
  throw err
}
const isOptional = ({ form, left }: Extract<Asked, { kind: 'question' }>): boolean => !form.required?.includes(left[0]!)

/** What can be typed for a field, for a person who sees no more than this. */
function hintOf({ type, format, enum: values = [], items }: Field): string {
  const choices = items?.enum ?? values
  if (choices.length > 0) return `${items ? 'Some of these, with a comma between them' : 'One of these'}: ${choices.map((value, at) => `${at + 1} ${value}`).join(', ')}.`
  if (type === 'boolean') return 'Type yes or no.'
  if (type === 'integer') return 'Type a whole number.'
  const examples: Record<string, string> = {
    file: 'the path of a file, such as ./letter.pdf',
    decimal: 'a number, such as 12.50', date: 'a day, such as 2027-01-31', time: 'a time, such as 14:30', 'date-time': 'a moment, such as 2027-01-31T14:30:00Z', email: 'an email address', uri: 'a whole address with https://',
    ...Object.fromEntries(CHECKED_NUMBERS.map((kind) => [kind, `${NUMBER_WORDS[kind]}, such as ${NUMBER_EXAMPLES[kind]}`])),
  }
  return `Type ${examples[format ?? ''] ?? 'a text'}.`
}

/** As a terminal writes a path when somebody drags the file into it: in quotation marks, or with a backslash before each space. */
function pathIn(typed: string, windows: boolean): string {
  const quoted = /^(["'])(.+)\1$/.exec(typed)?.[2]
  const path = quoted ?? (windows ? typed : typed.replaceAll(/\\(.)/g, '$1'))
  return path.replace(/^~(?=[/\\])/, () => homedir())
}

/** Undefined: it cannot be one. Whether it fits the form, the Runtime says. */
function valueOf({ type, enum: values, items }: Field, line: string): unknown {
  const choice = <T>(from: readonly T[], text: string): T | undefined => from.find((value) => String(value) === text) ?? (/^\d+$/.test(text) ? from[Number(text) - 1] : undefined)
  if (values) return choice(values, line)
  if (items?.enum) {
    const chosen = line.split(',').map((text) => choice(items.enum!, text.trim()))
    return chosen.includes(undefined) ? undefined : chosen
  }
  if (type === 'boolean') return /^(?:y|yes|true)$/i.test(line) ? true : /^(?:n|no|false)$/i.test(line) ? false : undefined
  if (type === 'integer') return /^-?\d{1,15}$/.test(line) ? Number(line) : undefined
  return line
}

function questionOf(asked: Asked): string {
  const { person } = asked
  if (asked.kind === 'approval') return `${person.name}, yes or no? `
  const name = asked.left[0]!
  const { properties } = asked.form
  return `${person.name}, ${name}${isOptional(asked) ? ' (can be empty)' : ''}? ${properties[name]!.enum || properties[name]!.type !== 'string' || properties[name]!.format ? `${hintOf(properties[name]!)} ` : ''}`
}
