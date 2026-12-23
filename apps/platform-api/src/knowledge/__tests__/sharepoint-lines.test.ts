/** SRC-3.1: what one item of a SharePoint library's list says: the published version, and the lines the sync reads. */
import { describe, expect, test } from 'bun:test'
import { labelsOf, linesOf, ownerOf, publishedOf } from '../connectors/sharepoint.ts'

const file = (more: Record<string, unknown> = {}) => ({
  id: '01FILE',
  name: 'Refunds.docx',
  webUrl: 'https://fabrikam.sharepoint.com/sites/handbook/Documents/Refunds.docx',
  size: 1200,
  eTag: '"{01FILE},3"',
  lastModifiedDateTime: '2026-12-01T10:00:00Z',
  lastModifiedBy: { user: { displayName: 'Mia Member', email: 'mia@fabrikam.test' } },
  parentReference: { driveId: 'b!1', id: '01HR' },
  file: { mimeType: 'application/octet-stream', hashes: { quickXorHash: 'abc=' } },
  ...more,
})

describe('publishedOf', () => {
  test('a number without a minor part is published, 0.x never was, any other has a published one before it', () => {
    for (const [publication, want] of [
      [undefined, { state: 'current' }],
      [{ level: 'published', versionId: '3.0' }, { state: 'current' }],
      [{ level: 'checkout', versionId: '1.0' }, { state: 'current' }],
      [{ versionId: '0.1' }, { state: 'never' }],
      [{ versionId: '0.12' }, { state: 'never' }],
      [{ versionId: '2.1' }, { state: 'earlier', version: '2.0' }],
      [{ versionId: '10.10' }, { state: 'earlier', version: '10.0' }],
      [{ level: 'published' }, { state: 'current' }],
      [{ versionId: 'x' }, { state: 'current' }],
      ['garbage', { state: 'current' }],
    ] as const) expect([publication, publishedOf({ publication })]).toEqual([publication, want])
  })
})

describe('linesOf', () => {
  test('a file: its folder, link, date, who changed it and its content’s version', () => {
    expect(linesOf(file())).toEqual([
      {
        externalId: '01FILE',
        parentId: '01HR',
        name: 'Refunds.docx',
        url: 'https://fabrikam.sharepoint.com/sites/handbook/Documents/Refunds.docx',
        version: 'content:abc=',
        modifiedAt: new Date('2026-12-01T10:00:00Z'),
        modifiedBy: 'Mia Member',
        contentType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        sizeBytes: 1200,
      },
    ])
  })

  test('what Microsoft may leave out: no hash, no person, no date, an app instead of a person', () => {
    expect(linesOf(file({ file: {} }))[0]).toMatchObject({ version: '"{01FILE},3"' })
    expect(linesOf(file({ file: {}, eTag: undefined, lastModifiedBy: undefined, lastModifiedDateTime: 'soon', size: undefined, webUrl: undefined }))[0]).toMatchObject({ version: null, modifiedBy: null, modifiedAt: null, sizeBytes: null, url: null })
    expect(linesOf(file({ lastModifiedBy: { application: { displayName: 'Flow' } } }))[0]).toMatchObject({ modifiedBy: 'Flow' })
  })

  test('a draft: the published version is its version and its size is not said; a file that never was published is left out', () => {
    expect(linesOf(file({ publication: { versionId: '2.3' } }))[0]).toMatchObject({ version: 'published:2.0', sizeBytes: null })
    expect(linesOf(file({ publication: { versionId: '0.3' } }))[0]).toMatchObject({ leftOut: 'not_published', sizeBytes: null })
  })

  test('folders, the library itself, and what is gone', () => {
    expect(linesOf({ id: '01HR', name: 'HR', folder: { childCount: 2 }, parentReference: { id: '01ROOT' } })).toEqual([{ externalId: '01HR', folder: true, name: 'HR', parentId: '01ROOT' }])
    expect(linesOf({ id: '01ROOT', name: 'root', root: {}, folder: {}, parentReference: { id: 'above' } })).toEqual([{ externalId: '01ROOT', folder: true, name: 'root', parentId: null }])
    expect(linesOf({ id: '01FILE', deleted: { state: 'deleted' } })).toEqual([{ externalId: '01FILE', gone: true }])
    expect(linesOf({ id: '01HR', folder: {}, deleted: {} })).toEqual([{ externalId: '01HR', gone: true }])
  })

  test('a notebook is a folder to its sections and a file that is left out; a shortcut is left out; an item without an id says nothing', () => {
    const [folder, notebook] = linesOf({ id: '01NOTE', name: 'Team notes', folder: {}, package: { type: 'oneNote' }, parentReference: { id: '01ROOT' } })
    expect(folder).toEqual({ externalId: '01NOTE', folder: true, name: 'Team notes', parentId: '01ROOT' })
    expect(notebook).toMatchObject({ externalId: '01NOTE', leftOut: 'unsupported_type', contentType: 'application/msonenote' })
    expect(linesOf({ id: '01LINK', name: 'Shared with us', remoteItem: { id: 'x' }, parentReference: { id: '01ROOT' } })).toEqual([expect.objectContaining({ externalId: '01LINK', leftOut: 'unsupported_type' })])
    expect(linesOf({ name: 'x', file: {} })).toEqual([])
  })
})

