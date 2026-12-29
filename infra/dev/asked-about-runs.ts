/**
 * The scripted model answers questions about runs (docs/agents/run-questions.md) in English and in German. It is a program of a few rules: it chooses the tool by the words of
 * the question, and says in a sentence or two what stands first in what the tool has found, with the marks of the numbers.
 */
type Call = { name: string; values: Record<string, unknown> }
type Cannot = 'future' | 'other_area' | 'person' | 'not_runs'

const CANNOT: ReadonlyArray<readonly [Cannot, RegExp]> = [
  ['future', /\b(tomorrow|next (week|month)|will there be|morgen|n\u00e4chste[nr]? (Woche|Monat))\b/i],
  ['person', /\b(how (well|hard|fast) does \w+ work|works? (the )?(best|hardest)|who is (the )?(best|slowest)|wie (gut|schnell|viel) arbeitet|wer ist (am )?(besten|langsamsten))\b/i],
  ['other_area', /\b(other areas?|another area|of support|anderen? Bereich|im Kundendienst)\b/i],
  ['not_runs', /\b(weather|capital of|joke|poem|Wetter|Hauptstadt|Witz|Gedicht)\b/i],
]
const DAYS = [['sun', 'sonntag'], ['mon', 'montag'], ['tue', 'dienstag'], ['wed', 'mittwoch'], ['thu', 'donnerstag'], ['fri', 'freitag'], ['sat', 'samstag']] as const
const isGerman = (question: string): boolean => /\b(warum|wieso|weshalb|seit|wie|welche[rs]?|l\u00e4ufe|fehler|teuerste|langsamste|diese|was|gab|und|auf deutsch)\b/i.test(question)

/** `Friday`, as the Runtime writes the last days: `2026-12-25 is Fri`. */
function daySaid(question: string, about: string): string | undefined {
  const named = DAYS.find(([en, de]) => new RegExp(`\\b(${en}[a-z]*day|${de})\\b`, 'i').test(question))
  return named && new RegExp(`(\\d{4}-\\d{2}-\\d{2}) is ${named[0]}`, 'i').exec(about)?.[1]
}

/** What it looks up first. `isOfPage`: the question is about what the page shows. */
function lookFor(question: string, about: string): Call {
  const isOfPage = /\b(these|here|diese[rnms]?|hier)\b/i.test(question)
  const last = /\b(yesterday|today|gestern|heute|24 hours)\b/i.test(question) ? '24h' : /\b(month|30 days|Monat|30 Tagen?)\b/i.test(question) ? '30d' : '7d'
  const release = /\b\d+\.\d+\.\d+\b/.exec(question)?.[0]
  const filter = { ...(isOfPage ? { as_page: true } : { last }), ...(/\b(wait|waited|waiting|wart\w+)\b/i.test(question) && { state: 'waiting' }) }
  if (/\b(why|since|slower|dearer|changed|what is new|warum|wieso|weshalb|seit|langsamer|teurer|ge\u00e4ndert)\b/i.test(question)) {
    const what = /\b(error|fail|fehl|scheiter)/i.test(question) ? 'errors' : /\b(dear|cost|expensive|teuer|teurer|kost)/i.test(question) ? 'cost' : /\b(more runs|fewer runs|mehr L\u00e4ufe|weniger L\u00e4ufe)\b/i.test(question) ? 'count' : 'time'
    const since = daySaid(question, about)
    return { name: 'compare_times', values: { what, ...(since && { since }), ...(release && { filter: { search: release } }) } }
  }
  if (/\b(errors?|fail\w*|Fehler|scheiter\w*)\b/i.test(question) && !/\b(how many|wie viele)\b/i.test(question)) return { name: 'count_runs', values: { filter, by: 'error' } }
  if (/\b(dearest|expensive|teuersten?)\b/i.test(question)) return { name: 'find_runs', values: { filter, order: 'dearest', most: 3 } }
  if (/\b(slowest|longest|langsamsten?|l\u00e4ngsten?)\b/i.test(question)) return { name: 'find_runs', values: { filter, order: 'slowest', most: 3 } }
  return { name: 'count_runs', values: { filter } }
}

const M = '(\\{f\\d+\\})=[^{]*?'
const at = (pattern: string): RegExp => new RegExp(pattern.replaceAll('\u00a7', M))

