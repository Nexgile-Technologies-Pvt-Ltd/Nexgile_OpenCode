/**
 * The names of the project's event stream. A page follows changes by an event's `type` or `objectType`; both are made
 * from the stored object type of the activity row (`spec_term` is `term` in the stream), so a page that listens for the
 * stored name, or for a name nobody sends, never hears anything, and no type check notices it.
 */
import { describe, expect, it } from 'bun:test'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { streamObjectType, toProjectEvent } from '../events.ts'

const ROOT = join(import.meta.dir, '../../../../../..')

/** The text of the TypeScript sources below `dir`, without the tests. */
function sources(dir: string): Array<{ file: string; text: string }> {
  return readdirSync(join(ROOT, dir), { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile() && /\.tsx?$/.test(entry.name) && !/__tests__/.test(entry.parentPath))
    .map((entry) => ({ file: join(entry.parentPath, entry.name).slice(ROOT.length + 1), text: readFileSync(join(entry.parentPath, entry.name), 'utf8') }))
}

const found = (text: string, pattern: RegExp) => [...text.matchAll(pattern)].map((match) => match[1]!)

describe('names of the project event stream', () => {
  it('gives a term the name pages listen for, not the stored one', () => {
    const row = { id: '7', verb: 'specs.term.updated', objectType: 'spec_term', objectId: 'a', documentId: null, eventType: null, at: new Date(0) }
    expect(toProjectEvent(row)).toMatchObject({ type: 'term.changed', objectType: 'term' })
  })

  it('sends every name a page of the web app listens for', () => {
    const api = sources('apps/platform-api/src')
    const objects = new Set(api.flatMap(({ text }) => found(text, /objectType: '([a-z_]+)'/g)).map(streamObjectType))
    const types = new Set([...objects].map((name) => `${name}.changed`))
    // An event type given by hand, in place of the one made from the object type.
    for (const { text } of api) for (const type of found(text, /'([a-z_]+\.changed)'/g)) types.add(type)
    expect(types.size).toBeGreaterThan(30)

    const unheard = sources('apps/web/src/specs').flatMap(({ file, text }) => [
      ...found(text, /'([a-z_]+\.changed)'/g).filter((type) => !types.has(type)),
      ...found(text, /event\.objectType === '([a-z_]+)'/g).filter((name) => !objects.has(name)),
    ].map((name) => `${file}: ${name}`))
    expect(unheard).toEqual([])
  })
})
