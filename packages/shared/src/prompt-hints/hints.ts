/**
 * EVR-6: one hint for a first message that leaves out something important ("fix login").
 *
 * Rules on the spot: no model, no network, no clock, nothing kept. They read English and German; any other language,
 * a question, a command, a long text or one with files gets no hint. When in doubt there is none: a hint that is not
 * needed costs more trust than a missing one gives.
 *
 * `promptHintFor` says what kind of task the message is and which part of it is missing first. The words belong to the
 * screen (`promptHints.*` in the locale files). The list of 100 messages that the rules are measured with is
 * `__tests__/first-messages.ts`.
 */

/** What the message asks for; it decides how the question is put. */
export type PromptTask = 'fix' | 'improve' | 'add' | 'change' | 'tests'

/** What a message can leave out. */
export type PromptPart =
  /** No code is chosen, so there is nothing to work on. */
  | 'repository'
  /** What goes wrong now. */
  | 'problem'
  /** What should be right afterwards. */
  | 'result'
  /** Which page, file or part. */
  | 'place'
  /** How to see that it is done. */
  | 'check'

export interface PromptHint {
  task: PromptTask
  /** The one part that the hint asks for. */
  asks: PromptPart
  /** The parts that the form has a line for, in order. */
  form: PromptPart[]
}

export interface PromptContext {
  /** False when the chat has no repository or folder and one can be chosen. */
  hasCode?: boolean
  /** Files or pictures that go with the message: they may say what the words leave out. */
  files?: number
}

/** A message longer than this says enough. It also keeps the work small: a paste of 300 lines is never read. */
export const PROMPT_HINT_MAX_CHARS = 600

const words = (list: string): ReadonlySet<string> => new Set(list.trim().split(/\s+/))

const FIX = words(`fix bugfix repair resolve solve debug correct hotfix
  fixe fixen behebe behebt beheben repariere repariert reparieren korrigiere korrigieren löse lösen`)
const IMPROVE = words(`improve optimize optimise enhance polish speed
  verbessere verbessert verbessern optimiere optimieren beschleunige beschleunigen`)
const ADD = words(`add create build implement integrate support introduce
  füge hinzufügen erstelle erstellt erstellen baue bauen einbauen implementiere implementieren ergänze ergänzen integriere integrieren`)
const CHANGE = words(`change update rename move replace remove delete convert migrate upgrade refactor restructure rewrite redesign adjust modify simplify clean tidy
  ändere ändern aktualisiere aktualisieren benenne umbenennen verschiebe verschieben ersetze ersetzen entferne entfernen lösche löschen refaktoriere refaktorieren vereinfache vereinfachen aufräumen`)
/** These say what is different afterwards by themselves: a name is enough ("Remove `legacyMode`"). */
const PLAIN = words(`rename remove delete move
  benenne umbenennen entferne entfernen lösche löschen verschiebe verschieben`)
const WRITE = words('write add create schreibe schreib schreiben ergänze ergänzen erstelle erstellen füge')
const TESTS = words('test tests unittest unittests')

/** "Make it faster", "mach die Suche schneller". */
const BETTER = words(`faster better nicer cleaner simpler smaller prettier easier quicker modern responsive accessible
  schneller besser schöner einfacher kleiner übersichtlicher sauberer barrierefrei`)

/** What an agent can find out by itself by running it: nothing has to be asked. */
const RUNS_ITSELF = words('build lint linter typecheck ci pipeline test tests')

/** Work whose result is not code, or that git does: the questions would not fit. */
const OTHER_WORK = words(`commit commits branch branches pr prs pull merge tag release issue issues ticket tickets
  presentation slides document letter mail email article post spreadsheet picture image logo video poem story summary translation plan overview list diagram report
  präsentation folien dokument brief artikel beitrag tabelle bild gedicht zusammenfassung übersetzung übersicht liste bericht`)

/** Words before the task: "Hi, can you please …", "ich möchte …". */
const OPENING = words(`hi hello hey hallo moin please pls kindly bitte ok okay so now just also then can could would will you we let's lets help me to
  i'd id like need want the user users i
  kannst könntest würdest du ihr mir mal ich möchte will brauche wir brauchen möchten wollen`)

/** Common small words of other languages with Latin letters: no hint rather than a wrong one. */
const OTHER_LANGUAGE = words(`le les une pour avec dans el los las una para con het een voor van naar il gli della och för att og til på jest się nie dla`)

