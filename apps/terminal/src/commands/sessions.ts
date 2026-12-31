/** `nexgile sessions`: the chats of this folder, or of all. */
import { EXIT, type ExitCode } from '../exit-codes'
import type { Here } from '../here'
import type { Output } from '../output'
import { fitLine, pad, width } from '../screen/text'
import { chatOptions } from '../talk/chats'

export async function sessions(here: Here, { isAll, isJson }: { isAll: boolean; isJson: boolean }, output: Output): Promise<ExitCode> {
  const { engine, folder } = here
  await engine.open()
  await engine.useWorkspace(await here.workspaceId())
  const all = await engine.api.getSessions()
  const rows = chatOptions(all, { folder, now: Date.now() }).filter((row) => isAll || row.isHere)
  if (isJson) {
    const byId = new Map(all.map((one) => [one.id, one]))
    output.out(JSON.stringify(rows.map((row) => {
      const chat = byId.get(row.id)!
      return { id: row.id, name: row.label, folder: chat.workingDirectory ?? null, changed_at: new Date(chat.lastMessageAt).toISOString(), works: chat.isProcessing, model: chat.model ?? null, cost_usd: chat.tokenUsage?.costUsd ?? 0 }
    })))
    return EXIT.done
  }
  if (!rows.length) {
    output.note(isAll ? 'There is no chat yet.' : 'There is no chat of this folder yet. nexgile sessions --all shows those of every folder.')
    return EXIT.done
  }
  const left = Math.max(...rows.map((row) => width(row.id))) + 2
  output.lines(rows.map((row) => fitLine([...pad([{ text: row.id, style: { tone: 'accent' } }], left), { text: row.label }, { text: `  ${row.detail}`, style: { tone: 'quiet' } }], output.isTerminal ? process.stdout.columns || 80 : 400)))
  return EXIT.done
}
