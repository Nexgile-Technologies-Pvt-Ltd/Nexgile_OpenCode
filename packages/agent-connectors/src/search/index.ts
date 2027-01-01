/**
 * Finds the action for a task: "send a mail to the customer", „eine Aufgabe abhaken“. It looks at the titles and the words of the catalogue in
 * both languages, and needs no model, no network and no index that somebody has to keep.
 */
import type { AppSummary } from '../catalogue/summary.ts'
import type { Group, Language } from '../schema/index.ts'
import { OF_THE_SAME, sameWork } from './same-work.ts'

export interface Found {
  app: string
  /** Null: the system itself. */
  id: string | null
  kind: 'app' | 'action' | 'start'
  score: number
}

/** Words that stand in every sentence. */
const EMPTY = new Set(
  ('a an the to of in on at for from by with and or is are be it its this that these my me i we you our your please can could would should want need do does some any into as if so ' +
    'der die das den dem des ein eine einen einem einer eines und oder in im am an auf aus bei mit von vom zu zum zur fur ist sind war es ich wir du sie ihr mein meine meinen mir uns unser bitte kann konnen soll sollen mochte will was wie wenn dass sich so als auch noch nach uber').split(' '),
)
const ENDINGS = ['ungen', 'ung', 'ing', 'end', 'ten', 'tes', 'ed', 'en', 'er', 'es', 'em', 'st', 'te', 'e', 'n', 's', 't']

/** Small letters, without the marks above them, so that "loeschen", "löschen" and "loschen" are one word. */
export function plain(text: string): string {
  return text.toLowerCase().normalize('NFKD').replace(/\p{M}+/gu, '').replaceAll('ß', 'ss').replace(/([aou])e(?=[a-z])/g, '$1')
}
const stem = (word: string): string => {
  const ending = ENDINGS.find((one) => word.length - one.length >= 4 && word.endsWith(one))
  return ending ? word.slice(0, -ending.length) : word
}
/** "Mail", "email" and "E-Mail" are one word, also at the beginning of a longer one: „E-Mail-Adresse“. */
const ONE_MAIL = /(?<!\p{L})e-?mail/gu
/** A to-do is one word: without it "Make a to-do" would be nothing but "make", and first for everything that somebody makes. */
export const wordsIn = (text: string): string[] => (plain(text).replace(/\bto-do/g, 'todo').replace(ONE_MAIL, 'mail').match(/[\p{L}\p{N}]+/gu) ?? []).filter((word) => !EMPTY.has(word)).map(stem)

const SAME = sameWork(wordsIn)

/** What somebody wants to be told of: "When a card gets to Done, …", „Starte, wenn …“. In the middle of a sentence it is only a condition. */
const AS_IT_HAPPENS = /^(?:start\p{L}*,?\s+)?(?:when(?:ever)?|once|as soon as|each time|every time|wenn|sobald|immer wenn|jedes mal)\s/iu
/** What somebody wants to know. */
const A_QUESTION = /^(?:who|what|which|where|has|have|did|does|is|are|how|look (?:up|for|at)|find|show|search|read|list|wer|was|welche\p{L}*|wo|hat|haben|ist|sind|wie|gibt|schau\p{L}*|such\p{L}*|finde?|zeig\p{L}*|lies)\s/iu
/** German puts the first part of a verb at the end of the sentence: „Lege eine Aufgabe an“ means „anlegen“. */
const BEHIND = /^(\p{L}+)\s.*\s(ab|an|auf|aus|ein|hinzu|nach|um|vor|weg|zu|zurück)[.!]?$/isu
const wholeVerb = (text: string): string[] => { const [, verb, before] = BEHIND.exec(text.trim()) ?? []; return verb && before ? wordsIn(`${before}${verb}`) : [] }
/** Said in few words, it can be either. */
const SAYS_ENOUGH = 4

/** The name of a system, and not a longer word for a to-do: whoever asks for their to-dos does not mean it, and whoever names it wants no other. */
const TODOIST = stem('todoist')

/** How much of the word somebody means is in the word that stands there: 1 is the same word, 0 another one. */
export function likeness(asked: string, there: string): number {
  if (asked === there) return 1
  const [short, long] = asked.length < there.length ? [asked, there] : [there, asked]
  if (short === 'todo' && long === TODOIST) return 0
  if (short.length >= 4 && long.startsWith(short)) return 0.85
  // German puts words together: "Aufgabenliste"
  if (short.length >= 5 && long.includes(short)) return 0.6
  return short.length >= 5 && long.length - short.length <= 1 && isOneSlip(short, long) ? 0.7 : 0
}

