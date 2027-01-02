/**
 * What becomes of a message to the bot of a chat program: a question for a number, which Ask counts, or work for an agent (docs/cloud/chat-programs.md). It reads the words of asks-numbers.ts, by
 * which Home turns its button, and more than those: nobody presses another button here. It stands by itself because the browser needs nothing of it.
 */
import { monthsIn } from './asked-in.ts'
import { CODE, hits, isAboutNumbers, NAME_CHARS, ORDER, plain, QUESTION_CHARS } from './asks-numbers.ts'
import { A_TIME } from './time-words.ts'

/** What makes a text one about the software itself, in which a number is only the subject: "the turnover page crashes", "show how many items are left beside the basket". */
const ABOUT_SOFTWARE = [
  'should', 'must', 'shall', 'needs? to', 'instead of', 'crash(?:es|ed|ing)?', 'errors?', 'exceptions?', 'broken', 'wrong', 'fails?', 'failing', 'failed', 'tests?', 'pages?', 'screens?', 'buttons?', 'dialogs?', 'forms?', 'tooltips?',
  'dashboards?', 'endpoints?', 'functions?', 'components?', 'modules?', 'class(?:es)?', 'methods?', 'files?', 'branch(?:es)?', 'tickets? [A-Z]+-\\d+', 'issue #?\\d+', '#\\d+', 'soll(?:te|ten|en)?', 'muss', 'müssen', 'fehler', 'zeigt (?:die |den |das |eine? )?falsche?[nrs]?', 'kaputt', 'seite', '[a-zäöüß]+seite', 'absturz', 'stürzt',
  // "doit", "debe" and "deve" are also what somebody owes
  'devraient', 'devrait', '[ée]crans?', 'boutons?', 'fichiers?', 'erreurs?', 'plante', 'cass[ée]e?s?', 'ne (?:fonctionne|marche) (?:pas|plus)', 'p[áa]ginas?', 'pantallas?', 'bot[oó]n', 'archivos?', 'error(?:es)?', 'pruebas?', 'no funciona', 'deber[ií]an?', 'pagine', 'schermat[ae]', 'pulsant[ei]', 'error[ei]', 'non funziona', 'dovrebbero', 'dovrebbe',
  'telas?', 'bot[ãa]o', 'arquivos?', 'erros?', 'testes?', 'n[ãa]o funciona', 'deveria[m]?', 'पेज', 'टेस्ट', 'स्क्रीन', 'बटन', 'त्रुटि', 'एरर', 'बग', 'काम नहीं', '(?:ال)?صفحة', '(?:ال)?اختبار(?:ا|ات)?', '(?:ال)?شاشة', '(?:ال)?زر', 'خط[أا]', 'معطلة?', 'لا [تي]عمل',
]
const ABOUT_SOFTWARE_UNSPACED = /テスト|测试|테스트|ページ|画面|ボタン|エラー|壊れ|バグ|動か?ない|クラッシュ|すべき|页面|屏幕|按钮|错误|崩溃|坏了|报错|应该|修复|不能用|페이지|화면|버튼|오류|에러|깨[졌지]|버그|작동하지|고장/u
const CHANGE = ['^(?:please |can you |could you )?(?:add|remove|delete|drop|change|rename|move|replace|implement|build|introduce|show|hide|display|extend|improve|speed up|migrate|upgrade|bump|release|deploy|revert|merge|open|close|start|stop|run|investigate|look into|work on)', '^(?:bitte )?(?:füg|entfern|lösch|änder|benenn|ersetz|bau|zeig|verbesser|starte|stopp|führ)\\p{L}*',
  '^(?:ajoute|supprime|retire|renomme|d[ée]place|remplace|corrige|am[ée]liore)\\p{L}*', '^(?:a[ñn]ade|agrega|elimina|borra|quita|cambia|renombra|mueve|reemplaza|corrige|arregla)', '^(?:aggiungi|elimina|rimuovi|cambia|rinomina|sposta|sostituisci|correggi)', '^(?:adicion[ae]|remov[ae]|exclua|apague|mude|renomeie|mova|substitua|corrija)',
  '(?:追加|削除|変更|修正|改善|実装|置き換え)し?て.{0,6}$', '^请?把.+(?:加到|改成|换成|移到|删掉)', '^请?(?:添加|删除|修改|更改|重命名|替换|改进|实现)', '(?:추가|삭제|수정|변경|교체|개선)해 ?(?:줘|주세요).{0,2}$', '(?:जोड़?(?:ो|ें|िए)|हटा(?:ओ|एं|इए)|ठीक कर(?:ो|ें|िए))', '^(?:[أا]ضف|احذف|غير|استبدل|[أا]صلح|حسن)',
]
/** How somebody asks, in the languages of the app. */
const ASKS = ['^¿', ...['^(?:who|what|which|when|where|how|is|are|do|does|did|was|were|has|have)', '^(?:wer|was|welche[rsnm]?|wann|wo|wie|gibt|ist|sind|hat|haben|hatten?)', '^(?:qu[eé]|cu[aá]l(?:es)?|cu[aá]ndo|qui[eé]n(?:es)?)', '^(?:qui|que|quel(?:le)?s?|quand|combien|est-ce)', '^(?:chi|che|quale|quali|quando)', '^(?:quem|qual|quais|quando|que|onde)', '^(?:من|ما|ماذا|متى|[أا]ين|[أا]ي|هل|كيف)', '^(?:क्या|कौन|किस|किन|कब|कहाँ)'].map((word) => `${word}(?![\\p{L}\\p{M}\\p{N}])`)]
const ASKS_AT_END = /[?？؟]$|か。?$|[吗呢]。?$|(?:나요|[까가]요?|니)\.?$/u

