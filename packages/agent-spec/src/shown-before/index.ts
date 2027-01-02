/**
 * What a person sees before they say yes to a change in a ready connection: not only what the agent has put in, but what would come of it. The
 * function in `shows` of the action makes the whole of it; a page shows as much as a person reads. (docs/agents/ready-connections.md)
 */
import { z } from 'zod'

/**
 * Why somebody whom an action names gets nothing of it: they want no mail, they have no address, mail to them comes back, the system does not know
 * them, they stand there twice, the account may not, what they belong to is closed, it is so already, nobody has checked their address, they are
 * in another one of the same kind, such as another sequence of mails, the system does not hold them as somebody who gets marketing mails, or they have never said yes to such mail.
 */
export const LEFT_OUT = ['wants_none', 'no_address', 'bounced', 'not_there', 'twice', 'not_allowed', 'closed', 'is_so_already', 'not_checked', 'in_another', 'no_marketing', 'no_consent'] as const
export type LeftOut = (typeof LEFT_OUT)[number]

/**
 * What a person reads beside the text, each with a value: the record that it belongs to, where it is written down, the template that it was made
 * from, the files of the system that go with it, which version stays in the history, what is there already and is taken, what is made anew, who has it afterwards, where it stands, who can see it, when it goes out, until when the system takes it,
 * what it costs, how much of that is left before, the branch or the campaign into which it goes, which value of the text is not there for how many of those who get it, when something begins and ends that takes days, what of the same kind runs already, what it leads to although the public does not see that yet, of an offer the discount, the sum without tax, the tax and the whole, which closed page above keeps people out all the same, and what the company has below each of its emails.
 */
export const SHOWN_FACTS = ['belongs_to', 'written_down_at', 'from_template', 'with_files', 'keeps', 'takes', 'makes', 'goes_to', 'stands_in', 'seen_by', 'at', 'until', 'costs', 'left', 'into', 'lacks', 'begins', 'ends', 'runs_already', 'not_public', 'discount', 'net', 'tax', 'total', 'closed_above', 'below'] as const
export type ShownFact = (typeof SHOWN_FACTS)[number]
/** Those whose value can be a moment, so it is written as people read a time. */
const SHOWN_TIMES: readonly string[] = ['at', 'until', 'begins', 'ends'] satisfies ShownFact[]
export const isShownMoment = (kind: string, value: string): boolean => SHOWN_TIMES.includes(kind) && !Number.isNaN(Date.parse(value))

/**
 * The values of `seen_by` that are no name. They stand in the record as this sentence, and what a person agreed to is compared with it, so a sentence never
 * changes. A page says it in the language of whoever reads.
 */
export const SEEN_BY = {
  everybody: 'Everybody', from_then_on: 'Everybody, from this time on', with_the_address: 'Everybody who has the address', with_the_goal: 'Everybody who sees the goal', in_asana: 'Everybody in Asana',
  contacts: 'Your contacts', let_in: 'The people whom the account lets in', only_you: 'Only you', only_the_channel: 'Only the channel itself', nobody: 'Nobody', nobody_any_more: 'Nobody any more',
} as const
export type SeenBy = keyof typeof SEEN_BY

/** In a list of rights, one that is not simply a person. `everybody`: all who may open the thing that `who` names, such as a space. `us`: the account of the connection. */
export const STANDS_FOR = ['everybody', 'us', 'group'] as const
export type StandsFor = (typeof STANDS_FOR)[number]

/** What somebody may do, as SharePoint and others have it. Any other word is the name that the system itself has for a right. */
export const MAY = ['read', 'change', 'own'] as const
export type May = (typeof MAY)[number]
export const isMay = (right: string): right is May => (MAY as readonly string[]).includes(right)

/** The whole of it, as the system says it. */
export interface ComesOfIt {
  as?: { name: string; handle?: string }
  /** `raw`: only for whoever sends it. `before`: the words that stand there now, when `text` takes their place. `described`: what each of the pictures shows, for people who cannot see it, and null where nobody has written that. */
  parts: ReadonlyArray<{ to?: string; title?: string; text?: string; before?: string; files?: readonly string[]; described?: ReadonlyArray<string | null>; raw?: unknown }>
  people?: number
  records?: number
  leftOut?: ReadonlyArray<{ name: string; why: LeftOut }>
  facts?: ReadonlyArray<{ kind: ShownFact; value: string }>
  /** Of a change of rights: everybody who may open it before or after, those with a difference first. Null: nothing. */
  rights?: ReadonlyArray<{ who: string; about?: string; standsFor?: StandsFor; before: string | null; after: string | null }>
  /** Of a file: the version of now, and the one that people will see. */
  versions?: ReadonlyArray<{ version: string; by: string | null; at: string | null; comment: string | null; isNow?: boolean }>
}

