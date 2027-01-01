/**
 * Which product fits what a person typed in the box of the first page (docs/cloud/home.md). It only turns the button:
 * the three cards below the box stay links, and take the words along to whichever product the person prefers.
 *
 * It reads the words in the browser and sends nothing. A routine ("every Monday", "whenever a letter arrives") is Studio's,
 * something to build or change ("customers should …", "I want the same basket on every device") is Specs', and so is an old system of which somebody wants to know what
 * it does (`isAboutOldSystem`): its code is read there. Everything else is a question or a task for now.
 */
import type { ProductArea } from '../shell/product-area'

export type HomeProduct = Exclude<ProductArea, 'home' | 'map'>

/** Whole words or phrases, in small letters; more than one of them makes the choice surer. */
const ROUTINE = [
  'every (?:day|morning|evening|night|week|month|quarter|year|hour|time|monday|tuesday|wednesday|thursday|friday|new|incoming)', 'each (?:day|week|month|time|new|incoming)',
  'daily', 'weekly', 'monthly', 'whenever', 'automatically', 'automate', 'routine', 'procedure', 'recurring', 'take over', 'on its own',
  'an agent (?:that|which|to|who)', 'when (?:a|an|the|somebody|someone) [^.?!]{0,60}(?:arrives|comes in|writes|is received|sends)',
]
const BUILD = [
  'should', 'must', 'shall', 'needs? to', 'have to', 'be able to', 'as an? [^.?!]{0,40} i (?:want|need|can)',
  'feature', 'requirements?', 'user stor(?:y|ies)', 'epics?', 'specs?', 'specification', 'acceptance criteria', 'mvp', 'redesign', 'rebuild', 'migrate', 'migration', 'replace the',
  'build (?:a|an|the|us|our)', 'develop', 'implement', 'introduce', 'launch', 'let (?:customers|users|people|members|colleagues)', 'add (?:a|an|the|support)', 'new (?:page|screen|app|api|version|service|portal)',
]
/**
 * A wish or a complaint, and beside it a thing that only software has: "customers fill their basket on the phone, and at the computer
 * it is empty", "I want the same basket on every device". Nobody says "should" there, and each half alone says nothing: "we need more
 * customers for our shop" and "how full are the baskets" are no wishes for the product.
 */
const PEOPLE = "(?:customers?|users?|guests?|visitors?|buyers?|people|members?|patients?|students?|readers?|clients?)"
const WISH = [
  "(?:i|we|they)(?:'d| would)? (?:also |only |just |really )?(?:want|need|like|love|wish|miss)", 'my wish',
  `${PEOPLE} (?:often |also |always |still |then |sometimes )?(?:want|need|would like|wish|miss|ask|write|say|tell|complain|report|lose|forget|fill|cannot|can't|can not|do not|don't|have no)`,
]
const PART_OF_SOFTWARE = [
  '(?:shopping )?(?:baskets?|carts?)', 'check-?out', '(?:online|web) ?(?:shops?|stores?)', 'apps?', 'web ?sites?', 'portals?', 'log-?ins?', 'sign-?(?:ins?|ups?)', 'sign(?:s|ed)? in', 'log(?:s|ged)? in',
  'passwords?', 'dashboards?', 'screens?', 'buttons?', '(?:every|any|all|each|both|other|their) (?:devices?|phones?|computers?)',
]
/** Asked now, answered now: it takes back what the words above said about building. */
const NOW = ['^(?:who|what|which|why|where|how|when (?:is|are|was|do|does|did|will|can)|is|are|do|does|did|can you|could you|please)\\b', 'explain', 'compare', 'summari[sz]e', 'find', 'look up', 'translate', 'draft (?:a|an|the)', 'write (?:a|an|the|me|them|him|her|back)', 'answer (?:a|an|the|them|him|her|it|this)', 'reply', '(?:want|need|like|make|give me|send me) (?:a|an|the) (?:[\\p{L}-]+ )?(?:list|table|overview|summary|comparison|report|letter|e-?mail)', 'what is', 'know (?:who|what|which|why|where|how|when|if|whether)', 'review', 'run the', 'show me', '\\?$']

/**
 * What somebody or something shall be able to do is no task for now, and neither is what people cannot do today: in "customers should find
 * it again", "I want whoever signs in to find the same basket" and "customers cannot find the button" nobody is asked to find anything.
 * "I want you to find", "an agent to find" and "somebody to compare" stay tasks: they ask for the work itself.
 */
