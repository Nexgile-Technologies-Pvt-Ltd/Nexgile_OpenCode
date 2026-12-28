/**
 * DFT-5: who is asked about a difference, as the page says it: whom somebody gave it to, who is asked first and why, who was asked too
 * because nobody answered, and who comes next.
 */
import type { Difference } from '@nexgile/platform-client'
import { formatDate, formatDateTime, formatList, startSentence } from '../../format'
import { sideName } from './model'

type T = (key: string, values?: Record<string, unknown>) => string
type Named = { userId: string | null; name: string | null }

/** The Admins of a project can be many: so many are named. */
const NAMED = 3

const isMe = (person: Named, me: string | null): boolean => me !== null && person.userId === me

/** Somebody gave it to its person, and nobody was asked in between. The box above the answers says it. */
export const isGiven = (d: Pick<Difference, 'state' | 'responsible'>): boolean => d.state === 'open' && d.responsible?.why === 'person' && d.responsible.at !== null && d.responsible.name !== null

/** "Olivia Owner asked you instead (28 Dec 2026, 16:40)." */
export function givenWords(d: Pick<Difference, 'responsible'>, me: string | null, t: T): string {
  const { by, at, ...person } = d.responsible!
  const values = { name: person.name, by: by?.name ?? t('specs.members.unnamed'), when: formatDateTime(at!) }
  const whom = isMe(person, me) ? 'you' : 'person'
  // an account that is gone, or whatever passed it on
  if (!by?.userId) return t(`specs.differences.given.${whom}`, values)
  if (by.userId === person.userId) return t(`specs.differences.given.${whom}Took`, values)
  return t(isMe(by, me) ? 'specs.differences.given.byYou' : `specs.differences.given.${whom}By`, values)
}

/** "You are asked first, because you agreed to the requirement on 3 Dec 2026."; null when the page says who it is elsewhere. */
export function firstWords(d: Pick<Difference, 'state' | 'waits' | 'places' | 'responsible' | 'askedToo'>, me: string | null, t: T): string | null {
  const { responsible } = d
  // nobody fits: the line of who is asked too names the Admins
  if (!responsible) return d.askedToo.length > 0 ? null : t('specs.differences.responsible.nobody')
  if (isGiven(d)) return null
  const whom = isMe(responsible, me) ? 'you' : 'person'
  if (whom === 'person' && !responsible.name) return t('specs.differences.responsible.left')
  const plain = whom === 'you' ? t('specs.differences.responsible.you') : t('specs.differences.responsible.person', { name: responsible.name })
  // somebody else was asked, or nobody is: they look after it, and are not asked first
  if (d.state !== 'open' || !d.waits) return plain
  const { why, document, at } = responsible
  const place = document && d.places.find((p) => p.document?.id === document.id)
  const values = { name: responsible.name, page: document ? (document.specTitle ?? document.title) : '', side: place ? t(sideName(d, place).key, sideName(d, place).values) : '', date: at ? formatDate(at) : '' }
  if (why === 'drift_settings') return t(`specs.differences.first.${whom}.driftSettings`, values)
  if (why === 'looks_after' && document) return t(`specs.differences.first.${whom}.looksAfter`, values)
  if (why === 'agreed' && place && at) return t(`specs.differences.first.${whom}.agreed`, values)
  if (why === 'wrote' && place) return t(`specs.differences.first.${whom}.${at ? 'wroteOn' : 'wrote'}`, values)
  return plain
}

/** "you, Adam Admin and 2 more": the reader first. */
function names(people: readonly Named[], me: string | null, t: T): string {
  const own = people.filter((p) => isMe(p, me)).map(() => t('specs.differences.askedToo.me'))
  const others = people.filter((p) => !isMe(p, me)).map((p) => p.name ?? t('specs.members.unnamed'))
  const all = [...own, ...others]
  return formatList(all.length > NAMED + 1 ? [...all.slice(0, NAMED), t('specs.differences.whoCan.more', { count: all.length - NAMED })] : all)
}

/** Who was asked too, the first ones first: "Nobody answered, so Adam Admin is asked too since 31 Dec 2026." */
export function askedTooWords(d: Pick<Difference, 'state' | 'asked' | 'responsible' | 'askedToo'>, me: string | null, t: T): string[] {
  const second = d.askedToo.filter((a) => a.why !== 'admin')
  const admins = d.askedToo.filter((a) => a.why === 'admin')
  const first = (d.state === 'asked' ? d.asked?.person : null) ?? d.responsible
  const lines = second.map((a) => {
    const values = { name: a.person.name ?? t('specs.members.unnamed'), when: formatDate(a.at), first: first?.name ?? t('specs.members.unnamed') }
    const whom = isMe(a.person, me) ? 'you' : 'person'
    if (a.why !== 'deputy' || !first) return t(`specs.differences.askedToo.${whom}`, values)
    return t(whom === 'person' && isMe(first, me) ? 'specs.differences.askedToo.yourDeputy' : `specs.differences.askedToo.${whom}Deputy`, values)
  })
  if (admins.length > 0) {
    const values = { names: names(admins.map((a) => a.person), me, t), when: formatDate(admins[0]!.at) }
    lines.push(t(first ? 'specs.differences.askedToo.admins' : 'specs.differences.askedToo.nobodyFits', values))
  }
  return lines.map((line) => startSentence(line))
}

/** "After 3 working days without an answer, Adam is asked too." */
export function nextWords(d: Pick<Difference, 'next'>, me: string | null, t: T): string | null {
  if (!d.next) return null
  const { person, afterDays } = d.next
  const whom = person === null ? 'admins' : isMe(person, me) ? 'you' : 'person'
  return t(`specs.differences.askedNext.${whom}`, { count: afterDays, name: person?.name ?? t('specs.members.unnamed') })
}
