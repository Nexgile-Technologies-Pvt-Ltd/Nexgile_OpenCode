/** Somebody who sits in front of a made-up chat program and does what the check asks for (RDY-3), as they would with a real one. */
import { readFileSync } from 'node:fs'
import { basename } from 'node:path'
import type { FakeApps } from '../../../infra/dev/fake-apps.ts'
import { personOf } from '../../../infra/dev/fake-apps/core.ts'
import { DEV_ENTRA } from '../../../infra/dev/fake-apps/microsoft/entra.ts'
import { DEV_SLACK_APP, slackUser } from '../../../infra/dev/fake-apps/slack.ts'
import { DEV_TEAMS_BOT } from '../../../infra/dev/fake-apps/teams.ts'
import { DEV_TELEGRAM_BOT, telegramUser } from '../../../infra/dev/fake-apps/telegram.ts'

type Row = Record<string, any>
const WHO = 'mia'
/** What the person has to write is a line of its own, below a line that ends with a colon. */
const linesOf = (words: string): string[] => words.split('\n').filter((line) => line.startsWith('  ')).map((line) => line.trim())

/** `does`: what the check asks for, until the chat program has told the bot. `refuses`: nothing of that happens. */
export interface Someone {
  does(words: string): Promise<void>
  /** What they say to a question. */
  yes(words: string): boolean
  /** All messages that still stand in the chats, by whom. */
  stands(): Array<{ by: 'bot' | 'person'; text: string }>
  /** With what the bot signs in, and its name. */
  given: Record<string, string>
  bot: string
  /** Enters what the administrator of the chat program enters. `address`: where the events go. Null: the bot opens a line itself. */
  isSetUp(address: string | null): Promise<void>
}

