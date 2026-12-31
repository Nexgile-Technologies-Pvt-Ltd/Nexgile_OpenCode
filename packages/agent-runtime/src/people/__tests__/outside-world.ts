/** People outside the company in the small company of `world.ts`: their page, a mail server that keeps every email, and the way of somebody from the email to the page. */
import type { AskedOutside, OutsidePerson } from '../../contracts/index.ts'
import { listOutside, type OutsideRow } from '../../store/index.ts'
import { InboxClockwork, type Mail, type Mailer, OutsideDesk, OutsideRules } from '../index.ts'
import { peopleWorld, type PeopleWorld, reasonQuestion, refundRequest } from './world.ts'

export interface Asked {
  runId: string
  id: string
  about: 'question' | 'approval'
}

export interface OutsideWorld {
  w: PeopleWorld
  desk: OutsideDesk
  rules: OutsideRules
  mails: Mail[]
  /** What the mail server says to the next emails, by their address: an error once, or `null` to take it. */
  answers: Map<string, Error>
  round(): Promise<unknown>
  question(outside: AskedOutside, change?: Partial<Parameters<typeof reasonQuestion>[2]>): Promise<Asked>
  approval(outside: AskedOutside, change?: Partial<Parameters<typeof refundRequest>[2]>): Promise<Asked>
  rows(asked: Asked): Promise<OutsideRow[]>
  states(asked: Asked): Promise<string[]>
  /** The page of whoever has got an email at this address, opened with its code. */
  enter(address: string): Promise<{ areaId: string; id: string; session: string }>
  sentTo(address: string): Mail[]
  clean(): Promise<void>
  drop(): Promise<void>
}

const KEYS = { current: 'one', keys: new Map([['one', new Uint8Array(32).fill(3)]]) }

export async function outsideWorld(): Promise<OutsideWorld> {
  const w = await peopleWorld()
  const mails: Mail[] = []
  const answers = new Map<string, Error>()
  const mailer: Mailer = {
    async send(mail) {
      const answer = answers.get(mail.to)
      answers.delete(mail.to)
      if (answer) throw answer
      mails.push(mail)
    },
    check: async () => {},
    async close() {},
  }
  w.deps.outside = { isOn: () => true, sends: true, keys: KEYS }
  const clock = { now: () => w.clock.now(), waitUntil: async () => new Promise<void>(() => {}) }
  const deps = { ...w.deps, outside: w.deps.outside, clock, get content() { return w.deps.content } }
  const desk = new OutsideDesk(deps, { questions: w.questions, approvals: w.approvals, mailer })
  const rules = new OutsideRules(w.deps)
  const first = { packages: null, seen: null, reason: 'Our suppliers look at prices.', actor: { kind: 'person', id: 'otto' } } as const
  await rules.allowDomain('finance', { domain: 'supplier.test', ...first })
  await rules.allowKinds('finance', { kinds: ['person', 'amount', 'text'], seen: null, reason: 'They know them.', actor: first.actor })
  const rows = async ({ about, id }: Asked) => await w.t.store.inArea('finance', (tx) => listOutside(tx, about, id), 'test')
  const sentTo = (address: string) => mails.filter(({ to }) => to === address)
  return {
    w, desk, rules, mails, answers, rows, sentTo,
    round: () => new InboxClockwork({ ...w.deps, clock: { now: clock.now, waitUntil: async () => {} } }, { mail: { mailer, address: 'https://agents.example.com/' } }).round(),
    async question(outside, change = {}) {
      const runId = await w.newRun()
      return { runId, about: 'question', id: (await w.questions.ask(reasonQuestion(w, runId, { outside, ...change }))).questionId }
    },
    async approval(outside, change = {}) {
      const runId = await w.newRun()
      return { runId, about: 'approval', id: (await w.approvals.ask(refundRequest(w, runId, { effect: 'compensated', outside, ...change }))).approvalId }
    },
    states: async (asked) => (await rows(asked)).map(({ state }) => state),
    async enter(address) {
      const mail = mails.findLast(({ to, text }) => to === address && text.includes('/answer/'))!
      const [, id, number, secret] = /https:\/\/agents\.example\.com\/answer\/finance#([\w-]+)\.(\d+)\.([\w-]+)/.exec(mail.text)!
      const link = { areaId: 'finance', id: id!, number: Number(number), secret: secret! }
      const sent = await desk.sendCode(link)
      if (sent.kind !== 'sent') throw new Error(`The code was ${sent.kind}`)
      const opened = await desk.open({ ...link, code: /(\d{3}) (\d{3})/.exec(sentTo(address).at(-1)!.text)!.slice(1).join('') })
      if (opened.kind !== 'opened') throw new Error(`The page was ${opened.kind}`)
      return { areaId: 'finance', id: link.id, session: opened.session }
    },
    async clean() {
      await w.sql`update approvals set state = 'withdrawn', ended_at = now(), next_at = null, signal_due = false where state = 'open'`
      await w.sql`update questions set state = 'withdrawn', ended_at = now(), next_at = null, signal_due = false where state = 'open'`
      for (const table of ['outside_mails', 'outside_people', 'notices', 'troubles']) await w.sql.unsafe(`delete from ${table}`)
      mails.length = 0
      answers.clear()
    },
    drop: () => w.drop(),
  }
}

/** The supplier with this number, as the package names them. */
export const supplier = (number: number, change: Partial<OutsidePerson> = {}): OutsidePerson => ({
  email: `offers-${number}@supplier.test`, name: `Supplier ${number}`, language: 'en', subject: 'Is this price right?', text: 'Please check the new price.', page: 'Is the price of order PO-2291 right?',
  facts: [{ label: 'Price', value: '4200.00 EUR' }, { label: 'Order', value: 'PO-2291' }], button: 'Yes, it is right', no: 'No, something is wrong', ...change,
})
export const suppliers = (count: number, change: Partial<OutsidePerson> = {}): OutsidePerson[] => Array.from({ length: count }, (_, index) => supplier(index + 1, change))
/** The question of `world.ts` asks for a reason, and "broken" is the yes here. */
export const asks = (people: OutsidePerson[], change: Partial<AskedOutside> = {}): AskedOutside => ({ from: 'Check of a new price', kinds: [], people, files: [], ...change })
