/** What a setting says about a service that reads pages (`pageServices.<kind>`): where it is, how the Runtime signs in, where its key lies, and what a page costs. Never the key. */
import { z } from 'zod'
import type { SignInWay } from '../../../agent-memory/service/identities.ts'
import { isAmount } from '../../../ledger/amount.ts'
import { perMillion } from '../../../models/decimal.ts'
import { isReference, namedPlace, type PlaceSource, secretAddress, type ServiceName } from '../../../secrets/places.ts'
import type { Decimal } from '../../../contracts/index.ts'
import { PAGE_EXTRAS, type PageExtra, type PageServiceField, type PageServiceKind } from './kinds.ts'

const inService = (source: ServiceName, example: string) => z.string().refine((text) => isReference(source, text), `is no place in this key service. Write ${example}`)
const KeyLies = z.union(
  [namedPlace, z.strictObject({ vault: inService('vault', 'path#field') }), z.strictObject({ aws: inService('aws', 'the name of the secret') }), z.strictObject({ azure: inService('azure', 'the name of the secret') }), z.strictObject({ google: inService('google', 'the name of the secret') })],
  { error: 'is { named: NAME } for a secret of the area, or { vault: path#field }, { aws: name }, { azure: name } or { google: name } for a key service' },
)
export type PageKeyLies = z.output<typeof KeyLies>

export interface PageServiceSettings {
  /** Left out: the public one of its region. */
  address?: string
  place?: Partial<Record<PageServiceField['name'], string>>
  signIn: SignInWay
  /** Left out: nobody gives one, because the Runtime signs in as what it is in the cloud. */
  key?: PageKeyLies
  extras: PageExtra[]
  /** What the vendor takes for 1,000 pages with these extras, in US dollars. The limits of money count with it. */
  priceOf1000: Decimal
  /** Whoever sets it says yes to that. It stands in the record with their reason. */
  pagesLeaveTheNetwork: true
}

export function pageServiceSchema({ addressExample, needsAddress, fields, signIn, extras, usualExtras, mostExtras }: Pick<PageServiceKind, 'addressExample' | 'needsAddress' | 'fields' | 'signIn' | 'extras' | 'usualExtras' | 'mostExtras'>): z.ZodType<PageServiceSettings> {
  const address = secretAddress(addressExample)
  return z
    .strictObject({
      address: needsAddress ? address : address.optional(),
      place: z.strictObject(Object.fromEntries(fields.map(({ name, form, message }) => [name, z.string().trim().regex(form, message).optional()]))).default({}),
      signIn: z.enum(signIn as readonly [SignInWay, ...SignInWay[]], { error: `is one of ${signIn.join(', ')}` }).default(signIn[0]!),
      key: KeyLies.optional(),
      extras: z.array(z.enum(PAGE_EXTRAS)).transform((all) => [...new Set(all)].sort()).default([...usualExtras]),
      priceOf1000: z.string({ error: 'is missing: write what 1,000 pages cost there in US dollars, such as "10.00"' }).refine((text) => isAmount(text) && Number(text) > 0 && Number(text) < 100_000, 'write what 1,000 pages cost there in US dollars, such as "10.00"'),
      pagesLeaveTheNetwork: z.literal(true, { error: 'has to be true: pictures of pages go to another company, and an administrator says yes to that' }),
    })
    .superRefine(({ place, signIn: way, key, extras: wanted }, ctx) => {
      const wrong = (path: string[], message: string): void => void ctx.addIssue({ code: 'custom', path, message, input: undefined })
      const given = place as Record<string, string | undefined>
      for (const { name, message, isOptional = false, onlyWith } of fields) {
        const isAsked = onlyWith?.includes(way) ?? true
        if (given[name] === undefined && isAsked && !isOptional) wrong(['place', name], message.replace(/^use/, 'is missing: use'))
        if (given[name] !== undefined && !isAsked) wrong(['place', name], 'is nothing that this way of signing in needs')
      }
      if (way === 'key' && key === undefined) wrong(['key'], 'is missing: write { named: NAME } for a secret of the area, or a place in a key service')
      if (way !== 'key' && key !== undefined) wrong(['key'], 'is not needed: the Runtime signs in as what it is in the cloud')
      const other = wanted.find((extra) => !extras.includes(extra))
      if (other !== undefined) wrong(['extras'], `has "${other}", which this service cannot find`)
      else if (wanted.length > mostExtras) wrong(['extras'], `names ${wanted.join(' and ')}, and this service finds one of them at a time`)
    }) as unknown as z.ZodType<PageServiceSettings>
}

/** The Runtime signs in as its machine or its pod: a right of the installation, and not of an area. */
export const asMachine = ({ signIn }: Pick<PageServiceSettings, 'signIn'>): boolean => signIn !== 'key'

export function keyPlaceOf({ key }: Pick<PageServiceSettings, 'key'>): { source: PlaceSource; reference: string } | null {
  if (key === undefined) return null
  const [[source, reference]] = Object.entries(key) as [[ServiceName | 'named', string]]
  return { source, reference }
}
export const priceOfPage = ({ priceOf1000 }: Pick<PageServiceSettings, 'priceOf1000'>): Decimal => perMillion(priceOf1000, 1000)
