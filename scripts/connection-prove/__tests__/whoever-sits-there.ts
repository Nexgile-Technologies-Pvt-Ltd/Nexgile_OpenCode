/** Answers what the command asks, for a system whose copy takes a key, and says what stands in the copy with the mark of a check. */
import { APPS } from '@nexgile/agent-connectors/all'
import { ROUNDS } from '@nexgile/agent-connectors/proof/rounds'
import type { FakeApps } from '../../../infra/dev/fake-apps.ts'
import { COPIES } from './copies.ts'
import type { Running } from './program.ts'

/** Until the check begins, or the program ends. `name`: what to say as the name of the account, in place of the right one. */
export async function answers(running: Running, copy: string, apps: FakeApps, { name, lasts = true }: { name?: string; lasts?: boolean } = {}): Promise<void> {
  const { system = copy, fields = {}, given = {}, token, finds, before, secret } = COPIES[copy]!
  await before?.(apps)
  const [app, round] = [APPS[system]!, await ROUNDS[system]!()]
  const known = { ...given, ...(await finds?.(apps)) }
  const key = (await token?.(apps)) ?? secret
  const said = [
    ...Object.entries(app.settings ?? {}).map(([field, { title }]) => [title.en, fields[field] ?? ''] as const),
    ...Object.entries(round.asks ?? {}).map(([one, { title }]) => [title.en, known[one] ?? ''] as const),
  ]
  let answered = 0
  let isOver = false
  void running.ended.finally(() => { isOver = true })
  while (!isOver) {
    const screen = running.read()
    if (screen.includes('It begins, as ')) return
    const question = screen.slice(answered).split('\n').at(-1)!
    // every question ends so, and waits
    if (!/(?::|\[y\/N\]|\?) $/.test(question)) {
      await Bun.sleep(5)
      continue
    }
    answered = screen.length
    if (question.includes('type its name')) running.type(name ?? /is "(.*)"\.\n/.exec(screen)![1]!)
    else if (question.includes('not shown')) running.type(key)
    else if (question.includes('[y/N]')) running.type(lasts ? 'y' : 'n')
    else {
      const found = said.find(([title]) => question.startsWith(title))
      if (!found) throw new Error(`Nobody knows what to say to this: ${question}`)
      running.type(found[1])
    }
  }
}

/** It lies in the trash, or is gone. */
const isGone = (value: object): boolean => Object.entries(value).some(([name, one]) => (/^(is_|in_)?(deleted|trashed|trash|archived)(_at)?$/i.test(name) && one !== false && one !== null && !Array.isArray(one)) || (name === 'status' && one === 'trashed'))
/** Every text in the copy that carries the mark of a check and lies in nothing that is deleted there. What the copy writes down about past changes is no thing. */
export function marksIn(apps: FakeApps, copy: string): string[] {
  const { system = copy, service = system } = COPIES[copy]!
  const found: string[] = []
  const walk = (value: unknown): void => {
    // in the text of a page of Notion stand the pages below it, also those in the trash
    if (typeof value === 'string') return void (/nexgile.check.\d/i.test(value.replaceAll(/<page url[^]*?<\/page>/g, '')) && found.push(value))
    if (typeof value !== 'object' || value === null) return
    if (!Array.isArray(value) && isGone(value)) return
    for (const [name, one] of Object.entries(value)) if (!['changes', 'deleted'].includes(name)) walk(one)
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
export function placesIn(apps: FakeApps, copy: string): Place[] {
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
