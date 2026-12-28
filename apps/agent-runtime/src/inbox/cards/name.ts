/**
 * What waits for somebody, for a chat program of another company in which nobody answers anything (CHN-4): what its package calls it, who is asked
 * and until when, with the way to the Console. No case, no amount and no word of who has answered goes there.
 */
import type { AskCard, AskedHere, AskNow } from '@nexgile/agent-runtime/channels'
import { inboxLink } from '@nexgile/agent-runtime/people'
import { written } from '@nexgile/agent-spec/signs'
import type { Runtime } from '../../runtime.ts'
import { approvalView } from '../approval-view.ts'
import { questionView } from '../question-view.ts'
import type { CardWriter } from './values.ts'
import { roleOnCard } from './words.ts'

export async function nameWhatWaits(runtime: Runtime, { areaId, personId, about, id }: AskedHere, writer: CardWriter): Promise<AskNow> {
  const view = await (about === 'approval' ? approvalView : questionView)(runtime, areaId, personId, id)
  if (view?.values !== 'shown') return { kind: 'none' }
  const link = inboxLink(`${runtime.settings.address.origin}${runtime.settings.address.path}`, areaId, id)
  const card = (text: string, rows: AskCard['rows'] = []): AskCard => ({ title: written(view.title), asked: null, ...(text !== '' && { text }), rows, notes: [], fields: [] })
  if (view.state !== 'open') return { kind: 'over', card: card(writer.say('over_there')), said: writer.say('over_there'), isOwn: false, link }
  if (!view.you.may) return { kind: 'none' }
  const asked = view.role === null ? '' : writer.say('asked', { role: roleOnCard(writer.language, (view.you.asStandIn && view.standIn) || view.role) })
  return { kind: 'open', card: card(asked, [{ name: writer.say('until'), value: writer.moment(view.until) }]), link, about: view.title, answers: [], saw: '' }
}