const WHO_USES = `(?:(?:${PEOPLE}|every(?:body|one)|any(?:body|one)|them)(?: (?:who|that|with|in|on|at|from|of) [^.?!,]{1,50}?)?|whoever [^.?!,]{1,50}?)`
const SOMETIMES = '(?: (?:also|always|then|still|not|never|again|easily))?'
const WISHED = [
  `(?:should|must|shall|needs? to|have to|has to|be able to)${SOMETIMES}`,
  `(?:want|need|like|love|wish)(?: for)?(?: (?:all|any|each|every|the|our|my|new)){0,3} ${WHO_USES} to${SOMETIMES}`,
  `(?:${PEOPLE}|they)(?: (?:still|often|sometimes|then))? (?:can|cannot|can't|can not|could|could not|couldn't|do not|don't|never)${SOMETIMES}`,
].map(words => new RegExp(`(?<![\\p{L}\\p{N}])(${words}) \\p{L}+(?: up)?`, 'gu'))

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

const SYSTEM = '(?:systems?|software|applications?|programs?|solutions?)'
const OLD_SYSTEM = [
  `(?:old|legacy|inherited|undocumented|outdated) (?:[\\p{L}\\p{N}/-]+ ){0,3}${SYSTEM}`, 'mainframes?',
  `${SYSTEM} (?:that |which )?(?:we |was |were |has been |have )?(?:took|taken) over`,
]
/** One mistake in it is work on code, not the question what all of it does. */
const REPAIR = ['bugs?', 'fix(?:es|ed)?', 'debug', 'crash(?:es|ed)?', 'pull requests?', 'merge requests?']

const hits = (text: string, words: readonly string[]): number =>
  words.reduce((sum, word) => sum + (new RegExp(/^\^|\$$/.test(word) ? word : `(?<![\\p{L}\\p{N}])(?:${word})(?![\\p{L}\\p{N}])`, 'u').test(text) ? 1 : 0), 0)

const plain = (typed: string): string => typed.toLowerCase().replace(/\u2019/g, "'").replace(/\s+/g, ' ').trim().slice(0, 4000)

/** Whether the words are about work on code. */
export const isAboutCode = (typed: string): boolean => hits(plain(typed), CODE) > 0

/** Whether the words ask for a number of the organisation, which Ask counts in its sources (docs/cloud/company-map-ask.md). Work on code is none. */
export function isAboutNumbers(typed: string): boolean {
  const text = plain(typed)
  if (text === '' || typed.trim().length > QUESTION_CHARS || hits(text, CODE) > 0 || hits(text, PRICE) > 0) return false
  if (hits(text, HOW_MANY) > 0 || HOW_MANY_UNSPACED.test(text)) return true
  return text.length <= NAME_CHARS && hits(text, ORDER) === 0 && (hits(text, NUMBER_NAMES) > 0 || NUMBER_NAMES_UNSPACED.test(text))
}

/** Whether the words are about a system that is there and that nobody knows well enough: Specs reads its code and writes down what it does. */
export function isAboutOldSystem(typed: string): boolean {
  const text = plain(typed)
  return hits(text, OLD_SYSTEM) > 0 && hits(text, REPAIR) === 0
}

/**
 * The product for these words among the ones that are on; Cowork while nothing speaks for another one. Null while there is
 * nothing to start with. Studio works from documents and tables: with a repository chosen it is no choice.
 */
export function suggestProduct(typed: string, offered: readonly HomeProduct[], { files = false, repository = false } = {}): HomeProduct | null {
  const text = plain(typed)
  if (text === '') return files || repository ? 'agents' : null
  const routine = offered.includes('studio') && !repository ? hits(text, ROUTINE) * 2 : 0
  if (offered.includes('specs') && isAboutOldSystem(typed)) return 'specs'
  const wished = hits(text, WISH) > 0 && hits(text, PART_OF_SOFTWARE) > 0 ? 1 : 0
  const build = offered.includes('specs') ? hits(text, BUILD) + wished : 0
  const now = hits(WISHED.reduce((rest, words) => rest.replace(words, '$1'), text), NOW)
  if (routine > 0 && routine >= build && routine > now) return 'studio'
  if (build > now) return 'specs'
  return 'agents'
}
