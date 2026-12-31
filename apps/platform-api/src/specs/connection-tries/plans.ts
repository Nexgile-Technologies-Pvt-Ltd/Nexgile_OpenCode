/** SWI-2 (#2272): the steps of every connection, in the order of the page. */
import { TRY_PLACES, type TryPlace } from '@nexgile/platform-client'
import { FOLDER_TRIES } from '../../knowledge/connections/try.ts'
import { MAIL_TRY } from '../../knowledge/mail/try.ts'
import { MEETING_TRIES } from '../../knowledge/meetings/try.ts'
import { RECORDINGS_TRY } from '../../knowledge/recordings/try.ts'
import { THREAD_TRIES } from '../../knowledge/threads/try.ts'
import type { TryPlan } from './plan.ts'

const ALL = new Map([...MEETING_TRIES, RECORDINGS_TRY, MAIL_TRY, ...THREAD_TRIES, ...FOLDER_TRIES].map((plan) => [plan.place, plan]))
export const planOf = (place: TryPlace): TryPlan => ALL.get(place)!
export const TRY_PLANS: readonly TryPlan[] = TRY_PLACES.map(planOf)
