/** The one list of what can be turned on. A new part that says too little about itself fails here. */
import { describe, expect, test } from 'bun:test'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { PARTS_PAGES, readPage, writtenPage } from '../../../scripts/parts-page.ts'
import { AREA_PART_NAMES, AREA_PARTS, type AreaPart, isAreaPart, partsOver, partsUnder, STUDIO_GROUPS, TRIED_WITH } from '../index.ts'

const GUIDES = join(import.meta.dir, '../../../../../docs/agents')
const PARTS: ReadonlyArray<[string, AreaPart]> = Object.entries(AREA_PARTS)
const GROUPS = Object.entries(STUDIO_GROUPS)
/** Every text of an entry, with the way to it. */
const textsIn = (value: unknown, path = ''): Array<[path: string, text: string]> =>
  typeof value === 'string' ? [[path, value]] : value !== null && typeof value === 'object' ? Object.entries(value).flatMap(([name, one]) => textsIn(one, `${path}.${name}`)) : []
/** When the first of the parts was there: nothing was tried before, and nothing on a day to come. */
const FIRST_DAY = '2026-12-28'

test('each part of an area and each group of Studio says what it is, what it needs and how it was tried, and none of them has gone', () => {
  // a new one needs nothing here
  expect(PARTS.length).toBeGreaterThanOrEqual(35)
  expect(GROUPS.length).toBeGreaterThanOrEqual(17)
  const today = new Date().toISOString().slice(0, 10)
  for (const [name, { title, does, tried, guide }] of [...PARTS, ...GROUPS]) {
    for (const [path, text] of [...textsIn(title, 'title'), ...textsIn(does, 'does'), ...textsIn(tried.how, 'how')]) {
      expect({ name, path, isText: text.trim() === text && text.length > 2 }).toEqual({ name, path, isText: true })
      if (path !== 'title' && !path.startsWith('title.')) expect({ name, path, end: text.at(-1) }).toEqual({ name, path, end: '.' })
    }
    expect(TRIED_WITH).toContain(tried.with)
    expect({ name, isDay: !Number.isNaN(Date.parse(tried.on)) && tried.on >= FIRST_DAY && tried.on <= (today > FIRST_DAY ? today : FIRST_DAY) }).toEqual({ name, isDay: true })
    expect({ name, guide: existsSync(join(GUIDES, `${guide}.md`)) }).toEqual({ name, guide: true })
  }
})

test('each group of Studio says what is not there while it is off, before somebody turns it off', () => {
  for (const [name, { off }] of GROUPS) expect({ name, isSentence: /^[A-Z].{30,}\.$/.test(off), isPlain: !/deleted? .*(row|table)|route|flag/i.test(off) }).toEqual({ name, isSentence: true, isPlain: true })
})

test('no two of them have the same name or the same sentence', () => {
  for (const words of [
    ...(['en', 'de'] as const).map((language) => PARTS.flatMap(([, { title, does }]) => [title[language], does[language]])),
    GROUPS.flatMap(([, { title, does, off }]) => [title, does, off]),
  ]) expect(words.filter((one, index) => words.indexOf(one) !== index)).toEqual([])
})

test('what was tried with a made-up service says so in its sentence', () => {
  for (const [name, { tried: { with: way, how } }] of [...PARTS, ...GROUPS]) if (way === 'made_up') expect({ name, how: textsIn(how).every(([, text]) => /made-up|nachgebaut/i.test(text)) }).toEqual({ name, how: true })
})

test('no text names an address, a key or an account', () => {
  for (const [name, entry] of [...PARTS, ...GROUPS]) for (const [path, text] of textsIn(entry)) expect({ name, path, text: /@|https?:|[\w-]{24,}/.test(text) ? text : '' }).toEqual({ name, path, text: '' })
})

describe('what stands on what', () => {
  test('each name is one of the list, and none stands on itself, also not over others', () => {
    for (const [name, { under = [], beside = [] }] of PARTS) {
      for (const one of [...under, ...beside]) expect({ name, one, is: isAreaPart(one) && one !== name }).toEqual({ name, one, is: true })
      expect(beside.filter((one) => under.includes(one))).toEqual([])
    }
    // A circle would never end here
    for (const name of AREA_PART_NAMES) expect(partsUnder(name)).not.toContain(name)
  })

  test('the lowest comes first, and going off looks the other way', () => {
    expect(partsUnder('channels')).toEqual(['chat'])
    expect(partsUnder('chat')).toEqual([])
    expect(partsOver('knowledge')).toEqual(['knowledge_facts', 'outside_index'])
    expect(partsOver('runs')).toEqual(['run_questions'])
    expect(partsOver('tours')).toEqual([])
  })

  test('the groups of Studio name parts of an area that exist', () => {
    for (const [name, { parts = [] }] of GROUPS) for (const one of parts) expect({ name, one, is: isAreaPart(one) }).toEqual({ name, one, is: true })
  })
})

test('the tables of the guide are those of this list: after a change run "bun run docs"', () => {
  for (const page of PARTS_PAGES) expect({ page, isNew: writtenPage(readPage(page)) === readPage(page) }).toEqual({ page, isNew: true })
  const [runtime, newParts] = PARTS_PAGES.map(readPage)
  expect(runtime).toContain('<!-- parts -->\n| Name |')
  expect(newParts).toContain('<!-- groups -->\n| Group |')
})