const SYMPTOM = words(`wrong broken bug bugs crash crashes crashed error errors fail fails failed failing slow missing empty typo hang hangs freezes stuck
  kaputt fehler falsch falsche falschen langsam leer fehlt fehlen stürzt hängt`)
const BROKEN = /^(?:bug|error|problem|fehler) |\b(?:broken|crash(?:es|ed)?|fails|(?:is|are) (?:too |very |so )?(?:slow|wrong|empty|missing|down)|(?:does|do|did)(?:n['’]?t| not) (?:work|open|close|load|save|start|respond|show|appear|update)|not working|returns nothing|there(?:['’]s| is| are) (?:a|an|some) (?:bug|error|problem)s?)\b|(?:geht|gehen|funktioniert|funktionieren|klappt|läuft|lädt|laden|öffnet|speichert|startet) (?:\S+ )?nicht\b|\b(?:kaputt|stürzt)\b|\bist (?:zu |sehr )?(?:langsam|falsch|leer)\b/i

/** What should be right afterwards, or when it goes wrong: said in words… */
const RESULT = words(`should shouldn't must instead expected expects expect when whenever if until because since after before without than twice only
  soll sollen sollte sollten muss müssen damit statt stattdessen erwartet wenn sobald nachdem weil seit seitdem ohne beim`)
