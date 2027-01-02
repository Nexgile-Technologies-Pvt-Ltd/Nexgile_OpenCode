/**
 * What the Runtime itself asks a person: whether a text may go to a model, which of two sources is right, whether an action was done before a restore. It keeps
 * each question once, in English, for everybody who reads it. Whoever shows it, a page of the Console or a card of a chat program, says it here in the
 * language of the reader. What a package, a system, a model or a person has written stays as it is, and is kept apart: a page shows it in a frame of its own.
 */
import { nameOfRuleIn } from '../content-rules/judged/names.ts'
import { checkIn } from '../content-rules/judged/without.ts'
import { type Language, OWN_KINDS, type OwnKind, READ_TITLE, whatInGerman } from './titles/index.ts'
import { fill, type PlacesOf, reader, type Values } from './titles/template.ts'
import { type Kind, OWN, SENTENCES } from './words.ts'

export { type Counted, countedIn, HARM_WORDS, SEVERITY_WORDS } from './titles/counted.ts'
export { answerIn, type FieldWords, fieldsIn, type KindOfFields, kindOfTitle, type Language, OWN_KINDS, type OwnKind, titleIn, titleOfApprovalIn, titleOfPackage, titleOfPress } from './titles/index.ts'

const KINDS: Readonly<Record<OwnKind, Kind>> = OWN

type English<K extends OwnKind> = (typeof OWN)[K]['en']
type TextOf<T> = T extends string ? T : ''
type TheirsOf<E> = E extends { theirs: { text: infer T } } ? TextOf<T> : ''
/** With these sentences or without them. Without a word about one, it does not stand there. */
type SentenceOf = keyof (typeof SENTENCES)['en']
type NeededIn<S extends string> = Exclude<PlacesOf<S>, SentenceOf>
export type ValuesOf<K extends OwnKind> = Readonly<Record<NeededIn<TextOf<English<K>['title']>> | NeededIn<TextOf<English<K>['said']>>, string>> &
  // nobody else has said anything: the checks of the company have no words about it
  Readonly<Record<NeededIn<TheirsOf<English<K>>>, string | null>> & Partial<Readonly<Record<Extract<PlacesOf<TextOf<English<K>['said']>>, SentenceOf>, boolean>>>

/** The title and the text as the Runtime keeps them. The title of a question that has the one of its step is empty. */
export function askedAbout<K extends OwnKind>(kind: K, values: ValuesOf<K>): { title: string; text: string } {
  const { title, said, theirs } = KINDS[kind].en
  const all = Object.entries(values as Readonly<Record<string, string | boolean | null>>)
  const given = Object.fromEntries(all.map(([name, value]) => [name, typeof value === 'boolean' ? (value ? 'yes' : '') : (value ?? '')]))
  const isThere = theirs !== undefined && all.every(([name, value]) => value !== null || !theirs.text.includes(`{${name}}`))
  return { title: title === null ? '' : fill(title, given), text: [fill(said, given, SENTENCES.en), ...(isThere ? [fill(theirs.text, given)] : [])].join('\n\n') }
}

/** The title of a field and the words of its choices, for the form. */
export const wordsOfField = <K extends OwnKind, F extends keyof English<K>['fields'] & string>(kind: K, field: F): English<K>['fields'][F] => KINDS[kind].en.fields[field] as English<K>['fields'][F]

// --- In the language of a reader ----------------------------------------------------------------------------------------------------------

interface Reads {
  kind: OwnKind
  text: (text: string) => Values | null
}
const READS: readonly Reads[] = OWN_KINDS.map((kind) => {
  const { en, shapes = {}, before = [] } = KINDS[kind]
  const texts = [...(en.theirs ? [`${en.said}\n\n${en.theirs.text}`] : []), ...before, en.said].map((text) => reader(text, shapes, SENTENCES.en))
  return {
    kind,
    text: (text) => {
      for (const read of texts) {
        const values = read(text)
        if (values) return values
      }
      return null
    },
  }
})

/** `role:finance-lead`: as people call it. */
export const ownerWords = (owner: string): string => owner.replace(/^role:/, '').replaceAll('-', ' ')

type Say = (value: string) => string

