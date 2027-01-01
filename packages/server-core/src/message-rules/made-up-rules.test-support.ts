/** CTL-13: rules for messages that a test can read: the words that they find stand in the text. */
import type { LookedAt, MessageRulesInForce, RuleThatHolds, TextFrom } from '@nexgile/shared/message-rules'

/** BIRD is hidden, FISH is asked about, STONE is refused, PLANET is a subject that is held back whole, DOWN cannot be looked at, SILENT is what nobody answered about. */
export const WORDS = { BIRD: { name: 'Birds', then: 'hide' }, FISH: { name: 'Fish', then: 'ask' }, STONE: { name: 'Stones', then: 'refuse' }, PLANET: { name: 'Planets', then: 'hide' } } as const satisfies Record<string, RuleThatHolds>
const FILES = { pem: { name: 'No keys', then: 'refuse' }, vault: { name: 'No vaults', then: 'hide' }, plan: { name: 'Plans', then: 'ask' } } as const satisfies Record<string, RuleThatHolds>
const ORDER = ['pass', 'note', 'hide', 'ask', 'refuse'] as const

/** `through`: by chat, what somebody let through. `given`: what was looked at. */
export function madeUpRules() {
  const through = new Map<string, Set<string>>()
  const given: (TextFrom & { chat: string; texts: readonly string[] })[] = []
  const isThrough = (chat: string, word: string) => through.get(chat)?.has(word) ?? false
  const rules = {
    contact: () => 'Kim',
    hides: () => true,
    look: async (chat: string, texts: readonly string[], from: TextFrom): Promise<LookedAt[]> => {
      given.push({ ...from, chat, texts })
      return texts.map((text) => {
        if (text.includes('DOWN')) return { then: 'refuse', text: 'Nobody could look.', rules: [], asked: [], problem: 'Nobody could look.', isWhole: true }
        const found = Object.entries(WORDS).filter(([word]) => text.includes(word) && !isThrough(chat, word))
        if (text.includes('SILENT')) return { then: 'refuse', text: '[nobody could check it]', rules: [{ name: 'Our desk', then: 'refuse', isUnchecked: true }], asked: [], isWhole: true }
        if (text.includes('PLANET')) return { then: 'hide', text: '[subject]', rules: [WORDS.PLANET], asked: [], isWhole: true }
        return {
          then: ORDER[Math.max(0, ...found.map(([, { then }]) => ORDER.indexOf(then)))]!, rules: found.map(([, rule]) => rule), asked: found.filter(([, { then }]) => then === 'ask').map(([word]) => word),
          text: found.reduce((all, [word]) => all.replaceAll(word, `[${word.toLowerCase()} 1]`), text),
        }
      })
    },
    letThrough: (chat: string, _: string, asked: readonly string[]) => { through.set(chat, new Set([...(through.get(chat) ?? []), ...asked])) },
    file: async (chat: string, path: string) => {
      const kind = path.split('.').at(-1)!
      return kind in FILES && !isThrough(chat, kind) ? { ...FILES[kind as keyof typeof FILES], asked: kind } : null
    },
    said: () => null, isDone: () => false, rests: () => {}, writesTo: () => {},
  } as unknown as MessageRulesInForce
  return { rules, through, given }
}
