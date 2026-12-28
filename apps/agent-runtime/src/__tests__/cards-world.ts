/**
 * What people of finance are asked, with everything behind it that is there in a company (CHN-5, #1993): the program with its engine, gateway and record, the
 * example "refund", Ledgerly, and the made-up Slack and Teams of `infra/dev`, in which people press the buttons of the cards.
 */
import { readFileSync } from 'node:fs'
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { linkChannelPerson } from '@nexgile/agent-runtime/store'
import { openConnections } from '@nexgile/agent-runtime/store/testing'
import { DEV_ENTRA, DEV_SLACK_APP, type FakeApps, PEOPLE, slackUser, startFakeApps, type World } from '../../../../infra/dev/fake-apps.ts'
import { type FakeBusiness, startFakeBusiness } from '../../../../infra/dev/fake-business.ts'
import type { Program, ProgramOptions } from '../program.ts'
import type { Settings } from '../settings.ts'
import { addPerson, call, type TestCaller } from './callers.ts'
import { installedRelease } from './installed-release.ts'
import { SLACK, TEAMS } from './made-up-channels.ts'
import { createInstallation, type TestInstallation } from './test-program.ts'
import { until } from './test-runs.ts'
import { LEDGERLY_ENV, newInvoice, refundsOf, withLedgerly } from './undo-things.ts'

const EXAMPLE = join(import.meta.dir, '../../../../packages/agent-runtime/examples/refund')
/** Without an agent, so that no model is needed. After a no, finance says what happens now. */
const BY_PHONE = `id: by-phone
title: Refund what a customer asks for on the phone
time_zone: Europe/Berlin
case: { key: "\${input.number}", keep: 30d }
triggers: [{ id: by-hand, kind: manual }]
input:
  type: object
  properties:
    number: { type: string, title: Number of the letter, maxLength: 200 }
    invoiceId: { type: string, maxLength: 80 }
    amount: { type: string, format: decimal, currency: EUR }
  required: [number, invoiceId, amount]
steps:
  - id: book
    title: Book the refund
    kind: action
    action: book-refund
    with: { invoiceId: "\${input.invoiceId}", amount: "\${input.amount}", reason: late }
    on_failure:
      steps:
        - id: ask-finance
          title: Ask finance what happens now
          kind: ask
          to: role:finance-lead
          question: The refund for the invoice \${input.invoiceId} was not booked. What happens now?
          form:
            - { id: note, label: What happens now?, kind: text, required: true, max_length: 1000 }
            - { id: day, label: Until when?, kind: date }
          deadline: 48h
      then: stop
deadline: 5d
`
/** Many refunds on one day. What a limit does is tested where the limits are. */
const LIMIT = 'limit: { sum_of: "${input.amount}", currency: EUR, max: "5000.00", per: day, for: area }'

export type Chat = 'slack' | 'teams'
/** One message of the bot as it stands there now. */
export interface Shown {
  id: string
  /** Everything that somebody reads on it. */
  words: string
  /** The names of its buttons, without those that open a page. */
  buttons: string[]
}

export class CardsWorld {
  t!: TestInstallation
  business!: FakeBusiness
  mia!: TestCaller
  /** The settings as a program of its own reads them. */
  settings = ''
  private apps!: FakeApps
  private world!: World

  async open(change: (text: string) => string = (text) => text): Promise<void> {
    ;[this.business, this.apps] = await Promise.all([startFakeBusiness({ port: 0 }), startFakeApps({ port: 0 })])
    this.world = this.apps.openWorld()
    this.world.limits(false)
    const answers = `approvals: all, alsoForGood: true, questions: true, madeUp: '${this.world.url}'`
    const list = (settings: object) => Object.entries(settings).map(([name, value]) => `${name}: ${JSON.stringify(value)}`).join(', ')
    const channels = `    features: [chat, channels]\n    forTests: true\n    channels:\n      slack: { ${list(SLACK)}, botToken: { file: ./bot-token }, signingSecret: { file: ./signing-secret }, ${answers} }\n      teams: { ${list(TEAMS)}, secret: { file: ./teams-secret }, ${answers} }\n`
    this.t = await createInstallation((text) => (this.settings = change(withLedgerly(text, this.business).replace('    name: Finance\n', `$&${channels}`))))
    Object.assign(this.t.env, LEDGERLY_ENV)
    for (const [file, value] of [['bot-token', DEV_SLACK_APP.botToken], ['signing-secret', DEV_SLACK_APP.signingSecret], ['teams-secret', DEV_ENTRA.bot.clientSecret]] as const) await writeFile(join(this.t.folder, file), value)
  }

