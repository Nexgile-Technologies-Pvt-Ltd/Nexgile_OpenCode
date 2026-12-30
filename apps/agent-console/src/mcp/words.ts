/** What the pages about MCP servers share: what a person has given so far, what goes to the Runtime, and in which words its answer stands on the page (docs/agents/mcp.md). */
import type { Answer, ApiError, CallInput } from '../api/client.ts'
import type { TextKey, Texts } from '../i18n/index.ts'
import { sizeOf } from '../ui/size.ts'

export type Servers = Answer<'mcp_servers.list'>
export type Connection = Servers['connections'][number]
export type WellKnown = Servers['servers'][number]
export type Looked = Answer<'mcp_servers.look'>
export type Offer = NonNullable<Looked['offer']>
export type Service = NonNullable<Looked['service']>
export type Way = Looked['way']
export type SignIn = NonNullable<CallInput<'mcp_servers.look'>['body']['signIn']>
export type Allow = CallInput<'mcp_servers.save'>['body']['allow']
export type Kind = keyof Allow

export const WAYS = ['none', 'key', 'header', 'program', 'person'] as const satisfies readonly Way[]
export const NOTHING: Allow = { tools: [], texts: [], prompts: [] }

/** How the server is signed in to, as somebody fills it in. */
export interface Given {
  way: Way
  key: string
  /** The name of the header, and what stands in it. */
  header: string
  value: string
  /** Somebody has made a client at the service, although this program could make itself known. */
  isOwnClient: boolean
  clientId: string
  clientSecret: string
  /** The secret of the area that stands for what somebody would type. Null: it gets its own. */
  named: string | null
}
export const given = (way: Way): Given => ({ way, key: '', header: '', value: '', isOwnClient: false, clientId: '', clientSecret: '', named: null })

export const isOAuth = (way: Way): way is 'program' | 'person' => way === 'program' || way === 'person'
/** Somebody types the client that they have made at the service. */
export const usesOwnClient = ({ way, isOwnClient }: Given, service: Service | null): boolean => isOAuth(way) && (isOwnClient || service?.[way] === 'by_hand')

/** It signs in with something that somebody types here, or with a secret of the area. */
export const usesSecret = (all: Given, service: Service | null): boolean => all.way === 'key' || all.way === 'header' || usesOwnClient(all, service)

export function signInOf(given: Given, service: Service | null): SignIn {
  const { way } = given
  // what somebody has typed before they have chosen one of the area stays here
  const all = given.named === null ? given : { ...given, key: '', value: '', clientSecret: '' }
  if (way === 'none') return { way }
  if (way === 'key') return { way, secret: all.key || null }
  if (way === 'header') return { way, header: all.header.trim(), secret: all.value || null }
  return { way, issuer: service?.issuer ?? null, client: usesOwnClient(all, service) ? { id: all.clientId.trim(), secret: all.clientSecret || null } : null }
}

/** What is still missing before the server can be asked in this way, by the names that the Runtime uses. */
export function missingIn(all: Given, service: Service | null): string[] {
  const signIn = signInOf(all, service)
  const lacks = (secret: string | null): boolean => secret === null && all.named === null
  if (signIn.way === 'none') return []
  if (signIn.way === 'key') return lacks(signIn.secret) ? ['signIn.secret'] : []
  if (signIn.way === 'header') return [...(signIn.header === '' ? ['signIn.header'] : []), ...(lacks(signIn.secret) ? ['signIn.secret'] : [])]
  if (signIn.client === null) return []
  return [...(signIn.client.id === '' ? ['signIn.client.id'] : []), ...(signIn.way === 'program' && lacks(signIn.client.secret) ? ['signIn.client.secret'] : [])]
}

/**
 * Whether the server can be asked in this way before the connection is saved. Not when each person signs in with their own account, and not when the program
 * makes itself known at the service only when it is saved, because the service keeps that. A secret of the area goes nowhere before the connection is saved.
 */