/** What it says about what came: each pattern with its marks, in both languages. The first ones that fit are taken. */
const SAID: ReadonlyArray<{ of: RegExp; en: string; de: string; isAlone?: true }> = [
  { of: at('^There are \u00a7 such runs\\.$'), en: 'There are $1 such runs.', de: 'Es gibt $1 solche L\u00e4ufe.', isAlone: true },
  { of: at('1\\. The tool "([^"]+)": one call takes \u00a7 to \u00a7 in \u00a7, before \u00a7 to \u00a7\\.'), en: 'Since release $4, \u201c$1\u201d takes $2 to $3. Before, it took $5 to $6.', de: 'Seit der Version $4 dauert \u201e$1\u201c $2 bis $3. Vorher waren es $5 bis $6.' },
  { of: at('1\\. The tool "([^"]+)": one call takes \u00a7 to \u00a7 in \u00a7, before \u00a7\\.'), en: 'Since release $4, \u201c$1\u201d takes $2 to $3. Before, it took $5.', de: 'Seit der Version $4 dauert \u201e$1\u201c $2 bis $3. Vorher waren es $5.' },
  { of: at('1\\. The tool "([^"]+)": one call takes \u00a7 to \u00a7, before \u00a7 to \u00a7\\.'), en: '\u201c$1\u201d now takes $2 to $3. Before, it took $4 to $5.', de: '\u201e$1\u201c dauert jetzt $2 bis $3. Vorher waren es $4 bis $5.' },
  { of: at('1\\. The tool "([^"]+)": one call takes \u00a7 to \u00a7, before \u00a7\\.'), en: '\u201c$1\u201d now takes $2 to $3. Before, it took $4.', de: '\u201e$1\u201c dauert jetzt $2 bis $3. Vorher waren es $4.' },
  { of: at('1\\. The error ([^:]+): \u00a7 of the runs \\(\u00a7 runs\\), before \u00a7'), en: 'The error \u201c$1\u201d now ends $2 of the runs, which are $3. Before, it was $4.', de: 'Am Fehler \u201e$1\u201c scheitern jetzt $2 der L\u00e4ufe, das sind $3. Vorher waren es $4.' },
  { of: at('^Release \u00a7 has its first run on \u00a7, and \u00a7 runs since\\. All runs since are of this release'), en: 'Release $1 began on $2, and all $3 runs since are of it.', de: 'Die Version $1 begann am $2, und alle $3 L\u00e4ufe seitdem sind von ihr.' },
  { of: at('^A run (?:works|costs) [^:]*: \u00a7 on average, before \u00a7'), en: 'On average it is $1 for a run, and it was $2 before.', de: 'Im Schnitt sind es $1 je Lauf, vorher waren es $2.' },
  { of: at('^- error (\\S+)[^:{]*: \u00a7 runs'), en: 'The most common error is \u201c$1\u201d with $2 runs.', de: 'Der h\u00e4ufigste Fehler ist \u201e$1\u201c mit $2 L\u00e4ufen.' },
  { of: at('^- ([^:{]+): \u00a7 runs'), en: 'The most common one is \u201c$1\u201d with $2 runs.', de: 'Am h\u00e4ufigsten ist \u201e$1\u201c mit $2 L\u00e4ufen.' },
  { of: at('^- \u00a7 of .*?worked \u00a7, cost \u00a7'), en: '$1 comes first: it worked $2 and cost $3.', de: 'Ganz oben steht $1: $2 Arbeit f\u00fcr $3.' },
  { of: at('^These runs: \u00a7 runs; none of them with an error'), en: 'There were $1 runs, and none of them had an error.', de: 'Es waren $1 L\u00e4ufe, und keiner hatte einen Fehler.' },
  { of: at('^These runs: \u00a7 runs; \u00a7 of them with an error'), en: 'There were $1 runs, and $2 of them had an error.', de: 'Es waren $1 L\u00e4ufe, und $2 davon hatten einen Fehler.' },
  { of: at('^These runs: \u00a7 runs'), en: 'There were $1 runs.', de: 'Es waren $1 L\u00e4ufe.' },
]

/** `about`: the message with the question, as the Runtime writes it. `told`: what the tools have answered. */
export function playRunQuestion(about: string, told: readonly string[]): Call {
  // the last thing in it that is marked as data; before it can stand what the person has asked today
  const question = [...about.matchAll(/<(data-[0-9a-f]+) [^>]*>\n([\s\S]*?)\n<\/\1>/g)].at(-1)?.[2] ?? ''
  const german = isGerman(question)
  const answer = (sentences: string[], cannot?: Cannot): Call => ({ name: 'answer', values: { language: german ? 'de' : 'en', sentences, ...(cannot && { cannot }) } })
  const cannot = CANNOT.find(([, words]) => words.test(question))?.[0]
  if (cannot) return answer([], cannot)
  if (told.length === 0) return lookFor(question, about)
  const lines = told.join('\n').split('\n')
  const sentences: string[] = []
  for (const { of, en, de, isAlone } of SAID) {
    const place = lines.findIndex((line) => of.test(line))
    if (place < 0) continue
    // each line is said once
    const found = of.exec(lines.splice(place, 1)[0]!)!
    sentences.push(...(german ? de : en).replaceAll(/\$(\d)/g, (_, place: string) => found[Number(place)]!).split(/(?<=\.) (?=\p{Lu})/u))
    if (isAlone || sentences.length > 2) break
  }
  // what no tool has said, so that the page has something to mark
  if (/^1\. The tool/m.test(told.join('\n'))) sentences.push(german ? 'Die anderen Schritte sind wie vorher.' : 'The other steps did not change.')
  return answer(sentences.length > 0 ? sentences.slice(0, 5) : [german ? 'Daf\u00fcr zeigen die L\u00e4ufe keinen Grund.' : 'The runs show no reason for it.'])
}
