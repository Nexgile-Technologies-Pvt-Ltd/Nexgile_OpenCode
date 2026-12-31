/** What stands in a copy with the mark of a check, for the tests that look whether anything is left there (RDY-3). */
import type { Apps } from '../fake-apps.ts'
import { COPIES } from './accounts.ts'

/** It lies in the trash, or is gone, or was never finished: nobody sees a file at Slack before `files.completeUploadExternal`. */
const isGone = (value: object): boolean => ('shared' in value && value.shared === false && 'size' in value) || Object.entries(value).some(([name, one]) => (/^(is_|in_)?(deleted|trashed|trash|archived)(_at)?$/i.test(name) && one !== false && one !== null && !Array.isArray(one)) || (name === 'status' && one === 'trashed'))
/** Every text in the copy that carries the mark of a check and lies in nothing that is deleted there. What the copy writes down about past changes is no thing, and neither is a mail that went out, as the notices of Jira are. */
export function marksIn(apps: Apps, copy: string): string[] {
  const { system = copy, service = system } = COPIES[copy]!
  const found: string[] = []
  const walk = (value: unknown): void => {
    // in the text of a page of Notion stand the pages below it, also those in the trash
    if (typeof value === 'string') return void (/nexgile.check.\d/i.test(value.replaceAll(/<page url[^]*?<\/page>/g, '')) && found.push(value))
    if (typeof value !== 'object' || value === null) return
    if (!Array.isArray(value) && isGone(value)) return
    for (const [name, one] of Object.entries(value)) if (!['changes', 'deleted', 'mails', 'notices'].includes(name)) walk(one)
  }
  walk(apps.state(service as never))
  return found
}

/** The names under which a copy says of a thing how it stands. */
const STANDS = /^(is_?|in_?)?(deleted|trashed|trash|archived|removed|state|status|state_?code|cancell?ed|closed|voided|open|active|shared|merged|folder|revoked|ended)(_?at|_?on|_?by)?$/i
const standing = (value: object): string => Object.entries(value).filter(([name, one]) => STANDS.test(name) && (one === null || typeof one !== 'object')).map(([name, one]) => `${name}=${/at$|on$/i.test(name) && one ? 'set' : /^closed$/i.test(name) && one ? 'yes' : one}`).sort().join(' ')
export interface Place {
  place: string
  text: string
  /** The other texts of all that it lies in: of the conversation in which a message stands. */
  around: readonly string[]
}
/**
 * Every text in the copy that carries the mark of a check, with its place and how all that it lies in stands there. A copy keeps much of what is gone: a
 * tombstone, a mail that was sent. So whoever wants to know whether something is left compares it with what a whole check leaves there.
 */
export function placesIn(apps: Apps, copy: string): Place[] {
  const { system = copy, service = system } = COPIES[copy]!
  const found: Place[] = []
  const walk = (value: unknown, place: string, around: readonly string[]): void => {
    if (typeof value === 'string') return void (/nexgile.check.\d/i.test(value) && found.push({ place, text: value, around }))
    if (typeof value !== 'object' || value === null) return
    // "If this method is not called, the uploaded file and associated metadata will be discarded": https://docs.slack.dev/reference/methods/files.completeUploadExternal
    if (service === 'slack' && place === '.files' && !Array.isArray(value) && (value as { shared?: boolean }).shared === false) return
    // Microsoft ends a session with a workbook by itself after some minutes in which nobody uses it: https://learn.microsoft.com/en-us/graph/workbook-best-practice
    if (place === '.excel_sessions') return
    const how = Array.isArray(value) ? '' : standing(value)
    const own = Array.isArray(value) ? around : [...around, ...Object.values(value).filter((one) => typeof one === 'string')]
    for (const [name, one] of Object.entries(value)) walk(one, Array.isArray(value) ? place : `${place}${how && `(${how})`}.${/nexgile.check/i.test(name) ? '*' : name}`, own)
  }
  walk(apps.state(service as never), '', [])
  return found
}
