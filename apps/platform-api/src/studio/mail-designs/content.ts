/** What stands in a design of emails, as the service reads it (STP-3): whether it is one, what the cleaning takes out of its HTML, and what an email in it weighs. */
import { cleanOf, MAIL_DESIGN_LIMITS, type MailDesign, MailDesignSchema, sizeOfDesign } from '@nexgile/agent-spec/mail-designs'
import { STUDIO_MAIL_DESIGN_LIMITS as L, type StudioMailDesignChecked, type StudioMailDesignContent } from '@nexgile/platform-client'
import { ApiError } from '../../http/errors.ts'
import type { DesignWords } from './store.ts'

/** The design that somebody sends. A refusal says of each thing that is wrong where it stands. */
export function readDesign(sent: StudioMailDesignContent): MailDesign {
  const read = MailDesignSchema.safeParse(sent)
  if (read.success) return read.data
  throw new ApiError('validation_failed', 'Something in this design is wrong.', { details: read.error.issues.slice(0, 50).map(({ path, message }) => ({ path: ['design', ...path].join('.'), message })) })
}
/** As it was written down: it was read before that. */
export const keptDesign = (kept: StudioMailDesignContent): MailDesign => kept as unknown as MailDesign
export const contentOf = (design: MailDesign): StudioMailDesignContent => ({ ...design })

export function checkedOf(design: MailDesign): StudioMailDesignChecked {
  const clean = cleanOf(design)
  const { bytes, isTooLarge } = sizeOfDesign(design)
  const taken = clean?.taken ?? []
  const problems = clean?.problems ?? []
  return {
    taken: taken.slice(0, L.named).map(({ line, what, text }) => ({ line, what, text })), more: Math.max(0, taken.length - L.named),
    problems: problems.map((one) => ({ place: one.place, why: one.why, ...(one.why === 'unreadable' && { line: one.line }) })), bytes, isReady: problems.length === 0 && !isTooLarge,
  }
}

export const wordsOf = (title: string, design: MailDesign): DesignWords => ({ title, header: design.colours.header, button: design.colours.button, front: design.front ?? null })

/** With what somebody begins: the name of the organisation on a dark ground. */
export const plainDesign = (organization: string): MailDesign => ({
  colours: { header: '#0f3d66', button: '#0f3d66' },
  texts: { en: { header: organization.replace(/[\p{Cc}\p{Cf}]+/gu, ' ').trim().slice(0, MAIL_DESIGN_LIMITS.header), footer: '' } },
})
