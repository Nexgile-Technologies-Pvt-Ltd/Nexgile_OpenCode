/** The file of `seed-benefit.ts` (CTL-11). It stands by itself, so that the browser tests, which write such files, take nothing else of this program along. */
import { BENEFIT_WORKS } from '@nexgile/platform-client'
import { z } from 'zod'

const Place = z.number().int().min(0)
const At = z.iso.datetime()
export const Past = z.strictObject({
  people: z.array(z.strictObject({ name: z.string().min(1).max(200), groups: z.array(Place).max(10).default([]) })).max(2_000).default([]),
  groups: z.array(z.string().min(1).max(256)).max(1_100).default([]),
  repositories: z.array(z.string().min(3).max(300)).min(1).max(1_100),
  requests: z
    .array(
      z.strictObject({
        repository: Place, madeBy: z.enum(['agent', 'person', 'program']), openedAt: At, hours: z.number().min(0).max(10_000).nullable().default(null), isMerged: z.boolean().default(true), isChanged: z.boolean().default(false),
        takesBack: Place.nullable().default(null), work: z.enum(BENEFIT_WORKS).default('thread'), person: Place.nullable().default(null), usd: z.number().min(0).max(10_000).default(0),
      }),
    )
    .max(60_000)
    .default([]),
  use: z.array(z.strictObject({ person: Place, at: At, usd: z.number().min(0).max(10_000).default(0.1) })).max(200_000).default([]),
  finished: z.array(z.strictObject({ person: Place.nullable().default(null), repository: Place.nullable().default(null), at: At, work: z.enum(BENEFIT_WORKS).default('thread') })).max(60_000).default([]),
})
export type SeedPast = z.input<typeof Past>
