/** Fields that several routes have. */
import { z } from 'zod'
import { ROLE } from '../settings.ts'

/** PostgreSQL takes no text with the sign 0 in it: refused here, it is a wrong question and not a failure of the program. */
const NO_CONTROL_SIGNS = /^\P{Cc}*$/u
/** An id that this program made, or one of a package. */
export const Id = z.string().min(1).max(200).regex(NO_CONTROL_SIGNS, 'has signs in it that nobody can see')
/** What a person looks for. */
export const Search = z.string().trim().min(1).max(500).regex(NO_CONTROL_SIGNS, 'has signs in it that nobody can see')
/** A time in UTC, `2026-12-25T08:00:00.000Z`. */
export const Time = z.date().transform((at) => at.toISOString()).pipe(z.iso.datetime())
/** `2026-12-25T08:00:00.000Z~<id>`: the last entry of a page, from which the next one goes on. It says nothing that the page does not. */
export const Cursor = z.string().max(300).transform((text, ctx) => {
  const [time = '', id = ''] = text.split('~')
  const at = new Date(time)
  if (!Id.safeParse(id).success || Number.isNaN(at.getTime())) {
    ctx.addIssue({ code: 'custom', message: 'is not one that a list has given' })
    return z.NEVER
  }
  return { at, id }
})
export const cursorOf = (at: Date, id: string): string => `${at.toISOString()}~${id}`
/** A text of one line that a person gives something as its name. */
export const Name = z.string().trim().min(1).max(200).regex(/^[^\p{Cc}\p{Cf}]*$/u, 'has signs in it that nobody can see')
/** One of the five roles of the Runtime, or one that packages name, such as finance-lead. */
export const RoleName = z.string().regex(ROLE, 'is not a role: small letters, digits and "-", at most 64')
/** Why a person does something, for the record. It may have several lines. PostgreSQL takes no sign 0 and no half of a character. */
export const reason = (missing: string) => z.string().trim().min(1, missing).max(2000).refine((text) => !text.includes('\0') && text.isWellFormed(), 'has a sign in it that cannot be saved')
