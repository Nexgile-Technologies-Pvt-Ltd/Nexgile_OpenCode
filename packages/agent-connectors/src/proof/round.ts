/**
 * How one system is tried from its first question to the last thing that is taken away (RDY-3, docs/agents/check-a-connection.md). A round lies in
 * `./rounds/<system>.ts` and is written as somebody would do it by hand: make a task, read it, change it, look whether the change is there. Whoever runs
 * it (`check.ts`) sees to everything else: what counts as a difference, waiting, the journal of what was made, and taking it away.
 *
 * What a step gives can be missing, because the system said no. Then `missing` stands in its place, and each step that needs it says by itself which one
 * did not work before. So a round has no word about failures.
 */
import type { Json, JsonObject } from '../json.ts'
import type { ActionDescription, Words } from '../schema/index.ts'
import type { Thing } from '../things/index.ts'
import type { Why } from './results.ts'

/** What a round fills in. A field that is undefined is left out. */
export type Input = Readonly<Record<string, any>>
/** An action of the system, or one of `tidies`, and its input. */
export type Act = readonly [action: string, input: Input]
/**
 * What an action has made in more than one place, and it named only one of them: a mail to itself comes in too, a file stands in a message. Our mark or the
 * number that the action gave stands in it.
 */
export interface Look {
  look: Act
  /** Within which time after the change it is there. It is asked again and again until then. */
  within: string
  /** What goes for what it has found. Nothing: it is not there yet. `isLast`: the time is over, so what is not there never came. */
  picks(seen: any, isLast: boolean): readonly Act[]
  /** What goes after it. */
  and: readonly Act[]
}

export interface StepHow {
  /**
   * What has to stand in the answer, by the names of the output. An object is compared field by field, and what it does not name does not count.
   * A function gets what is there and says whether it is right.
   */
  has?: JsonLike
  /** Asked again until it is as `has` says: for a search that is behind. The time is the longest that is right, such as `90s`. */
  within?: string
  /** This many entries of a list are enough. */
  limit?: number
  /** The file that comes with the answer has to hold these words. */
  holds?: string
  /** Why what is made cannot be called "Nexgile check …" and names nothing that is ours. Without this, such a change is a mistake of the round, and does not go out. */
  unnamed?: string
  /** The system shows what this makes to no program, so after a lost answer nobody but a person can tell. The action has to say so itself. */
  isUnseen?: true
  /** What it needs and an account can lack, although the round has made all that it can: a run that has not ended by itself. When the system says no to it, there is nothing to try this with. */
  elseMissing?: Thing
}
export type JsonLike = Json | ((value: any) => boolean) | readonly JsonLike[] | { readonly [name: string]: JsonLike }

/** What a person is asked to do in the middle of a check. */
export interface PersonDoes {
  words: Words
  /** Where they do it. */
  link?: string
}

export interface Here {
  readonly account: { readonly name: string; readonly id: string }
  /** The connection signs in as a program: it has no mailbox, no calendar and no files of its own. */
  readonly isProgram: boolean
  readonly settings: Readonly<Record<string, string>>
  /** Which of several systems with the same round it is. */
  readonly system: string
  /** What the person has said for the names in `asks` of the round. `missing` for one that they left out. */
  given(name: string): any
  /** "Nexgile check 4711". Everything that is made is called so. */
  readonly mark: string
  /** "Nexgile check 4711 a task" */
  name(words: string): string
  /** "nexgile-check-4711-a@example.com": an address at which nobody reads anything, for a customer that the check makes. */
  mail(word: string): string
  /** A day so many days from today, as `2027-01-04`. */
  day(days: number): string
  /** A time so many minutes from now, as `2027-01-04T09:00:00Z`, to the whole quarter of an hour. */
  at(minutes: number): string
  /** A small file with this text, or these bytes. Gives what stands in the input. `link`: where a system that takes no bytes gets it. */
  file(name: string, type: string, content: string | Uint8Array, link?: any): string

