/**
 * TIM-2: what kind of work a message to the agent asks for, by its words: **Recommended** gives writing and checking to the strong model, finding and
 * sorting to the quick one, and the rest to the one in the middle. The box beside which a person chooses says by the same rule what it costs.
 *
 * - To write (`asksToWrite`) comes first, then to check: "Check the page and write what is missing" is writing.
 * - To find and to sort is short: one or two sentences that ask for nothing else. A long message about something to find has thoughts in it that
 *   a small model does not follow, so it is `other`.
 * - Only English, German and French are read; in another language everything but writing is `other`, which is never wrong, only dearer.
 *
 * Pure and browser-safe.
 */
import { asksToWrite } from './writing-request.ts'

/** Words between letters: `\b` knows only Latin letters without marks. */
const words = (...patterns: string[]): RegExp => new RegExp(String.raw`(?<![\p{L}\p{M}\p{N}])(?:${patterns.join('|')})(?![\p{L}\p{M}\p{N}])`, 'iu')

const CHECKS = words(
  String.raw`check(?:s|ing)?|review(?:s|ing)?|verify(?:ing)?|validate|audit|proof-?read|cross-?check|compare(?:s|d)?|contradict(?:s|ions?|ing)?|inconsisten(?:t|cy|cies)|(?:is|are|what'?s|what is) (?:\p{L}+ ){0,4}(?:missing|wrong|incomplete|unclear)|(?:gaps?|mistakes?|errors?) in`,
  String.raw`prüf(?:e|en|st|t)?|überprüf(?:e|en|t)?|kontrollier(?:e|en)|vergleich(?:e|en)?|widerspr(?:uch|üche|üchen|icht|echen)|(?:was|etwas|nichts) fehlt|fehlt (?:etwas|was|noch)|lücken?|fehler in`,
  String.raw`vérifi(?:e|er|ez)|contrôle[rz]?|compare[rz]?|relis(?:ez)?|contradictions?|incohéren(?:t|ce|ces)|(?:il|qu'est-ce qui) manque|lacunes?`,
)
const SORTS = words(
  String.raw`(?:sort|group|order|arrange|classify|categori[sz]e|cluster|rank|label|tag)(?: them| these| those| the| this| all| my| our| every)`,
  String.raw`(?:sortier|ordne?|gruppier|kategorisier|klassifizier)(?:e|en)?`,
  String.raw`(?:trie|classe|regroupe|range|étiquette)[rz]?`,
)
const FINDS = words(
  String.raw`where|find|look up|search(?: for)?|list|show(?: me| us)?|which (?:pages?|documents?|features?|requirements?|files?|items?|tests?|rules?)|who (?:wrote|changed|owns|approved|asked)|when (?:was|did|were)|how many|is there|are there|do we have`,
  String.raw`wo|find(?:e|en|est)|such(?:e|en)|zeig(?:e|en)?|liste|welche[rsn]? (?:seiten?|dokumente?|anforderung(?:en)?|dateien?|funktion(?:en)?|tests?|regeln?)|wer hat|wann (?:wurde|hat|war)|wie ?viele|gibt es|haben wir`,
  String.raw`où|trouve[rz]?|cherche[rz]?|liste[rz]?|montre[rz]?(?:-moi)?|quel(?:le)?s? (?:pages?|documents?|exigences?|fichiers?|fonctionnalités?|tests?)|qui a|combien|y a-t-il|avons-nous`,
)
/** With one of these the person wants to understand something, not only to find it. */
const THINKS = words(
  'why|how (?:do|does|should|can|could|would|is|are|did)|explain|because|should|would|best|better|what if|difference|consequences?|means?',
  'warum|wieso|weshalb|erklär(?:e|en)?|sollte[nst]?|würde[nst]?|besser|unterschied|bedeutet|wie (?:kann|soll|sollte|funktioniert|ist|sind)',
  "pourquoi|explique[rz]?|devrait|devrions|mieux|différence|signifie|comment",
)
/** Longer than this is no short question. */
const SHORT = 240

/** As `ModelWork` of the platform's client names them. */
export type QuestionWork = 'build' | 'check' | 'sort' | 'read' | 'other'

export function workOfQuestion(text: string): QuestionWork {
  const said = text.normalize('NFC').replace(/[’ʼ]/gu, "'").trim()
  if (asksToWrite(said)) return 'build'
  if (CHECKS.test(said)) return 'check'
  if (said.length > SHORT || THINKS.test(said)) return 'other'
  if (SORTS.test(said)) return 'sort'
  return FINDS.test(said) ? 'read' : 'other'
}
