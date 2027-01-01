/**
 * The addresses that a hosted Runtime reaches (RDY-6). The gateway in front of its machine lets nothing else through, whoever asks for it (`apps/cloud-runner/src/egress-gateway.ts`): what a customer allows
 * here, and what the Runtime needs by itself. It refuses every address inside of the place too, so a name that leads there opens nothing.
 */
import { createHash } from 'node:crypto'
import { domainToASCII } from 'node:url'
import { isNamedHost, type StudioHosted } from '@nexgile/platform-client'
import type { HostedRegion } from './settings.ts'

/** Two words at the end that belong to nobody: `*.co.uk` would be half a country. */
const NOBODYS = /^(?:ac|co|com|edu|gov|net|org)\.[a-z]{2}$/
const LABEL = /^(?!-)[a-z0-9_-]{1,63}(?<!-)$/

/** As the gateway compares it: small letters, and a name of another alphabet as the net knows it. Or what is wrong with it, for a person. */
export function readAddress(text: string): { address: string } | { problem: string } {
  const [, star = '', name = '', port] = /^(\*\.)?([^:\s/?#@\\[\]*]+)(?::(\d{1,5}))?$/.exec(text.trim().toLowerCase().replace(/^https?:\/\/([^/]+)\/?$/, '$1')) ?? []
  const host = domainToASCII(name.replace(/\.$/, ''))
  const labels = host.split('.')
  if (host === '' || host.length > 253 || !labels.every((one) => LABEL.test(one))) return { problem: 'is a name such as crm.example.com, *.example.com or db.example.com:5432' }
  if (/^(?:\d+|0x[0-9a-f]*)$/.test(labels.at(-1)!)) return { problem: 'is a number. Name the system by its name, so that its certificate can say who answers' }
  if (labels.length < 2) return { problem: 'is a name inside of a network. Give the whole name, such as crm.example.com' }
  if (star !== '' && (labels.length < 2 || NOBODYS.test(host))) return { problem: 'stands for too much. Name the domain of the system, such as *.example.com' }
  if (port !== undefined && (Number(port) < 1 || Number(port) > 65_535)) return { problem: 'has a port outside of 1 to 65535' }
  return { address: `${star}${host}${port === undefined ? '' : `:${Number(port)}`}` }
}

/** Of an address with a scheme: `host`, with its port when it is another one than usual. */
export function entryOf(url: string): string | null {
  const read = URL.parse(url)
  return read && (read.protocol === 'https:' || read.protocol === 'http:') ? read.host.toLowerCase() : null
}

export interface OwnAddressesOf {
  studioAddress: string
  region: Pick<HostedRegion, 'buckets' | 'copies'>
  /** Of the customer's sign-in service: that of its address, and those that it names itself. */
  signIn: { issuer: string; hosts: readonly string[] | null } | null
}

/** What it reaches without a word of the customer, because it needs it. */
export function ownAddresses({ studioAddress, region, signIn }: OwnAddressesOf): StudioHosted['ownAddresses'] {
  const all: StudioHosted['ownAddresses'] = []
  const add = (address: string | null, why: StudioHosted['ownAddresses'][number]['why']) => {
    if (address !== null && !all.some((one) => one.address === address)) all.push({ address, why })
  }
  add(entryOf(studioAddress), 'studio')
  if (region.buckets) add(entryOf(region.buckets.address), 'files')
  if (region.copies && 'buckets' in region.copies) add(entryOf(region.copies.buckets.address), 'copies')
  // a service may say of itself that a part of it is at a number: with one in its list the gateway would not begin, and with it the whole Runtime
  if (signIn) for (const one of [entryOf(signIn.issuer), ...(signIn.hosts ?? [])]) if (one !== null && isNamedHost(one.replace(/:\d+$/, ''))) add(one, 'sign_in')
  return all.slice(0, 12)
}

/** The same list has the same text, whoever added what first. */
export const listOf = (own: StudioHosted['ownAddresses'], allowed: readonly string[]): string[] => [...new Set([...own.map(({ address }) => address), ...allowed])].sort()
export const digestOf = (text: string): string => createHash('sha256').update(text).digest('hex')