/** Whether it is written as a question, or names something and asks for nothing to be done. */
const isQuestion = (text: string): boolean => ASKS_AT_END.test(text) || hits(text, ASKS) > 0
/** What a company splits its numbers by, and what customers have, is no part of the software: "claims by branch", "what did each branch buy". */
const SPLIT_BY = /(?<![\p{L}\p{N}])(?:by|per|each|every) (?:branch|class|form)(?:es|s)?(?![\p{L}\p{N}])|(?<![\p{L}\p{N}])(?:branch|class)(?:es)? of (?:the |our )?(?:customer|client|product)s?(?![\p{L}\p{N}])/gu
const isWorkOnSoftware = (text: string): boolean => hits(text, CODE) > 0 || ABOUT_SOFTWARE_UNSPACED.test(text) || hits(text.replace(SPLIT_BY, ' '), ABOUT_SOFTWARE.map((word) => word.toLowerCase())) > 0

/** "compare with November", "show it by region", "and in France?": below an answer this goes on with it. */
const GOES_ON = ['^(?:and|now|only|but|or|compare|(?:show|split|group|break) (?:it|this|that|them|me|these)|per|by|in|for|with|without|except|excluding|including|und|nur|jetzt|im|am|für|außer|ausser|vergleich\\p{L}*|zeig\\p{L}*|pro|nach|ohne|mit|y|et|e|en|em|con|dans|sauf|pour|para|excepto|tranne|exceto|nel|nella|na|avec|par|por|seulement|uniquement|sans|s[oó]lo|solamente|pero|sin|soltanto|ma|senza|s[oó]|somente|apenas|mas|sem|और|सिर्फ़?|केवल|लेकिन|فقط|حسب|لكل|بدون|ولكن|je|وماذا|وفي|في)(?![\\p{L}\\p{M}\\p{N}])(?! (?:merci|gracias|grazie|obrigad[oa]|danke|ordnung|thanks))',
  '(?:別|ごと)(?:に|で)?$', '(?:だけ|のみ)(?:で|を)?$', '^(?:では|じゃあ|[0-9]+月は)', '^(?:按|只|仅|那|不含|除了)', '(?:(?<=\\p{L})별로?|마다|(?<!지)만)$', '^(?:그럼|그러면|그리고)', '(?:के अनुसार|के हिसाब से|में)$',
]
const GOES_ON_CHARS = 120

