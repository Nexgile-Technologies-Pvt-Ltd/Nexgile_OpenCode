/** Notion, Telegram and Discord with everything that they can do (ACT-11): one bot of each kind, and where it may write and which roles it gives. */
import { loadApp } from '@nexgile/agent-connectors'
import { DEV_TELEGRAM_BOT } from '../../../../infra/dev/fake-apps.ts'
import { DEV_DISCORD_BOT, DISCORD_CATEGORY, DISCORD_CHANNELS, DISCORD_ROLES, DISCORD_SERVER } from '../../../../infra/dev/fake-apps/discord.ts'
import { notionToken } from '../../../../infra/dev/fake-apps/notion.ts'
import { GROUP } from '../../../../infra/dev/fake-apps/telegram.ts'

export const CHAT_KEYS = { NOTION_CHAT_KEY: notionToken('connection'), TELEGRAM_CHAT_KEY: DEV_TELEGRAM_BOT.token, DISCORD_CHAT_KEY: DEV_DISCORD_BOT.token }
/** By the name of the field: the same list for every action that has it. */
const LISTS: Readonly<Record<string, Readonly<Record<string, readonly string[]>>>> = {
  notion: {},
  telegram: { chat: [String(GROUP.id)], from: [String(GROUP.id)] },
  discord: { channel: [DISCORD_CATEGORY, DISCORD_CHANNELS.general], under: [DISCORD_CATEGORY], server: [DISCORD_SERVER], role: [DISCORD_ROLES.tester, DISCORD_ROLES.guest] },
}
export async function chatLines({ url }: { url: string }): Promise<string> {
  const lines = Object.entries(LISTS).map(async ([app, lists]) => {
    const { actions } = (await loadApp(app))!
    const only = Object.fromEntries(Object.entries(actions).flatMap(([id, { bounds = {} }]) => {
      const held = Object.keys(bounds).filter((field) => lists[field] !== undefined)
      return held.length === 0 ? [] : [[id, Object.fromEntries(held.map((field) => [field, lists[field]]))]]
    }))
    return `      ${app}: ${JSON.stringify({ kind: 'app', settings: { app, sign_in: 'key', only, made_up: url }, secret: { env: `${app.toUpperCase()}_CHAT_KEY` }, test: true })}\n`
  })
  return (await Promise.all(lines)).join('')
}