  /** Asks, and gives the output. */
  read(action: string, input: Input, how?: StepHow): Promise<any>
  /** Makes something that stands by itself. `back` of the round says how it is taken away at the end. Where it says nothing, nobody can, and then it is only done when the person allows what lasts. */
  make(action: string, input: Input, how?: StepHow): Promise<any>
  /** Changes something that this round has made, adds to it, or takes it away. What it adds goes away with what it belongs to. */
  change(action: string, input: Input, how?: StepHow): Promise<any>
  /** What `make` has given is not there any more, by itself or because a person has used it. */
  gone(made: any): Promise<void>
  /** What a question has found is ours too, because our mark stands in it: the copy of a mail that arrived. Gives its number, as the field says. */
  ours(found: any, field: string): any
  /** What is there before anything is done, for a start that only tells what was not there the last time. */
  before(name: string, chosen: Input): Promise<void>
  /** What the start tells about what this round has done. `finds`: the entry that has to be there. Null: nobody can bring it about here, so it is only asked. */
  start(name: string, chosen: Input, finds: JsonLike | null, how?: Pick<StepHow, 'within'>): Promise<any>
  /**
   * Somebody has to do something over there that no program can: book a date, write to the bot. Gives what has come of it, which `finds` of the round looks for
   * under this name again and again. It is ours to take away. Where `back` does not know the name, nobody can, and the report names it.
   * `is`: when it is as the round needs it. Missing when nobody sits there, or they go on without it.
   */
  person(name: string, does: PersonDoes, is?: (found: any) => boolean): Promise<any>
  /** Steps that belong together. When an answer is so odd that they cannot go on, only they end. */
  part(steps: () => Promise<void>): Promise<void>
  /** What there is to choose from. */
  choices(of: string, within?: Record<string, string>, how?: { has?: JsonLike }): Promise<any>
  /** Which fields the records of a kind have here. */
  fields(kind: string): Promise<any>
  /** What has to be refused, and with which code of ours: a number that nobody has. */
  refused(action: string, input: Input, code: string): Promise<void>
  /** These are not tried, and why. */
  skip(actions: readonly string[], why: Why, about?: Thing): void
  /** The first one for which it holds, or `missing` with the reason that the account has none. */
  pick<T>(list: readonly T[], is: (one: T) => boolean, what: Thing): any
  wait(seconds: number): Promise<void>
}

export interface Asks extends Pick<Here, 'read' | 'mark' | 'at'> {
  /** What was looked at and is not ours. It is the same set each time, so nothing is asked twice. */
  seen: Set<string>
}

export interface Ask {
  title: Words
  example: string
  pattern?: string
  /** Only when the connection signs in as a program. */
  isForProgram?: true
}

/**
 * What an action or a start is asked with, where the names of the fields do not say it: `{ filter: 'all' }`. As a function it gets one thing after the
 * other that the account has, with what somebody has named for the check. Null, or a value that is not there: it does not fit, such as a picture where a
 * workbook is needed. Of several, the next one is asked when nothing came with the one before.
 */
export type There = AskWith | readonly AskWith[]
type AskWith = JsonObject | ((thing: Readonly<Record<string, any>>, more: {
  /** So many days from now, as `2027-01-04T09:00:00.000Z`. */
  day(days: number): string
  /** The first value of such a field in anything that the account has. */
  any(field: string): Json | undefined
  /** Whose account it is. */
  account: { name: string; id: string }
}) => Readonly<Record<string, any>> | null)

