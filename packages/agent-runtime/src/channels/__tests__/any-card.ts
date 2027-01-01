/** A card with every kind of field, for the chat programs: what the test puts on it stands there, whatever waits. */
import { refundRequest } from '../../people/__tests__/world.ts'
import { setAskingChannels } from '../../store/index.ts'
import type { AskNow, Asks, AskTaken } from '../asks.ts'
import type { AskCard, CardField } from '../../chat/index.ts'
import type { ChannelWorld } from './world.ts'

export const FIELDS: CardField[] = [
  { name: 'why', kind: 'text', label: 'Why? The record keeps this.', longest: 2000, isLong: true },
  { name: 'amount', kind: 'text', label: 'How much? (EUR)', hint: 'Without a sign between the thousands: 1250.50', longest: 3000, isRequired: true, value: '12.50' },
  { name: 'address', kind: 'choice', label: 'Which address?', options: [{ value: '0', label: 'the old one' }, { value: '1', label: 'the new one, with <b> & ünï' }], isRequired: true },
  { name: 'how', kind: 'choices', label: 'How?', options: [{ value: '0', label: 'by mail' }, { value: '1', label: 'by phone' }, { value: '2', label: 'by letter' }], value: '0,2' },
  { name: 'where', kind: 'choices', label: 'Where?', options: Array.from({ length: 12 }, (_, n) => ({ value: String(n), label: `Place ${n}` })) },
  { name: 'call@day', kind: 'date', label: 'Call at, day' },
  { name: 'call@time', kind: 'time', label: 'Call at, time' },
]

export const ANY_CARD: AskCard = {
  title: 'Book a refund: EUR 12,500.00', asked: 'finance lead is asked', rows: [{ name: 'Case', value: 'INV-3141, sent back broken' }, { name: 'Left today', value: 'EUR 30,000.00 before, EUR 17,500.00 after a yes' }, { name: 'Until', value: '6 Jan 2027, 10:00' }],
  notes: ['This cannot be undone.'], fields: FIELDS,
}

export class AnyCard implements Asks {
  now: AskNow
  answered: Array<{ answer: string; fields: Readonly<Record<string, string>>; saw: string }> = []
  takes: () => AskTaken = () => ({ kind: 'taken' })

  constructor(card: AskCard = ANY_CARD) {
    this.now = this.open(card)
  }

  open(card: AskCard): AskNow {
    return { kind: 'open', card, link: 'https://agents.acme.test/areas/finance/inbox/a1', about: 'the same', answers: [{ answer: 'yes', label: 'Yes, once, with these values', isMain: true }, { answer: 'no', label: 'No' }], saw: 'what stands there' }
  }

  over(said: string, isOwn = true): void {
    this.now = { kind: 'over', card: { title: 'Book a refund: EUR 12,500.00', asked: null, text: said, rows: [{ name: 'Case', value: 'INV-3141, sent back broken' }], notes: [], fields: [] }, said, isOwn, link: 'https://agents.acme.test/areas/finance/inbox/a1' }
  }

  look(): Promise<AskNow> {
    return Promise.resolve(this.now)
  }

  answer(_asked: unknown, given: { answer: string; fields: Readonly<Record<string, string>>; saw: string }): Promise<AskTaken> {
    this.answered.push(given)
    const taken = this.takes()
    if (taken.kind === 'taken') this.over('Ada said yes at 09:14.')
    return Promise.resolve(taken)
  }
}

let count = 0
/** Something waits for ada, who gets a card for it. */
export async function asksAda(w: Pick<ChannelWorld, 't' | 'clock' | 'approvals' | 'newRun'>, kind: string): Promise<string> {
  await w.t.store.inArea('finance', (tx) => setAskingChannels(tx, [kind], w.clock.now()))
  return (await w.approvals.ask(refundRequest(w, await w.newRun(), { requestKey: `any/${(count += 1)}` }))).approvalId
}
