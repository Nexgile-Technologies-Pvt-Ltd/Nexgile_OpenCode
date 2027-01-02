/**
 * The addresses that an agent has read (#2215). A model writes an address from what it remembers of it: one letter is missing, or a colleague gets the
 * domain of a customer, and a mail with an invoice goes to somebody who does not know whom it is from. A program sees that the address stands nowhere.
 */
import { editDistance } from '../expr/problem.ts'
import { addressIn } from './places.ts'

/** Roughly an address in the middle of a text. What stands in front of the @ has 64 signs at most (RFC 5321), so a long word without an end is over in a moment. */
const IN_TEXT = /(?<![\p{L}\p{N}])[\p{L}\p{N}][\p{L}\p{N}._+'-]{0,63}@[\p{L}\p{N}](?:[\p{L}\p{N}-]*[\p{L}\p{N}])?(?:\.[\p{L}\p{N}](?:[\p{L}\p{N}-]*[\p{L}\p{N}])?)+/gu
/** What stands right before an address where one begins. An underline is a sign of Markdown there, when it stands by itself. */
const BEFORE = /(?:^|[^\p{L}\p{N}._%+-]|(?:^|[^\p{L}\p{N}._%+-])_{1,3}|\.{2,}|-{2,})$/u
const BEHIND = /^(?!-*[\p{L}\p{N}]|\.[\p{L}\p{N}])/u

/** A tool tells its answer as JSON, and the line that ends before an address would belong to it: `\nmara@acme.test`. An address of a link is written with `%40`. */
const opened = (text: string): string =>
  text.toLowerCase().normalize('NFC').replace(/\\[nrtbf]/gu, ' ').replace(/\\u([0-9a-f]{4})/gu, (_, code: string) => String.fromCharCode(Number.parseInt(code, 16))).replace(/%40/gu, '@').replace(/%2b/gu, '+')

/** Against those who collect addresses, people write `mara (at) acme (dot) test` and `mara [at] acme.test`. */
const unhidden = (text: string): string =>
  text
    .replace(/\s*(?:\(\s*(?:at|ät|@)\s*\)|\[\s*(?:at|ät|@)\s*\]|\{\s*(?:at|ät|@)\s*\}|<\s*(?:at|ät)\s*>)\s*/gu, '@')
    .replace(/\s*(?:\(\s*(?:dot|punkt|point|punto|\.)\s*\)|\[\s*(?:dot|punkt|point|punto|\.)\s*\]|\{\s*(?:dot|punkt|point|punto|\.)\s*\})\s*/gu, '.')
    .replace(/(?<=[\p{L}\p{N}])\s+@\s+(?=[\p{L}\p{N}])/gu, '@')

/** As somebody says it at the telephone: "mara dot hill at acme dot test", and with single letters "h i l l". */
const spoken = (text: string): string =>
  text
    .replace(/(?<![\p{L}\p{N}])[\p{L}\p{N}](?:[ -][\p{L}\p{N}](?![\p{L}\p{N}])){2,}/gu, (letters) => letters.replace(/[ -]/gu, ''))
    .replace(/\s+(?:dot|punkt|point|punto|ponto|punt)\s+/gu, '.')
    .replace(/\s+(?:underscore|unterstrich|tiret bas|guion bajo|sottolineato)\s+/gu, '_')
    .replace(/\s+(?:dash|hyphen|minus|bindestrich|tiret|guion|trattino|hífen)\s+/gu, '-')
    .replace(/\s+(?:at|ät|arroba|arobase|chiocciola|apenstaartje)\s+/gu, '@')

/** In the instructions: how the addresses of a domain are made, such as `first.last@acme.test` or "our addresses end in @acme.test". */
const AS_A_RULE = /(?:^|[^\p{L}\p{N}._%+-]|[>}\]]|(?:^|[^\p{L}])(?:[\p{L}]{0,10}[._-]?)?(?:first|last|given|family|sur|vor|nach|user|full)?[._ -]?(?:name|vorname|nachname|initial|first|last))$/u

/** Every address of a text, in small letters, each once. */
export const addressesInText = (text: string): string[] => [...new Set([opened(text)].flatMap((one) => [one, unhidden(one)]).flatMap(inText))]
const inText = (text: string): string[] => [...text.matchAll(IN_TEXT)].map(([one]) => addressIn(one.replace(/'+$/u, ''))).filter((one) => one !== null)

const MOST_NEAR = 3

export class ReadAddresses {
  private readonly texts: readonly string[]
  private readonly rules: string
  private all: ReadonlySet<string> | null = null
  private said: string | null = null

  /** `instructions`: what the company has written for the agent. `texts`: all else that it was told. */
  constructor(instructions: string, texts: readonly string[]) {
    this.rules = opened(instructions)
    this.texts = [this.rules, ...texts.filter((text) => text.length > 0).map(opened)]
  }

  /** Whether one of the texts says this address. In small letters, as `addressesAt` gives it. */
  has(address: string): boolean {
    if (this.texts.some((text) => stands(address, text)) || this.found().has(address)) return true
    this.said ??= spoken(this.texts.filter((text) => /\s(?:at|ät|arroba|arobase|chiocciola|apenstaartje)\s/u.test(text)).join('\n'))
    return stands(address, this.said)
  }

  /** Whether the instructions say how addresses of this domain are made. Whoever follows them has made none up. */
  isMadeByRule(address: string): boolean {
    const domain = address.slice(address.lastIndexOf('@'))
    return placesOf(domain, this.rules).some((at) => BEHIND.test(this.rules.slice(at + domain.length, at + domain.length + 3)) && AS_A_RULE.test(this.rules.slice(Math.max(0, at - 40), at)))
  }

  /** Those that were read and look like it, the nearest first: one or two signs are different, the domain is another one, or it is the same name at the same company. */
  near(address: string): string[] {
    const [name, domain] = [address.slice(0, address.lastIndexOf('@')), address.slice(address.lastIndexOf('@') + 1)]
    const parts = partsOf(name)
    const rated = [...this.found()].flatMap((other) => {
      const few = Math.min(3, Math.max(1, Math.floor(address.length / 8)))
      const distance = editDistance(address, other, few + 1)
      if (distance <= few) return [{ other, rank: distance }]
      const [itsName, itsDomain] = [other.slice(0, other.lastIndexOf('@')), other.slice(other.lastIndexOf('@') + 1)]
      if (itsName === name && name.length > 2) return [{ other, rank: 10 }]
      if (itsDomain === domain && partsOf(itsName).some((part) => part.length > 2 && parts.some((ours) => ours === part || ours.slice(1) === part || part.slice(1) === ours))) return [{ other, rank: 20 }]
      return []
    })
    return rated.sort((a, b) => a.rank - b.rank || (a.other < b.other ? -1 : 1)).slice(0, MOST_NEAR).map(({ other }) => other)
  }

  private found(): ReadonlySet<string> {
    this.all ??= new Set(this.texts.flatMap((text) => (/@|\bat\b|ät/u.test(text) ? [text, unhidden(text)] : [])).flatMap(inText))
    return this.all
  }
}

const partsOf = (name: string): string[] => name.split(/[._+-]/u).filter((part) => part !== '')

function placesOf(wanted: string, text: string): number[] {
  const places: number[] = []
  for (let at = text.indexOf(wanted); at !== -1; at = text.indexOf(wanted, at + 1)) places.push(at)
  return places
}

const stands = (address: string, text: string): boolean =>
  placesOf(address, text).some((at) => BEFORE.test(text.slice(Math.max(0, at - 5), at)) && BEHIND.test(text.slice(at + address.length, at + address.length + 3)))
