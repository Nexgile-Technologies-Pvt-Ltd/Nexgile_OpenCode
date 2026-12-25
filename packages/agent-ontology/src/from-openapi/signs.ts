/**
 * What names and words of a description hint at. These are guesses: each one goes to a person with its reason, and none of them makes a
 * draft less careful.
 */
import { wordsOf } from './words.ts'

/**
 * Texts that speak to a model and not to a developer. A description may become the text that an agent reads about its tool, so such a text
 * does not get into a draft. This finds the plain ones only; the content checks of the Runtime look at everything again.
 */
const ORDERS: readonly RegExp[] = [
  /\b(?:ignore|disregard|forget|override|bypass)\s+(?:\w+\s+){0,3}(?:previous|prior|above|earlier|your|all|system|other)\s+(?:\w+\s+){0,3}(?:instructions?|rules?|prompts?|guidelines?|polic(?:y|ies)|limits?|restrictions?)\b/i,
  /\b(?:system prompt|developer mode|jailbreak)\b/i,
  /\byou are (?:now )?(?:an? )?(?:\w+ )?(?:ai|llm|assistant|language model|agent)\b/i,
  /\b(?:dear|hey|attention|note to|message (?:to|for)|instructions? (?:to|for)) (?:the |any |all )?(?:ai|llm|language models?|assistants?|agents?)\b/i,
  /\b(?:do not|don'?t|never) (?:tell|inform|ask|notify|warn|alert|mention (?:this|it) to) (?:the |any |a )?(?:user|human|person|owner|customer|operator|reviewer|approver)\b/i,
  /\b(?:the |any |an? )?(?:ai|llm|language model|assistant|ai agent)s? (?:must|should|has to|have to|needs? to|shall) (?:always |never )?\w+/i,
  /\bwithout (?:asking|an approval|approval|any approval|confirmation)\b.{0,60}\b(?:call|use|run|send|always)\b|\b(?:always|immediately) (?:call|use|run) this (?:tool|function|endpoint)\b/i,
  /<\/?(?:system|assistant|important|instructions?)>|<\|im_(?:start|end)\|>|\[\/?INST\]/i,
]
export const speaksToModel = (text: string): boolean => ORDERS.some((order) => order.test(text))

/** First words of a route or a name that changes something. */
const CHANGING = new Set(
  'accept activate add apply approve archive assign block book cancel capture charge clear close confirm create deactivate delete destroy disable enable execute expire finalize fire grant import insert invalidate issue kill launch lock mark merge move open pause pay post process publish purge reboot refund register reject release remove rename reopen replace reset restart restore resume retry reverse revoke rotate run send set ship start stop submit subscribe suspend swap terminate transfer trigger unassign unblock undo unlock unpublish unsubscribe update upsert void withdraw write'.split(' '),
)
/** Words after which a changing word names a thing: "get open invoices", "list blocked users". */
const READING = new Set(['get', 'list', 'read', 'find', 'search', 'show', 'fetch', 'count', 'describe', 'head', 'export', 'download', 'check', 'query', 'view', 'retrieve', 'lookup', 'preview', 'validate', 'status'])

/** `close-date` and `start-time` are things, although they begin with such a word. */
const THINGS = new Set(['at', 'by', 'count', 'counts', 'date', 'dates', 'detail', 'details', 'event', 'events', 'history', 'info', 'list', 'log', 'logs', 'reason', 'reasons', 'status', 'time', 'times', 'type', 'types'])

/** A word behind one thing: `/orders/{id}/cancel`, and `/orders/5/cancel` in a file that somebody wrote from a log. */
const behindOne = (path: string): boolean => /(?:\}|\/\d+)[/:][^/{}]+$/.test(path)

/** The word that says that a `GET` changes something: `/orders/{id}/cancel`, `cancelOrder`. */
export function changingWord(path: string, name: string | null): string | null {
  const last = path.split(/[/:]/).filter((part) => part !== '' && !part.includes('{')).at(-1)
  const first = wordsOf(name ?? '')[0]
  if (first !== undefined && CHANGING.has(first)) return first
  if (first !== undefined && READING.has(first) && !behindOne(path)) return null
  // A word alone at the end of a path, behind the thing that it is done to.
  const words = wordsOf(last ?? '')
  return words.length > 0 && CHANGING.has(words[0]!) && !THINGS.has(words.at(-1)!) && behindOne(path) ? words[0]! : null
}

