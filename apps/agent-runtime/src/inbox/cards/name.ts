/**
 * What waits for somebody, for a chat program of another company in which nobody answers anything (CHN-4): what its package calls it, who is asked
 * and until when, with the way to the Console. No case, no amount and no word of who has answered goes there.
 */
import type { AskCard, AskedHere, AskNow } from '@nexgile/agent-runtime/channels'
import { inboxLink } from '@nexgile/agent-runtime/people'
import { titleIn, titleOfApprovalIn } from '@nexgile/agent-spec/own-questions'
import { written } from '@nexgile/agent-spec/signs'
import type { Runtime } from '../../runtime.ts'
import { approvalView } from '../approval-view.ts'
import { questionView } from '../question-view.ts'
import type { CardWriter } from './values.ts'

export async function nameWhatWaits(runtime: Runtime, { areaId, personId, about, id }: AskedHere, writer: CardWriter): Promise<AskNow> {
  const view = await (about === 'approval' ? approvalView : questionView)(runtime, areaId, personId, id)
  if (view?.values !== 'shown') return { kind: 'none' }
  const link = inboxLink(`${runtime.settings.address.origin}${runtime.settings.address.path}`, areaId, id)
  const card = (text: string, rows: AskCard['rows'] = []): AskCard => ({ title: writer.titled(written((about === 'approval' ? titleOfApprovalIn : titleIn)(writer.language, view.title))), asked: null, ...(text !== '' && { text }), rows, notes: [], fields: [] })
  if (view.state !== 'open') return { kind: 'over', card: { ...card(writer.say('over_there')), asked: writer.where }, said: writer.say('over_there'), isOwn: false, link }
  // in some seconds it is over, or waits again
  if (!view.you.may && !('countsAt' in view && view.countsAt !== null)) return { kind: 'none' }
  return { kind: 'open', card: card(writer.asked(view) ?? '', [{ name: writer.say('until'), value: writer.moment(view.until) }]), link, about: view.title, answers: [], saw: '' }
}
