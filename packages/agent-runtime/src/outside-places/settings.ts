/** What a setting says about a place outside (`outsidePlaces.<name>`): the account, when the place is used, and in which secret of the area its key lies. Never the key. */
import { z } from 'zod'
import { type PlaceSource, referenceOfServiceKey, secretAddress, type ServiceKeyPlace, serviceKeyPlace } from '../secrets/places.ts'
import { OUTSIDE_PLACES, PLACE_USES, type PlaceName, type PlaceUse } from './kinds.ts'

interface CommonSettings {
  /** Left out: the public one. */
  address?: string
  key: ServiceKeyPlace
  uses: PlaceUse
  /** So many machines or browsers of this area at the same time, in each copy of the Runtime. */
  atOnce: number
  /** Whoever sets it says yes to that. It stands in the record with their reason. */
  leavesTheNetwork: true
}
export interface E2bSettings extends CommonSettings {
  /** The machines are made from it: `nexgile-agent-runtime boxes template` makes one. */
  template: string
}
/** https://docs.browserbase.com/platform/browser/core-features/multi-region.md, read on 31 December 2026. */
export const BROWSER_REGIONS = ['us-west-2', 'us-east-1', 'eu-central-1', 'ap-southeast-1'] as const
export type BrowserRegion = (typeof BROWSER_REGIONS)[number]
export interface BrowserbaseSettings extends CommonSettings {
  /** Left out: the one of the key. */
  project?: string
  region: BrowserRegion
}
export interface PlaceSettings {
  e2b: E2bSettings
  browserbase: BrowserbaseSettings
}
export type AnyPlaceSettings = PlaceSettings[PlaceName]

/** Three browsers are what the smallest account there has, and for each of them a program of about 100 MB runs beside the Runtime. */
const AT_ONCE = { e2b: 8, browserbase: 3 } as const satisfies Record<PlaceName, number>

const common = (name: PlaceName, uses: PlaceUse) => ({
  address: secretAddress(OUTSIDE_PLACES[name].address).optional(),
  key: serviceKeyPlace,
  uses: z.enum(PLACE_USES, { error: `is one of ${PLACE_USES.join(', ')}` }).default(uses),
  atOnce: z.int({ error: 'is a whole number' }).min(1, 'is at least 1').max(100, 'is at most 100').default(AT_ONCE[name]),
  leavesTheNetwork: z.literal(true, { error: `has to be true: ${name === 'e2b' ? 'code and files go' : 'pages and pictures of them lie'} to another company, and an administrator says yes to that`.replace('lie to', 'lie at') }),
})

export const PLACE_SCHEMAS: { [Name in PlaceName]: z.ZodType<PlaceSettings[Name]> } = {
  e2b: z.strictObject({
    ...common('e2b', 'first'),
    template: z.string({ error: 'is missing: write the template that "nexgile-agent-runtime boxes template" has made' }).trim().regex(/^[A-Za-z0-9][A-Za-z0-9_./:-]{0,199}$/, 'is not the name of a template, such as nexgile-box'),
  }) as unknown as z.ZodType<E2bSettings>,
  browserbase: z.strictObject({
    ...common('browserbase', 'steps_in'),
    project: z.string().trim().regex(/^[A-Za-z0-9-]{1,100}$/, 'is not the id of a project').optional(),
    region: z.enum(BROWSER_REGIONS, { error: `is one of ${BROWSER_REGIONS.join(', ')}` }),
  }) as unknown as z.ZodType<BrowserbaseSettings>,
}

export const addressOfPlace = (name: PlaceName, { address }: Pick<CommonSettings, 'address'>): string => address ?? OUTSIDE_PLACES[name].address
export const keyOfPlace = ({ key }: Pick<CommonSettings, 'key'>): { source: PlaceSource; reference: string } => referenceOfServiceKey(key)
