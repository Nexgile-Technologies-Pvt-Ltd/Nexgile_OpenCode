/** The address of the sheet of connections (LNK-2). */
import { describe, expect, test } from 'bun:test'
import { readSheetName, sheetName, withSheet, sheetOf } from '../../components/sheet-address'
import { boxHash, connectionsPlace, connectionsSheet, documentOfRef } from '../connections-address'

const DOC = '01a2ba2d-7680-7539-8277-9d2d780c6fa4'

describe('the address', () => {
  test('says the thing, the view, the open box and the unfolded groups, and is read back the same', () => {
    for (const place of [
      { of: `document:${DOC}`, view: null, box: null, open: [] },
      { of: `criterion:${DOC}/1.3`, view: 'map', box: null, open: [] },
      { of: `criterion:${DOC}/1.2~2`, view: 'list', box: boxHash('test:1'), open: ['work_item', 'test'] },
      { of: `requirement:${DOC}/REQ-SAV-001`, view: null, box: boxHash('x'), open: [] },
      { of: 'pull_request:github/acme/shop#219', view: null, box: null, open: ['code'] },
    ] as const) {
      const sheet = connectionsSheet(place)!
      expect(connectionsPlace(readSheetName(sheetName(sheet)))).toEqual({ ...place, open: [...place.open] })
      // through a real address too
      expect(connectionsPlace(sheetOf(withSheet('?q=a', sheet)))).toEqual({ ...place, open: [...place.open] })
    }
  })
  test('is short to read for a requirement', () => {
    expect(withSheet('', connectionsSheet({ of: `criterion:${DOC}/1.3` }))).toBe(`?sheet=links:criterion:${DOC}%2F1.3`)
  })
  test('another sheet, no sheet, and what somebody typed are none', () => {
    for (const sheet of [null, { kind: 'item', id: 'SHOP-2' }, { kind: 'links-table', id: 'x:1' }, { kind: 'links', id: '~b00000000' }]) expect(connectionsPlace(sheet)).toBeNull()
    // an unknown kind among the groups is left out
    expect(connectionsPlace({ kind: 'links', id: 'theme:THM-1~gtest.nonsense' })).toEqual({ of: 'theme:THM-1', view: null, box: null, open: ['test'] })
  })
  test('a name that is too long for an address has none', () => {
    expect(connectionsSheet({ of: `pull_request:gitlab/${'a'.repeat(200)}#1` })).toBeNull()
  })
  test('two refs have two hashes', () => {
    const refs = Array.from({ length: 5_000 }, (_, i) => `test:01a2ba2d-7680-7539-8277-${String(i).padStart(12, '0')}`)
    expect(new Set(refs.map(boxHash)).size).toBe(refs.length)
    expect(boxHash('')).toMatch(/^[0-9a-f]{8}$/)
  })
  test('the document of a place, of a page, and of no document', () => {
    expect(documentOfRef(`criterion:${DOC.toUpperCase()}/1.3`)).toEqual({ documentId: DOC, anchor: '1.3' })
    expect(documentOfRef(`requirement:${DOC}/REQ-1`)).toEqual({ documentId: DOC, anchor: 'REQ-1' })
    expect(documentOfRef(`document:${DOC}`)).toEqual({ documentId: DOC, anchor: null })
    expect(documentOfRef(`work_item:${DOC}`)).toBeNull()
  })
})
