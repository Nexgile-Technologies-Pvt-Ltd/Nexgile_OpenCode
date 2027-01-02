/** What a stop covers, in words. A file of its own: the page of a run names it, and needs none of the sentences on what a stop does. */
import type { Texts } from '../i18n/index.ts'
import { visible } from '../ui/outside.ts'
import type { OpenStop } from './words.ts'

/** What a stop that holds covers: `the agent “refund-booker”`. */
export const coveredBy = ({ t }: Texts, { covers, id, release }: Pick<OpenStop, 'covers' | 'id'> & Partial<Pick<OpenStop, 'release'>>, names: ReadonlyMap<string, string> = new Map()): string =>
  t(`agents.stop.covers.${covers}`, { name: visible(names.get(`${covers}:${id}`) ?? (release ? `${release.package} ${release.version}` : id) ?? '') })