/** One letter is missing, too many, another one, or two stand the wrong way round. */
function isOneSlip(short: string, long: string): boolean {
  let at = 0
  while (at < short.length && short[at] === long[at]) at++
  if (short.length < long.length) return short.slice(at) === long.slice(at + 1)
  return short.slice(at + 1) === long.slice(at + 1) || (short[at] === long[at + 1] && short[at + 1] === long[at] && short.slice(at + 2) === long.slice(at + 2))
}

interface Line {
  weight: number
  /** Their places in the list of all words: a search looks at each of them, and there are tens of thousands. */
  words: readonly number[]
}
interface Entry extends Omit<Found, 'score'> {
  /** Null for a system and for a start. */
  changes: boolean | null
  group: Group
  name: Line
  /** What the system says of itself, the same list for everything that it can do. */
  own: readonly Line[]
  lines: readonly Line[]
  /** What it does, as places in the list of all words: the first word of the English title, and the last one of the German title. */
  does: readonly [en: number, de: number] | null
  /** Its title says that it takes something back, or does it again. */
  isBack: boolean
}
/** How well some lines fit: the best place for each word that was asked, and the line that is said most in full. */
interface Fit { best: number[]; said: number }

const NONE: ReadonlySet<string> = new Set()
/** Less than the name of a system in the text is worth (0.5), and enough that one more system in the catalogue, with other words for the same work, does not come before it. */
const OF_THE_COMPANY = 0.45
/** A word that hardly anything has is worth no more than this, or "old" in "delete the old document" would decide, and not the document. */
const AT_MOST = 3
/** What a line that is said in full adds. */
const IN_FULL = 0.25
/** What it adds when the sentence asks for what the action does: "remove the link" removes one and makes none. The verb stands first in English and last in German. */
const DOES_IT = 0.15
/** What a way back loses when the sentence asks for none: "give the records of Ben to Olivia" gives them, and does not give them back. */
const NOT_BACK = 0.35
const BACK: ReadonlySet<string> = new Set(wordsIn('back again undo'))
const ASKS_BACK: ReadonlySet<string> = new Set(wordsIn('back again undo undone restore recover undelete revert reopen reverse mistake wieder rückgängig zurück rückwärts erneut versehen versehentlich'))
/** How much more the first word counts than one behind the last: "Create a list on the board" is about a list, and not about a board. */
const FIRST = 1

export class CatalogueSearch {
  private readonly entries: Entry[]
  private readonly words: string[] = []
  /** In how many entries a word stands: "task" says little when every action has it. */
  private readonly common: number[] = []

  constructor(apps: readonly AppSummary[]) {
    const places = new Map<string, number>()
    const placeOf = (word: string): number => places.get(word) ?? (places.set(word, this.words.length), this.words.push(word) - 1)
    const line = (weight: number, text: string): Line => ({ weight, words: wordsIn(text).map(placeOf) })
    this.entries = apps.flatMap((app): Entry[] => {
      const { id, group } = app
      const name = line(1, app.name)
      // the name of the system decides between two that can do the same
      const own = [name, ...both(app.words).map((one) => line(0.35, one))]
      const part = (kind: 'action' | 'start') => ({ id: part, title, words, about }: { id: string; title: AppSummary['short']; words: AppSummary['words']; about?: AppSummary['short'] }): Entry => ({
        app: id, group, name, id: part, kind, own,
        changes: null,
        isBack: wordsIn(title.en).some((word) => BACK.has(word)),
        does: kind === 'action' ? [line(1, title.en).words[0]!, line(1, title.de).words.at(-1)!] : null,
        lines: [line(1, title.en), line(1, title.de), ...both(words).map((one) => line(0.95, one)), ...(about ? [line(0.4, about.en), line(0.4, about.de)] : [])],
      })
      return [
        { app: id, group, name, id: null, kind: 'app', changes: null, own: [name], does: null, isBack: false, lines: [...both(app.words).map((one) => line(0.9, one)), line(0.9, app.short.en), line(0.9, app.short.de)] },
        ...app.actions.map((action) => ({ ...part('action')(action), changes: action.changes })),
        ...app.starts.map(part('start')),
      ]
    })
    for (const { own, lines } of this.entries) for (const word of new Set([...own, ...lines].flatMap(({ words }) => words))) this.common[word] = (this.common[word] ?? 0) + 1
  }

