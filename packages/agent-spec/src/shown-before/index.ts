/**
 * What a person sees before they say yes to a change in a ready connection: not only what the agent has put in, but what would come of it. The
 * function in `shows` of the action makes the whole of it; a page shows as much as a person reads. (docs/agents/ready-connections.md)
 */
import { z } from 'zod'

/**
 * Why somebody whom an action names gets nothing of it: they want no mail, they have no address, mail to them comes back, the system does not know
 * them, they stand there twice, the account may not, what they belong to is closed, it is so already, nobody has checked their address, or they are
 * in another one of the same kind, such as another sequence of mails.
 */
export const LEFT_OUT = ['wants_none', 'no_address', 'bounced', 'not_there', 'twice', 'not_allowed', 'closed', 'is_so_already', 'not_checked', 'in_another'] as const
export type LeftOut = (typeof LEFT_OUT)[number]

/**
 * What a person reads beside the text, each with a value: the record that it belongs to, where it is written down, the template that it was made
 * from, the files of the system that go with it, what is there already and is taken, what is made anew, who has it afterwards, where it stands, who can see it, when it goes out, what it costs,
 * how much of that is left before, and the branch into which it goes.
 */
export const SHOWN_FACTS = ['belongs_to', 'written_down_at', 'from_template', 'with_files', 'takes', 'makes', 'goes_to', 'stands_in', 'seen_by', 'at', 'costs', 'left', 'into'] as const
export type ShownFact = (typeof SHOWN_FACTS)[number]

/** The whole of it, as the system says it. */
export interface ComesOfIt {
  as?: { name: string; handle?: string }
  /** `raw`: only for whoever sends it. */
  parts: ReadonlyArray<{ to?: string; title?: string; text?: string; files?: readonly string[]; raw?: unknown }>
  people?: number
  records?: number
  leftOut?: ReadonlyArray<{ name: string; why: LeftOut }>
  facts?: ReadonlyArray<{ kind: ShownFact; value: string }>
}

/** As much of it as a page shows. */
export const ShownBeforeView = z.object({
  /** In whose name everybody sees it. */
  as: z.object({ name: z.string(), handle: z.string().nullable() }).nullable(),
  /** The first ones of what goes out, each whole: a letter, a post, a record. `files`: their numbers. */
  parts: z.array(z.object({ to: z.string().nullable(), title: z.string().nullable(), text: z.string().nullable(), files: z.array(z.string()) })),
  /** Of the ones after them: who gets each, or which record it is. The yes holds for them too. */
  others: z.array(z.string()),
  /** To how many people it goes, or how many records it changes. */
  people: z.int().min(0).nullable(),
  records: z.int().min(0).nullable(),
  leftOut: z.array(z.object({ name: z.string(), why: z.enum(LEFT_OUT) })),
  facts: z.array(z.object({ kind: z.enum(SHOWN_FACTS), value: z.string() })),
})
export type ShownBeforeView = z.infer<typeof ShownBeforeView>

/** So many letters somebody looks at one by one, and so much text of them. */
const MOST_PARTS = 20
const MOST_SIGNS = 200_000

export function shownBefore({ as, parts, people, records, leftOut = [], facts = [] }: ComesOfIt, { mostParts = MOST_PARTS, mostSigns = MOST_SIGNS }: { mostParts?: number; mostSigns?: number } = {}): ShownBeforeView {
  let signs = 0
  const count = (part: ComesOfIt['parts'][number]) => (part.title?.length ?? 0) + (part.text?.length ?? 0)
  // a list of names is short, however many they are, so only what has a text counts for itself
  const cut = parts.findIndex((part, index) => ((signs += count(part)) > mostSigns && index > 0) || (index >= mostParts && count(part) > 0))
  const [first, after] = cut < 0 ? [parts, []] : [parts.slice(0, cut), parts.slice(cut)]
  return {
    as: as ? { name: as.name, handle: as.handle ?? null } : null,
    parts: first.map(({ to, title, text, files }) => ({ to: to ?? null, title: title ?? null, text: text ?? null, files: [...(files ?? [])] })),
    others: after.map(({ to, title }) => to ?? title ?? ''),
    people: people ?? null, records: records ?? null, leftOut: leftOut.map(({ name, why }) => ({ name, why })), facts: facts.map(({ kind, value }) => ({ kind, value })),
  }
}