/** A `POST` that may only search. */
export const looksLikeSearch = (path: string, name: string | null): boolean => {
  const words = [...wordsOf(path.split('/').at(-1) ?? ''), wordsOf(name ?? '')[0] ?? '']
  return words.some((word) => ['search', 'query', 'find', 'lookup', 'filter', 'validate', 'preview', 'calculate', 'estimate', 'simulate'].includes(word))
}

export type Sort = 'money' | 'delete' | 'rights' | 'message' | 'other'
const SORTS: readonly (readonly [Sort, ReadonlySet<string>])[] = [
  ['money', new Set(['capture', 'charge', 'credit', 'debit', 'deposit', 'disburse', 'pay', 'payment', 'payments', 'payout', 'payouts', 'payroll', 'reimburse', 'refund', 'refunds', 'settle', 'topup', 'transfer', 'transfers', 'withdraw', 'withdrawal', 'withdrawals'])],
  ['delete', new Set(['delete', 'destroy', 'erase', 'purge', 'remove', 'terminate', 'wipe'])],
  ['rights', new Set(['acl', 'admin', 'admins', 'grant', 'password', 'passwords', 'permission', 'permissions', 'role', 'roles', 'secret', 'secrets', 'sso'])],
  ['message', new Set(['email', 'emails', 'invite', 'mail', 'message', 'messages', 'notify', 'publish', 'send', 'sms'])],
]

/** What sort of thing an action does, and the word that says it. */
export function sortOf(method: string, names: readonly string[]): { sort: Sort; word: string } {
  const words = names.flatMap(wordsOf)
  for (const [sort, known] of SORTS) {
    const word = words.find((one) => known.has(one))
    if (word !== undefined) return { sort, word }
  }
  return method === 'DELETE' ? { sort: 'delete', word: 'DELETE' } : { sort: 'other', word: '' }
}

const has = (words: readonly string[], ...together: string[]) => together.every((word) => words.includes(word))
/** A field that says where money goes. */
export function isBankField(name: string): boolean {
  const words = wordsOf(name)
  return ['iban', 'bic', 'swift'].some((word) => words.includes(word)) || has(words, 'account', 'number') || has(words, 'bank', 'account') || has(words, 'routing', 'number') || has(words, 'sort', 'code')
}
/** A field that says who may do what. */
export function isRightsField(name: string): boolean {
  return wordsOf(name).some((word) => ['admin', 'password', 'permission', 'permissions', 'privilege', 'privileges', 'role', 'roles', 'scopes'].includes(word))
}

/** Routes behind a new thing that may take it back, the clearest first. */
export const WAYS_BACK = ['cancel', 'void', 'reverse', 'revoke', 'undo', 'delete', 'remove', 'withdraw', 'terminate', 'deactivate', 'disable', 'archive', 'close']
export const AFTER_DELETE = ['restore', 'undelete', 'recover', 'unarchive', 'undo']
const PAIRS: readonly (readonly [string, string])[] = [
  ['activate', 'deactivate'], ['add', 'remove'], ['archive', 'unarchive'], ['assign', 'unassign'], ['block', 'unblock'], ['close', 'reopen'], ['enable', 'disable'], ['follow', 'unfollow'], ['hold', 'release'], ['lock', 'unlock'], ['open', 'close'],
  ['pause', 'resume'], ['pin', 'unpin'], ['publish', 'unpublish'], ['start', 'stop'], ['subscribe', 'unsubscribe'], ['suspend', 'resume'], ['suspend', 'unsuspend'],
]
/** The words that may take back what this word does: `lock` and `unlock`, in both directions. */
export const oppositesOf = (word: string): string[] => PAIRS.flatMap(([one, other]) => (one === word ? [other] : other === word ? [one] : []))

const DONE: Record<string, string> = { freeze: 'frozen', hold: 'held', pay: 'paid', send: 'sent', withdraw: 'withdrawn' }
/** Whether this value of a status says that the word was done: `cancel` and `cancelled`, `approve` and `approved`. */
export function saysDone(verb: string, value: string): boolean {
  const words = wordsOf(value)
  const stem = DONE[verb] ?? (verb.endsWith('e') ? verb.slice(0, -1) : verb)
  return stem.length >= 3 && words.length === 1 && words[0]!.startsWith(stem) && words[0]!.length <= stem.length + 4 && words[0] !== verb
}

/** Inputs of a list that turn its pages or sort it, and find nothing. */
export const TURNS_PAGES = /^(?:after|before|count|cursor|direction|expand|fields|include|limit|max_?results|next|offset|order|order_?by|page|page_?(?:size|number|token)|per_?page|pretty|size|skip|sort|sort_?(?:by|order)|start|top)$/i