  /**
   * The best ones first. Without a text, nothing: the page shows its groups then. `connected`: the systems that are there already. Many systems have
   * tickets and customers, and then those of the company come first, unless the text names another one. `inOne`: the page of one system asks. "sprint"
   * is a word of Jira itself, and each of its actions would be one about sprints, so what the system says of itself counts only when no action says it.
   * There, words that mean the same find each other as well, and it counts what the sentence names first and what it wants done: a system has twenty
   * actions about a page, and they differ in the verb. Over all systems this would bring the "issue" of one before the "ticket" of another.
   */
  find(text: string, { kinds, group, most = 20, connected = NONE, inOne = false }: { kinds?: readonly Found['kind'][]; group?: Group; most?: number; language?: Language; connected?: Pick<ReadonlySet<string>, 'has'>; inOne?: boolean } = {}): Found[] {
    const asked = [...new Set([...wordsIn(text), ...wholeVerb(text)])]
    const wanted = meantBy(text.trim())
    const asksBack = asked.some((word) => ASKS_BACK.has(word) || word.startsWith('zuruck') || word.startsWith('wieder'))
    if (asked.length === 0) return []
    // most words stand in many entries, so each is compared once
    const near = asked.map((word) => {
      const others = (inOne && SAME.get(word)) || []
      return Float64Array.from(this.words, (there) => Math.max(likeness(word, there), others.includes(there) ? OF_THE_SAME : 0))
    })
    const worth = near.map((like, i) => this.worthOf(like) * (inOne ? 1 + FIRST * (1 - i / near.length) : 1))
    const whole = worth.reduce((sum, one) => sum + one, 0)
    let system: { own: readonly Line[]; fit: Fit } | null = null
    const found = this.entries
      .filter((entry) => (!kinds || kinds.includes(entry.kind)) && (!group || entry.group === group))
      .map(({ app, id, kind, changes, name, own, lines, does, isBack }): Found & { isBack: boolean } => {
        if (system?.own !== own) system = { own, fit: fitOf(inOne ? [] : own, near) }
        const [of, here] = [system.fit, fitOf(lines, near)]
        const score = worth.reduce((sum, one, i) => sum + one * Math.max(of.best[i]!, here.best[i]!), 0)
        // whoever writes the name of a system means that one
        const isNamed = name.words.length > 0 && name.words.every((there) => near.some((like) => like[there]! >= 0.7))
        return { app, id, kind, isBack, score: score / whole + IN_FULL * Math.max(of.said, here.said) + (inOne && does && ((near[0]![does[0]] ?? 0) >= 0.7 || (near.at(-1)![does[1]] ?? 0) >= 0.7) ? DOES_IT : 0) + (isNamed ? 0.5 : 0) + wanted({ kind, changes }) }
      })
      .filter(({ score }) => score > 0.25)
      // it is found all the same, and stands further down
      .map(({ isBack, score, ...found }): Found => ({ ...found, score: score + (connected.has(found.app) ? OF_THE_COMPANY : 0) - (inOne && isBack && !asksBack ? NOT_BACK : 0) }))
      .sort((a, b) => b.score - a.score || (a.app < b.app ? -1 : a.app > b.app ? 1 : 0) || ((a.id ?? '') < (b.id ?? '') ? -1 : 1))
      .slice(0, most)
    return inOne && found.every(({ kind }) => kind === 'app') ? this.find(text, { kinds, group, most, connected }) : found
  }

  private worthOf(like: Float64Array): number {
    let count = 0
    for (let there = 0; there < like.length; there++) if (like[there]! >= 0.6) count += this.common[there]!
    return Math.min(AT_MOST, Math.log(1 + this.entries.length / (1 + count)) + 0.1)
  }
}

/** `near`: for each word that was asked, how much of it is in each word of the catalogue. */
function fitOf(lines: readonly Line[], near: readonly Float64Array[]): Fit {
  const best = near.map(() => 0)
  let said = 0
  for (const { weight, words } of lines) {
    let some = 0
    for (const there of words) {
      let isSaid = false
      for (let i = 0; i < near.length; i++) {
        const like = near[i]![there]!
        if (like * weight > best[i]!) best[i] = like * weight
        if (like >= 0.6) isSaid = true
      }
      if (isSaid) some++
    }
    // a line that is said in full means more than its words here and there
    if (some > 0) said = Math.max(said, (weight * some ** 1.5) / words.length)
  }
  return { best, said }
}

/** How well something fits to the form of the sentence: something that happens, a question, or an order. */
function meantBy(text: string): (one: Pick<Entry, 'kind' | 'changes'>) => number {
  if (AS_IT_HAPPENS.test(text)) return ({ kind }) => (kind === 'start' ? 0.35 : 0)
  const isLong = text.split(/\s+/).length >= SAYS_ENOUGH
  if (A_QUESTION.test(text) || text.endsWith('?')) return ({ kind, changes }) => (kind === 'start' ? -0.1 : changes === false ? 0.15 : 0)
  return ({ kind, changes }) => (!isLong ? 0 : kind === 'start' ? -0.25 : changes === false ? -0.08 : 0)
}

const both = ({ en, de }: { en: readonly string[]; de: readonly string[] }): string[] => [...en, ...de]
