import { z } from 'zod'
import { Time } from '../http/fields.ts'

/** For whoever is about to begin something. Nobody reads here why, because the reason is for those who look after the agents. */
export const StoppedNow = z.object({ /** `pause`: it is taken, and waits until the stop is over. `end`: it ends as soon as it has begun, and nobody does its work. */ form: z.enum(['pause', 'end']), since: Time, /** Null: nobody knows when it goes on. */ until: Time.nullable() }).nullable()
