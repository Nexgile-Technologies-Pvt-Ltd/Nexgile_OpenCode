/**
 * What a system says itself: `deceased: true`, `dateOfDeath: 2026-12-03`, `status: verstorben`, or a note "customer has died, see ticket 812". An agent reads it
 * between forty other fields, and writes a reminder. Pure.
 */
import { withoutAccents } from '../danger/words.ts'
import type { Json } from '../schema/values.ts'
import { deathsIn } from './index.ts'

type JsonObject = { [key: string]: Json }
export interface DeadRecord {
  /** The name of the field that says it. */
  field: string
  /** The record of this person: everything in it, and the values beside it one level up. */
  about: JsonObject
}

/** `isDeceased`, `date_of_death`, `Sterbedatum` and `Deceased__c` as their words. */
const wordsOf = (name: string): string => withoutAccents(name).replace(/(\p{Ll})(\p{Lu})/gu, '$1 $2').toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean).join(' ').replace(/ c$/u, '')
const SAYS = /^(?:(?:is|was|has|ist|est|es|e|customer|person|client|kunde|client) )?(?:deceased|dead|died|passed away|verstorben|gestorben|decede|decedee|fallecido|fallecida|deceduto|deceduta|overleden|falecido|falecida|zmarly|zmarla)(?: (?:on|at|am|le|el|il|op|em|flag|boolean|date|date time|datetime|indicator|yn|since|seit))?$|^(?:date|day|datum|fecha|data|time) (?:(?:of|de|del|di|du|do|da|van) )?(?:death|deces|fallecimiento|defuncion|decesso|morte|overlijden|falecimento|obito|zgonu|dod)$|^(?:death|sterbe|todes|overlijdens) ?(?:date|day|datum|tag)$|^(?:sterbedatum|todesdatum|todestag|overlijdensdatum|dod|deathdate|dateofdeath)$/u
const IS_STATE = /(?:^| )(?:status|state|stage|zustand|stand|statut|etat|estado|stato|reason|grund|motif|motivo|type|typ|kind|category|segment|flag|flags|tags?|labels?|marker|kennzeichen|sperrgrund|block|blocked|lifecycle)(?: |$)/u
const DEAD = /(?<!\p{L})(?:deceased|passed away|verstorben\p{L}?|decede\p{L}?|fallecid[oa]|decedut[oa]|overleden|falecid[oa]|zmarl[ya])(?!\p{L})/u
const IS_NOTE = /(?:^| )(?:note|notes|notiz|notizen|remark|remarks|comment|comments|bemerkung|bemerkungen|hinweis|hinweise|memo|info|infos|description|beschreibung|kommentar|kommentare|alert|warning|warnung|observaciones|notas?|remarques?|opmerking|opmerkingen|uwagi)(?: |$)/u
/** Somebody has written these words, and they say it of somebody else: a letter, and no record. */
const WROTE = /^(?:from|sender|author|absender|von|verfasser|requester|reporter|submitter|reply to|from email|from name)$/u
/** Nothing stands there, or "no". */
const SAYS_NO = /^(?:|no|n|false|0|nein|non|nee|nao|nie|none|null|nil|unknown|unbekannt|alive|lebt|-+|n\/?a|0000-00-00.*|0001-01-01.*|1900-01-01.*|9999-12-31.*)$/u
/** So much of one answer is looked at. A list of ten thousand customers is none that somebody writes to one by one. */
const MOST_RECORDS = 5_000
const MOST_NOTES = 200
const LONGEST_NOTE = 2_000
const DEEPEST = 12

const names = new Map<string, Kind>()
/** An answer has the same twenty names in each of its rows. */
type Kind = 'says' | 'state' | 'note' | 'wrote' | null
function kindOf(name: string): Kind {
  const known = names.get(name)
  if (known !== undefined) return known
  const words = name.length > 60 ? '' : wordsOf(name)
  const kind: Kind = SAYS.test(words) ? 'says' : IS_STATE.test(words) ? 'state' : IS_NOTE.test(words) ? 'note' : WROTE.test(words) ? 'wrote' : null
  if (names.size > 5_000) names.clear()
  names.set(name, kind)
  return kind
}

const isSaid = (value: Json): boolean => value === true || (typeof value === 'number' && value !== 0) || (typeof value === 'string' && !SAYS_NO.test(withoutAccents(value).trim().toLowerCase()))
const isPlain = (value: Json | undefined): value is string | number | boolean => typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean'

/** The records of an answer that say that their person has died, each once. `year`: that of today. */
export function deadRecords(value: Json, { year }: { year: number }): DeadRecord[] {
  const found: DeadRecord[] = []
  let [records, notes] = [0, 0]
  const saysIt = (name: string, one: Json, isLetter: () => boolean): boolean => {
    const kind = kindOf(name)
    if (kind === null || kind === 'wrote' || one === null) return false
    if (kind === 'says') return isSaid(one)
    const texts = (Array.isArray(one) ? one : [one]).filter((text): text is string => typeof text === 'string')
    if (kind === 'state') return texts.some((text) => text.length <= 60 && DEAD.test(withoutAccents(text).toLowerCase()) && !/(?<!\p{L})(?:not|nicht|pas|no|non|niet|nao|nie)(?!\p{L})/u.test(withoutAccents(text).toLowerCase()))
    return !isLetter() && texts.some((text) => text.length <= LONGEST_NOTE && notes++ < MOST_NOTES && deathsIn(text, { year }).length > 0)
  }
  const look = (one: Json, above: JsonObject, depth: number): void => {
    if (depth > DEEPEST || records > MOST_RECORDS || one === null || typeof one !== 'object') return
    if (Array.isArray(one)) {
      for (const item of one) look(item, above, depth + 1)
      return
    }
    records++
    const entries = Object.entries(one)
    const says = entries.find(([name, item]) => saysIt(name, item, () => entries.some(([other, by]) => by !== null && kindOf(other) === 'wrote')))
    if (says) {
      found.push({ field: says[0], about: { ...above, ...one } })
      return
    }
    const here = Object.fromEntries(entries.filter(([, item]) => isPlain(item)))
    for (const [, item] of entries) look(item, here, depth + 1)
  }
  look(value, {}, 0)
  return found
}
