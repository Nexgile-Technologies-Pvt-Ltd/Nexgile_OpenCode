/**
 * The signs of a chat whose values nobody keeps (CTL-13): the chat without a workspace brings its whole history with each message, and what was hidden in it is
 * a sign already. The letters of a sign come from its value and from a secret that only this chat has, so the same value gets the sign again that it had, and the
 * numbers go on where the history ends.
 */
import { createHmac } from 'node:crypto'
import type { ContentKind } from '../../contracts/index.ts'
import type { CaseRef, ValueToHide } from '../hidden-values.ts'
import { numbersFor, type Numbers } from '../numbers-of-values.ts'
import { HAS_SPELLINGS } from '../persons.ts'
import { signOf, signsIn, tagFrom } from '../signs.ts'
import { SignsHere, valueKeyOf } from './look.ts'

const lettersOf = (sign: string): string => sign.slice(0, -1).split(' ')[2]!

export class SignsOfChat extends SignsHere {
  private readonly standFor = new Map<string, string>()
  private readonly known = new Map<string, string>()
  private readonly last = new Map<ContentKind, number>()
  private readonly numbers = new Map<ContentKind, Numbers>()

  constructor(private readonly secret: string, history: readonly string[]) {
    super()
    for (const text of history) {
      for (const { sign, kind, number } of signsIn(text)) {
        this.known.set(`${kind} ${lettersOf(sign)}`, sign)
        this.last.set(kind, Math.max(this.last.get(kind) ?? 0, number))
      }
    }
  }

  override async signsFor(_: CaseRef, asked: readonly ValueToHide[]): Promise<string[]> {
    return asked.map((one) => {
      const key = valueKeyOf(one)
      const letters = tagFrom(createHmac('sha256', this.secret).update(key).digest())
      const name = `${one.kind} ${letters}`
      let sign = this.known.get(name)
      if (sign === undefined) {
        sign = signOf(one.kind, this.next(one), letters)
        this.known.set(name, sign)
      }
      this.given(sign, key)
      this.standFor.set(sign, one.value)
      return sign
    })
  }
  /** Of this message alone. */
  override async valuesOf(_: CaseRef, signs: readonly string[]): Promise<ReadonlyMap<string, string>> {
    return new Map(signs.flatMap((sign) => (this.standFor.has(sign) ? [[sign, this.standFor.get(sign)!] as const] : [])))
  }

  private next({ kind, value }: ValueToHide): number {
    let number: number
    let last: number
    if (HAS_SPELLINGS.has(kind)) {
      const numbers = this.numbers.get(kind) ?? numbersFor(kind, [], this.last.get(kind) ?? 0)
      this.numbers.set(kind, numbers)
      ;({ number, last } = numbers.numberFor(value))
    } else number = last = (this.last.get(kind) ?? 0) + 1
    this.last.set(kind, last)
    return number
  }
}
