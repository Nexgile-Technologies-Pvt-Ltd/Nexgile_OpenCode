/** Whom a letter greets: what an agent sends to Eddie, and begins with "Dear Ms Miller", is meant for her. */
import { startOf } from '../cut/index.ts'
import { HELLO } from '../unfinished/gaps.ts'

const MOST_READ = 2_000
/** A greeting stands in one of the first lines, below a subject or the address of a letter. */
const FIRST_LINES = 8
const LONGEST_LINE = 160

const GREETS = new RegExp(
  String.raw`^[\s>*_]*(?:${HELLO}|[Dd]ear|[Ss]alut|[Mm]onsieur|[Mm]adame|[Ss]eñora?|[Hh]oi|[Gg]oedemorgen|[Gg]oedemiddag|[Ee]stimad[oa]s|[Ss]enhora?|[Bb]om dia|[Bb]oa (?:tarde|noite)|[Ss]zanown[aiey]|[Dd]rog[ai]|[Dd]zień dobry|[Cc]ześć|[Ww]itam|[Hh]err|[Ff]rau|Mrs?|Ms)(?![\p{L}\p{M}])`, 'u',
)
/** Nobody writes like that to a colleague. */
const TO_ANYBODY =
  /(?<!\p{L})(?:damen und herren|sir or madam|madam or sir|dear (?:sirs?|madam|customer|client|guest|member)(?!\p{L})|whom it may concern|madame,? (?:ou )?monsieur|mesdames,? (?:et )?messieurs|ch(?:er|ère)\(?e?\)? client|señor(?:es|a o señor)|señor\/a|estimad[oa] cliente|gentil[ei] (?:cliente|signor[ei] (?:e|o) signor[ae])|heer (?:of|en|\/) mevrouw|geachte klant|beste klant|(?:prezados|exmos\.?|caros) senhores|prezad[oa] cliente|car[oa] cliente|szanowni państwo|szanown[ya] klien\p{L}+|(?:sehr geehrter?|liebe[rs]?) kund(?:e|in)(?!\p{L}))/iu

const plain = (text: string): string => text.normalize('NFD').replace(/\p{M}/gu, '').replace(/ł/giu, 'l').replace(/ß/gu, 'ss').toLowerCase()
const wordsIn = (text: string): string[] => plain(text).match(/\p{L}{2,}/gu) ?? []
/** Polish writes "Anno" and "Pani Anny" for Anna. */
const isSame = (name: string, word: string): boolean => name === word || (name.length >= 4 && word.startsWith(name.slice(0, -1)) && Math.abs(word.length - name.length) <= 1)

export interface Named { address: string; name: string | null }
/** By what somebody is greeted: their names, or what stands in front of the @ where nobody says their name. */
const namesOf = ({ address, name }: Named): string[] => (name === null ? wordsIn(address.slice(0, address.lastIndexOf('@')).replace(/\+.*$/u, '')).filter((word) => word.length > 2) : wordsIn(name))

/** Whether this text greets `writer`, or anybody at all who is no colleague, and not the one to whom it goes. */
export function greetsWriter(text: string, writer: Named, reader: Named): boolean {
  const lines = startOf(text.replace(/<[^<>]{0,200}>/gu, '\n'), MOST_READ).split(/\n+/u).filter((line) => line.trim() !== '').slice(0, FIRST_LINES)
  const at = lines.findIndex((line) => line.length <= LONGEST_LINE * 4 && (GREETS.test(line) || TO_ANYBODY.test(startOf(line, LONGEST_LINE))))
  const first = lines[at]
  // "Here is a draft for her:" is said to the colleague, and the letter below it is only shown to them
  if (first === undefined || lines.slice(0, at).some((line) => /\S\s+\S.*:[\s*_]*$/u.test(line))) return false
  // "Dear Ms Miller, we have cancelled …" in one line: her name stands before the comma
  const greeting = startOf(first, LONGEST_LINE).split(/[,!:;–—]|\s-\s/u)[0]!
  const [hers, theirs] = [namesOf(writer), namesOf(reader)]
  const said = wordsIn(greeting)
  const names = (own: readonly string[], others: readonly string[]): boolean => own.some((name) => !others.includes(name) && said.some((word) => isSame(name, word)))
  if (names(theirs, hers)) return false
  return names(hers, theirs) || TO_ANYBODY.test(startOf(first, LONGEST_LINE))
}
