/** What the made-up chat programs answer and send. Written by `bun run connection:copies`. */
import type { CopyRecord } from '@nexgile/agent-connectors/proof'

export const CHAT_COPIES: Readonly<Record<string, () => Promise<CopyRecord>>> = {
  'slack-bot': async () => (await import('./slack-bot.json', { with: { type: 'json' } })).default,
  'teams-bot': async () => (await import('./teams-bot.json', { with: { type: 'json' } })).default,
  'telegram-bot': async () => (await import('./telegram-bot.json', { with: { type: 'json' } })).default,
}
