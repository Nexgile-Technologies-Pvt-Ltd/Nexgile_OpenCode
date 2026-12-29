/** What the bots have said in the made-up Slack, Teams and Telegram of `infra/dev`, as a person reads it there, and what happens when they press a button (CHN-5, #1993). */
import { PEOPLE, slackUser, telegramUser, type World } from '../../../../infra/dev/fake-apps.ts'

/** Where a card can be answered. */
export type CardChat = 'slack' | 'teams'
export type Chat = CardChat | 'telegram'
/** One message of the bot as it stands there now. */
export interface Shown {
  id: string
  /** Everything that somebody reads on it. */
  words: string
  /** The names of its buttons, without those that open a page. */
  buttons: string[]
}

/** What the bot says to this person in their chat with it, the oldest first. */
export function shownIn(world: Pick<World, 'state'>, chat: Chat, key: string): Shown[] {
  const person = PEOPLE.find((one) => one.key === key)!
  if (chat === 'slack') {
    const all = world.state('slack').channels as Array<{ type: string; members: string[]; messages: Array<{ ts: string; bot: boolean; deleted: boolean; text: string; blocks: Block[] | null }> }>
    const messages = all.find(({ type, members }) => type === 'im' && members.includes(slackUser(person)))?.messages ?? []
    return messages.filter(({ bot, deleted }) => bot && !deleted).map(({ ts, text, blocks }) => ({ id: ts, words: [text, ...textsIn(blocks)].join('\n'), buttons: buttonsOfSlack(blocks ?? []).map((one) => one.text!.text) }))
  }
  if (chat === 'telegram') {
    const all = world.state('telegram').messages as Array<{ id: number; chat: number; bot: boolean; deleted: boolean; text: string; keyboard: Array<Array<{ text: string; url?: string }>> | null }>
    return all.filter((one) => one.bot && !one.deleted && one.chat === telegramUser(person)).map(({ id, text, keyboard }) => ({ id: String(id), words: text, buttons: (keyboard ?? []).flat().filter(({ url }) => url === undefined).map((one) => one.text) }))
  }
  const all = world.state('teams').conversations as Array<{ person: string | null; messages: Array<{ id: string; from: string; deleted?: boolean; text: string; attachments?: Array<{ content: unknown }> }> }>
  const messages = all.find((one) => one.person === key)?.messages ?? []
  return messages.filter(({ from, deleted }) => from === 'bot' && !deleted).map(({ id, text, attachments = [] }) => ({ id, words: [text, ...textsIn(attachments)].join('\n'), buttons: attachments.flatMap(({ content }) => buttonsOfTeams(content)) }))
}

/** Presses the button with this name, after filling in the fields by their names on the card. What the chat program heard from the Runtime. */
export async function pressIn(world: Pick<World, 'state' | 'do'>, chat: CardChat, key: string, { id }: Pick<Shown, 'id'>, button: string, fields: Record<string, string> = {}): Promise<{ sent: boolean; status?: number }> {
  if (chat === 'teams') return world.do('teams', 'press', { person: key, id, button, inputs: fields }) as never
  const channel = (world.state('slack').channels as Array<{ messages: Array<{ ts: string; blocks: Block[] | null }> }>).find(({ messages }) => messages.some(({ ts }) => ts === id))!
  const pressed = buttonsOfSlack(channel.messages.find(({ ts }) => ts === id)!.blocks ?? []).find((one) => one.text!.text === button)
  if (!pressed) throw new Error(`There is no button "${button}"`)
  return world.do('slack', 'press', { person: key, ts: id, action_id: pressed.action_id, ...(Object.keys(fields).length > 0 && { inputs: fields }) }) as never
}

interface Block { type: string; text?: { text: string }; elements?: Block[]; action_id?: string; url?: string; [name: string]: unknown }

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
