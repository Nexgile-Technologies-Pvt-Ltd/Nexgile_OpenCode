/**
 * Finds the same case with other names (EVA-6). Two cases are the same when the same came in and the systems and people said the same, once whoever
 * and whatever is of a person is only counted: the first customer, the second one, the third day. Then one of them is enough for a set of tests.
 */
import { createHash } from 'node:crypto'
import type { Json } from '../contracts/index.ts'
import { canonicalJson } from '../ledger/key.ts'
import { datesIn, type Day, dayNumber } from './dates.ts'
import type { MadeUpCase } from './made-up-case.ts'
import { mapTexts, partsOf, type Piece } from './marks.ts'
import { wordsOfName } from './names.ts'
import { compactOf, fold, phoneOf } from './spelling.ts'

export interface FormOfCase {
  /** Everything that came in, without who it was. */
  came: string
  /** What systems, other packages and people said, by what they were asked. */
  said: ReadonlyMap<string, string>
  /** How it ended and what was done, without the words that an agent wrote. */
  ended: string
}

/** The time behind a date, as programs write it: `T09:41:07.123Z`. */
const CLOCK = /^[T ]\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})?/
/** Whether somebody is a woman or a man, and has a title, says nothing about the case. */
const TITLES = /(?<!\p{L})(?:(?:sehr )?(?:geehrter?|liebe[rs]?|dear)\s+)?(?:(?:herrn?|frau|mr|mrs|ms|miss|dr|prof|sir|madam|von|van|de|der|den|zu)\.?\s*)+(?=<name)/gu
/** Such a text is written by somebody, and never twice the same. */
const isWritten = (value: Json): boolean => typeof value === 'string' && /\s/.test(value.trim()) && value.length > 40

class Counted {
  private readonly people: Array<Set<string>> = []
  private readonly values = new Map<string, number>()
  private readonly made: string[]

  constructor(private readonly near: Day, private readonly order: MadeUpCase['state']['order'], private readonly pieces: readonly Piece[], names: MadeUpCase['state']['names']) {
    this.made = [...new Set(names.map(([, { made }]) => fold(made)))].filter((word) => word.length > 2)
  }

  /** The number of a person whose name has these words. `Klein` is Petra Klein, and Uwe Klein is of her family. */
  private person(words: readonly string[]): string {
    const own = new Set(words)
    const same = this.people.findIndex((one) => own.isSubsetOf(one) || one.isSubsetOf(own))
    if (same >= 0) {
      for (const word of own) this.people[same]!.add(word)
      return `<name ${same + 1}>`
    }
    const kin = this.people.findIndex((one) => !own.isDisjointFrom(one))
    this.people.push(own)
    return `<name ${this.people.length}${kin >= 0 ? ` of ${kin + 1}` : ''}>`
  }
  private value(kind: string, key: string): string {
    const id = `${kind}\n${key}`
    if (!this.values.has(id)) this.values.set(id, this.values.keys().filter((one) => one.startsWith(`${kind}\n`)).toArray().length + 1)
    return `<${kind} ${this.values.get(id)}>`
  }

  private piece({ kind, real, made }: Piece): string {
    switch (kind) {
      case 'name': case 'by_hand': {
        const words = wordsOfName(made).map(fold)
        return words.length === 0 ? this.value(kind, compactOf(made)) : this.person(words)
      }
      case 'email': case 'user_name': {
        const [box = '', domain] = fold(made).split('@')
        const words = this.made.filter((word) => box.includes(word))
        return `${words.length === 0 ? this.value('mailbox', box) : this.person(words)}${domain === undefined ? '' : `@${this.value('domain', domain)}`}`
      }
      case 'date': return this.days(real)
      case 'phone': return this.value(kind, phoneOf(made).national)
      default: return this.value(kind, compactOf(made))
    }
  }
  /** A date as its distance to the day on which the case began. */
  private days(text: string): string {
    let out = ''
    let at = 0
    for (const { start, end, day } of datesIn(text, { order: this.order, near: this.near })) {
      out += `${text.slice(at, start)}<day ${dayNumber(day) - dayNumber(this.near)}>`
      at = end + (CLOCK.exec(text.slice(end))?.[0].length ?? 0)
    }
    return out + text.slice(at)
  }

