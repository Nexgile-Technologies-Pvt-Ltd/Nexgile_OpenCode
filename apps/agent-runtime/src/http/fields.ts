/** Fields that several routes have. */
import { z } from 'zod'
import { ROLE } from '../settings.ts'

/** An id that this program made, or one of a package. */
export const Id = z.string().min(1).max(200)
/** A time in UTC, `2026-12-25T08:00:00.000Z`. */
export const Time = z.date().transform((at) => at.toISOString()).pipe(z.iso.datetime())
/** A text of one line that a person gives something as its name. */
export const Name = z.string().trim().min(1).max(200).regex(/^[^\p{Cc}\p{Cf}]*$/u, 'has signs in it that nobody can see')
/** One of the five roles of the Runtime, or one that packages name, such as finance-lead. */
export const RoleName = z.string().regex(ROLE, 'is not a role: small letters, digits and "-", at most 64')
