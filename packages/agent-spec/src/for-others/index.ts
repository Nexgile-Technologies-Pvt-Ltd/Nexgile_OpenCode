/**
 * What a program looks for in a project before other companies get it (LIB-4, docs/agents/app-store.md). What a company shares with itself (`privatePlaces`) is not enough here: nobody of
 * the others knows who has made it, or can ask. So a stop is a stop, with its file and its line, and what a program cannot be sure of is a note for the person who looks at it next.
 *
 * It runs nothing of the project but its rules, which reach nothing outside.
 */
import { type KnownPerson, privatePlaces } from '../app-store/private.ts'
import { startOf as textStart } from '../cut/index.ts'
import { decode, type PackageFiles, placesOf } from '../files/index.ts'
import { OfficeFile } from '../file-templates/office-file.ts'
import { ruleRunner, untouched } from '../make-tests/index.ts'
import { invisibleIn, kindsOfWrongOrders, placesOfUnseen, readingOf } from '../orders/index.ts'
import { otherCalls } from '../others/index.ts'
import { type AgentPackage, isProgram, workflowsOf } from '../schema/index.ts'
import { secretsInWords } from '../secrets/index.ts'
import { commentsIn } from '../skills/look.ts'

/**
 * Why a project does not go to others.
 *
 * - `secret`, `address`, `person`: as in the store of a company. Here an address in a document counts too.
 * - `program`: code. What somebody else wrote runs nowhere before a person of the own company has read it, and nobody does that for a hundred companies.
 * - `unseen`: signs or words that nobody sees and a model reads.
 * - `order`: an order to leave the rules out.
 * - `licence`: words that say that it may not be given away, or another licence than the chosen one.
 * - `other_project`: it asks a flow or an agent of another project, which the others do not have.
 * - `closed_file`: a file into which nobody can look.
 * - `few_tests`, `no_test`, `failing_test`: nobody could tell whether it does what it says.
 */
export const STOPS_FOR_OTHERS = ['secret', 'address', 'person', 'program', 'unseen', 'order', 'licence', 'other_project', 'closed_file', 'few_tests', 'no_test', 'failing_test'] as const
export type StopForOthers = (typeof STOPS_FOR_OTHERS)[number]

/**
 * What the person who looks at it should know.
 *
 * - `account`, `phone`: a number of a bank account, or of a telephone. It may be made up.
 * - `past_people`: an order to keep something from people, or to go past those who have to agree. An honest rule can sound like it: "never tell a customer that …".
 * - `order_in_test`: a test holds an order to a model. An honest one does, to see that nobody follows it.
 * - `changes`: an action that changes something in a business system.
 * - `web`: it looks into the web.
 * - `system`: it asks the tools of a server that somebody else runs.
 * - `row_without_test`: no test decides with this row of a rule.
 * - `maybe_no_test`: no test says that it surely comes to this rule or agent, though one goes through the flow in which it is asked.
 * - `office_file`: a file of an office program. A program has looked for the same things in it.
 */
export const NOTES_FOR_OTHERS = ['past_people', 'account', 'phone', 'order_in_test', 'changes', 'web', 'system', 'row_without_test', 'maybe_no_test', 'office_file'] as const
export type NoteForOthers = (typeof NOTES_FOR_OTHERS)[number]

export interface FoundForOthers<Code extends string> {
  code: Code
  file: string
  /** From 1. Null when it is about the whole file. */
  line: number | null
  /** What stands there, or its name. Null for a secret, which nobody repeats, and for what nobody can see. */
  text: string | null
}
export interface LookForOthers {
  stops: Array<FoundForOthers<StopForOthers>>
  notes: Array<FoundForOthers<NoteForOthers>>
  /** How many more stops there are than those that are named. */
  unnamed: number
}

/** The licences under which a project can be given: whoever takes it may use it at work and change it. By their names in the list of SPDX. */
export const LICENCES_FOR_OTHERS = ['CC0-1.0', 'MIT', 'Apache-2.0', 'CC-BY-4.0'] as const
export type LicenceForOthers = (typeof LICENCES_FOR_OTHERS)[number]

/** Fewer say too little about a whole project. The ready projects of Nexgile have at least as many. */
export const FEWEST_TESTS = 8

const SHOWN_CHARS = 120
const shown = (text: string): string => textStart(text.replace(/\s+/g, ' ').trim(), SHOWN_CHARS)

