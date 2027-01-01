/** The words of a note, so that two notes can be compared: small and common words do not count, a rare one counts more. */

export interface Word {
  /** As it stands in the note. */
  raw: string
  /** How it is compared: small letters, without the ending. */
  key: string
  /** A number, a file, a command or a name in code. */
  isExact: boolean
  isSmall: boolean
}

const SMALL = new Set((
  'a an the this that these those it its we our us you your i my he she they their them is are was were be been being am do does did done has have had having will would shall should can could may might must '
  + 'to of in on at by for from with without into onto as and or but if then than so there here when where which who whom what how why also just very please always only now new all any each every some '
  + 'der die das den dem des ein eine einen einem einer eines wir unser unsere unseren ihr ihre sie er es ist sind war waren sein wird werden wurde hat haben hatte kann können soll sollen muss müssen darf '
  + 'zu im in am an auf bei mit ohne von vom für aus nach über unter und oder aber wenn dann als so da dort hier auch nur bitte immer jetzt neu neue neuen alle jede jeder jedes man '
  + 'el la los las un una de del en con sin para por y o que es son se su sus'
).split(' '))

/** Words that turn a sentence around. */
export const NOT = new Set(['not', 'no', 'never', 'cannot', "don't", "doesn't", "didn't", "can't", "won't", "shouldn't", "mustn't", "isn't", "aren't", 'dont', 'nicht', 'kein', 'keine', 'keinen', 'keiner', 'keinem', 'nie', 'niemals', 'nunca', 'ningún', 'ninguna'])

/** Different words for the same thing, where notes of a team really mix them. */
const SAME: Readonly<Record<string, string>> = {
  execute: 'run', start: 'run', launch: 'run', starten: 'run', startet: 'run', ausführen: 'run',
  db: 'database', datenbank: 'database', postgres: 'postgresql', pg: 'postgresql',
  tests: 'test', testing: 'test', teste: 'test', testen: 'test', repo: 'repository',
  js: 'javascript', ts: 'typescript', prod: 'production', produktion: 'production', dev: 'development',
  docs: 'documentation', doc: 'documentation', dokumentation: 'documentation', config: 'configuration', env: 'environment',
  directory: 'folder', ordner: 'folder', utilise: 'use', utilize: 'use', using: 'use', benutzen: 'use', verwenden: 'use', nutzen: 'use',
  sent: 'send', ran: 'run', built: 'build', kept: 'keep', written: 'write', wrote: 'write', made: 'make', held: 'hold', took: 'take', taken: 'take', stood: 'stand',
  deployment: 'deploy', deployen: 'deploy', ausliefern: 'deploy', pr: 'pull-request', prs: 'pull-request',
}

function stem(word: string): string {
  if (word.length < 5) return word.length === 4 ? word.replace(/(?<![suia])s$/, '') : word
  return word.replace(/(?:ies)$/, 'y').replace(/(?:sses)$/, 'ss').replace(/(?:ing|ed|es|(?<!s)s)$/, '')
}

const PART = /[\p{L}\p{N}_@$~.#+/\\:=*-]*[\p{L}\p{N}_](?:['’][\p{L}]{1,3})?|[-+*/]/gu

export function wordsOf(text: string): Word[] {
  const words: Word[] = []
  const take = (part: string, inCode: boolean) => {
    for (const [found] of part.normalize('NFKC').matchAll(PART)) {
      const raw = found.replace(/^[.:=*#]+(?=[\p{L}\p{N}])/u, '').replace(/^-+$/, '')
      if (!raw || !/[\p{L}\p{N}]/u.test(raw)) continue
      const low = raw.toLowerCase().replaceAll('’', "'")
      const isExact = inCode || /\d/.test(low) || /[/\\_@$=]|\w[.:]\w/.test(low)
      words.push({ raw, key: SAME[low] ?? (isExact ? low : SAME[stem(low)] ?? stem(low)), isExact, isSmall: !inCode && (SMALL.has(low) || NOT.has(low)) })
    }
  }
  let at = 0
  for (const code of text.matchAll(/`+([^`]+)`+/g)) {
    take(text.slice(at, code.index), false)
    take(code[1]!, true)
    at = code.index + code[0].length
  }
  take(text.slice(at), false)
  return words
}

export const saysNot = (words: readonly Word[]): boolean => words.some(({ raw }) => NOT.has(raw.toLowerCase().replaceAll('’', "'")))
/** What a "not" is about: the words behind it in the same part of the sentence. */
export function deniedIn(text: string): Set<string> {
  const denied = new Set<string>()
  for (const part of text.split(/[.,;:!?\n]+(?:\s|$)/)) {
    const words = wordsOf(part)
    const at = words.findIndex(word => saysNot([word]))
    if (at >= 0) for (const key of contentOf(words.slice(at + 1))) denied.add(key)
  }
  return denied
}
export const contentOf = (words: readonly Word[]): Set<string> => new Set(words.filter(word => !word.isSmall).map(({ key }) => key))

/** The longest row of words that both have, as pairs of places. */
export function sameRow(a: readonly string[], b: readonly string[]): [number, number][] {
  const long = Array.from({ length: a.length + 1 }, () => new Uint16Array(b.length + 1))
  for (let i = a.length - 1; i >= 0; i--) for (let j = b.length - 1; j >= 0; j--) long[i]![j] = a[i] === b[j] ? long[i + 1]![j + 1]! + 1 : Math.max(long[i + 1]![j]!, long[i]![j + 1]!)
  const row: [number, number][] = []
  for (let i = 0, j = 0; i < a.length && j < b.length;) {
    if (a[i] === b[j]) row.push([i++, j++])
    else if (long[i + 1]![j]! >= long[i]![j + 1]!) i++
    else j++
  }
  return row
}
