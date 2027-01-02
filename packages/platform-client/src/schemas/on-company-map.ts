/**
 * What became of a note on a database or of a term of Specs in the company map, beside the note and the term themselves (CMP-6, docs/cloud/company-map-notes.md). Left out while `cloud.company_map` is
 * off, when nothing became of it, and when its entry is not for whoever asks: which of these it is, nobody is told.
 */
import { z } from 'zod'

/**
 * `taken_over`: the entry counts, and the text beside this is the one of the entry. It is changed in the map, and nowhere else. `proposed`: nobody has approved its entry yet. `differs`: the entry
 * says something else, and nobody has decided which of the two is right. `own`: somebody decided that both are right, each where it stands. `outdated`: nobody is to go by the entry any more.
 *
 * Two are for a term that belongs to no entry while the map has its word (USE-5), such as one of a project that not everybody may read. `same`: both say the same. `known`: no program can tell whether
 * they do.
 */
export const ON_COMPANY_MAP_STATES = ['taken_over', 'proposed', 'differs', 'own', 'outdated', 'same', 'known'] as const
export type OnCompanyMapState = (typeof ON_COMPANY_MAP_STATES)[number]
export const OnCompanyMap = z.strictObject({
  state: z.enum(ON_COMPANY_MAP_STATES),
  /** `word/active-customer` */
  entry: z.string().max(90),
  /** How the map calls it. Null: no text of it counts. */
  title: z.string().max(400).nullable(),
  /** What the map says. Null: no text of it counts. */
  text: z.string().max(2_000).nullable(),
  /** Who is responsible for the entry, by their name. */
  responsible: z.string().max(200).nullable(),
  /** Of one that `differs`: the few words of the map that say something else, `90 days`, as far as a program sees them. */
  by: z.string().max(200).nullable().optional(),
})
export type OnCompanyMap = z.infer<typeof OnCompanyMap>