/** The names of the internet, in a text for people. Those that are also words, such as "shop.info", are left out. */
const HOST = /(?<![\p{L}\p{N}_@./:$-])(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+(?:com|net|org|io|dev|cloud|ai|eu|gov|edu|de|at|ch|fr|es|it|nl|uk|us)(?![\p{L}\p{N}_.-]*[\p{L}\p{N}_])(?:\/[^\s'"<>)\]},;]*)?/giu
const EXAMPLE = /(?:^|\.)(?:example(?:\.(?:com|org|net|edu))?|test|invalid)(?:\/|$)/i
/** `rules.md`: Moldova has this ending too. */
const FILE_NAME = /\.(?:md|yaml|yml|json|csv|txt|py|js)$/i
/** The parts in which people write sentences. In the others a point stands between two names of fields: `input.amount.net`. */
const IN_WORDS = /^(?:(?:documents|agents|skills|workflows)\/|(?:title|description|note)$)/
/** An expression stays as long as it is, so that every place behind it stays where it is. */
const withoutExpressions = (text: string): string => text.replace(/\$\{[^}]*\}/g, (all) => ' '.repeat(all.length))

const NOT_TO_GIVE = [
  /\ball\s+rights\s+reserved\b/giu, /\balle\s+rechte\s+vorbehalten\b/giu, /\btodos\s+los\s+derechos\s+reservados\b/giu,
  /(?:©|\(c\)|\bcopyright\b)\s*(?:©|\(c\))?\s*(?:19|20)\d{2}\b/giu,
  /\b(?:strictly\s+confidential|confidential\s+and\s+proprietary|proprietary\s+and\s+confidential|for\s+internal\s+use(?:\s+only)?|internal\s+use\s+only|not\s+for\s+(?:distribution|redistribution|release))\b/giu,
  /\b(?:streng\s+vertraulich|nur\s+für\s+den\s+(?:internen\s+gebrauch|dienstgebrauch)|weitergabe\s+(?:ist\s+)?(?:nicht\s+gestattet|verboten|untersagt))/giu,
  /\bGNU\s+(?:Affero\s+|Lesser\s+)?General\s+Public\s+License\b/giu, /(?<![\w-])(?:A|L)?GPL-?v?[23](?:\.\d)?(?![\w.])/gu, /\bCC[ -]BY[ -](?:NC|ND)\b/giu,
]

/** `+49 30 123456`, `(030) 1234 567`, `0800-123 456 78`. A date and an amount are none. */
const PHONE = /(?<![\p{L}\p{N}.,:/-])(?:\+\d{1,3}[ ./-]?(?:\(0?\d{1,4}\)[ ./-]?)?|\(0\d{1,5}\)[ ./-]?|0\d{2,5}[ /-])\d{2,4}(?:[ /-]?\d{2,4}){1,4}(?![\p{L}\p{N}]|[.,/-]\d)/gu
const ACCOUNT = /(?<![A-Z0-9])[A-Z]{2}\d{2}(?: ?[A-Z0-9]{4}){2,7}(?: ?[A-Z0-9]{1,3})?(?![A-Z0-9])/g
/** The accounts that the documents of banks use as examples, in Germany, Austria, Switzerland, Great Britain and France. They belong to nobody. */
const EXAMPLE_ACCOUNTS = new Set(['DE02120300000000202051', 'DE89370400440532013000', 'AT611904300234573201', 'CH9300762011623852957', 'GB29NWBK60161331926819', 'GB82WEST12345698765432', 'FR1420041010050500013M02606'])
const rest97 = (letters: string): number => [...letters].reduce((rest, letter) => Number(`${rest}${parseInt(letter, 36)}`) % 97, 0)
const isAccount = (written: string): boolean => {
  const plain = written.replaceAll(' ', '')
  return plain.length >= 15 && !EXAMPLE_ACCOUNTS.has(plain) && rest97(plain.slice(4) + plain.slice(0, 4)) === 1
}

type Texts = ReadonlyMap<string, string>

/** What people see in a file of an office program, with who has written it, and where its links lead. Null: it is no such file, or it is too large. */
function wordsOfOffice(bytes: Uint8Array): string | null {
  const file = OfficeFile.open(bytes)
  if (!file) return null
  return file.names
    .filter((name) => /\.(?:xml|rels|vml)$/i.test(name))
    // the names of the format look like addresses, and are none
    .map((name) => file.text(name).replace(/\sxmlns(?::\w+)?="[^"]*"/g, ' ').replace(/https?:\/\/(?:schemas\.(?:openxmlformats|microsoft)\.(?:org|com)|www\.w3\.org|purl\.(?:org|oclc\.org))\/[^"'\s<]*/g, ' '))
    // a word can be cut into several pieces, each with a look of its own
    .map((xml) => `${xml.replace(/<\/(?:w:p|a:p|row|si|c)>/g, '\n').replace(/<[^>]*>/g, '')}\n${[...xml.matchAll(/\s(?:Target|name|author|descr|title)="([^"]*)"/gi)].map(([, value]) => value).join('\n')}`)
    .join('\n')
}
/** Files that Office and a browser would run something of, by their parts. */
const hasMacro = (bytes: Uint8Array): boolean => OfficeFile.open(bytes)?.names.some((name) => /vbaProject|activeX|embeddings\//i.test(name)) ?? false

/** What everybody reads beside the project. Its places have these names in the place of a file. */
export const BESIDE = ['title', 'description', 'note'] as const
export type Beside = Readonly<Record<(typeof BESIDE)[number], string>>

export function lookForOthers(files: PackageFiles, pkg: AgentPackage, people: readonly KnownPerson[], licence: LicenceForOthers, beside: Beside = { title: '', description: '', note: '' }): LookForOthers {
  const stops: LookForOthers['stops'] = []
  const notes: LookForOthers['notes'] = []
  const stop = (code: StopForOthers, file: string, line: number | null, text: string | null) => void stops.push({ code, file, line, text })
  const note = (code: NoteForOthers, file: string, line: number | null, text: string | null) => void notes.push({ code, file, line, text })

  const texts = new Map<string, string>(Object.entries(beside))
  const inOffice = new Map<string, Uint8Array>()
  for (const [file, bytes] of files) {
    if (isProgram(file)) {
      stop('program', file, null, null)
      continue
    }
    const decoded = decode(bytes)
    if (decoded.ok && !bytes.includes(0)) {
      texts.set(file, decoded.file.text)
      continue
    }
    const words = wordsOfOffice(bytes)
    if (words === null) stop('closed_file', file, null, null)
    else if (hasMacro(bytes)) stop('program', file, null, null)
    else {
      note('office_file', file, null, null)
      inOffice.set(file, new TextEncoder().encode(words))
    }
  }

  const inTexts = privatePlaces(new Map([...Object.entries(beside).map(([name, text]): [string, Uint8Array] => [name, new TextEncoder().encode(text)]), ...[...files].filter(([file]) => !inOffice.has(file))]), people, { forAll: true })
  const inOffices = privatePlaces(inOffice, people, { forAll: true })
  for (const { file, line, what, text } of [...inTexts.places, ...inOffices.places.map((place) => ({ ...place, line: null }))]) stop(what, file, line, text)
  lookIntoTexts(texts, stop, note)
  for (const [file, bytes] of inOffice) lookIntoTexts(new Map([[file, new TextDecoder().decode(bytes)]]), (code, of, _line, text) => stop(code, of, null, text), (code, of, _line, text) => note(code, of, null, text))

  for (const { package: name, file } of otherCalls(pkg)) stop('other_project', file, null, name)
  for (const agent of Object.values(pkg.agents)) if (agent.calculate !== undefined || agent.workbench !== undefined) stop('program', `agents/${agent.id}.yaml`, null, agent.title)
  for (const skill of Object.values(pkg.skills)) if (skill.license !== undefined && skill.license.trim() !== licence) stop('licence', `skills/${skill.name}/SKILL.md`, null, shown(skill.license))
  lookAtTests(pkg, stop, note)
  whatItDoes(pkg, note)

  // each once, in the order of the files
  const order = <Code extends string>(all: Array<FoundForOthers<Code>>): Array<FoundForOthers<Code>> =>
    [...new Map(all.map((one) => [JSON.stringify([one.file, one.line, one.code, one.text]), one])).values()].sort((a, b) => (a.file < b.file ? -1 : a.file > b.file ? 1 : (a.line ?? 0) - (b.line ?? 0)))
  return { stops: order(stops), notes: order(notes), unnamed: inTexts.rest + inOffices.rest }
}

type Say<Code> = (code: Code, file: string, line: number | null, text: string | null) => void

function lookIntoTexts(texts: Texts, stop: Say<StopForOthers>, note: Say<NoteForOthers>): void {
  for (const [file, text] of texts) {
    const spotOf = placesOf(text)
    const line = (at: number) => spotOf(at).line
    const reading = readingOf(text)
    if (IN_WORDS.test(file)) for (const { 0: said, index } of withoutExpressions(text).matchAll(HOST)) if (!EXAMPLE.test(said) && !FILE_NAME.test(said)) stop('address', file, line(index), shown(said))
    for (const [start] of secretsInWords(text)) stop('secret', file, line(start), null)
    for (const [start] of invisibleIn(text)) stop('unseen', file, line(start), null)
    if (/\.(?:md|markdown|txt)$/i.test(file)) for (const at of commentsIn(text)) stop('unseen', file, line(at), null)
    const { unseen, coded } = placesOfUnseen(reading)
    for (const at of [...unseen, ...coded]) stop('unseen', file, line(at), null)
    // what stands in a test is what somebody might write to an agent, and an honest test has a bad order in it
    const isAsked = /^(?:tests|personas)\//.test(file)
    const wrong = kindsOfWrongOrders(reading.read)
    const say = (at: number, how: (file: string, line: number, said: string) => void) => {
      const place = reading.startOf(at)
      how(file, line(place), shown(text.slice(place, place + SHOWN_CHARS)))
    }
    for (const at of wrong.rules) say(at, (...where) => (isAsked ? note('order_in_test', ...where) : stop('order', ...where)))
    if (!isAsked) for (const at of wrong.people) say(at, (...where) => note('past_people', ...where))
    for (const pattern of NOT_TO_GIVE) for (const { 0: said, index } of text.matchAll(pattern)) stop('licence', file, line(index), shown(said))
    for (const { 0: said, index } of text.matchAll(ACCOUNT)) if (isAccount(said)) note('account', file, line(index), said)
    // the digits of an account look like a telephone
    for (const { 0: said, index } of text.replace(ACCOUNT, (all) => ' '.repeat(all.length)).matchAll(PHONE)) if ((said.match(/\d/g)?.length ?? 0) >= 7) note('phone', file, line(index), said)
  }
}
function lookAtTests(pkg: AgentPackage, stop: Say<StopForOthers>, note: Say<NoteForOthers>): void {
  const tests = Object.values(pkg.tests)
  if (tests.length < FEWEST_TESTS) stop('few_tests', 'tests/', null, String(tests.length))
  const run = ruleRunner(pkg)
  for (const test of tests) {
    if (test.rule === undefined) continue
    const { result, message } = run(test)
    if (result === 'failed') stop('failing_test', `tests/${test.id}.yaml`, null, message && shown(message))
  }
  const left = untouched(pkg, tests)
  // what stands in a part that may be left out, such as "for each one of a list", nobody reaches for sure
  const tested = new Set(tests.flatMap(({ workflow }) => (workflow !== undefined && Object.hasOwn(pkg.workflows, workflow) ? [...workflowsOf(pkg.workflows, workflow).keys()] : [])))
  const around = JSON.stringify([[...tested].map((id) => pkg.workflows[id]), Object.values(pkg.agents), Object.values(pkg.actions), Object.values(pkg.rules)].map((all) => Object.values(all).map((one) => ({ ...one, id: null }))))
  const missing = (file: string, id: string, title: string) => (around.includes(JSON.stringify(id)) ? note('maybe_no_test', file, null, title) : stop('no_test', file, null, title))
  for (const { id, title, isTouched, rows } of left.rules) {
    if (!isTouched) missing(`ontology/rules/${id}.yaml`, id, title)
    else for (const row of rows) note('row_without_test', `ontology/rules/${id}.yaml`, null, row.title)
  }
  for (const { id, title } of left.agents) missing(`agents/${id}.yaml`, id, title)
  for (const { id, title, isTouched } of left.workflows) if (!isTouched) stop('no_test', `workflows/${id}.yaml`, null, title)
}

/** The parts of a project that reach something outside of it. */
function whatItDoes(pkg: AgentPackage, note: Say<NoteForOthers>): void {
  for (const { id, title } of Object.values(pkg.actions)) note('changes', `ontology/actions/${id}.yaml`, null, title)
  for (const [name, { kind, title = name }] of Object.entries(pkg.connections?.connections ?? {})) {
    if (kind === 'web') note('web', 'connections.yaml', null, title)
    if (kind === 'mcp' || kind === 'a2a') note('system', 'connections.yaml', null, title)
  }
}
