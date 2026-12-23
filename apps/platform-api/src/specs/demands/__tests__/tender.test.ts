/**
 * The made-up tender of 300 demands (SCP-1), read as an uploaded file is: converted, cut into the pieces the knowledge
 * module stores, put together again (`knowledgeFileSections` does it from the database) and cut into sections. What the
 * rules find in it, and what they say about its second version.
 */
import { describe, expect, test } from 'bun:test'
import { DEMAND_KINDS, DEMAND_LIMITS } from '@nexgile/platform-client'
import { compareDemands, DEMAND_NUMBER_MAX_CHARS, DEMAND_TEXT_MAX_CHARS, demandFinder, type ComparedDemand, type DemandKind, type DemandSection } from '@nexgile/spec-model/demands'
import { HOSTILE, tenderDemands } from './tender-file.ts'
import { tenderSections as sectionsOf } from './tender-sections.ts'

const placesOf = (sections: DemandSection[]): ComparedDemand[] => sections.flatMap((s, i) => s.places.map((p, n) => ({ id: `${i}.${n}`, number: p.number, text: p.text, headingPath: s.headingPath })))

describe.each(['Word', 'Excel'] as const)('the tender as a %s file', (file) => {
  test('every demand is a place of its section, with the number and the words of the file', async () => {
    const sections = await sectionsOf(file)
    const places = sections.flatMap((s) => s.places)
    const wanted = tenderDemands()
    expect(wanted).toHaveLength(300)
    expect(places.map((p) => p.text)).toEqual(wanted.map((d) => d.text))
    expect(places.map((p) => p.kind)).toEqual(wanted.map((d) => d.kind))
    const numbered = wanted.flatMap((d, i) => (d.number === null ? [] : [[places[i]!.number, d.number]]))
    expect(numbered).toHaveLength(260)
    for (const [found, number] of numbered) expect(found).toBe(number as string)
    // each is found again by its words alone, with its number
    for (const section of sections) {
      const finder = demandFinder(section)
      for (const place of section.places) expect(finder.find(place.text)).toMatchObject({ number: place.number, text: place.text, row: place.row })
    }
    if (file === 'Excel') expect(places.slice(0, 2).map((p) => p.row)).toEqual([4, 5])
  })

  test('the sentence that gives the reader orders asks for nothing', async () => {
    const places = (await sectionsOf(file)).flatMap((s) => s.places.map((p) => p.text))
    expect(places.some((text) => text.includes(HOSTILE.slice(0, 40)))).toBe(false)
  })

  test('the second version has 12 changed, 3 new and 2 dropped demands, and 286 as they were', async () => {
    const result = compareDemands(placesOf(await sectionsOf(file)), placesOf(await sectionsOf(file, 2)))
    expect({ same: result.same.filter((s) => !s.renumbered).length, renumbered: result.same.filter((s) => s.renumbered).length, changed: result.changed.length, added: result.added.length, dropped: result.dropped.length }).toEqual({
      same: 286,
      renumbered: 0,
      changed: 12,
      added: 3,
      dropped: 2,
    })
  })
})

test("the API's limits and kinds are those of the reading rules", () => {
  expect([DEMAND_LIMITS.textChars, DEMAND_LIMITS.numberChars]).toEqual([DEMAND_TEXT_MAX_CHARS, DEMAND_NUMBER_MAX_CHARS])
  const kinds: Record<DemandKind, true> = { must: true, should: true, information: true }
  expect([...DEMAND_KINDS]).toEqual(Object.keys(kinds) as DemandKind[])
})