/** As much of it as a page shows. */
export const ShownBeforeView = z.object({
  /** In whose name everybody sees it. */
  as: z.object({ name: z.string(), handle: z.string().nullable() }).nullable(),
  /**
   * The first ones of what goes out, each whole: a letter, a post, a record. `files`: their numbers. `described`: what each picture shows, for people
   * who cannot see it, and null where nobody has written that. Not there when the system takes no such words, or there is no picture. `before`: the words
   * that stand there now. Not there when `text` takes the place of nothing.
   */
  parts: z.array(z.object({ to: z.string().nullable(), title: z.string().nullable(), text: z.string().nullable(), before: z.string().optional(), files: z.array(z.string()), described: z.array(z.string().nullable()).optional() })),
  /** Of the ones after them: who gets each, or which record it is. The yes holds for them too. */
  others: z.array(z.string()),
  /** To how many people it goes, or how many records it changes. */
  people: z.int().min(0).nullable(),
  records: z.int().min(0).nullable(),
  leftOut: z.array(z.object({ name: z.string(), why: z.enum(LEFT_OUT) })),
  facts: z.array(z.object({ kind: z.enum(SHOWN_FACTS), value: z.string() })),
  /** Who may do what, before and after. Left out: this is no change of rights. `more`: so many do not stand here, and for `moreChanges` of them something changes. */
  rights: z.object({ rows: z.array(z.object({ who: z.string(), about: z.string().nullable(), standsFor: z.enum(STANDS_FOR).optional(), before: z.string().nullable(), after: z.string().nullable() })), more: z.int().min(0), moreChanges: z.int().min(0) }).optional(),
  versions: z.array(z.object({ version: z.string(), by: z.string().nullable(), at: z.string().nullable(), comment: z.string().nullable(), isNow: z.boolean() })).optional(),
})
export type ShownBeforeView = z.infer<typeof ShownBeforeView>

/** So many letters somebody looks at one by one, and so much text of them. */
const MOST_PARTS = 20
/** Words that take the place of others stand below each other, so people read more of them. */
const MOST_CHANGES = 200
/** What has neither a name nor a heading is known by how it begins. */
const BEGINNING = 100
const beginningOf = ({ before, text }: ComesOfIt['parts'][number]): string => {
  const words = [...(before || text || '').replace(/\s+/g, ' ').trim()]
  return words.length > BEGINNING ? `${words.slice(0, BEGINNING).join('')}…` : words.join('')
}
const MOST_SIGNS = 200_000
/** So many lines about rights somebody reads. Those with a difference come first. */
const MOST_RIGHTS = 200

export function shownBefore({ as, parts, people, records, leftOut = [], facts = [], rights = [], versions = [] }: ComesOfIt, { mostParts = MOST_PARTS, mostSigns = MOST_SIGNS }: { mostParts?: number; mostSigns?: number } = {}): ShownBeforeView {
  let signs = 0
  const count = (part: ComesOfIt['parts'][number]) => (part.title?.length ?? 0) + (part.text?.length ?? 0) + (part.before?.length ?? 0)
  // a list of names is short, however many they are, so only what has a text counts for itself
  const cut = parts.findIndex((part, index) => ((signs += count(part)) > mostSigns && index > 0) || (index >= (part.before === undefined ? mostParts : MOST_CHANGES) && count(part) > 0))
  const [first, after] = cut < 0 ? [parts, []] : [parts.slice(0, cut), parts.slice(cut)]
  return {
    as: as ? { name: as.name, handle: as.handle ?? null } : null,
    parts: first.map(({ to, title, text, before, files, described }) => ({ to: to ?? null, title: title ?? null, text: text ?? null, ...(before !== undefined && { before }), files: [...(files ?? [])], ...(described && { described: [...described] }) })),
    others: after.map((part) => part.to ?? part.title ?? beginningOf(part)),
    people: people ?? null, records: records ?? null, leftOut: leftOut.map(({ name, why }) => ({ name, why })), facts: facts.map(({ kind, value }) => ({ kind, value })),
    ...(rights.length > 0 && {
      rights: {
        rows: rights.slice(0, MOST_RIGHTS).map(({ who, about, standsFor, before, after }) => ({ who, about: about ?? null, ...(standsFor && { standsFor }), before, after })), more: Math.max(0, rights.length - MOST_RIGHTS),
        moreChanges: rights.slice(MOST_RIGHTS).filter(({ before, after }) => before !== after).length,
      },
    }),
    ...(versions.length > 0 && { versions: versions.map(({ version, by, at, comment, isNow = false }) => ({ version, by, at, comment, isNow })) }),
  }
}
