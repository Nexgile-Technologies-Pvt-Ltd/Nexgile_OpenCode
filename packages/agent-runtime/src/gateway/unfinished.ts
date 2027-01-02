/**
 * A text that goes out with an action and that nobody has finished (docs/agents/unfinished-letters.md): "Dear [Customer Name]", "you find the label attached"
 * with nothing attached, "Tuesday, 8 January 2027", which is a Friday. An agent hears that before (`agent-step/unfinished-text.ts`). What gets here was sent again all the same, or a step of the
 * workflow asks for it, and no step writes its text anew. So a person decides.
 */
import { textsAt } from '@nexgile/agent-spec/mail-addresses'
import { asksPerson, MOST_UNFINISHED, textsOfInput, unfinishedIn } from '@nexgile/agent-spec/unfinished'
import type { ApprovalRequest, JsonObject, RunScope, UnfinishedText } from '../contracts/index.ts'
import { listEventsOfFamily, type Store } from '../store/index.ts'
import type { PreparedAction } from './release.ts'

export class UnfinishedTexts {
  constructor(private readonly store: Store) {}

  /**
   * `isAnswered`: a person was asked about this very action, and was told the same. `nowhere`: what its writer was never given, as whoever asks has found it.
   * A person can have taken it out of the text meanwhile. `today`: in the time zone of whoever it is for.
   */
  async look(scope: RunScope, tool: Pick<PreparedAction, 'id' | 'title' | 'input' | 'action'>, input: JsonObject, isAnswered: boolean, today: string, nowhere: readonly UnfinishedText[] = []): Promise<UnfinishedText[]> {
    const { texts, hasPlace, ...around } = textsOfInput({ id: tool.id, title: tool.title, description: tool.action.description }, tool.input, input)
    const all = [...unfinishedIn(texts, { ...around, today }), ...nowhere.filter((one) => texts.some(({ path, text }) => path === one.path && text.includes(one.written.replace(/…$/u, ''))))].slice(0, MOST_UNFINISHED)
    // where files go with an action of their own, the letter itself has no place for them
    const isElsewhere = !hasPlace && !isAnswered && all.some(({ kind }) => kind === 'attachment') && (await this.hasSentFile(scope))
    return isElsewhere ? all.filter(({ kind }) => kind !== 'attachment') : all
  }

  private async hasSentFile({ areaId, runId }: RunScope): Promise<boolean> {
    return (await this.store.inArea(areaId, (tx) => listEventsOfFamily(tx, runId, ['file.sent']), 'gateway.files-sent')).events.length > 0
  }
}

/**
 * What an agent hears behind what a person wants instead. They have put a day or a customer right, and the text in it is still the one of the agent, with its gap or with the wrong day on which a letter came:
 * without this the agent would send exactly that, and they would be asked about the same gap once more. Empty: nothing of the kind.
 */
export function stillOpen({ input, unfinished = [], cameIn }: Pick<ApprovalRequest, 'input' | 'unfinished' | 'cameIn'>, wanted: JsonObject): string {
  const [was, now] = [input, wanted].map((one) => new Map(textsAt(one).map(({ path, text }) => [path, text])))
  const isSame = (path: string): boolean => was!.has(path) && was!.get(path) === now!.get(path)
  const open = unfinished.filter((one) => asksPerson(one) && isSame(one.path))
  const days = (cameIn?.says ?? []).flatMap(({ path, written }) => (written !== null && isSame(path) ? [written] : []))
  if (open.length + days.length === 0) return ''
  const signs = [...new Set([...open.flatMap(({ kind, written }) => (kind === 'language' ? [] : [written])), ...days].map((one) => `“${one}”`))]
  const other = open.some(({ kind }) => kind === 'language')
  return ` The text in it is still yours, and they want it put right too: ${[...(signs.length > 0 ? [`what was odd about ${signs.join(', ')}`] : []), ...(other ? ['it is in another language than the one of whoever gets it'] : [])].join(', and ')}.`
}