  /** The example, and Mia, who starts everything. She may decide too, but not about what she has started. */
  async begin(program: Program): Promise<void> {
    const files = new Map([...new Bun.Glob('**/*').scanSync(EXAMPLE)].map((file) => [file.replaceAll('\\', '/'), new Uint8Array(readFileSync(join(EXAMPLE, file)))]))
    const releaseId = await installedRelease(program, {
      files,
      add: { 'workflows/by-phone.yaml': BY_PHONE, 'policies/by-phone.cedar': 'permit (principal == Workflow::"by-phone", action == Action::"book-refund", resource);\n' },
      change: { 'ontology/actions/book-refund.yaml': [LIMIT, LIMIT.replace('5000.00', '900000.00')] },
    })
    const active = await program.runtime.releases.activate({ areaId: 'finance', releaseId, actor: { kind: 'person', id: 'test' }, reason: 'For a test' })
    if (active.kind === 'refused') throw new Error(active.message)
    await openConnections(program.runtime.store, 'finance', (await program.runtime.releases.load('finance', active.release.digest))!)
    this.mia = await this.linked(program, 'mia', 'slack', 'operator', 'finance-lead')
  }

  /** `more`: of a second program, or one behind another door to the database. */
  startProgram = (more: ProgramOptions = {}, settings?: Settings): Promise<Program> => this.t.start({ fetch: undefined, env: LEDGERLY_ENV, ...more }, settings)

  /** Where the chat programs send everything. */
  async sendTo(url: string): Promise<void> {
    const slack = `${url}/api/v1/channels/slack/finance`
    await this.world.do('slack', 'app', { request_url: slack, interactivity_url: slack, commands_url: slack })
    await this.world.do('teams', 'bot', { messaging_endpoint: `${url}/api/v1/channels/teams/finance` })
  }

  /** Somebody of the company who has written to the bot in this chat program and has shown who they are. */
  async linked(program: Program, key: string, chat: Chat, ...roles: string[]): Promise<TestCaller> {
    const person = await addPerson(program, PEOPLE.find((one) => one.key === key)!.name, { finance: roles })
    await this.link(program, person, key, chat)
    return person
  }
  async link(program: Program, person: { id: string }, key: string, chat: Chat): Promise<void> {
    await this.world.do(chat, 'say', { person: key, text: 'Hello' })
    let row: { id: string } | undefined
    await until(`${key} is known in ${chat}`, async () => (row = ((await this.t.owner`select id from channel_people where person_id is null and kind = ${chat}`) as Array<{ id: string }>)[0]) !== undefined)
    await until(`the bot has answered ${key}`, () => this.shown(chat, key).length > 0)
    await program.runtime.store.inArea('finance', (tx) => linkChannelPerson(tx, row!.id, person.id, new Date()))
  }

  newInvoice = (total = '9000.00'): Promise<string> => newInvoice(this.business, total)
  /** What was booked for this invoice, as Ledgerly says it. */
  bookedFor = (invoiceId: string): Array<{ amount: string }> =>
    refundsOf(this.business, invoiceId).length === 0 ? [] : (this.business.state() as unknown as { ledgerly: { refunds: Array<{ invoiceId: string; amount: string }> } }).ledgerly.refunds.filter((one) => one.invoiceId === invoiceId)

  async start(program: Pick<Program, 'url' | 'runtime'>, number: string, invoiceId: string, amount: string): Promise<string> {
    const { status, body } = await call(program as Program, this.mia, 'POST', '/api/v1/areas/finance/workflows/by-phone/runs', { input: { number, invoiceId, amount } })
    // 200: there is a run about this number already
    if (status !== 201 && status !== 200) throw new Error(`${status} ${JSON.stringify(body)}`)
    return body.runId
  }