export interface Round {
  /** What nobody can find out without a person, such as the channel in which the check may write. */
  asks?: Readonly<Record<string, Ask>>
  /** How something that an action has made is taken away again: from what the action gave, and from its input. Null: there is nothing to take away. */
  back: Readonly<Record<string, (made: any, input: any) => Act | readonly Act[] | Look | null>>
  /** Actions that make something which nobody can take away again. The check does them only when it is told that it may. Every other one that makes something stands in `back`. */
  lasts?: readonly string[]
  /**
   * What a person makes at the word of the check, by the name of the action that makes such a thing, or another one: all that carry our mark, with what `back`
   * takes. The check can end before it has seen them, so whoever takes things away looks for them too.
   */
  finds?: Readonly<Record<string, (asks: Asks) => Promise<readonly any[]>>>
  /** For a check that changes nothing, and looks at what is there (`around.ts`). By the names of actions and starts. */
  there?: Readonly<Record<string, There>>
  /** The field that says in which mailbox a program works. */
  mailboxIn?: string
  /** Requests that take something away and that no package can use, because the catalogue does not offer them. */
  tidies?: Readonly<Record<string, Pick<ActionDescription, 'right' | 'request' | 'input'> & Partial<ActionDescription>>>
  /** Where a company gives the fields their names itself, and how those begin that it adds beside the others. See `apart`. */
  ownNames?: readonly string[]
  ownFields?: RegExp
  run(here: Here): Promise<void>
}

const MARK = Symbol('missing')
/** Stands inside a text that was made with something that is missing. */
const SIGN = /missing:(\w+) ([^]*)/

/** Why something is missing, and what it is about: `before tasks.create`. */
export interface Lack {
  why: Why
  about: string | null
}

/** In place of what a step would have given. Whatever somebody takes from it is missing too, and `lacks` finds it in an input again. */
export function missing(from: Lack): any {
  const text = `missing:${from.why} ${from.about ?? ''}`
  return new Proxy(function () {}, {
    get(_, name) {
      if (name === MARK) return from
      // whoever awaits it gets it as it is
      if (name === 'then') return undefined
      if (name === Symbol.toPrimitive || name === 'toString') return () => text
      if (name === 'toJSON') return () => text
      if (name === Symbol.iterator) return function* () {}
      if (name === 'length') return 0
      return missing(from)
    },
    apply: () => missing(from),
    has: () => false,
    ownKeys: () => ['prototype'],
  })
}

const NEEDS = Symbol('needs')
/** A question about an answer that names something from a step before. When that is missing, the step is not asked at all. */
export const about = <T extends (value: any) => boolean>(needed: unknown, is: T): T => Object.assign(is, { [NEEDS]: needed })

/** What such a question names. */
export const needsOf = (is: unknown): unknown => (typeof is === 'function' ? (is as unknown as Record<symbol, unknown>)[NEEDS] : undefined)

/** Why something in this value is missing. Null: nothing is. */
export function lacks(value: unknown): Lack | null {
  if (typeof value === 'function') {
    const { [MARK]: lack, [NEEDS]: needed } = value as unknown as Record<symbol, unknown>
    // whatever stands behind something missing is missing too, and has no needs of its own
    return (lack as Lack | undefined) ?? (needed === undefined ? null : lacks(needed))
  }
  if (typeof value === 'string') {
    const [, why, about = ''] = SIGN.exec(value) ?? []
    return why === undefined ? null : { why: why as Why, about: about || null }
  }
  if (Array.isArray(value)) return value.map(lacks).find((one) => one !== null) ?? null
  if (typeof value === 'object' && value !== null) return lacks(Object.values(value))
  return null
}
/** The place at which a value is not as `wanted` says, or null. */
export function unlike(value: unknown, wanted: JsonLike | undefined, at: readonly string[] = []): string | null {
  if (wanted === undefined) return null
  const place = at.join('.')
  if (typeof wanted === 'function') return wanted(value) ? null : place
  if (Array.isArray(wanted)) {
    if (!Array.isArray(value) || value.length !== wanted.length) return place
    return wanted.map((one, index) => unlike(value[index], one, [...at, String(index)])).find((one) => one !== null) ?? null
  }
  if (typeof wanted === 'object' && wanted !== null) {
    if (typeof value !== 'object' || value === null || Array.isArray(value)) return place
    return Object.entries(wanted).map(([name, one]) => unlike((value as Record<string, unknown>)[name], one, [...at, name])).find((one) => one !== null) ?? null
  }
  return value === wanted ? null : place
}
