/** What becomes of the other entries when somebody joins, splits or takes out (GRF-2). It is shown before the step is taken, and each line can be decided otherwise. */
import type { FileKind } from '../kinds.ts'
import { type Change, keyOf, type MapText, type MapTexts, titleOf } from './types.ts'

/**
 * `stays`: it says what it said. `follows`: it means the other thing from now on. `keeps`: it goes on counting what it counted, by another name. `out`: it goes out too.
 */
export type Choice = 'stays' | 'follows' | 'keeps' | 'out'
/** `same`: it says and gives what it did. `follows`: it names another entry now and means the same. `changes`: something else can come out of it. `unused`: nobody gets an answer out of it until somebody looks at it. */
export type Becomes = 'same' | 'follows' | 'changes' | 'unused' | 'out'
export type Why =
  /** A link between the two that are one now, and one that says the same as another one. */
  | 'between' | 'twice'
  /** A number: it counts all of the thing, another part says which ones there are, two parts have the field and nobody decided, another part has it, no part has it, nobody has read the fields. */
  | 'counts_all' | 'other_leader' | 'two_values' | 'other_part' | 'no_field' | 'not_known'
  /** It cannot be without the entry that goes. */
  | 'needs_it'
  /** It loses what it named, and goes on without it: a word, a lookup, a thing with other parts. */
  | 'without_it'
  /** Its query has the name of an entry that is not there any more. */
  | 'in_its_query'

export interface Effect {
  key: string
  kind: FileKind
  title: string
  becomes: Becomes
  choice: Choice
  /** What a person can choose. With one there is nothing to choose. */
  choices: readonly Choice[]
  why?: Why
}
export type Choices = Readonly<Record<string, Choice>>
export interface Plan extends Change { effects: readonly Effect[] }

/** The steps of a plan come together here: who says what at the end, and who goes. */
export class Draft {
  readonly #put = new Map<string, MapText>()
  readonly #out = new Set<string>()
  readonly effects: Effect[] = []
  constructor(readonly map: MapTexts, private readonly choices: Choices) {}

  now(key: string): MapText | undefined { return this.#out.has(key) ? undefined : (this.#put.get(key) ?? this.map.get(key)) }
  put(text: MapText): void { this.#put.set(keyOf(text), text); this.#out.delete(keyOf(text)) }
  out(key: string): void { this.#put.delete(key); if (this.map.has(key)) this.#out.add(key) }
  isOut(key: string): boolean { return this.#out.has(key) }

  /** What the person chose among these, or the first one. */
  choose<C extends Choice>(text: MapText, choices: readonly [C, ...C[]]): C {
    const chosen = this.choices[keyOf(text)]
    return choices.find((one) => one === chosen) ?? choices[0]
  }
  say(text: MapText, effect: Pick<Effect, 'becomes' | 'choice' | 'why'> & { choices?: readonly Choice[] }): void {
    const { why, choices = [effect.choice], ...rest } = effect
    this.effects.push({ key: keyOf(text), kind: text.kind, title: titleOf(text), ...rest, choices, ...(why && { why }) })
  }
  plan(): Plan { return { put: [...this.#put.values()], out: [...this.#out], effects: this.effects } }
}
