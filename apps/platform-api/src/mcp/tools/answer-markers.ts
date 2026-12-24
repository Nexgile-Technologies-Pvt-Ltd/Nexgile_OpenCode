/**
 * The markers of an answer (`[code:acme/app/src/lock.ts:42]`) become links in the chat only. An agent that writes them into
 * the text of a document leaves them for people to read, so `propose_document` and `suggest_spec_change` take them out and
 * say so: a rule rests on the lines that `evidence` names. Names such as `__init__` become code, for as plain text they are
 * bold words without their signs. A knowledge note keeps its text as the agent wrote it.
 */
import { withoutAnswerMarkers } from '@nexgile/shared/specs/agent-chat-prompt'
import { codeNamesAsCode } from '@nexgile/spec-model/code-names'

export function documentText(text: string, isNote: boolean): { text: string; said: string } {
  if (isNote) return { text, said: '' }
  const without = withoutAnswerMarkers(text)
  const named = codeNamesAsCode(without.text)
  if (without.taken === 0) return { text: named, said: '' }
  const n = without.taken === 1 ? 'A marker' : `${without.taken} markers`
  return { text: named, said: ` ${n} such as [code:…] ${without.taken === 1 ? 'was' : 'were'} taken out of the text: they work in your answer only. Name the lines of code as evidence, and other sources as sources.` }
}