  text(text: string): string {
    let after = false
    const out = partsOf(text).map((part) => {
      if (typeof part === 'string') return this.days(after ? part.replace(CLOCK, '') : part)
      after = this.pieces[part]!.kind === 'date'
      return this.piece(this.pieces[part]!)
    }).join('')
    return out.toLowerCase().replace(/\s+/g, ' ').trim().replace(TITLES, '').replace(/(<address \d+>)(?:[\s,;]*<address \d+>)+/g, '$1')
  }
  of(value: Json): string {
    // the first one that is counted is the same in both, whatever order a system gives its fields
    return canonicalJson(mapTexts(JSON.parse(canonicalJson(value)) as Json, (text) => this.text(text)))
  }
}

const digest = (text: string): string => createHash('sha256').update(text).digest('base64url')

export function formOf({ shape, data, state: { pieces, names, order, near } }: MadeUpCase): FormOfCase {
  const counted = new Counted(near, order, pieces, names)
  const came = counted.of({ workflow: shape.workflow, person: shape.person ? [...shape.person.roles].sort() : null, input: data.input, kept: shape.kept.map((one, at) => ({ ...one, ...data.kept[at] })) as Json })
  const said = new Map<string, string>()
  const heard = (asked: Json, answered: Json): void => void said.set(digest(counted.of(asked)), digest(counted.of(answered)))
  for (const [at, { kind, id, code = null }] of shape.recorded.entries()) heard([kind, id, data.recorded[at]!.with ?? null], [code, data.recorded[at]!.gave ?? null])
  for (const [at, { package: of, kind, id, code = null }] of (shape.others ?? []).entries()) heard([of, kind, id, data.others![at]!.with ?? null], [code, data.others![at]!.gave ?? null])
  // a step can be asked more than once
  const times = new Map<string, number>()
  const again = (step: string): number => (times.set(step, (times.get(step) ?? 0) + 1), times.get(step)!)
  for (const [at, { step, by = null, answer = null }] of shape.answers.entries()) heard(['answer', step, again(step)], [by, answer, data.answers[at]!.value ?? null])
  for (const [at, { step }] of (shape.events ?? []).entries()) heard(['event', step, again(step)], [data.events![at]!.brings ?? null])
  const { result = null, state = null, actions } = shape.expect
  const done = actions.map(({ action, times: count }, at) => [action, count, Object.fromEntries(Object.entries(data.expect.actions[at]!.with ?? {}).filter(([, value]) => !isWritten(value)))])
  return { came: digest(came), said, ended: digest(counted.of([result, state, done] as Json)) }
}

/** Whether both heard the same wherever both have asked the same. An agent asks one time more than the other. */
const heardTheSame = (a: FormOfCase['said'], b: FormOfCase['said']): boolean => a.entries().every(([asked, answered]) => !b.has(asked) || b.get(asked) === answered)

export interface Double {
  /** The case whose double this is, by its place. */
  of: number | null
  /** Another case in which the same came in, and that ended in another way. */
  otherwise: number | null
}
/** `isBetter`: whether to keep this one of two that are the same, such as one about which a person has said something. The first one stays when both are as good. */
export function doublesIn(cases: ReadonlyArray<{ form: FormOfCase; isBetter?: boolean } | null>): Double[] {
  const out: Double[] = cases.map(() => ({ of: null, otherwise: null }))
  const inOrder = [...cases.entries()].flatMap(([at, one]) => (one ? [{ at, ...one }] : [])).sort((a, b) => Number(b.isBetter ?? false) - Number(a.isBetter ?? false) || a.at - b.at)
  for (const same of Map.groupBy(inOrder, ({ form }) => form.came).values()) {
    const kept: typeof same = []
    for (const one of same) {
      const alike = kept.filter(({ form }) => heardTheSame(form.said, one.form.said))
      const first = alike.find(({ form }) => form.ended === one.form.ended)
      if (first) out[one.at] = { of: first.at, otherwise: null }
      else {
        if (alike[0]) out[one.at] = { of: null, otherwise: alike[0].at }
        kept.push(one)
      }
    }
  }
  return out
}
