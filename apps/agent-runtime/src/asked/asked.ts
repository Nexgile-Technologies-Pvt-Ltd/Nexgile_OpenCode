/** What this program keeps for agents of other platforms that ask ours (OPN-4): the keys of the cards, and what was refused. */
import type { Clock } from '@nexgile/agent-runtime/contracts'
import type { RuntimeKeys } from '@nexgile/agent-runtime/record'
import { noteRefusal, type Refusal, type Store } from '@nexgile/agent-runtime/store'
import { errorWords, type Log } from '../log.ts'
import { CardSigner } from './card.ts'

type Refused = Pick<Refusal, 'address' | 'key' | 'code' | 'message'>
/** Whoever is refused all the time costs one row and one write in this time. */
const WRITE_EVERY_MS = 1_000

export class Asked {
  readonly cards: CardSigner
  private readonly waiting = new Map<string, { area: string; refused: Refused; count: number }>()

  constructor(private readonly base: { store: Store; clock: Clock; log: Log; keys: RuntimeKeys }) {
    this.cards = new CardSigner(base.keys)
  }

  /** Counts it for the people of the area. Nobody waits for that. */
  noteRefusal(area: string, refused: Refused): void {
    const id = JSON.stringify([area, refused.address, refused.key, refused.code])
    const there = this.waiting.get(id)
    if (there) {
      there.count++
      there.refused = refused
      return
    }
    this.waiting.set(id, { area, refused, count: 0 })
    void this.write(area, refused, 1)
    setTimeout(() => {
      const { count, refused: last } = this.waiting.get(id)!
      this.waiting.delete(id)
      if (count > 0) void this.write(area, last, count)
    }, WRITE_EVERY_MS).unref()
  }

  private async write(area: string, refused: Refused, count: number): Promise<void> {
    const { store, clock, log } = this.base
    await store.inArea(area, (tx) => noteRefusal(tx, { ...refused, count, at: clock.now() }), 'a2a.refused').catch((err: unknown) => log.warn('refusal_not_counted', { area, ...errorWords(err) }))
  }
}
