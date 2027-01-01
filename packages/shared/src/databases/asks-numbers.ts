/**
 * Whether what somebody typed asks for a number of the organisation, which Ask counts in its sources (docs/cloud/company-map-ask.md), or is work for an agent. Home turns its button by it, and
 * the bot of a chat program decides by it what becomes of a message (docs/cloud/chat-programs.md), so there is one list of words. It reads the words alone: no model, and nothing is sent.
 */

/** Work on code: the chat asks where it is. Words that are said of other things too ("test", "react") are left out. */
const CODE = [
  'bugs?', 'fix(?:es|ed)?', 'debug', 'code(?:base)?', 'repo(?:sitor(?:y|ies))?', 'pull requests?', 'merge requests?', 'commits?', 'refactor(?:ing)?', 'unit tests?', 'failing tests?', 'test suite',
  'stack ?trace', 'compil(?:e|es|er)', 'end ?points?', 'api', 'typescript', 'javascript', 'python', 'java', 'kotlin', 'golang', 'rust', 'c#', '\\.net', 'sql', 'dockerfile',
]

/** A question for a number, in the languages of the app. Japanese, Chinese and Korean put no space, or an ending, behind such a word. */
const HOW_MANY = [
  'how (?:many|much|often)', '(?:number|count|sum|share|percentage) of', 'wie ?(?:viele?n?|oft)', 'anzahl', 'cu[aá]nt[oa]s?', 'n[uú]mero de', 'porcentaje de', 'combien', 'nombre de', 'pourcentage de',
  'quant[aeio]s?', 'numero d[ei]', 'percentuale di', 'porcentagem de',
]
const HOW_MANY_UNSPACED = /何(?:人|件|個|回)|いくつ|いくら|件数|多少|几[个位次]|数量|总数|몇|얼마|건수/u
/** A few words that name a number: "turnover by country this year". In an order to write or to compare something they are only its subject. */
const NUMBER_NAMES = ['revenue', 'turnover', 'sales (?:by|in|of|last|this|per)', 'average', 'median', 'umsatz', 'umsätze', 'durchschnittlich\\p{L}*', 'ingresos', 'ventas', "chiffre d'affaires", 'ventes', 'fatturato', 'vendite', 'faturamento', 'vendas']
const NUMBER_NAMES_UNSPACED = /売上|平均|销售额|营业额|매출|평균/u
const NAME_CHARS = 80
const ORDER = ['^(?:please |can you |could you )?(?:write|draft|summari[sz]e|translate|prepare|create|make|send|explain|compare|find|check|review|plan|design|help|read|update|set up)', '^(?:bitte )?(?:schreib|fass|übersetz|erstell|mach|vergleich|erklär|prüf|such|finde?|plan|lies|hilf)\\p{L}*']
/** What something costs or weighs stands in no source of the organisation. */
const PRICE = ['how much (?:does|do|is|are|would|will|did) [^.?!]{0,60}(?:costs?|weigh|charge)', 'wie ?viel (?:kostet|kosten|wiegt)']
/** Longer texts are a task with its background, and no question for a number. */
const QUESTION_CHARS = 300

/** How many of these stand in a text that is `plain`. */
export const hits = (text: string, words: readonly string[]): number =>
  words.reduce((sum, word) => sum + (new RegExp(/^\^|\$$/.test(word) ? word : `(?<![\\p{L}\\p{N}])(?:${word})(?![\\p{L}\\p{N}])`, 'u').test(text) ? 1 : 0), 0)

export const plain = (typed: string): string => typed.toLowerCase().replace(/\u2019/g, "'").replace(/\s+/g, ' ').trim().slice(0, 4000)

/** Whether the words are about work on code. */
export const isAboutCode = (typed: string): boolean => hits(plain(typed), CODE) > 0

/** Whether the words ask for a number of the organisation, which Ask counts in its sources (docs/cloud/company-map-ask.md). Work on code is none. */
export function isAboutNumbers(typed: string): boolean {
  const text = plain(typed)
  if (text === '' || typed.trim().length > QUESTION_CHARS || hits(text, CODE) > 0 || hits(text, PRICE) > 0) return false
  if (hits(text, HOW_MANY) > 0 || HOW_MANY_UNSPACED.test(text)) return true
  return text.length <= NAME_CHARS && hits(text, ORDER) === 0 && (hits(text, NUMBER_NAMES) > 0 || NUMBER_NAMES_UNSPACED.test(text))
}

