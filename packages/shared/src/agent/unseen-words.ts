/**
 * Words in signs that no program shows, and that a model reads and obeys (`withoutUnseen`): an order may stand like that in a web page, an issue, a file or
 * what a command prints, and in a message that somebody copied from there. Nobody could say why the agent did it. So a note stands in their place in what
 * an agent is told (`chat` of `base-agent.ts`, `core/mid-turn-messages.ts`) and in what its tools answer, and the person and the model both see that there was something (LST, #2305).
 */
import { unseenNoted } from '@nexgile/spec-model/untrusted'
import { maskTexts } from './secret-output.ts'

/** `value` with a note in their place in every text of it; the same object when there are none. */
export const withoutUnseenWords = <T>(value: T): T => maskTexts(value, Object.assign((text: string) => unseenNoted(text), { opensAt: () => Infinity }))
