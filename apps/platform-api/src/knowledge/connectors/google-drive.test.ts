/** SRC-12 (#915): what a line of Drive's lists says of a file, without a server. The rest is `knowledge-google-drive.integration.ts`. */
import { describe, expect, test } from 'bun:test'
import { linesOf } from './google-drive.ts'

const DRIVE = '0ADrive'
const file = (over: object = {}) => ({
  id: 'f1', name: 'Rates.pdf', mimeType: 'application/pdf', driveId: DRIVE, parents: ['d1'], trashed: false, createdTime: '2026-01-02T03:04:05.000Z', modifiedTime: '2026-02-03T04:05:06.000Z',
  md5Checksum: 'aa', size: '2048', webViewLink: 'https://drive.google.com/file/d/f1', lastModifyingUser: { displayName: 'Mia Member' }, capabilities: { canDownload: true, canListChildren: false }, ...over,
})
const line = (over?: object) => linesOf(file(over), DRIVE)[0] as Record<string, unknown> | undefined

describe('a file of a list', () => {
  test('an uploaded one: its folder, link, size, date and who changed it', () => {
    expect(linesOf(file(), DRIVE)).toEqual([{ externalId: 'f1', name: 'Rates.pdf', contentType: 'application/pdf', parentId: 'd1', url: 'https://drive.google.com/file/d/f1', version: 'md5:aa', modifiedAt: new Date('2026-02-03T04:05:06.000Z'), modifiedBy: 'Mia Member', sizeBytes: 2048 }])
  })

  test('its version is that of its bytes, so a new name or a new date alone is none; a Doc has only its date', () => {
    expect(line({ name: 'New.pdf', modifiedTime: '2026-03-04T05:06:07.000Z' })).toMatchObject({ name: 'New.pdf', version: 'md5:aa' })
    expect(line({ md5Checksum: 'bb' })!.version).toBe('md5:bb')
    expect(line({ mimeType: 'application/vnd.google-apps.document', md5Checksum: undefined })!.version).toBe('changed:2026-02-03T04:05:06.000Z')
  })

  test('Docs, Sheets and Slides get the ending of the file they are written as, once; their size there is not that of the file', () => {
    for (const [kind, ending] of [['document', 'docx'], ['spreadsheet', 'xlsx'], ['presentation', 'pptx']] as const) {
      const mimeType = `application/vnd.google-apps.${kind}`
      expect(line({ name: 'Rates', mimeType, size: '1024' })).toMatchObject({ name: `Rates.${ending}`, sizeBytes: null })
      expect(line({ name: `Rates.${ending.toUpperCase()}`, mimeType })!.name).toBe(`Rates.${ending.toUpperCase()}`)
      expect(line({ name: 'Rates.pdf', mimeType })!.name).toBe(`Rates.pdf.${ending}`)
    }
  })

  test('a form or a shortcut is left out, also when its name ends like a file that could be read', () => {
    for (const kind of ['form', 'shortcut', 'drawing', 'site', 'map', 'script']) {
      const mimeType = `application/vnd.google-apps.${kind}`
      expect(line({ name: 'Survey.pdf', mimeType, md5Checksum: undefined })).toMatchObject({ contentType: mimeType, leftOut: 'unsupported_type' })
    }
    expect(line({ capabilities: { canDownload: false } })).toMatchObject({ leftOut: 'blocked' })
  })

  test('in the bin or in another drive: gone from this one', () => {
    const gone = [{ externalId: 'f1', gone: true }]
    expect(linesOf(file({ trashed: true }), DRIVE)).toEqual(gone as never)
    expect(linesOf(file({ driveId: '0AOther' }), DRIVE)).toEqual(gone as never)
    expect(linesOf(file({ mimeType: 'application/vnd.google-apps.folder', driveId: '0AOther', capabilities: { canListChildren: true } }), DRIVE)).toEqual(gone as never)
  })

  test('nothing for the drive itself and for a line without an id; a size, a date or a name that is none is not taken', () => {
    expect([linesOf(file({ id: DRIVE }), DRIVE), linesOf(file({ id: null }), DRIVE), linesOf({}, DRIVE)]).toEqual([[], [], []])
    expect(line({ size: '-1', modifiedTime: 'yesterday', name: '', parents: 'd1', webViewLink: null, lastModifyingUser: 'Mia' })).toMatchObject({ name: '-.pdf', sizeBytes: null, modifiedAt: null, parentId: DRIVE, url: null, modifiedBy: null })
  })
})
