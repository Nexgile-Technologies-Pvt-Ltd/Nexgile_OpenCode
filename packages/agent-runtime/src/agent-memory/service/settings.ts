/** What a setting says about the memory service of an area (`memoryServices.<kind>`): where it is, how the Runtime signs in, and where its key lies. Never the key. */
import { CALLS_TO_DO_WITHOUT, type CallToDoWithout } from '@nexgile/agent-spec/memory-service'
import { z } from 'zod'
import { isReference, namedPlace, type PlaceSource, secretAddress, type ServiceName } from '../../secrets/places.ts'
import type { SignInWay } from './identities.ts'
import type { MemoryServiceKind, ServiceField } from './kinds.ts'
import { type Join, JoinSchema, problemsOfJoin, withoutOf } from './mcp/join.ts'

const inService = (source: ServiceName, example: string) => z.string().refine((text) => isReference(source, text), `is no place in this key service. Write ${example}`)
/** `stored`: an administrator gives it on the page, and the Runtime keeps it encrypted. A variable or a file of the machine is not for a page to name. */
const KeyLies = z.union(
  [z.literal('stored'), z.strictObject({ vault: inService('vault', 'path#field') }), z.strictObject({ aws: inService('aws', 'the name of the secret') }), z.strictObject({ azure: inService('azure', 'the name of the secret') }), z.strictObject({ google: inService('google', 'the name of the secret') }), namedPlace],
  { error: 'is "stored" when it is given on the page, or { vault: path#field }, { aws: name }, { azure: name } or { google: name } for a key service, or { named: NAME } for a secret of the area' },
)
export type KeyLies = z.output<typeof KeyLies>

export interface MemoryServiceSettings {
  /** Left out: the public one of the kind, or the one of its region. */
  address?: string
  /** What the kind asks for beside it, such as the region (`MemoryServiceKind.fields`). */
  place?: Partial<Record<ServiceField['name'], string>>
  /** Left out: the first way of the kind. */
  signIn?: SignInWay
  /** Where the sign-in of Azure is, for a cloud of its own. */
  signInAddress?: string
  /** Left out: nobody gives one, because the Runtime signs in as what it is in the cloud. */
  key?: KeyLies
  /** The calls that a service of the company's own does not have. Whoever connects it has seen what the Runtime does instead. Left out: it has all of them. */
  without?: CallToDoWithout[]
  /** How the tools of an MCP server are joined with the calls of a memory service (`mcp/join.ts`). Only for that kind. */
  join?: Join
  /** Whoever sets it says yes to that, on whatever way. It stands in the record with their reason. */
  textsLeaveTheNetwork: true
  /** The conversations of the area are kept there too. Left out: they are not. Only for a kind that can do it (`MemoryServiceKind.talks`). */
  talks?: true
}

const TextsLeave = z.literal(true, { error: 'has to be true: what agents remember leaves this network, and an administrator says yes to that' })
const isAsked = ({ onlyWith }: ServiceField, way: SignInWay): boolean => onlyWith === undefined || onlyWith.includes(way)

export function memoryServiceSchema({ address, addressExample, needsAddress = false, fields, signIn, talks, mayLack, joins }: Pick<MemoryServiceKind, 'address' | 'addressExample' | 'needsAddress' | 'fields' | 'signIn' | 'talks' | 'mayLack' | 'joins'>): z.ZodType<MemoryServiceSettings> {
  const Address = secretAddress(addressExample, { keepsSlash: joins === true })
  if (address !== null) return z.strictObject({ address: Address.default(address), key: KeyLies.default('stored'), textsLeaveTheNetwork: TextsLeave })
  const [usual] = signIn
  const place = z.strictObject(Object.fromEntries(fields.map(({ name, form, message }) => [name, z.string().trim().regex(form, message).optional()])))
  return z
    .strictObject({
      address: needsAddress ? Address : Address.optional(),
      // whoever has nothing to say there leaves it out
      place: fields.every(({ optionalWith }) => optionalWith !== undefined) ? place.optional() : place,
      signIn: z.enum(signIn as readonly [SignInWay, ...SignInWay[]]).default(usual!),
      signInAddress: secretAddress('https://login.microsoftonline.com').optional(),
      key: KeyLies.optional(),
      textsLeaveTheNetwork: TextsLeave,
      ...(mayLack && { without: z.array(z.enum(CALLS_TO_DO_WITHOUT)).max(CALLS_TO_DO_WITHOUT.length).refine((all) => new Set(all).size === all.length, 'names a call twice').optional() }),
      ...(joins && { join: JoinSchema }),
      ...(talks && { talks: z.literal(true, { error: 'is true, or left out' }).optional() }),
    })
    .superRefine((value, ctx) => {
      const given = (value.place ?? {}) as Record<string, string | undefined>
      const wrong = (path: string[], message: string): void => void ctx.addIssue({ code: 'custom', path, message, input: undefined })
      for (const field of fields) {
        if (given[field.name] === undefined && isAsked(field, value.signIn) && !field.optionalWith?.includes(value.signIn)) wrong(['place', field.name], field.message.replace(/^use/, 'is missing: use'))
        if (given[field.name] !== undefined && !isAsked(field, value.signIn)) wrong(['place', field.name], 'is nothing that this way of signing in needs')
      }
      const { join } = value as { join?: Join }
      for (const { path, message } of join === undefined ? [] : problemsOfJoin(join)) wrong(['join', ...path], message)
      if (value.signIn !== 'key' && value.key !== undefined) wrong(['key'], 'is not needed: the Runtime signs in as what it is in the cloud')
      // what the machine signs in with goes to the cloud itself, and nowhere else
      if (value.signInAddress !== undefined && (value.signIn !== 'key' || !fields.some(({ name }) => name === 'tenant'))) wrong(['signInAddress'], 'is for the sign-in with a client of Azure and its secret alone')
    })
    .transform((value): MemoryServiceSettings => ({ ...value, ...(value.signIn === 'key' && { key: value.key ?? 'stored' }) }) as MemoryServiceSettings) as unknown as z.ZodType<MemoryServiceSettings>
}

/** The calls that the Runtime does itself with these settings. */
export const leftOutOf = ({ without = [], join }: Pick<MemoryServiceSettings, 'without' | 'join'>): CallToDoWithout[] => (join ? withoutOf(join) : without)

/** The Runtime signs in as its machine or its pod: a right of the installation, and not of an area. */
export const isMachineSignIn = ({ signIn }: MemoryServiceSettings): boolean => signIn !== undefined && signIn !== 'key'

/** All that says where the entries stand. Another place is another service, although it is of the same kind. */
export const isSamePlace = (kind: MemoryServiceKind, one: MemoryServiceSettings, other: MemoryServiceSettings): boolean =>
  kind.addressOf(one) === kind.addressOf(other) && kind.fields.every(({ name }) => name === 'tenant' || name === 'client' || name === 'header' || one.place?.[name] === other.place?.[name])

/** Null: the Runtime keeps it itself, or needs none. */
export function outerKeyOf({ key }: MemoryServiceSettings): { source: PlaceSource; reference: string } | null {
  if (key === undefined || key === 'stored') return null
  const [[source, reference]] = Object.entries(key) as [[ServiceName | 'named', string]]
  return { source, reference }
}
