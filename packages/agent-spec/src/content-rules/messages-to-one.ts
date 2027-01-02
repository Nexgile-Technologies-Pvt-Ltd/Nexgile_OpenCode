/**
 * How many messages of agents one person gets in a day, from all agents of an area together (docs/agents/messages-to-one.md). Each agent keeps to its own
 * limits, and none knows the others: this rule counts for whoever gets it. The record and programs have the English words; whoever decides reads them on their
 * page in their language.
 */
import { z } from 'zod'
import { MESSAGES_OVER, type MessagesOver, type MessagesRule } from './messages-words.ts'

export { MESSAGES_CHECK, MESSAGES_NAME, type MessagesBefore, messagesIn, messagesWords } from './messages-words.ts'
export { MESSAGES_OVER, type MessagesOver, type MessagesRule }

export const USUAL_MESSAGES = 3
export const MESSAGES_WITHIN_MS = 24 * 60 * 60_000
export const MESSAGES_LIMITS = { most: 100, except: 100 } as const

const DOMAIN = /^(?:[\p{L}\p{N}](?:[\p{L}\p{N}-]{0,61}[\p{L}\p{N}])?\.)+\p{L}[\p{L}\p{N}-]{0,61}[\p{L}\p{N}]$/u
const isPhone = (text: string): boolean => /^\+[\d\s().\/-]+$/.test(text) && text.replace(/\D/g, '').length >= 7 && text.replace(/\D/g, '').length <= 15
/** What an entry of `except` is. Null: none of the three. */
export function kindOfException(entry: string): 'domain' | 'email' | 'phone' | null {
  const text = entry.normalize('NFKC').trim()
  if (isPhone(text)) return 'phone'
  const at = text.lastIndexOf('@')
  if (at === -1) return DOMAIN.test(text) ? 'domain' : null
  return at > 0 && at <= 64 && !/[\s<>,;]/.test(text.slice(0, at)) && DOMAIN.test(text.slice(at + 1)) ? 'email' : null
}
const nameOf = (entry: string): string => entry.normalize('NFKC').trim().toLowerCase()

export const MessagesRuleSchema = z.strictObject({
  most: z.number().int().min(1).max(MESSAGES_LIMITS.most).optional(),
  over: z.enum(MESSAGES_OVER).optional(),
  except: z.array(z.string().max(320, 'has more than 320 characters').refine((entry) => kindOfException(entry) !== null, 'is no domain such as "acme.com", no email address and no telephone number with its country, such as "+49 30 1234567"')).max(MESSAGES_LIMITS.except)
    .refine((list) => new Set(list.map(nameOf)).size === list.length, 'has the same one twice').optional(),
})
/** What nobody has written is the usual. */
export const messagesRuleOf = ({ most = USUAL_MESSAGES, over = 'ask', except = [] }: z.input<typeof MessagesRuleSchema>): MessagesRule => ({ most, over, except: except.map(nameOf) })

const isLooserOver = (was: MessagesOver, is: MessagesOver): boolean => MESSAGES_OVER.indexOf(is) < MESSAGES_OVER.indexOf(was)
/** Two rules for the same people: fewer messages, the stricter word, and only what both leave out is not counted. */
export function joinMessagesRules(a: MessagesRule | null, b: MessagesRule | null): MessagesRule | null {
  if (!a || !b) return a ?? b
  return { most: Math.min(a.most, b.most), over: isLooserOver(a.over, b.over) ? a.over : b.over, except: a.except.filter((entry) => b.except.includes(entry)) }
}
/** What `is` lets through and `was` does not. */
export function looserMessages(was: MessagesRule | null, is: MessagesRule | null): Array<'all' | keyof MessagesRule> {
  if (!was) return []
  if (!is) return ['all']
  return [...(is.most > was.most ? ['most' as const] : []), ...(isLooserOver(was.over, is.over) ? ['over' as const] : []), ...(is.except.some((entry) => !was.except.includes(entry)) ? ['except' as const] : [])]
}
