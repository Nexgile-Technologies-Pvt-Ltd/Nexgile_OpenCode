/**
 * DOR-6 (#2311): one task, with a plan, a question, an approval, a change and a report, says the same in Slack and in Microsoft Teams: the same words in the
 * same order, and the same buttons. Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { expect, setDefaultTimeout, test } from 'bun:test'
import { chatWorld, type ChatFake, type Shown } from '../../../../test/helpers/chat-world.ts'
import { slackChat } from '../../../../test/helpers/slack-chat.ts'
import { teamsChat } from '../../../../test/helpers/teams-chat.ts'
import { placeInRoom } from '../kinds.ts'
import { enqueueSend } from '../queue.ts'
import { wantMessage } from '../store.ts'

setDefaultTimeout(120_000)
const TASK = 'Repair the total of orders with a voucher'

/** What a person reads and can press, without what is a part of how each program draws it: signs of a quote and of code, the ends of lines, and names that a test makes up. */
const contentOf = (tag: string, { text, buttons }: Shown): { text: string; buttons: string[] } => ({
  text: text.replaceAll(new RegExp(`${tag}(?:-[a-z0-9]+)+`, 'g'), 'made-up').replaceAll('`', '').replaceAll(/^> ?/gm, '').replaceAll(/\s+/g, ' ').trim(),
  buttons: buttons.map(({ label }) => label),
})

/** Everything that the bot shows, each time that something has changed. */
async function told<F extends ChatFake>(tag: string, make: (now: () => number) => F | Promise<F>): Promise<Array<{ step: string; shown: ReturnType<typeof contentOf>[] }>> {
  const W = await chatWorld(tag, make)
  const steps: Array<{ step: string; shown: ReturnType<typeof contentOf>[] }> = []
  try {
    await W.link(W.who.dana, W.T.P.dana)
    const where = await W.newRoom('money', false)
    await W.hear(W.fake.added(where))
    const { id, version } = await W.room(where)
    await W.api(W.T.P.admin, 'PATCH', `/chat-rooms/${id}`, { repositoryId: W.T.repos.app.id, shows: { code: true, reports: true, cost: true }, version })
    const at = W.fake.thread(where, 'one')
    const now = (step: string) => void steps.push({ step, shown: W.fake.shown(at).map((one) => contentOf(tag, one)) })
    const says = async (text: string) => {
      W.T.w.clock.now += 1_000
      await W.hear(W.fake.write({ by: W.who.dana, in: at, text }))
    }
    await says(TASK)
    now('started')
    const thread = W.last()
    await W.says({ plan: [{ text: 'Read the *code* <b>', state: 'done' }, { text: 'Repair it', state: 'now' }] } as never)
    await W.later(15_000)
    now('has a plan')
    await W.says(W.T.report('blocked', 'x', { text: 'Which **rate** holds for `AT`?', suggestions: ['The old one', 'The new one'] }))
    now('asks')
    await W.hear(W.fake.press(W.who.dana, at, W.fake.shown(at).at(-1)!, 'The old one'))
    now('is answered')
    await W.asksFor([{ id: 'ask-1', action: 'run', what: 'bun test cart\nbun test orders', reason: 'To see that it is right' }])
    now('wants to run something')
    await W.hear(W.fake.press(W.who.dana, at, W.fake.shown(at).at(-1)!, 'Approve once'))
    now('is allowed')
    await says('status')
    now('says how it is')
    thread.inside = { changes: { ok: true, what: 'changes', files: [{ path: 'src/cart.ts', added: 12, removed: 3 }] as never, more: false, base: 'main' }, now: { ok: true, what: 'now', report: { text: 'The total is right.\n\n| Country | Total |\n| --- | --- |\n| AT | 9.90 |\n\n- one\n- two' }, asks: [] } }
    await W.says({ ...W.T.report('finished', 'The total is right.\n\n| Country | Total |\n| --- | --- |\n| AT | 9.90 |\n\n- one\n- two'), pr: { number: 7, url: 'https://github.com/acme/app/pull/7', state: 'open', checks: 'passing' }, budget: { usd: 5, base: 5, spentUsd: 0.77 } } as never)
    now('is finished')
    await says('And the footer')
    await says('stop')
    now('is stopped')
    // what the platform says first, such as the report about an incident, begins a thread of its own in the channel
    const to = { programId: W.programId, place: placeInRoom(W.fake.kind.kind, { outsideId: where.id, isPrivate: false })! }
    await W.T.w.t.db.withOrg(W.T.A, async (tx) => {
      await wantMessage(tx, { ...to, slot: 'first', kind: 'say', content: { text: '**The shop is down.** [Open the incident](https://app.nexgile.test/i/1)' } }, new Date(W.T.w.clock.now))
      await enqueueSend(tx, to)
    }, { name: 'test.first' })
    await W.settle()
    steps.push({ step: 'says something first', shown: W.fake.begun!(where).slice(-1).map((one) => contentOf(tag, one)) })
    expect(W.errors).toEqual([])
  } finally {
    await W.close()
  }
  return steps
}

test('the same task says the same in Slack and in Microsoft Teams, with the same buttons', async () => {
  const slack = await told('sameslack', (now) => slackChat(now))
  const teams = await told('sameteams', (now) => teamsChat(now))
  expect(slack.map(({ shown }) => shown.length)).not.toContain(0)
  expect(slack.at(-2)!.shown.flatMap(({ buttons }) => buttons).length).toBeGreaterThan(5)
  expect(teams).toEqual(slack)
  expect(teams.at(-1)!.shown[0]!.text).toStartWith('The shop is down.')
})