/** …or by a value: quoted words, "200 ms", "10,000 rows", "from A to B". */
const VALUE = /["“„«][^"”“»]{2,}["”“»]|\d[\d.,]*\s?(?:ms|s|sec|seconds?|minutes?|%|px|kb|mb|gb|€|\$|rows?|files?|sekunden?|minuten?|zeilen?)(?![\p{L}\p{N}])|\d{3,}|\bso that\b|\bfrom\b.+\bto\b/iu

/** A page, a file or a name of the code that can be found: `cart.ts`, `src/api`, `/orders`, `getUser`, `user_id`, `#482`. */
const NAMED_PLACE = /`[^`]+`|(?<![\p{L}\p{N}])[\w@.-]*\/[\w@./-]*\w|\b[\w-]+\.[a-z]{1,5}\b(?!\.)|\b[a-z]+[A-Z]\w*|\b[A-Z][a-z]+[A-Z]\w*|\b\w+_\w+\b/u
/** An issue, a pull request or an address says it all. */
const REFERENCE = /#\d+\b|\bhttps?:\/\/\S+|\b[A-Z][A-Z0-9]+-\d+\b/
/** "in the basket", "on mobile", "im Warenkorb". */
const NEAR_PLACE = /\b(?:in|on|at|under|below|above|for|of|im|am|auf|unter|über|beim|vom|zum|zur)\s+(?:the |our |my |der |dem |den |die |das )?\p{L}{3,}/iu
const CHECK = /\b(?:tests?|verify|check that|make sure|reproduce|pass(?:es)?|prüfe|überprüfe|stelle sicher)\b/i

/** A message that ends with one of these is not written to its end. */
const GOES_ON = words(`the a an my our your this that these and or in on at to of for with from by
  der die das den dem ein eine einen einem und oder im am auf mit von für zu bitte`)

/** A letter of a writing that the rules cannot read. */
const OTHER_WRITING = /(?![a-zäöüßéèàçñ])\p{L}/iu

const FORM: Record<PromptTask, PromptPart[]> = {
  fix: ['problem', 'result', 'place'],
  improve: ['result', 'place', 'check'],
  add: ['result', 'place', 'check'],
  change: ['result', 'place', 'check'],
  tests: ['place', 'result'],
}

/** From here on a message can be worked on as it is. */
const ENOUGH = 3

const tokens = (text: string): string[] => text.toLowerCase().replace(/’/g, "'").match(/[\p{L}\p{N}][\p{L}\p{N}'_-]*/gu) ?? []

function taskOf(sentence: string, asked: boolean): PromptTask | null {
  const all = tokens(sentence)
  let start = 0
  while (start < all.length && OPENING.has(all[start]!)) start += 1
  const wanted = all.slice(0, start).some(word => word === 'want' || word === 'need' || word === "i'd" || word === 'möchte' || word === 'brauche' || word === 'brauchen')
  const rest = all.slice(start)
  const first = rest[0]
  if (!first) return null
  // German puts the verb last: "bitte den Login reparieren"
  const last = rest[rest.length - 1]!
  const verb = (set: ReadonlySet<string>) => set.has(first) || (rest.length > 1 && last.endsWith('n') && set.has(last))
  const other = rest.some(word => OTHER_WORK.has(word))
  if (verb(WRITE) && rest.some(word => TESTS.has(word))) return other ? null : 'tests'
  if (verb(FIX)) return rest.some(word => RUNS_ITSELF.has(word)) ? null : 'fix'
  if (BETTER.has(first) || (/^(?:make|mach|mache|macht)$/.test(first) && rest.some(word => BETTER.has(word)))) return 'improve'
  if (verb(IMPROVE)) return 'improve'
  if (verb(ADD) || (first === 'set' && rest[1] === 'up')) return other ? null : 'add'
  if (verb(CHANGE)) return other ? null : 'change'
  if (wanted && !other && /^(?:a|an|new|ein|eine|einen|neue|neuen|neues)$/.test(first)) return 'add'
  // "The login is broken": no order, but a wish all the same. As a question it only asks.
  if (!asked && BROKEN.test(sentence)) return rest.some(word => RUNS_ITSELF.has(word)) ? null : 'fix'
  return null
}

const sentenceIn = (text: string): string => text.split(/[.!?:\n](?:\s|$)/, 1)[0]!

/** Whether a message asks for work of its own. */
export const asksForWork = (message: string): boolean => taskOf(sentenceIn(message.trim().slice(0, PROMPT_HINT_MAX_CHARS)), message.includes('?')) !== null

/** What the words of a message say of each part, and how surely. */
function saidOf(text: string, all: readonly string[] = tokens(text)) {
  const value = VALUE.test(text)
  return {
    value,
    result: value || all.some(word => RESULT.has(word)) ? 2 : 0,
    problem: all.some(word => SYMPTOM.has(word)) ? 1 : 0,
    place: NAMED_PLACE.test(text) ? 2 : NEAR_PLACE.test(text) ? 1 : 0,
    check: CHECK.test(text) ? 1 : 0,
  }
}

/** Whether a message says this part. */
export function saysPart(message: string, part: PromptPart): boolean {
  return part !== 'repository' && message.length <= PROMPT_HINT_MAX_CHARS && saidOf(message)[part] > 0
}

/**
 * The one hint for a first message, or null: when nothing important is missing, and whenever the rules are not sure.
 * Pure and quick: it reads at most `PROMPT_HINT_MAX_CHARS` characters.
 */
export function promptHintFor(message: string, { hasCode = true, files = 0 }: PromptContext = {}): PromptHint | null {
  if (files > 0 || message.length > PROMPT_HINT_MAX_CHARS) return null
  const text = message.trim()
  // `/fix`, `!ls`, `@file`, `[skill:…]`: a command or something picked from a menu
  if (!text || /^[/!#$@[<{]/.test(text) || text.includes('```') || OTHER_WRITING.test(text)) return null
  const all = tokens(text)
  // One word, or somebody who thinks in the middle of a sentence
  if (all.length < 2 || GOES_ON.has(all[all.length - 1]!)) return null
  if (all.some(word => OTHER_LANGUAGE.has(word))) return null

  const sentence = sentenceIn(text)
  const task = taskOf(sentence, text.includes('?'))
  if (!task) return null
  const reference = REFERENCE.test(text)
  const form = FORM[task]
  if (!hasCode && !reference) return { task, asks: 'repository', form }
  if (reference || text.split('\n').length > 4) return null

  const { value, result, problem, place, ...said } = saidOf(text, all)
  const check = task !== 'tests' ? said.check : 0
  const length = all.length >= 20 ? 2 : all.length >= 12 ? 1 : 0
  if (result + problem + place + check + length >= ENOUGH) return null
  // "Change the title to "Welcome"", "Remove `legacyMode`"
  if (task === 'change' && (value || (place === 2 && all.some(word => PLAIN.has(word))))) return null

  // What says the most about this kind of task is asked for first; what is there already gets no line in the form
  const there: Record<PromptPart, boolean> = { repository: true, problem: problem > 0 && result > 0, result: result > 0, place: place > 0, check: check > 0 }
  // A typing mistake is one wherever it stands: what is missing is the place
  if (task === 'fix' && all.some(word => word === 'typo' || word === 'typos' || word === 'tippfehler')) return place > 0 ? null : { task, asks: 'place', form: ['place'] }
  const missing = form.filter(part => !there[part])
  return missing.length > 0 ? { task, asks: missing[0]!, form: missing } : null
}
