/**
 * What is for colleagues, in an answer to a visitor (docs/agents/for-colleagues.md): somebody without an account talks with the agent, and it has read the price
 * that the company pays itself. It hears of that once, before anybody has read its answer. The same for an answer that a later step sends as it stands.
 */
import { closedPage, type ForColleagues, INSTEAD_OF_A_LINK, KeptForColleagues, whyClosed } from '@nexgile/agent-spec/claims'
import type { UnfinishedText } from '../contracts/index.ts'

export interface TalkInsideParts {
  /** Its role and its instructions. */
  told: readonly string[]
  /** What the visitor has written. */
  said: readonly string[]
  /** What it has read up to now, as its model gets it. The list only grows. */
  read: readonly string[]
  /** For a link that works only for a time. */
  now: () => number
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
    return `The person has no account here and is somebody outside, and ${toldOf(found, 'your answer')} When it is for them all the same, give the same answer again.`
  }

  /** From where on nobody should read yet what it writes. Null: everything can be read. What a sentence says shows at its end. */
  waitsFrom(begun: string): { at: number; isForGood: boolean } | null {
    const kept = this.look()
    if (kept.isEmpty) return linkWaitsFrom(begun, kept)
    if (!begun.startsWith(this.fine)) this.fine = ''
    const rest = begun.slice(this.fine.length)
    // the last sentence can still go on
    const ended = /^.*[.!?:\n]["”»)]?(?=\s)/su.exec(rest)?.[0] ?? ''
    if (ended !== '' && kept.in([{ path: '', text: ended }]).length > 0) return { at: this.fine.length, isForGood: true }
    this.fine += ended
    return begun.length === this.fine.length ? null : { at: this.fine.length, isForGood: false }
  }

  private look(): KeptForColleagues {
    const { read, told, said, now } = this.parts
    if (this.kept?.of !== read.length) {
      this.kept = { of: read.length, is: new KeptForColleagues({ answers: read.flatMap(withoutMarks), told, said, now: now() }) }
      this.fine = ''
    }
    return this.kept!.is
  }
}

/** A link that is not written to its end yet: whether they can open the page, its end says. */
const LINK_BEGUN = /(?<![^\s(<"'“„«[])(?:https?:|www\.)\S*$/iu
/** Nothing that it has read is for colleagues, so only a link waits, and everything else is read at once. */
function linkWaitsFrom(begun: string, kept: KeptForColleagues): { at: number; isForGood: boolean } | null {
  const open = LINK_BEGUN.exec(begun)?.index ?? begun.length
  const [closed] = kept.linksIn(begun.slice(0, open))
  return closed ? { at: closed.start, isForGood: true } : open === begun.length ? null : { at: open, isForGood: false }
}

const WITHOUT_THAT = 'Write the whole answer again without that, and do not say that you leave something out.'
/** What it is, and what to write in its place. */
function toldOf(found: ReadonlyArray<Pick<ForColleagues, 'written' | 'from' | 'where' | 'why'>>, text: 'it' | 'your answer'): string {
  const [links, others] = [found.filter(({ from }) => from === 'link'), found.filter(({ from }) => from !== 'link')]
  const lines = (some: typeof found): string => [...new Set(some.map((one) => `- “${one.written}”: ${stoodThere(one)}`))].join('\n')
  const all = [...(others.length > 0 ? [`something in ${text} is for colleagues:\n${lines(others)}`] : []), ...(links.length > 0 ? [`a link in ${text} does not open for them:\n${lines(links)}`] : [])]
  return `${all.join('\nAnd ')}\n${others.length > 0 ? WITHOUT_THAT : 'Write the whole answer again.'}${links.length > 0 ? ` ${INSTEAD_OF_A_LINK}` : ''}`
}
/** Where the agent has read it, in its own words. */
const stoodThere = ({ from, where, why }: Pick<ForColleagues, 'from' | 'where' | 'why'>): string =>
  from === 'link' ? why ?? 'only colleagues can open it' :
  from === 'field' ? `you have read it in ${where === null ? 'a field' : `the field “${where}”`}, which is for colleagues`
  : where === null ? 'you have read it where only colleagues see it' : `where you have read it stands “${where}”`

/** What an agent hears about the letters in its answer that a later step sends as they stand. */
export function colleaguesInAnswer(found: readonly UnfinishedText[], now: number): string {
  const all = found.map(({ kind, written, read = null, inField }) => {
    const page = kind === 'closed_link' ? closedPage(written, now) : null
    return { written, where: read, from: kind === 'closed_link' ? ('link' as const) : inField ? ('field' as const) : ('words' as const), ...(page && { why: whyClosed(page) }) }
  })
  return `A later step sends your answer as it stands to somebody outside, and ${toldOf(all, 'it')} When whoever gets it may ${all.every(({ from }) => from === 'link') ? 'open' : 'know'} this, give the same answer again: a person reads it before it goes out.`
}