/** What makes a text one about the software itself, in which a number is only the subject: "the turnover page crashes", "show how many items are left beside the basket". */
const ABOUT_SOFTWARE = [
  'should', 'must', 'shall', 'needs? to', 'instead of', 'crash(?:es|ed|ing)?', 'errors?', 'exceptions?', 'broken', 'wrong', 'fails?', 'failing', 'failed', 'tests?', 'pages?', 'screens?', 'buttons?', 'dialogs?', 'forms?', 'tooltips?',
  'dashboards?', 'endpoints?', 'functions?', 'components?', 'modules?', 'class(?:es)?', 'methods?', 'files?', 'branch(?:es)?', 'tickets? [A-Z]+-\\d+', 'issue #?\\d+', '#\\d+', 'soll(?:te|ten|en)?', 'muss', 'müssen', 'fehler', 'kaputt', 'seite', 'absturz',
]
const CHANGE = ['^(?:please |can you |could you )?(?:add|remove|delete|drop|change|rename|move|replace|implement|build|introduce|show|hide|display|extend|improve|speed up|migrate|upgrade|bump|release|deploy|revert|merge|open|close|start|stop|run|investigate|look into|work on)', '^(?:bitte )?(?:füg|entfern|lösch|änder|benenn|ersetz|bau|zeig|verbesser|starte|stopp|führ)\\p{L}*']
/** How somebody asks, in the languages of the app. */
const ASKS = ['^(?:who|what|which|when|where|how|is|are|do|does|did|was|were|has|have)', '^(?:wer|was|welche[rsnm]?|wann|wo|wie|gibt|ist|sind|hat|haben|hatten?)', '^(?:¿|qu[eé]|cu[aá]l(?:es)?|cu[aá]ndo|qui[eé]n(?:es)?)', '^(?:qui|que|quel(?:le)?s?|quand|combien|est-ce)', '^(?:chi|che|quale|quali|quando)', '^(?:quem|qual|quais|quando)']
const ASKS_AT_END = /[?？]$|か。?$/u

/** Whether it is written as a question, or names something and asks for nothing to be done. */
const isQuestion = (text: string): boolean => ASKS_AT_END.test(text) || hits(text, ASKS) > 0
const isWorkOnSoftware = (text: string): boolean => hits(text, CODE) > 0 || hits(text, ABOUT_SOFTWARE.map((word) => word.toLowerCase())) > 0

/** "compare with November", "show it by region", "and in France?": below an answer this goes on with it. */
const GOES_ON = ['^(?:and|now|only|but|or|compare|(?:show|split|group|break) (?:it|this|that|them|me|these)|per|by|in|for|with|without|und|nur|jetzt|vergleich\\p{L}*|zeig\\p{L}*|pro|nach|ohne|mit|y|et|e|con|avec|par|por)']
const GOES_ON_CHARS = 120

export interface AskedOfChat {
  /** Names of numbers and words that the organisation has explained, as this person may see them. */
  names?: readonly string[]
  /** It stands below an answer that the bot counted. */
  isBelowAnswer?: boolean
  /** This person can start no work here, so a question is nothing else. */
  canOnlyAsk?: boolean
}
const FORCED = /^(?:data|daten|datos|données|dati|dados)\s*[:：]\s*/iu
const TASK = /^(?:task|aufgabe|tarea|tâche|compito|tarefa)\s*[:：]\s*/iu
/** The message without "task:", with which somebody says that it is work, whatever stands in it. */
export const withoutTaskSign = (typed: string): string => typed.replace(TASK, '')

/**
 * The question for a number in a message to the bot of a chat program, without the "data:" that somebody may have written before it. Null: it is work, or something else. There nobody presses
 * another button when it is taken for the wrong one, so it is stricter than `isAboutNumbers`: a text about a part of the software is work, however many it says.
 */
export function askedInChat(typed: string, { names = [], isBelowAnswer = false, canOnlyAsk = false }: AskedOfChat = {}): string | null {
  const question = typed.trim()
  if (FORCED.test(question)) return question.replace(FORCED, '').trim() || null
  const text = plain(question)
  if (text === '' || TASK.test(question) || question.length > QUESTION_CHARS || isWorkOnSoftware(text) || (hits(text, CHANGE) > 0 && !(isBelowAnswer && hits(text, GOES_ON) > 0))) return null
  if (isAboutNumbers(question) || (canOnlyAsk && isQuestion(text))) return question
  if (isBelowAnswer && text.length <= GOES_ON_CHARS && (isQuestion(text) || hits(text, GOES_ON) > 0)) return question
  if (text.length > NAME_CHARS || hits(text, ORDER) > 0) return null
  return names.some((name) => { const own = plain(name); return own.length >= 2 && (text.startsWith(own) || isQuestion(text)) && hits(text, [own.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')]) > 0 }) ? question : null
}
