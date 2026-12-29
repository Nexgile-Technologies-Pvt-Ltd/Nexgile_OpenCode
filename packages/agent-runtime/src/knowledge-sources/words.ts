/** Why a page stands where it does in the report of a source, and why a reading came to no good end, in a sentence for people. Programs go by the code. */
import { whyNotRead } from '../knowledge-bases/keeper.ts'
import type { SiteWhy } from './site.ts'

type OwnWhy = 'scripts' | 'pictures' | 'empty' | 'unreadable' | 'settings' | 'person' | 'most' | 'refused' | 'of_others' | 'leads_out' | 'next_time'

const OF_PAGE: Record<SiteWhy | OwnWhy, string> = {
  robots: 'The site asks programs in its robots.txt not to read this page.',
  robots_away: 'The site does not say in its robots.txt what programs may read, because that file cannot be read now.',
  noindex: 'The page asks programs not to keep its text ("noindex").',
  sign_in: 'The page is behind a sign-in.',
  forbidden: 'The site does not show this page to everybody.',
  not_found: 'There is no such page any more.',
  status: 'The site answers with an error.',
  other_site: 'The page leads to another site, which this source does not read.',
  loop: 'The page leads back to itself.',
  timeout: 'The site did not answer in time.',
  no_host: 'Nobody knows a site with this name.',
  host_inside: 'The address is in your own network, and the settings of the Runtime do not name it under connectionHosts.',
  host_never: 'The address leads to a place that the Runtime never asks.',
  certificate: 'The certificate of the site cannot be trusted.',
  connection: 'The line to the site broke.',
  too_large: 'It is larger than a page or a file may be.',
  type: 'It is no page and no file with a text.',
  busy: 'The site has asked for a pause.',
  scripts: 'The page shows its text only to a browser that runs its scripts.',
  pictures: 'There are only pictures on the page.',
  empty: 'There is no text in it.',
  unreadable: 'It could not be read.',
  settings: 'The settings of the source do not take it.',
  person: 'Somebody has taken it out of the knowledge base.',
  most: 'There are more pages than the source may take.',
  refused: 'The owner of the knowledge base has refused it.',
  of_others: 'A document with this address is in the knowledge base already, and it does not come from this source.',
  leads_out: 'It leads to a page that is not read.',
  next_time: 'Somebody has changed the knowledge base while it was read. It comes with the next reading.',
}
/** The words that a program may meet in a report, beside those of a file that cannot be read. */
export const PAGE_WHYS: readonly string[] = Object.keys(OF_PAGE)
/** Null: there is nothing to say. */
export const whyOfPage = (why: string | null): string | null => (why === null ? null : Object.hasOwn(OF_PAGE, why) ? OF_PAGE[why as keyof typeof OF_PAGE] : whyNotRead(why))

export type WhyEnded = 'no_answer' | 'busy' | 'too_long' | 'connection' | 'no_room' | 'changed' | 'paused'
const OF_READING: Record<WhyEnded, string> = {
  no_answer: 'The site gave no good answer.',
  busy: 'The site asked again and again for a pause.',
  too_long: 'It took longer than a day.',
  connection: 'The connection with which the site is read is not there, or its secret cannot be used.',
  no_room: 'The area has no room for more files.',
  changed: 'Somebody has changed the settings of the source.',
  paused: 'Somebody has paused the source.',
}
export const READING_WHYS: readonly string[] = Object.keys(OF_READING)
export function whyOfReading({ why, aboutWhy }: { why: string | null; aboutWhy: string | null }): string | null {
  if (why === null) return null
  const said = Object.hasOwn(OF_READING, why) ? OF_READING[why as WhyEnded] : 'It could not be read to its end.'
  if (why !== 'no_answer' || aboutWhy === null) return said
  return /^\d+$/.test(aboutWhy) ? `${said} It says ${aboutWhy}.` : `${said} ${whyOfPage(aboutWhy)}`
}
