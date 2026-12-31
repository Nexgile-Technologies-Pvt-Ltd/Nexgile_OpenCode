/**
 * DOR-5: the made-up Slack of the stack (`infra/dev/fake-apps.ts`, port 4145; docs/cloud/local-stack.md, "Fake chat programs"), as its people use it.
 * It is one for all tests, so only one test at a time uses it.
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect } from '@playwright/test'
import { REPO_ROOT } from './people.ts'

const ADDRESS = 'http://127.0.0.1:4145'
/** Where the made-up Slack of the stack answers, from `infra/.env.local`. */
export const MADE_UP_SLACK: string = (() => {
  try {
    const port = /^NEXGILE_DEV_CHATS_PORT=(\d+)/m.exec(readFileSync(join(REPO_ROOT, 'infra', '.env.local'), 'utf8'))?.[1]
    return port ? `http://127.0.0.1:${port}` : ADDRESS
  } catch {
    return ADDRESS
  }
})()

export interface SlackButton { id: string; words: string; link: string | null }
export interface SlackMessage {
  ts: string
  thread: string | null
  user: string
  /** Only this person sees it. */
  only: string | null
  /** Everything that stands in it, with its blocks. */
  text: string
  blocks: Array<Record<string, unknown>>
  files: string[]
  buttons: SlackButton[]
}
interface RawMessage { ts: string; thread: string | null; user: string; bot?: boolean; only: string | null; text: string; blocks: Array<Record<string, unknown>> | null; files: string[]; deleted?: boolean }
interface RawState { channels: Array<{ id: string; name: string; type: string; members: string[]; messages: RawMessage[] }>; homes: Record<string, { blocks: Array<Record<string, unknown>> }>; opened: unknown[]; problems: string[] }

async function call<T>(method: 'GET' | 'POST', path: string, body?: object): Promise<T> {
  const answer = await fetch(`${MADE_UP_SLACK}/_dev${path}`, { method, ...(body && { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }) })
  const text = await answer.text()
  if (!answer.ok) throw new Error(`the made-up Slack answered ${answer.status} to ${path}: ${text.slice(0, 300)}`)
  return JSON.parse(text) as T
}

/** Every text in blocks, in the order in which it stands there. A Markdown block reads as Slack shows it, without the signs that keep its words as they were typed. */
export function wordsOf(value: unknown): string {
  if (Array.isArray(value)) return value.map(wordsOf).filter(Boolean).join('\n')
  if (typeof value !== 'object' || value === null) return ''
  if ((value as { type?: string }).type === 'markdown') return String((value as { text?: unknown }).text).replaceAll('**', '').replace(/\\([\\`*_{}[\]()<>#+\-.!|~@])/g, '$1')
  const { text, elements, accessory, fields, element, label } = value as Record<string, unknown>
  return [typeof text === 'string' ? text : wordsOf(text), wordsOf(fields), wordsOf(elements), wordsOf(accessory), wordsOf(label), wordsOf(element)].filter(Boolean).join('\n')
}

export function buttonsOf(value: unknown): SlackButton[] {
  if (Array.isArray(value)) return value.flatMap(buttonsOf)
  if (typeof value !== 'object' || value === null) return []
  const one = value as { type?: string; action_id?: string; text?: { text: string }; url?: string; elements?: unknown; accessory?: unknown }
  if (one.type === 'button') return [{ id: one.action_id!, words: one.text!.text, link: one.url ?? null }]
  return [...buttonsOf(one.elements), ...buttonsOf(one.accessory)]
}

const shown = ({ ts, thread, user, only, text, blocks, files }: RawMessage): SlackMessage => ({ ts, thread, user, only, text: blocks ? wordsOf(blocks) : text, blocks: blocks ?? [], files, buttons: buttonsOf(blocks ?? []) })

export const slack = {
  reset: () => call<unknown>('POST', '/reset', {}),
  /** Somebody does something: the commands of `GET /_dev`. */
  does: <T = { channel: string; ts: string; sent: boolean }>(command: string, input: object) => call<T>('POST', `/slack/${command}`, input),
  state: () => call<RawState>('GET', '/state?service=slack'),
  /** What stands in a channel, or in the direct messages of the app with somebody (their number). */
  async messages(place: string): Promise<SlackMessage[]> {
    const { channels } = await slack.state()
    const channel = channels.find((one) => one.name === place || one.id === place)
    if (!channel) throw new Error(`the made-up Slack has no channel ${place}`)
    return channel.messages.filter((one) => !one.deleted).map(shown)
  },
  /** The number of the app's own chat with somebody, once there is one. */
  async direct(user: string): Promise<string | undefined> {
    return (await slack.state()).channels.find((one) => one.type === 'im' && one.members.includes(user))?.id
  },
  async under(place: string, ts: string): Promise<SlackMessage[]> {
    return (await slack.messages(place)).filter((one) => one.thread === ts && one.ts !== ts)
  },
  /** Waits until a message under `ts` holds the words. */
  async waitFor(place: string, ts: string, words: string | RegExp, timeout = 120_000): Promise<SlackMessage> {
    let found: SlackMessage | undefined
    await expect
      .poll(async () => {
        const all = await slack.under(place, ts)
        found = all.find(({ text }) => (typeof words === 'string' ? text.includes(words) : words.test(text)))
        return found ? 'it is there' : all.map(({ text }) => text)
      }, { timeout, message: `Slack shows ${String(words)}` })
      .toBe('it is there')
    return found!
  },
  async press(person: string, place: string, message: SlackMessage, words: string, more: object = {}): Promise<void> {
    const button = message.buttons.find((one) => one.words === words)
    if (!button) throw new Error(`the message has no button "${words}": ${message.buttons.map((one) => one.words).join(', ')}`)
    await slack.does('press', { person, channel: place, ts: message.ts, action_id: button.id, ...more })
  },
}
