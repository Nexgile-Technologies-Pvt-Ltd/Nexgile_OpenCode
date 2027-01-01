/**
 * Which records are worth a comparison. 200,000 and 200,000 would be 40,000,000,000 pairs, so only those are compared that share something: a phone, a house, a rare word, two words
 * of the name. What many records share is no reason by itself: with it, half of a town would be compared with the other half.
 */
import { type Counts, houseOf, lineOfPhone } from './counts.ts'
import type { CleanRecord } from './record.ts'

const NOT_A_SOUND = /[aeiouyhw]/g
/** "Nordwerk" and "Nordwrek" have the same one: the first letter, and the other letters that are no vowel, sorted. */
const shapeOf = (word: string): string => word[0]! + [...new Set(word.slice(1).replace(NOT_A_SOUND, ''))].sort().join('')

/** The reasons to compare a record, each with how many on the other side may share it. */
export function reasonsOf(record: CleanRecord, { words, named }: Counts, tell: (reason: string, most: number) => void): void {
  const { name, street, code, town, phones, mails, born, number } = record
  if (number !== null) tell(`n${number}`, 100)
  for (const phone of phones) {
    tell(`p${phone}`, 60)
    const line = lineOfPhone(phone)
    if (line !== null) tell(`l${line}`, 20)
  }
  for (const mail of mails) {
    tell(`m${mail.whole}`, 60)
    if (mail.company !== null) tell(`c${mail.company}`, 60)
    else if (mail.person.length >= 6) tell(`u${mail.person}`, 20)
  }
  const house = houseOf(record)
  if (house !== null) tell(`h${house}`, 60)
  const place = code ?? town
  if (street !== null && street.house !== null && code !== null) tell(`o${code}|${street.house}|${street.street.slice(0, 2)}`, 40)
  if (name === null) return
  if (name.joined.length <= 40) tell(`j${name.joined}`, 200)
  const rare = name.words.map(({ written }) => ({ written, count: words.of(written) })).filter(({ written }) => written.length > 1).sort((a, b) => a.count - b.count).slice(0, 4)
  for (const [at, { written, count }] of rare.entries()) {
    if (at < 2) {
      tell(`w${written}`, 60)
      if (written.length >= 5) tell(`s${shapeOf(written)}`, count <= 4 ? 40 : 10)
      if (place !== null) tell(`g${shapeOf(written)}|${place}`, 60)
    }
    if (place !== null) tell(`x${written}|${place}`, 150)
    if (born !== null) tell(`b${written.slice(0, 3)}|${born}`, 60)
    for (const other of rare.slice(at + 1)) tell(`t${[written, other.written].sort().join('|')}`, named > 50_000 ? 100 : 300)
  }
  if (place !== null && name.joined.length >= 5) tell(`f${name.joined.slice(0, 5)}|${place}`, 60)
}

/** The records of the right side by the reasons for which they are compared. */
export class Blocks {
  private readonly places: Int32Array
  private readonly next: Int32Array
  private readonly hashes: Uint32Array
  private readonly owners: Int32Array
  private readonly mask: number
  private seen: Int32Array
  private round = 0

  constructor(private readonly right: readonly CleanRecord[], private readonly counts: Counts) {
    const [hashes, owners]: [number[], number[]] = [[], []]
    for (const [owner, record] of right.entries()) reasonsOf(record, counts, (reason) => { hashes.push(Bun.hash.xxHash32(reason)); owners.push(owner) })
    this.hashes = Uint32Array.from(hashes)
    this.owners = Int32Array.from(owners)
    const size = 2 ** Math.ceil(Math.log2(Math.max(16, hashes.length * 2)))
    this.mask = size - 1
    this.places = new Int32Array(size).fill(-1)
    this.next = new Int32Array(hashes.length)
    for (let at = 0; at < hashes.length; at++) {
      const place = (this.hashes[at]! & this.mask) >>> 0
      this.next[at] = this.places[place]!
      this.places[place] = at
    }
    this.seen = new Int32Array(right.length)
  }

  /** Each record of the right side that shares a reason with this one, once. */
  candidates(record: CleanRecord, tell: (right: number) => void): void {
    this.round++
    const { hashes, owners, next, seen, round } = this
    reasonsOf(record, this.counts, (reason, most) => {
      const hash = Bun.hash.xxHash32(reason)
      const first = this.places[(hash & this.mask) >>> 0]!
      let count = 0
      for (let at = first; at >= 0; at = next[at]!) if (hashes[at] === hash && ++count > most) return
      for (let at = first; at >= 0; at = next[at]!) {
        if (hashes[at] !== hash) continue
        const owner = owners[at]!
        if (seen[owner] === round) continue
        seen[owner] = round
        tell(owner)
      }
    })
  }
}
