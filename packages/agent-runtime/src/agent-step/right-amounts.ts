/**
 * "You have paid 84.03 euros", and that is without the tax (docs/agents/right-amounts.md). An agent that talks with somebody hears of it once, before anybody has
 * read its answer. The same for an answer that a later step sends, or out of which it takes the money.
 */
import { AmountsRead, asksForNet, type WrongAmount } from '@nexgile/agent-spec/claims'
import type { UnfinishedText } from '../contracts/index.ts'
import { howToSayIt, toldOfAmount } from '../gateway/told-of-amounts.ts'
import { withoutMarks } from './for-colleagues.ts'

export interface TalkAmountsParts {
  /** Its role and its instructions. */
  told: readonly string[]
  /** What the person has written. */
  said: readonly string[]
  /** What it has read up to now, as its model gets it. The list only grows. */
  read: readonly string[]
}
/** An amount that is not whole yet: "You get 84" can go on with ".03 euros". */
const BEGUN = /(?:(?:\p{Sc}|(?<!\p{L})[A-Z]{3})[\s\u00a0]?)?\d[\d.,'’]{0,20}(?:[\s\u00a0]\p{L}{0,7})?$/u

export class TalkAmounts {
  private kept: { of: number; is: AmountsRead } | null = null
  private readonly wantsNet: boolean
  constructor(private readonly parts: TalkAmountsParts) {
    this.wantsNet = parts.said.slice(-3).some(asksForNet)
  }

  /** What the agent hears about its answer. Null: no amount in it is another one than it says, as far as what it has read says it. */
  wrongIn(text: string): string | null {
    const found = this.look()?.in([{ path: '', text }]).filter((one) => this.counts(one)) ?? []
    if (found.length === 0) return null
    return `An amount in your answer is something else than it says:\n${linesOf(found)}\n${howToSayIt(found)} Write the whole answer again. When it is right as it stands, give the same answer again.`
  }

  /** From where on nobody should read yet what it writes. Null: everything can be read. */
  waitsFrom(begun: string): { at: number; isForGood: boolean } | null {
    const kept = this.look()
    if (!kept || kept.isEmpty) return null
    const first = kept.firstIn(begun, (one) => this.counts(one))
    if (first) return first
    const open = BEGUN.exec(begun)
    return open && { at: open.index, isForGood: false }
  }

  private counts({ is }: Pick<WrongAmount, 'is'>): boolean {
    return is !== 'without_tax' || !this.wantsNet
  }

  private look(): AmountsRead | null {
    const { read, told, said } = this.parts
    if (read.length === 0) return null
    if (this.kept?.of !== read.length) this.kept = { of: read.length, is: new AmountsRead({ answers: read.flatMap(withoutMarks), told, said }) }
    return this.kept.is
  }
}

const linesOf = (found: ReadonlyArray<Pick<WrongAmount, 'written' | 'is' | 'field' | 'right'>>): string => [...new Set(found.map((one) => `- “${one.written}”: ${toldOfAmount(one)}`))].join('\n')

/** What an agent hears about an answer that a later step sends, or out of which it takes the money. */
export function amountsInAnswer(texts: readonly UnfinishedText[]): string {
  const found = texts.map(({ written, read = null, is = null, amountIs = 'without_tax' }) => ({ written, field: read, right: is, is: amountIs }))
  return `A later step goes on with your answer as it stands, and an amount in it is something else than it says:\n${linesOf(found)}\n${howToSayIt(found)} When it is right as it stands, give the same answer again: a person looks at it then before it happens.`
}
