/**
 * What must not stand in a project that a whole company gets: a key or a password, where a business system is, and who somebody is. A person
 * finds each of them with its file and its line, and takes it out. Nothing is guessed: a first name alone is no person, and an address in
 * a document is what the document says, unless it leads into the network of the company.
 */
import { bytesOfDraft, decode, placesOf, type PackageFiles, valueOfFile } from '../files/index.ts'
import { secretPlaces } from '../secrets/index.ts'

export type PrivateWhat = 'secret' | 'address' | 'person'
export interface PrivatePlace {
  file: string
  /** From 1. */
  line: number
  what: PrivateWhat
  /** What stands there. Null for a secret, which nobody repeats. */
  text: string | null
}
export interface KnownPerson {
  name: string | null
  email: string | null
}

/** The most places that one answer names. */
export const MOST_PRIVATE_PLACES = 100
const SHOWN_CHARS = 120

const URL = /\b(?:https?|wss?|ftps?|sftp|jdbc:[a-z]+|postgres(?:ql)?|mysql|mssql|sqlserver|oracle|mongodb(?:\+srv)?|redis|amqps?|ldaps?|smb):\/\/(?:[^\s/@'"<>]*@)?(\[[0-9a-f:.]+\]|[^\s/:?#'"<>()\]},;`]+)(?::\d+)?[^\s'"<>)\]},;`]*/gi
/** An IPv4 address, alone or with a port. A version such as 1.2.3 has three numbers, and one in a name such as `v10.0.0.1` is none. */
const IP = /(?<![\w.-])(?:\d{1,3}\.){3}\d{1,3}(?::\d{1,5})?(?![\w.-])/g
/** A name that only the network of a company knows. */
const INSIDE = /(?<![\w@.-])(?:[a-z0-9-]+\.)+(?:internal|intranet|local|localdomain|lan|corp|home\.arpa)(?::\d{1,5})?(?![\w-])/gi
/** Reserved for examples (RFC 2606, RFC 6761): they lead nowhere. */
const EXAMPLE_HOST = /(?:^|\.)(?:example(?:\.(?:com|org|net|edu))?|test|invalid)$/i
const EMAIL = /(?<![\w.+-])[\w.+-]{1,64}@((?:[a-z0-9-]{1,63}\.)+[a-z]{2,24})(?![\w-])/gi
const PERSON_ID = /\bperson:[A-Za-z0-9][A-Za-z0-9._%+@-]{0,253}/g

const isIp = (host: string): boolean => /^\[/.test(host) || (/^(?:\d{1,3}\.){3}\d{1,3}$/.test(host) && host.split('.').every((part) => Number(part) <= 255))
const isInside = (host: string): boolean => isIp(host) || !host.includes('.') || new RegExp(`^${INSIDE.source}$`, 'i').test(host)

/** As a whole word, whatever stands around it in any language, and with any space between the parts of the name. */
function wordPattern(words: string): RegExp {
  const parts = words.normalize('NFC').trim().split(/\s+/).map((part) => part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
  return new RegExp(`(?<![\\p{L}\\p{N}])${parts.join('\\s+')}(?![\\p{L}\\p{N}])`, 'giu')
}

interface Found {
  at: number
  end: number
  what: PrivateWhat
}

/** In the order of the text, and one of those that lie over each other: what stands in a key is no address of its own. */
function apart(all: Found[]): Found[] {
  const rank = { secret: 0, address: 1, person: 2 }
  const kept: Found[] = []
  for (const one of all.sort((a, b) => a.at - b.at || rank[a.what] - rank[b.what])) {
    const last = kept.at(-1)
    if (!last || one.at >= last.end) kept.push(one)
    else if (rank[one.what] < rank[last.what]) kept[kept.length - 1] = one
  }
  return kept
}

/** `people`: everybody in the company, as Studio knows them. */
export function privatePlaces(files: PackageFiles, people: readonly KnownPerson[]): { places: PrivatePlace[]; rest: number } {
  // a name of one word is also a word: "May", "Grant", "Admin"
  const names = [...new Set(people.flatMap(({ name }) => (name && /\S\s+\S/.test(name.trim()) ? [name.trim()] : [])))].map(wordPattern)
  const mails = new Set(people.flatMap(({ email }) => (email ? [email.toLowerCase()] : [])))
  const places: PrivatePlace[] = []
  let rest = 0
  for (const [file, bytes] of [...files].sort(([a], [b]) => (a < b ? -1 : 1))) {
    const decoded = decode(bytes)
    if (!decoded.ok) continue
    const { text } = decoded.file
    const all: Found[] = []
    const add = (what: PrivateWhat, at: number, length: number) => all.push({ at, end: at + length, what })
    for (const [at, end] of secretPlaces(text)) add('secret', at, end - at)
    for (const match of text.matchAll(URL)) {
      const host = match[1]!.replace(/\.$/, '')
      if (EXAMPLE_HOST.test(host) || host.includes('$') || host.includes('{')) continue
      if (!file.startsWith('documents/') || isInside(host)) add('address', match.index, match[0].length)
    }
    for (const match of text.matchAll(IP)) if (isIp(match[0].split(':')[0]!)) add('address', match.index, match[0].length)
    for (const match of text.matchAll(INSIDE)) add('address', match.index, match[0].length)
    // the people of tests are made up: person:mia@acme.test
    for (const match of text.matchAll(PERSON_ID)) if (!EXAMPLE_HOST.test(match[0].split('@')[1] ?? '')) add('person', match.index, match[0].length)
    for (const match of text.matchAll(EMAIL)) if (mails.has(match[0].toLowerCase()) || !EXAMPLE_HOST.test(match[1]!)) add('person', match.index, match[0].length)
    for (const name of names) for (const match of text.matchAll(name)) add('person', match.index, match[0].length)
    if (all.length === 0) continue
    const spotOf = placesOf(text)
    for (const { at, end, what } of apart(all)) {
      if (places.length >= MOST_PRIVATE_PLACES) rest++
      else places.push({ file, line: spotOf(at).line, what, text: what === 'secret' ? null : text.slice(at, end).replace(/\s+/g, ' ').slice(0, SHOWN_CHARS) })
    }
  }
  return { places, rest }
}

/**
 * The same files without who has approved the entries of the business map, and when. An approval counts only in the project in which it was
 * given, so nothing is lost, and the names of these people stay where they are. A file that cannot be read stays as it is.
 */
export function withoutApprovals(files: PackageFiles): Map<string, Uint8Array> {
  const now = new Map(files)
  for (const [path, bytes] of files) {
    const value = path.startsWith('ontology/') ? valueOfFile(path, bytes) : undefined
    if (typeof value === 'object' && value !== null && 'approved' in value) now.set(path, bytesOfDraft(path, { ...value, approved: undefined }, bytes))
  }
  return now
}