export const SOMEONE: Readonly<Record<string, (apps: FakeApps) => Someone>> = {
  'slack-bot': (apps) => {
    const me = slackUser(personOf(WHO))
    const channels = (): Row[] => apps.state('slack').channels as Row[]
    const chat = (): Row => channels().find(({ type, messages }) => type === 'im' && messages.some(({ user, only }: Row) => user === me || only === me))!
    const press = (value: string, inputs: object) => {
      const message = chat().messages.findLast(({ blocks, deleted }: Row) => !deleted && JSON.stringify(blocks ?? []).includes(value))
      const all = (found: unknown): Row[] => (Array.isArray(found) ? found.flatMap(all) : typeof found === 'object' && found !== null ? [found as Row, ...Object.values(found).flatMap(all)] : [])
      const button = all(message.blocks).find((one) => one.type === 'button' && one.value?.includes(value))!
      return apps.do('slack', 'press', { person: WHO, channel: chat().id, ts: message.ts, action_id: button.action_id, inputs })
    }
    const first = () => chat().messages.find(({ bot, text }: Row) => !bot && /^Nexgile check \d+(: changed)?$/.test(text)).ts
    return {
      bot: DEV_SLACK_APP.name, given: { botToken: DEV_SLACK_APP.botToken, appToken: DEV_SLACK_APP.appToken, signingSecret: DEV_SLACK_APP.signingSecret },
      isSetUp: async (address) => void (await apps.do('slack', 'app', { commands: ['/nexgile-check'], ...(address === null ? { socket_mode: true } : { request_url: address, interactivity_url: address, commands_url: address }) })),
      async does(words) {
        const lines = linesOf(words)
        if (words.startsWith('Open the chat')) await apps.do('slack', 'say', { person: WHO, text: lines[0] })
        else if (words.includes('asks for an approval')) await press(':approve', { 'field:reason': 'yes' })
        else if (words.startsWith('Send this file')) await apps.do('slack', 'say', { person: WHO, files: [fileAt(words)] })
        else if (words.includes('/nexgile-check')) await apps.do('slack', 'command', { person: WHO, command: '/nexgile-check', text: lines[0]!.replace('/nexgile-check ', '') })
        else if (words.startsWith('Open the tab')) await apps.do('slack', 'open_home', { person: WHO })
        else if (words.startsWith('Go to a channel')) {
          const { ts } = (await apps.do('slack', 'say', { person: WHO, channel: 'finance', mention: false, text: lines[0] })) as Row
          await apps.do('slack', 'say', { person: WHO, channel: 'finance', thread_ts: ts, text: lines[1] })
        } else if (words.startsWith('Change your first')) await apps.do('slack', 'edit', { person: WHO, ts: first(), text: lines[0] })
        else if (words.startsWith('Delete your first')) await apps.do('slack', 'remove', { person: WHO, ts: first() })
        else throw new Error(`Nobody knows how to do this: ${words}`)
      },
      yes(words) {
        if (words.startsWith('A bot cannot delete')) {
          for (const { id, messages } of channels()) for (const { ts, user, deleted } of messages) if (user === me && !deleted) void apps.do('slack', 'remove', { person: WHO, channel: id, ts })
          return true
        }
        const last = chat().messages.findLast(({ bot, deleted, only }: Row) => bot && !deleted && !only)
        if (words.startsWith('Look at the answer')) return /all is here/.test(JSON.stringify(last.blocks))
        if (words.startsWith('Open the file')) return last.files.length === 1
        return words.startsWith('Does the page say')
      },
      stands: () => channels().flatMap(({ messages }) => messages.filter(({ deleted, only }: Row) => !deleted && !only).map(({ bot, text }: Row) => ({ by: bot ? 'bot' as const : 'person' as const, text }))),
    }
  },
  'teams-bot': (apps) => {
    const chats = (): Row[] => apps.state('teams').conversations as Row[]
    const chat = (): Row => chats().find(({ person }) => person === WHO)!
    const lastOf = (holds: string): Row => chat().messages.findLast(({ from, deleted, attachments }: Row) => from === 'bot' && !deleted && JSON.stringify(attachments ?? []).includes(holds))
    const first = () => chat().messages.find(({ from, text }: Row) => from === WHO && /^Nexgile check \d+(: changed)?$/.test(text)).id
    return {
      bot: DEV_TEAMS_BOT.name, given: { appId: DEV_ENTRA.bot.clientId, tenant: DEV_ENTRA.tenantId, name: DEV_TEAMS_BOT.name, secret: DEV_ENTRA.bot.clientSecret, certificate: '', knowsPeople: 'yes' },
      isSetUp: async (address) => void (await apps.do('teams', 'bot', { messaging_endpoint: address, file_tokens: 'not_yet' })),
      async does(words) {
        const lines = linesOf(words)
        if (words.startsWith('Open the chat')) await apps.do('teams', 'say', { person: WHO, text: lines[0] })
        else if (words.includes('asks for an approval')) await apps.do('teams', 'press', { person: WHO, id: lastOf(':approve').id, button: 'Approve', inputs: { 'field:reason': 'yes' } })
        else if (words.startsWith('Send this file')) await apps.do('teams', 'say', { person: WHO, files: [fileAt(words)] })
        else if (words.startsWith('The bot offers you a file')) await apps.do('teams', 'file', { person: WHO, id: lastOf('file.consent').id, accept: true })
        else if (words.startsWith('Look at the chat. Teams answers')) return
        else if (words.startsWith('Go to a channel')) await apps.do('teams', 'say', { person: WHO, in: 'Finance/General', text: lines[0] })
        else if (words.startsWith('Change your first')) await apps.do('teams', 'edit', { person: WHO, id: first(), text: lines[0] })
        else if (words.startsWith('Delete your first')) await apps.do('teams', 'delete', { person: WHO, id: first() })
        else throw new Error(`Nobody knows how to do this: ${words}`)
      },
      yes(words) {
        if (words.startsWith('A bot cannot delete')) {
          for (const { messages } of chats()) for (const { id, from, deleted } of messages) if (from === WHO && !deleted) void apps.do('teams', 'delete', { person: WHO, id })
          return true
        }
        if (words.startsWith('Look at the answer')) return lastOf('all is here') !== undefined
        return words.startsWith('Open the file') && lastOf('file.info') !== undefined
      },
      stands: () => chats().flatMap(({ messages }) => messages.filter(({ deleted }: Row) => !deleted).map(({ from, text }: Row) => ({ by: from === 'bot' ? 'bot' as const : 'person' as const, text }))),
    }
  },
  'telegram-bot': (apps) => {
    const all = (): Row[] => (apps.state('telegram').messages as Row[]).filter(({ deleted }) => !deleted)
    const messages = (): Row[] => all().filter(({ chat }) => chat === telegramUser(personOf(WHO)))
    return {
      bot: DEV_TELEGRAM_BOT.name, given: { token: DEV_TELEGRAM_BOT.token },
      isSetUp: async () => {},
      async does(words) {
        const lines = linesOf(words)
        if (words.startsWith('Open the chat')) await apps.do('telegram', 'say', { person: WHO, text: lines[0] })
        else if (words.includes('asks for an approval')) {
          const { id, keyboard } = messages().findLast((one) => one.keyboard?.flat().length > 0)!
          await apps.do('telegram', 'press', { person: WHO, message_id: id, data: keyboard.flat().find(({ text }: Row) => text === 'Approve').callback_data })
        } else if (words.startsWith('Send this file')) await apps.do('telegram', 'say', { person: WHO, files: [fileAt(words)] })
        else if (words.startsWith('Change your first')) await apps.do('telegram', 'edit', { person: WHO, message_id: messages().find(({ bot }) => !bot)!.id, text: lines[0] })
        else throw new Error(`Nobody knows how to do this: ${words}`)
      },
      yes(words) {
        if (words.startsWith('Look at the answer')) return messages().some(({ text }) => text.includes('all is here'))
        return words.startsWith('Open the file') && messages().at(-1)!.file !== null
      },
      stands: () => messages().map(({ bot, text }) => ({ by: bot ? 'bot' : 'person', text })),
    }
  },
}

/** The file that the check has put somewhere, as a person takes it. */
function fileAt(words: string): object {
  const path = /: ((?:\/|[A-Z]:\\).+)$/m.exec(words)![1]!
  return { name: basename(path), type: 'text/plain', base64: readFileSync(path).toString('base64') }
}