  /** What the bot says to this person, the oldest first. */
  shown(chat: Chat, key: string): Shown[] {
    const person = PEOPLE.find((one) => one.key === key)!
    if (chat === 'slack') {
      const all = this.world.state('slack').channels as Array<{ type: string; members: string[]; messages: Array<{ ts: string; bot: boolean; deleted: boolean; text: string; blocks: Block[] | null }> }>
      const messages = all.find(({ type, members }) => type === 'im' && members.includes(slackUser(person)))?.messages ?? []
      return messages.filter(({ bot, deleted }) => bot && !deleted).map(({ ts, text, blocks }) => ({ id: ts, words: [text, ...textsIn(blocks)].join('\n'), buttons: buttonsOfSlack(blocks ?? []).map((one) => one.text!.text) }))
    }
    const all = this.world.state('teams').conversations as Array<{ person: string | null; messages: Array<{ id: string; from: string; deleted?: boolean; text: string; attachments?: Array<{ content: Card }> }> }>
    const messages = all.find((one) => one.person === key)?.messages ?? []
    return messages.filter(({ from, deleted }) => from === 'bot' && !deleted).map(({ id, text, attachments = [] }) => ({ id, words: [text, ...textsIn(attachments)].join('\n'), buttons: attachments.flatMap(({ content }) => buttonsOfTeams(content)) }))
  }

  /** The newest message to them with these words. */
  async card(chat: Chat, key: string, words: string, is: (one: Shown) => boolean = () => true, ms = 20_000): Promise<Shown> {
    let found: Shown | undefined
    await until(`${key} has a card in ${chat} with "${words}"`, () => (found = this.shown(chat, key).findLast((one) => one.words.includes(words) && is(one))) !== undefined, ms).catch((err: Error) => {
      throw new Error(`${err.message}. There is ${JSON.stringify(this.shown(chat, key).slice(-2))}`)
    })
    return found!
  }

  /** Presses the button with this name, after filling in the fields by their names on the card. What the chat program heard from the Runtime. */
  async press(chat: Chat, key: string, { id }: Pick<Shown, 'id'>, button: string, fields: Record<string, string> = {}): Promise<{ sent: boolean; status?: number }> {
    if (chat === 'teams') return this.world.do('teams', 'press', { person: key, id, button, inputs: fields }) as never
    const channel = (this.world.state('slack').channels as Array<{ messages: Array<{ ts: string; blocks: Block[] | null }> }>).find(({ messages }) => messages.some(({ ts }) => ts === id))!
    const blocks = channel.messages.find(({ ts }) => ts === id)!.blocks ?? []
    const pressed = buttonsOfSlack(blocks).find((one) => one.text!.text === button)
    if (!pressed) throw new Error(`There is no button "${button}"`)
    return this.world.do('slack', 'press', { person: key, ts: id, action_id: pressed.action_id, ...(Object.keys(fields).length > 0 && { inputs: fields }) }) as never
  }

  /** What the made-up chat programs have refused, because the real ones would. */
  refused = (): unknown[] => [...((this.world.state('slack').problems as unknown[]) ?? []), ...((this.world.state('teams').problems as unknown[]) ?? [])]

  async close(): Promise<void> {
    await this.t?.drop()
    await this.apps?.stop()
    await this.business?.stop()
  }
}

interface Block { type: string; text?: { text: string }; elements?: Block[]; action_id?: string; url?: string; [name: string]: unknown }
interface Card { actions?: Array<{ type: string; title: string }>; body?: unknown[]; [name: string]: unknown }

const buttonsOfSlack = (blocks: Block[]): Block[] => blocks.flatMap(({ type, elements = [] }) => (type === 'actions' ? elements.filter((one) => one.type === 'button' && !one.url) : []))
function buttonsOfTeams(card: unknown): string[] {
  if (Array.isArray(card)) return card.flatMap(buttonsOfTeams)
  if (typeof card !== 'object' || card === null) return []
  const { type, title } = card as { type?: string; title?: string }
  return [...(type === 'Action.Execute' || type === 'Action.Submit' ? [title!] : []), ...Object.values(card).flatMap(buttonsOfTeams)]
}
/** Every text, wherever it stands. */
function textsIn(value: unknown): string[] {
  if (Array.isArray(value)) return value.flatMap(textsIn)
  if (typeof value !== 'object' || value === null) return []
  return Object.entries(value).flatMap(([name, one]) => (typeof one === 'string' ? (['text', 'title', 'value', 'label', 'placeholder'].includes(name) ? [one] : []) : textsIn(one)))
}
