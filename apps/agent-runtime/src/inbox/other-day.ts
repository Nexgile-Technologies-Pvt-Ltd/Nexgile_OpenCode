import type { ApprovalRequest } from '@nexgile/agent-runtime/contracts'
import { z } from 'zod'

/** "14 days" stands in the terms that hold from 1 January, and the order is of December (docs/agents/which-day-counts.md). */
export const OtherDay = z.object({
  /** What the request takes from these documents and from nothing else, such as "14 days", at most five. Empty: what was decided rests on them. */
  says: z.array(z.string()),
  /** At most five, each with the days on which it holds. Title and address are null when it was read with the access of a person. */
  documents: z.array(z.object({ title: z.string().nullable(), address: z.string().nullable(), from: z.iso.date().nullable(), until: z.iso.date().nullable() })),
  /** What the case is about, and of which day that is: null when it was read with the access of a person. `of` is null when nobody has said a day. */
  of: z.object({ kind: z.enum(['order', 'purchase', 'contract', 'booking', 'trip', 'expense', 'damage']), day: z.iso.date().nullable() }).nullable(),
  /** The day on which somebody was asked, when `of` is null. */
  askedOn: z.iso.date().nullable(),
})

export const otherDayView = ({ otherDay }: Pick<ApprovalRequest, 'otherDay'>): z.input<typeof OtherDay> | null =>
  otherDay ? { says: otherDay.says, documents: otherDay.documents, of: otherDay.of, askedOn: otherDay.of === null ? otherDay.day : null } : null
