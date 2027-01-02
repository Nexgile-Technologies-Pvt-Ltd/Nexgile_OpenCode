/**
 * Whether a letter is here already that is the same as the one that comes now (docs/agents/the-same-letter.md): somebody has sent it to two of our addresses, or sends it once more.
 * `same-letter.ts` says what is in a letter, and this one finds it again.
 */
import { keysOf, type RunConnections } from '../connection-choices/index.ts'
import type { RuntimeKeys } from '../record/case-keys.ts'
import { keyedDigests } from '../ledger/keyed-digest.ts'
import { addLetterIn, type AreaTx, type LetterLike, LETTERS_KEPT_MS, listLettersLike, lockLetters, sha256 } from '../store/index.ts'
import { besideOf, type LetterIn, printOf, saysNothingMore } from './same-letter.ts'

/** Two that were written no further apart are one letter to two of our addresses. Later than that, somebody asks once more. */
export const ONE_LETTER_MS = 2 * 3_600_000
/** Somebody has pressed "Send" on the form twice, because nothing seemed to happen. A program that says something in the same words each time waits longer. */
export const PRESSED_TWICE_MS = 2 * 60_000
/** What became of these brought nobody an answer, so the same letter begins a run. */
const CAME_TO_NOTHING: ReadonlySet<string> = new Set(['failed', 'canceled', 'overdue'])

/** A letter with which something begins now. */
export interface LetterNow {
  letter: LetterIn
  workflow: { package: string; workflow: string }
  writtenAt: Date
  /** It came as an event, such as from a form, and not out of a mailbox: mails in the same words are often those of a program, and each of them means something new. */
  isEvent: boolean
}
export interface FoundBefore {
  /** The case of the same letter that came to another address. Null: there is none. */
  twin: LetterLike & { key: string } | null
  /** The last time that the same letter came. Null: it never did. */
  last: Pick<LetterLike, 'runId' | 'writtenAt'> | null
}

export class LettersIn {
  private readonly digests: ReturnType<typeof keyedDigests>
  constructor(keys: RuntimeKeys) {
    this.digests = keyedDigests(keys, 'letters that came in: digest')
  }

  /** Nobody else decides about the same letter until the transaction ends. */
  hold(tx: AreaTx, now: LetterNow): Promise<void> {
    return lockLetters(tx, this.printsOf(now))
  }

  async find(tx: AreaTx, now: LetterNow, at: Date): Promise<FoundBefore> {
    return this.among(now, await listLettersLike(tx, this.printsOf(now), { since: new Date(at.getTime() - LETTERS_KEPT_MS), at }))
  }

  keep(tx: AreaTx, { letter, workflow, writtenAt }: LetterNow, { at, ...place }: { runId: string; number: number; caseId: string; at: Date }): Promise<void> {
    const ofWorkflow = this.ofWorkflow(workflow)
    return addLetterIn(tx, { ...place, at, writtenAt, print: ofWorkflow(printOf(letter))[0]!, beside: besideOf(letter).map((one) => ofWorkflow(one)[0]!), way: ofWorkflow(letter.way)[0]! })
  }

  /** `all`: those with the same words of the same writer, the newest first. */
  private among({ letter, workflow, writtenAt, isEvent }: LetterNow, all: readonly LetterLike[]): FoundBefore {
    const ofWorkflow = this.ofWorkflow(workflow)
    const same = all.filter(({ beside }) => saysNothingMore(letter, (one) => ofWorkflow(one).some((digest) => beside.includes(digest))))
    const ways = new Set(ofWorkflow(letter.way))
    // over the same way it came a second time, as a program sends its messages: that is no letter to two addresses. Only a form gives one twice in a moment
    const sameWay = new Set(all.filter(({ way }) => ways.has(way)).map(({ caseId }) => caseId))
    const isNear = (one: LetterLike): boolean => Math.abs(one.writtenAt.getTime() - writtenAt.getTime()) <= (!sameWay.has(one.caseId) ? ONE_LETTER_MS : isEvent ? PRESSED_TWICE_MS : -1)
    const twin = same.find((one): one is LetterLike & { key: string } => one.key !== null && !CAME_TO_NOTHING.has(one.now.state) && isNear(one))
    return { twin: twin ?? null, last: same[0] ?? null }
  }

  private readonly printsOf = ({ letter, workflow }: LetterNow): string[] => this.ofWorkflow(workflow)(printOf(letter))
  /** With each key of the Runtime, that of the current one first. What two workflows know of the same letter has nothing in common. */
  private readonly ofWorkflow = ({ package: name, workflow }: LetterNow['workflow']) => (what: string): string[] => this.digests(sha256(JSON.stringify([name, workflow, what]))).map(({ digest }) => digest)
}

/** Whether a run works with what this start would work with: two brands of a company can have an address each, and an account each in the same system. */
export const isOfSameConnections = (a: RunConnections | null, b: RunConnections | null): boolean => Bun.deepEquals(keysOf(a), keysOf(b))
