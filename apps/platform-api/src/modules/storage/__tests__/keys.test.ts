/** Object keys from ids only, and the file names people give (PLT-17 step 5). */
import { describe, expect, test } from 'bun:test'
import { classPrefix, objectKey, orgPrefix, userPrefix } from '../keys.ts'
import { contentDisposition, OBJECT_KEY, sanitizeFileName } from '../object-store.ts'

const ORG = '0195d8a4-6c1e-7a00-8000-00000000000a'
const USER = '0195d8a4-6c1e-7a00-8000-00000000000b'
const ID = '0195d8a4-6c1e-7a00-8000-00000000000c'

describe('objectKey', () => {
  test('orgs/<org>/<class>/<id>, and users/<user>/personal_export/<id> for a person’s export', () => {
    expect(objectKey({ class: 'dev_demo', orgId: ORG, id: ID })).toBe(`orgs/${ORG}/dev_demo/${ID}`)
    expect(objectKey({ class: 'export', orgId: ORG, id: ID })).toBe(`orgs/${ORG}/export/${ID}`)
    expect(objectKey({ class: 'personal_export', orgId: null, ownerUserId: USER, id: ID })).toBe(`users/${USER}/personal_export/${ID}`)
    for (const k of [objectKey({ class: 'dev_demo', orgId: ORG, id: ID }), objectKey({ class: 'personal_export', orgId: null, ownerUserId: USER, id: ID })]) {
      expect(k).toMatch(OBJECT_KEY)
    }
  })

  test('refuses anything but lower-case ids: no path, no traversal, no other organisation', () => {
    for (const orgId of ['../x', `${ORG}/../${ORG}`, ORG.toUpperCase(), '', 'acme-dev', null]) {
      expect(() => objectKey({ class: 'dev_demo', orgId: orgId as string, id: ID })).toThrow('must be a lower-case UUID')
    }
    expect(() => objectKey({ class: 'dev_demo', orgId: ORG, id: '../../orgs/x' })).toThrow('must be a lower-case UUID')
    expect(() => objectKey({ class: 'personal_export', orgId: null, ownerUserId: null, id: ID })).toThrow('ownerUserId must be a lower-case UUID')
    expect(() => objectKey({ class: 'Bad-Class' as 'dev_demo', orgId: ORG, id: ID })).toThrow('is not a-z and _')
  })

  test('prefixes end with / and name one owner', () => {
    expect(orgPrefix(ORG)).toBe(`orgs/${ORG}/`)
    expect(userPrefix(USER)).toBe(`users/${USER}/`)
    expect(classPrefix(ORG, 'dev_demo')).toBe(`orgs/${ORG}/dev_demo/`)
    expect(() => orgPrefix('')).toThrow()
  })
})

describe('file names', () => {
  test('a path-like name keeps only its last part; a traversal never reaches the key', () => {
    expect(sanitizeFileName(`../../orgs/${ORG}/x`)).toBe('x')
    expect(sanitizeFileName('..\\..\\windows\\evil.exe')).toBe('evil.exe')
    expect(sanitizeFileName('/etc/passwd')).toBe('passwd')
    expect(sanitizeFileName('../..')).toBe('download')
  })

  test('control and bidirectional characters go; Unicode and emoji stay; at most 255 characters', () => {
    expect(sanitizeFileName('a\u0000b\u001fc\u007f.txt')).toBe('abc.txt')
    expect(sanitizeFileName('invoice‮fdp.exe')).toBe('invoicefdp.exe')
    expect(sanitizeFileName('résumé 📄 تقرير.pdf')).toBe('résumé 📄 تقرير.pdf')
    expect([...sanitizeFileName(`${'é'.repeat(300)}.txt`)].length).toBe(255)
    expect(sanitizeFileName('   ')).toBe('download')
  })

  test('Content-Disposition: always an attachment, ASCII fallback and the UTF-8 name', () => {
    expect(contentDisposition(`../../orgs/${ORG}/x`)).toBe(`attachment; filename="x"; filename*=UTF-8''x`)
    expect(contentDisposition('a "quoted" name.txt')).toBe(`attachment; filename="a _quoted_ name.txt"; filename*=UTF-8''a%20%22quoted%22%20name.txt`)
    // A backslash is a path separator (a Windows path): only the last part is kept.
    expect(contentDisposition('C:\\Users\\me\\report.pdf')).toBe(`attachment; filename="report.pdf"; filename*=UTF-8''report.pdf`)
    expect(contentDisposition('résumé.pdf')).toBe(`attachment; filename="r_sum_.pdf"; filename*=UTF-8''r%C3%A9sum%C3%A9.pdf`)
  })
})