/** A time or money, in the languages of the app: a question about a thing of the company that names one wants something counted. */
const TIME_OR_MONEY = [
  '(?:19|20)\\d\\d', 'worth', 'euros?', 'dollars?', 'francs?', 'eur', 'usd', 'chf', 'gbp', 'wert', '(?:last|this|a|an|per|each|every|the) (?:day|week|month|quarter|year)s?', '\\d+ (?:days?|weeks?|months?|tagen?|wochen|monaten?)',
  'quartal', '(?:letzte[nrs]?|diese[nrms]?|pro|im) (?:tag|woche|monat|quartal|jahr)', '(?:mois|trimestre|année|año|mes|mese|anno|mês|ano)', 'यूरो', 'रुपय[ेा]', '(?:ب?ال)?يورو', 'reais', 'euro',
]
const TIME_OR_MONEY_UNSPACED = /(?<!\d)\d{1,2}[月월]|ユーロ|ドル|万?円|欧元|美元|유로|달러/u
const hasTimeOrMoney = (text: string): boolean => hits(text, TIME_OR_MONEY) > 0 || TIME_OR_MONEY_UNSPACED.test(text) || A_TIME.test(text) || monthsIn(text).length > 0

/** Whether the names of things can make a question for a number of it, so that nobody reads them for any other message. */
export const couldAskOfThings = (typed: string): boolean => { const text = plain(typed); return isQuestion(text) && hasTimeOrMoney(text) && !isWorkOnSoftware(text) }

/** "last month", "2025", "im Mai": a time and nothing beside it. */
const isOnlyATime = (text: string): boolean => text.length <= 30 && text.split(' ').length <= 3 && hasTimeOrMoney(text) && hits(text, ORDER) === 0

export interface AskedOfChat {
  /** Names of numbers and words that the organisation has explained, as this person may see them. */
  names?: readonly string[]
  /** What the things and tables of the company map are called. Customers and orders stand in the work on a program too, so such a name alone makes no question for a number. */
  things?: readonly string[]
  /** It stands below an answer that the bot counted. */
  isBelowAnswer?: boolean
  /** This person can start no work here, so a question is nothing else. */
  canOnlyAsk?: boolean
}
const FORCED = /^(?:data|daten|datos|données|dati|dados|データ|数据|데이터|डेटा|بيانات)\s*[:：]\s*/iu
const TASK = /^(?:task|aufgabe|tarea|tâche|compito|tarefa|タスク|任务|작업|कार्य|काम|مهمة)\s*[:：]\s*/iu
/** The message without "task:", with which somebody says that it is work, whatever stands in it. */
export const withoutTaskSign = (typed: string): string => typed.replace(TASK, '')

/**
 * The question for a number in a message to the bot of a chat program, without the "data:" that somebody may have written before it. Null: it is work, or something else. There nobody presses
 * another button when it is taken for the wrong one, so it is stricter than `isAboutNumbers`: a text about a part of the software is work, however many it says.
 */
export function askedInChat(typed: string, { names = [], things = [], isBelowAnswer = false, canOnlyAsk = false }: AskedOfChat = {}): string | null {
  const question = typed.trim()
  if (FORCED.test(question)) return question.replace(FORCED, '').trim() || null
  const text = plain(question)
  if (text === '' || TASK.test(question) || question.length > QUESTION_CHARS || isWorkOnSoftware(text) || (hits(text, CHANGE) > 0 && !(isBelowAnswer && hits(text, GOES_ON) > 0))) return null
  if (isAboutNumbers(question) || (canOnlyAsk && isQuestion(text))) return question
  if (isBelowAnswer && text.length <= GOES_ON_CHARS && (isQuestion(text) || hits(text, GOES_ON) > 0 || isOnlyATime(text))) return question
  const isAsked = isQuestion(text)
  if ((!isAsked && text.length > NAME_CHARS) || hits(text, ORDER) > 0) return null
  // nothing stands between two words of Japanese and Chinese, and Korean has its endings behind a word
  const isNamed = (own: string, endings = '', isThing = false): boolean => // "ordine" stands as "ordini" in a question
    own.length >= 2 && (/^[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}ー]/u.test(own) ? text.includes(own) : hits(text, [own.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(isThing ? /(?<=\p{L}{4})[aeo]$/u : /$^/, '[aeio]') + endings]) > 0)
  if (names.some((name) => { const own = plain(name); return (text.startsWith(own) || isAsked) && isNamed(own) })) return question
  return couldAskOfThings(question) && things.some((name) => isNamed(plain(name).replace(/s$/, ''), '(?:s|es|n|en|e|r|er)?', true)) ? question : null
}
