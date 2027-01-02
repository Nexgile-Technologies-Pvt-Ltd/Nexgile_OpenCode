/** What business systems keep otherwise than it was sent (docs/agents/kept-otherwise.md), for whoever says yes, for whoever looks at a result, and for operators. */
import { type ApprovalRequest, type Json, KEPT_HOW } from '@nexgile/agent-runtime/contracts'
import { endOf } from '@nexgile/agent-runtime/gateway'
import { z } from 'zod'
import { Time } from '../http/fields.ts'

/**
 * `cut`: a text ends after `by` letters. `letters`: letters such as ä or é are lost or became others. `rounded`. `larger` and `smaller`: `by` times. `day`: `by` days later, and
 * earlier when it is below 0. `day_month`: the day and the month have changed places. `time`: `by` minutes later. `zeros`: those in front are gone. `digits`: the last ones are
 * others. `empty`: nothing stands there. `other`: the package says that it has to be the same, and it is not.
 */
export const KeptHow = z.enum(KEPT_HOW)

/** A field of an action, such as `subject` or `address.city`. */
export const KeptField = z.object({ field: z.string(), how: KeptHow, by: z.int().nullable() })

/** What a yes would meet, as the last times have shown. `stays` and `lost`: of a text that is cut, where it will end. */
export const KeepsOtherwise = KeptField.extend({ times: z.int(), lastAt: Time, stays: z.string().nullable(), lost: z.string().nullable() })

export function keepsOtherwiseView({ keepsOtherwise, input }: ApprovalRequest): Array<z.input<typeof KeepsOtherwise>> {
  return (keepsOtherwise ?? []).map(({ field, how, by, times, lastAt }) => {
    const value = valueAt(input, field)
    const end = how === 'cut' && by !== null && typeof value === 'string' ? endOf(value, by) : null
    return { field, how, by, times, lastAt: new Date(lastAt), stays: end?.stays ?? null, lost: end?.lost ?? null }
  })
}

const valueAt = (input: Json, field: string): Json | undefined => field.split('.').reduce<Json | undefined>((now, name) => (typeof now === 'object' && now !== null && !Array.isArray(now) && Object.hasOwn(now, name) ? now[name] : undefined), input)