export const canLook = (all: Given, service: Service | null): boolean =>
  !(usesSecret(all, service) && all.named !== null) && (!isOAuth(all.way) || service === null || (all.way === 'program' && (service.program === 'document' || usesOwnClient(all, service))))

/** Two looks with the same one have asked the server in the same way. */
export const asked = (all: Given, service: Service | null): string => JSON.stringify({ ...signInOf(all, service), issuer: undefined })

/** `x-tenant, x-language`, however somebody puts them beside each other. */
export const headersIn = (text: string): string[] => [...new Set(text.toLowerCase().split(/[\s,;]+/).filter((one) => one !== ''))]

export const sameAddress = (one: string, other: string): boolean => one.trim().replace(/\/+$/, '') === other.trim().replace(/\/+$/, '')

/** A name for a connection: that of the list, or what of the address says whose it is. */
export function nameFor(address: string, known: WellKnown | undefined, taken: readonly string[]): string {
  const host = URL.canParse(address) ? new URL(address).hostname : ''
  const parts = host.split('.').filter((part) => !['www', 'mcp', 'api'].includes(part))
  const base = (known?.id ?? (parts.length > 1 ? parts.slice(0, -1) : parts).toReversed().join('-')).replace(/[^a-z0-9-]/g, '-').replace(/^[^a-z]+/, '').slice(0, 50) || 'server'
  for (let number = 1; ; number++) {
    const name = number === 1 ? base : `${base}-${number}`
    if (!taken.includes(name)) return name
  }
}

/** The name of a connection, as the Runtime takes it. */
export const NAME = /^[a-z][a-z0-9-]{0,62}$/

const PROBLEMS: Readonly<Record<string, TextKey>> = {
  bad_answer: 'mcp.problem.badAnswer',
  no_person_access: 'mcp.problem.noAccount',
  no_secret: 'mcp.problem.noSecret',
  no_server: 'mcp.problem.noServer',
  not_reachable: 'mcp.problem.notReachable',
  not_trusted: 'mcp.problem.notTrusted',
  server_error: 'mcp.problem.away',
  system_away: 'mcp.problem.away',
  timeout: 'mcp.problem.away',
  wants_model: 'mcp.problem.wantsModel',
}
/** Null: only the Runtime has words for it, and it speaks English. */
export function problemWords({ t }: Pick<Texts, 't'>, code: string, way: Way): string | null {
  if (code === 'sign_in_needed') return t(way === 'none' ? 'mcp.problem.wantsSignIn' : isOAuth(way) ? 'mcp.problem.notTaken' : 'mcp.problem.wrongKey')
  return Object.hasOwn(PROBLEMS, code) ? t(PROBLEMS[code]!) : null
}
/** About who signs in, and not about the server itself. */
export const isAboutSignIn = (code: string): boolean => ['sign_in_needed', 'sign_in_not_possible', 'no_person_access', 'no_secret', 'bad_secret', 'not_allowed'].includes(code)

/** `Text, 41 kB`. */
export function kindOfText({ t, language }: Texts, { fields, size }: Offer['texts'][number]): string {
  if (fields.length > 0) return t('mcp.kind.template')
  return size === null ? t('mcp.kind.text') : t('mcp.kind.textOf', { size: sizeOf(language, size) })
}

/** What the Runtime says about the fields, by their names. The first one of each counts. */
export const wrongFields = (error: Pick<ApiError, 'fields'>): Record<string, string> => Object.fromEntries(error.fields.toReversed().map(({ field, message }) => [field, message]))

/** Names that somebody has chosen before and that the server does not have any more. */
export const goneOf = (chosen: readonly string[], offered: readonly string[]): string[] => {
  const there = new Set(offered)
  return chosen.filter((one) => !there.has(one))
}

export const turned = (names: readonly string[], which: readonly string[], isOn: boolean): string[] => (isOn ? [...new Set([...names, ...which])] : names.filter((one) => !which.includes(one)))
