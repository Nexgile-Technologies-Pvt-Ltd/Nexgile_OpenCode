/** What `kill.test.ts` and the runner that it kills know both (CTL-13). */
import type { MessageRulesHere } from '../../rules/index.ts'

export const CHATS = ['chat-a', 'chat-b', 'chat-c']
export const PEOPLE = '01890a5d-ac96-774b-bcce-b302099a8050'
const rule = (n: number) => `01890a5d-ac96-774b-bcce-b302099a80${n}`
export const RULES: MessageRulesHere = {
  key: 'killed', contact: 'security@acme.test', exceptions: [], excerpts: true,
  rules: [
    { id: rule(11), name: 'Mailboxes', what: { kind: 'personal', kinds: ['email'] }, then: 'hide' },
    { id: rule(12), name: 'Plans', what: { kind: 'pattern', pattern: 'PLAN-\\d{6}' }, then: 'ask' },
  ],
}

/** A message of a person, and the command that the agent runs for it. */
export interface Given {
  id: string
  text: string
  command: { id: string; output: string; isFailed: boolean }
}
