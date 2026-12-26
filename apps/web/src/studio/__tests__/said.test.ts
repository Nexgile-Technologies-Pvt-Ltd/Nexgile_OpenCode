/** What appears by itself reaches a person who does not see it: the rules for every place of a message in Studio (#1655). */
import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { renderToStaticMarkup } from 'react-dom/server'
import { createElement as h } from 'react'
import { SaidHere } from '../changes/parts'
import { notNow } from '../not-now'

const STUDIO = join(import.meta.dir, '..')
const files = [...new Bun.Glob('**/*.tsx').scanSync({ cwd: STUDIO })].filter((path) => !path.includes('__tests__')).map((path) => ({ path, text: readFileSync(join(STUDIO, path), 'utf8') }))
/** Each opening tag with this role, as it is written. */
const statusTags = (text: string): string[] => [...text.matchAll(/<\w+[^<>]*\srole="status"[^<>]*/g)].map(([tag]) => tag)

describe('a place for messages', () => {
  test('is there while it is empty: `empty:hidden` takes it from a screen reader until its words come', () => {
    expect(files.flatMap(({ path, text }) => statusTags(text).filter((tag) => /\bempty:hidden\b/.test(tag)).map((tag) => `${path}: ${tag}`))).toEqual([])
  })
  test('does not come together with its words (`SaidHere` stands around what comes)', () => {
    expect(files.flatMap(({ path, text }) => [...text.matchAll(/&&\s*\(?\s*<\w+[^<>]*\srole="status"[^<>]*/g)].map(([tag]) => `${path}: ${tag}`))).toEqual([])
  })
  test('these rules read what is written: the source has such places', () => {
    expect(files.flatMap(({ text }) => statusTags(text)).length).toBeGreaterThan(15)
  })
  test('empty, it is only out of sight', () => {
    expect(renderToStaticMarkup(h(SaidHere, null, false))).toBe('<div role="status" class="min-w-0 empty:sr-only"></div>')
  })
})

describe('a button that its own press can lock', () => {
  test('says so, does nothing, and is not `disabled`, which would take the focus from it', () => {
    let pressed = 0
    const on = notNow(false, () => { pressed += 1 })
    expect(on['aria-disabled']).toBeUndefined()
    on.onClick()
    expect(pressed).toBe(1)
    const off = notNow(true, () => { pressed += 1 })
    expect(off['aria-disabled']).toBe(true)
    off.onClick()
    expect(pressed).toBe(1)
    expect('disabled' in off).toBe(false)
  })
})
