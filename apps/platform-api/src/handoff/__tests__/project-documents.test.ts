/** HND-02: which of the project's own documents a cloud run's thread gets with its task. */
import { describe, expect, test } from 'bun:test'
import { holdsAlways, namesDocument } from '../project-documents.ts'

describe('namesDocument', () => {
  const service = { name: 'water-notices-service', title: 'Water notices service' }

  test('a title of several words, however it is quoted, wrapped or written', () => {
    for (const text of ['see the system design "Water notices service" (Interfaces)', 'as in Water\nnotices  service, Data models', 'WATER NOTICES SERVICE.', '**Water notices service**:']) expect({ text, named: namesDocument(text, service) }).toEqual({ text, named: true })
  })

  test('its file, in a path or alone, and not a longer name that holds it', () => {
    expect(namesDocument('[Data models](../../steering/water-notices-service.md#data-models)', service)).toBe(true)
    expect(namesDocument('`water-notices-service.md`', service)).toBe(true)
    expect(namesDocument('my-water-notices-service.md', service)).toBe(false)
    expect(namesDocument('water-notices-service.mdx', service)).toBe(false)
    // the bare name is a folder, a host or an application as often as the document
    expect(namesDocument('deploy water-notices-service to the test city', service)).toBe(false)
  })

  test('not a part of other words', () => {
    expect(namesDocument('the Water notices services of the city', service)).toBe(false)
    expect(namesDocument('Wastewater notices service', service)).toBe(false)
  })

  test('a title of one word only in quotes, bold, code or as a link', () => {
    const tech = { name: 'tech', title: 'Technology' }
    expect(namesDocument('The technology of the service is Java.', tech)).toBe(false)
    for (const text of ['see "Technology"', 'see “Technology”', 'see **Technology**', '[Technology](../x)', 'see `technology`']) expect({ text, named: namesDocument(text, tech) }).toEqual({ text, named: true })
  })

  test('titles with signs of a pattern, in other scripts, or empty', () => {
    expect(namesDocument('Follow "Fees (2026) + fines?" here', { name: null, title: 'Fees (2026) + fines?' })).toBe(true)
    expect(namesDocument('siehe Übergabe der Straßen.', { name: null, title: 'Übergabe der Straßen' })).toBe(true)
    expect(namesDocument('参照「水道 通知」', { name: null, title: '水道 通知' })).toBe(true)
    expect(namesDocument('anything', { name: null, title: '  ' })).toBe(false)
  })
})

describe('holdsAlways', () => {
  const front = (inclusion: string) => `---\ninclusion: ${inclusion}\nkind: x\n---\n\n# Text`
  test("the front matter's inclusion; without one a steering or product document holds for all work, a system design does not", () => {
    for (const kind of ['steering', 'product', 'system_design']) {
      expect(holdsAlways(kind, front('always'))).toBe(true)
      for (const other of ['manual', 'auto', 'fileMatch']) expect({ kind, other, always: holdsAlways(kind, front(other)) }).toEqual({ kind, other, always: false })
    }
    expect(holdsAlways('steering', '# Rules\n\ninclusion: manual')).toBe(true)
    expect(holdsAlways('product', '# Product')).toBe(true)
    expect(holdsAlways('system_design', '# Billing service')).toBe(false)
  })
})