describe('ownerOf (TRC-5)', () => {
  const said = (fields: unknown, column: string | null = 'Owner') => ownerOf(file({ listItem: { fields } }), column).owner

  test('a column with people names an account of the site, one with several the first of them, any other its words', () => {
    expect(said({ OwnerLookupId: '17' })).toEqual({ ref: '17', name: null })
    expect(said({ OwnerLookupId: 17 as never })).toEqual({ ref: '17', name: null })
    expect(said({ Owner: [{ LookupId: 11, LookupValue: 'Mia Member', Email: 'mia@fabrikam.test' }, { LookupId: 12, LookupValue: 'Ada' }] })).toEqual({ ref: '11', name: 'Mia Member' })
    expect(said({ Owner: ' Head of Billing ' })).toEqual({ ref: null, name: 'Head of Billing' })
  })

  test('an empty one names nobody; without a column, or fields, nothing is said', () => {
    for (const nobody of [{}, { Owner: '' }, { Owner: '  ' }, { Owner: null }, { Owner: [] }, { Other: 'x' }]) expect(said(nobody)).toBeNull()
    expect(said({ OwnerLookupId: '17' }, null)).toBeUndefined()
    expect(ownerOf(file(), 'Owner')).toEqual({})
    expect(linesOf(file({ listItem: { fields: { OwnerLookupId: '17' } } }), null, 'Owner')[0]).toMatchObject({ owner: { ref: '17', name: null } })
    expect(linesOf(file(), null, 'Owner')[0]).not.toHaveProperty('owner')
  })
})

describe('labelsOf (SRC-15)', () => {
  const withFields = (fields: unknown) => file({ listItem: { fields } })
  test('the label by the name its column has; an answer that was asked for it and has none says that there is none', () => {
    expect(labelsOf(withFields({ _DisplayName: ' Highly Confidential ' }), true)).toEqual({ labels: [{ origin: 'microsoft', name: 'Highly Confidential' }] })
    expect(labelsOf(withFields({}), true)).toEqual({ labels: [] })
    expect(labelsOf(withFields({ _DisplayName: '  ' }), true)).toEqual({ labels: [] })
  })
  test('nothing is said when nobody asked, or when the answer has no columns', () => {
    expect(labelsOf(withFields({}), false)).toEqual({})
    for (const item of [file(), file({ listItem: {} }), file({ listItem: { fields: null } }), file({ listItem: 'x' })]) expect(labelsOf(item, true)).toEqual({})
  })
  test('a line has it, and has none of its own when labels are not asked for', () => {
    expect(linesOf(withFields({ _DisplayName: 'Internal' }), null, null, true)[0]).toMatchObject({ labels: [{ origin: 'microsoft', name: 'Internal' }] })
    expect(linesOf(withFields({}))[0]).not.toHaveProperty('labels')
  })
})
