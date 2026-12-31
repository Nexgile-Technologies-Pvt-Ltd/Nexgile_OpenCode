/** The made-up chat program, and conversations in which the test answers. */
import type { AnswerFile } from '../../chat/index.ts'
import type { Asked, Said, TalkAgent, TalkAnswer, Talks, Turn } from '../talks.ts'

export * from '../../chat/testing/index.ts'

/** What an agent says, with everything else empty. */
export const saying = (text: string, more: Partial<TalkAnswer> = {}): TalkAnswer => ({ text, agent: 'Help desk', sources: [], files: [], link: null, seenBy: 'asker', ...more })

/** Conversations in which the test says what an agent answers. The same key gives the same turn, as those of the Runtime do. */
export class MadeUpTalks implements Talks {
  readonly said: Said[] = []
  readonly turns = new Map<string, { said: Said; conversation: string; turn: Turn }>()
  offered: TalkAgent[] = [{ id: 'help.desk', title: 'Help desk' }]
  /** Null: the agent works until the test answers by hand. */
  answer: ((said: Said) => Turn) | null = ({ text, seenBy }) => ({ kind: 'done', answer: saying(`About "${text}"`, { seenBy }) })
  refuses: string | null = null
  /** The files of answers, by `ref`, for `owner` alone. */
  readonly files = new Map<string, { owner: string; file: AnswerFile; bytes: Uint8Array }>()

  agents(): Promise<TalkAgent[]> {
    return Promise.resolve(this.offered)
  }

  async say(said: Said): ReturnType<Talks['say']> {
    if (this.refuses !== null) return { kind: 'refused', message: this.refuses }
    const there = this.turns.get(said.key)
    if (there) return { kind: 'taken', conversation: there.conversation, turn: said.key }
    for (const { bytes } of said.files) await bytes()
    this.said.push(said)
    const conversation = said.conversation ?? `talk-${this.turns.size + 1}`
    this.turns.set(said.key, { said, conversation, turn: this.answer?.(said) ?? { kind: 'works', answer: saying('', { seenBy: said.seenBy }) } })
    return { kind: 'taken', conversation, turn: said.key }
  }

  /** The agent has written so far, or is done with it. */
  now(text: string, turn: { kind: 'works'; waits?: 'for_person' | 'held' } | { kind: 'done' } = { kind: 'works' }): void {
    const last = [...this.turns.values()].at(-1)!
    last.turn = { ...turn, answer: saying(text, { seenBy: last.said.seenBy }) }
  }

  stop(_areaId: string, { personId, turn }: Asked): Promise<boolean> {
    const there = this.turns.get(turn)
    if (there?.turn.kind !== 'works' || there.said.person.id !== personId) return Promise.resolve(false)
    there.turn = { kind: 'stopped', answer: there.turn.answer }
    return Promise.resolve(true)
  }

  file(_areaId: string, personId: string, ref: string): ReturnType<Talks['file']> {
    const there = this.files.get(ref)
    return Promise.resolve(there?.owner === personId ? there : null)
  }

  turn(_areaId: string, { turn }: { turn: string }): Promise<Turn> {
    return Promise.resolve(this.turns.get(turn)?.turn ?? { kind: 'gone' })
  }
}