/** What stands behind each mark, from the end of a line: a name in it can have such words too. Null: the mark is not there. */
function behind(line: string, marks: readonly string[]): { rest: string; said: Array<string | null> } {
  let rest = line
  const said = [...marks].reverse().map((mark) => {
    const at = rest.lastIndexOf(mark)
    if (at < 0) return null
    const found = rest.slice(at + mark.length)
    rest = rest.slice(0, at)
    return found
  })
  return { rest, said: said.reverse() }
}
/** `Owner: finance lead. Version: 3.0, changed on 2027-01-02. Approved until 2027-12-31. Holds for: country DE.` Under it stand the address and what the source says. */
function sourceLine(line: string, next: string | undefined): string {
  const isYesNo = /: (yes|no)$/.exec(line)
  if (isYesNo && next?.startsWith('"')) return `${line.slice(0, isYesNo.index)}: ${isYesNo[1] === 'yes' ? 'ja' : 'nein'}`
  if (!line.startsWith('Owner: ') || !line.endsWith('.')) return line
  const { rest, said: [version, changed, until, holdsFor] } = behind(line.slice(0, -1), ['. Version: ', ', changed on ', '. Approved until ', '. Holds for: '])
  if (version === null) return line
  return `Zuständig: ${ownerWords(rest.slice('Owner: '.length))}. Version: ${version}${changed ? `, geändert am ${changed}` : ''}.${until ? ` Freigegeben bis ${until}.` : ''}${holdsFor ? ` Gilt für: ${holdsFor}.` : ''}`
}
/** `(3 workers, one for each: DE, AT; may use: The register; waits for: Read)` */
function jobLine(line: string): string {
  if (!line.startsWith('(') || !line.endsWith(')')) return line
  const { rest, said: [each, tools, needs] } = behind(line.slice(1, -1), [', one for each: ', '; may use: ', '; waits for: '])
  const [, count] = /^(\d{1,9}) workers?$/.exec(rest) ?? []
  if (count === undefined) return line
  return `(${[`${count} ${count === '1' ? 'Teilagent' : 'Teilagenten'}${each ? `, einer für jedes: ${each}` : ''}`, ...(tools ? [`darf benutzen: ${tools}`] : []), ...(needs ? [`wartet auf: ${needs}`] : [])].join('; ')})`
}
/** Values that have words of the Runtime in them. All others stay as they are. */
const GERMAN: Readonly<Record<string, Say>> = {
  what: whatInGerman,
  reasons: (value) => value.replace(/^"(.+?)" says: (.*)$/gmu, (_, by: string, said: string) => {
    const { name, reason } = checkIn('de', by, said)
    return `„${nameOfRuleIn(name, 'de')}“ sagt: ${reason}`
  }),
  why: (value) => (Object.hasOwn(WHY_GERMAN, value) ? WHY_GERMAN[value]! : value.replace(/^The read "([^"]+)" does not show it\.$/u, 'Das Lesen „$1“ zeigt sie nicht.')),
  lines: (value) => value.replace(/^ {3}No source says (.+)\.$/gmu, '   Keine Quelle sagt $1.').replace(/^ {3}Nothing that was done has (.+)\.$/gmu, '   Nichts, was getan wurde, hat $1.').replace(/^ {3}What there is about it: /gmu, '   Was es dazu gibt: ').replace(/^ {3}This is asked: /gmu, '   Gefragt ist: ').replace(/^Asked for, and not in it:$/gmu, 'Gefragt und nicht darin:').replace(/^Nobody could look\.$/gmu, 'Niemand konnte nachsehen.'),
  sources: (value) => value.split('\n').map((line, i, all) => sourceLine(line, all[i + 1])).join('\n'),
  jobs: (value) => value.split('\n').map(jobLine).join('\n'),
}
/** Why nobody can tell whether an action was done before a restore, as the Runtime says it. The words of a system stay. */
const WHY_GERMAN: Readonly<Record<string, string>> = {
  'No connection can look for this on the site.': 'Keine Verbindung kann auf der Seite danach sehen.',
  'This system shows no program afterwards what was done there. A person has to look.': 'Dieses System zeigt hinterher keinem Programm, was dort geschehen ist. Eine Person muss nachsehen.',
  'The release, the run or the hidden values of this action are not here any more, so the Runtime cannot look by itself.': 'Die Version, der Lauf oder die verborgenen Werte dieser Aktion sind nicht mehr hier. Deshalb kann die Runtime nicht selbst nachsehen.',
  'The system does not take the sign-in of the connection now, so nobody has looked.': 'Das System nimmt die Anmeldung der Verbindung zurzeit nicht an. Deshalb hat niemand nachgesehen.',
}
const inLanguage = (language: Language, values: Values): Values =>
  language === 'en' ? values : Object.fromEntries(Object.entries(values).map(([name, value]) => [name, Object.hasOwn(GERMAN, name) ? GERMAN[name]!(value) : value]))

export interface OwnQuestion {
  kind: OwnKind
  title: string
  /** The words of the Runtime. */
  said: string
  /** What somebody else has written, or a model. `from`: who. */
  theirs: { from: string; text: string } | null
}

function saidAs(kind: OwnKind, language: Language, title: string, read: Values): OwnQuestion {
  const words = KINDS[kind][language]
  const values = inLanguage(language, read)
  const { theirs = null } = words
  const isThere = theirs !== null && [...theirs.text.matchAll(/\{(\w+)\}/g)].every(([, name]) => read[name!] !== undefined && read[name!] !== '')
  return { kind, title: words.title === null ? title : fill(words.title, values), said: fill(words.said, values, SENTENCES[language]), theirs: isThere ? { from: theirs.from, text: fill(theirs.text, values) } : null }
}

/** The question as this reader reads it. Null: a package or a person asks it. */
export function ownQuestion(language: Language, { title, text }: { title: string; text: string }): OwnQuestion | null {
  for (const { kind, text: ofText } of READS) {
    const ofTitle = READ_TITLE[kind]
    const inTitle = ofTitle === null ? {} : ofTitle(title)
    const inText = inTitle && ofText(text)
    if (inText) return saidAs(kind, language, title, { ...inText, ...inTitle })
  }
  return null
}
