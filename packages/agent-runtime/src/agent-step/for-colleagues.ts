/**
 * What is for colleagues, in an answer to a visitor (docs/agents/for-colleagues.md): somebody without an account talks with the agent, and it has read the price
 * that the company pays itself. It hears of that once, before anybody has read its answer. The same for an answer that a later step sends as it stands.
 */
import { type ForColleagues, KeptForColleagues } from '@nexgile/agent-spec/claims'
import type { UnfinishedText } from '../contracts/index.ts'

export interface TalkInsideParts {
  /** Its role and its instructions. */
  told: readonly string[]
  /** What the visitor has written. */
  said: readonly string[]
  /** What it has read up to now, as its model gets it. The list only grows. */
  read: readonly string[]
}

/** What the model gets of a system stands between two marks (`markAsData`), and inside them is often the JSON of it. */
const MARKS = /<(data-[\da-f]{16}) source="[^"]*">\n(.*?)\n<\/\1>/gsu
export function withoutMarks(text: string): string[] {
  const inside = [...text.matchAll(MARKS)].map(([, , one]) => one!)
  return inside.length === 0 ? [text] : inside
}

export class TalkInside {
  private kept: { of: number; is: KeptForColleagues } | null = null
  /** So much of the answer that is being written has been looked at, and nothing was there. */
  private fine = ''
  constructor(private readonly parts: TalkInsideParts) {}

  /** What the agent hears about its answer. Null: nothing in it is for colleagues, as far as what it has read says it. */
  wrongIn(text: string): string | null {
    const found = this.look().in([{ path: '', text }])
    if (found.length === 0) return null
    const lines = found.map((one) => `- “${one.written}”: ${stoodThere(one)}`)
    return `The person has no account here and is somebody outside, and something in your answer is for colleagues:\n${lines.join('\n')}\n${WITHOUT_THAT} When it is for them all the same, give the same answer again.`
  }

  /** From where on nobody should read yet what it writes. Null: everything can be read. What a sentence says shows at its end. */
  waitsFrom(begun: string): { at: number; isForGood: boolean } | null {
    const kept = this.look()
    if (kept.isEmpty) return null
    if (!begun.startsWith(this.fine)) this.fine = ''
    const rest = begun.slice(this.fine.length)
    // the last sentence can still go on
    const ended = /^.*[.!?:\n]["”»)]?(?=\s)/su.exec(rest)?.[0] ?? ''
    if (ended !== '' && kept.in([{ path: '', text: ended }]).length > 0) return { at: this.fine.length, isForGood: true }
    this.fine += ended
    return begun.length === this.fine.length ? null : { at: this.fine.length, isForGood: false }
  }

  private look(): KeptForColleagues {
    const { read, told, said } = this.parts
    if (this.kept?.of !== read.length) {
      this.kept = { of: read.length, is: new KeptForColleagues({ answers: read.flatMap(withoutMarks), told, said }) }
      this.fine = ''
    }
    return this.kept!.is
  }
}

const WITHOUT_THAT = 'Write the whole answer again without that, and do not say that you leave something out.'
/** Where the agent has read it, in its own words. */
const stoodThere = ({ from, where }: Pick<ForColleagues, 'from' | 'where'>): string =>
  from === 'field' ? `you have read it in ${where === null ? 'a field' : `the field “${where}”`}, which is for colleagues`
  : where === null ? 'you have read it where only colleagues see it' : `where you have read it stands “${where}”`

/** What an agent hears about the letters in its answer that a later step sends as they stand. */
export function colleaguesInAnswer(found: readonly UnfinishedText[]): string {
  const lines = found.map(({ written, read = null, inField }) => `- “${written}”: ${stoodThere({ from: inField ? 'field' : 'words', where: read })}`)
  return `A later step sends your answer as it stands to somebody outside, and something in it is for colleagues:\n${[...new Set(lines)].join('\n')}\n${WITHOUT_THAT} When whoever gets it may know this, give the same answer again: a person reads it before it goes out.`
}
