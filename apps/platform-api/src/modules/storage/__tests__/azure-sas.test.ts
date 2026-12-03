/**
 * The user delegation SAS of the `azure-blob` driver (PLT-19). The three signatures below were made by Microsoft's
 * `@azure/storage-blob` 12.29.1 (`generateBlobSASQueryParameters` with a user delegation key, sv 2023-11-03) from the
 * same inputs, outside this repository; the key is a test key, not one any service issued.
 */
import { describe, expect, test } from 'bun:test'
import { AZURE_STORAGE_VERSION, parseUserDelegationKey, sasTime, userDelegationSas, userDelegationSasParts, type SasRequest } from '../azure-sas.ts'

const key = {
  signedOid: '5d0a8c2f-3b6e-4f19-a7d4-91e2c3b4a5f6',
  signedTid: '7f3c1b8e-0d4a-4c2e-9a51-3e6b2f0c9d11',
  signedStart: '2026-12-03T09:45:00Z',
  signedExpiry: '2026-12-04T10:00:00Z',
  signedService: 'b',
  signedVersion: '2025-11-05',
  value: Buffer.from('0123456789abcdef0123456789abcdef').toString('base64'),
}
const blob = 'orgs/0b1c2d3e-4f50-6172-8394-a5b6c7d8e9f0/upload/9a8b7c6d-5e4f-4321-8765-0fedcba98765'
const base = { account: 'nexgilestandin', container: 'nexgile-objects', key }

const VECTORS: Array<{ name: string; request: SasRequest; sig: string }> = [
  {
    name: 'read with answer headers over https',
    request: { ...base, blob, permissions: 'r', expiry: new Date('2026-12-03T10:05:00Z'), protocol: 'https', contentDisposition: `attachment; filename="r_sum_ _final_.txt"; filename*=UTF-8''r%C3%A9sum%C3%A9%20%22final%22.txt`, contentType: 'text/plain' },
    sig: '97cssopbv6QZ6+11NbjK9iDYsG1uMMf0VfCgfROBW5c=',
  },
  {
    name: 'read of a version (sr=bv, the version id signed in the snapshot slot)',
    request: { ...base, blob, permissions: 'r', expiry: new Date('2026-12-04T09:00:00Z'), protocol: 'https', versionId: '2026-12-03T09:59:58.1234567Z', contentDisposition: `attachment; filename="a.txt"; filename*=UTF-8''a.txt`, contentType: 'application/pdf' },
    sig: '/0WL8ZilM6yd7F5PoSseZtH76fEVQQlgilmDZmn/n/k=',
  },
  {
    name: 'create and write over http (an emulator)',
    request: { ...base, blob: 'users/0b1c2d3e-4f50-6172-8394-a5b6c7d8e9f0/personal_export/9a8b7c6d-5e4f-4321-8765-0fedcba98765', permissions: 'cw', expiry: new Date('2026-12-03T10:15:00Z') },
    sig: '8q4V45icyWKziXUjZReJL5M/3Tuzgd/XdWUWG+vCvHQ=',
  },
]

describe('user delegation SAS (PLT-19)', () => {
  for (const v of VECTORS) {
    test(`the signature Azure's SDK makes: ${v.name}`, () => {
      const query = new URLSearchParams(userDelegationSas(v.request))
      expect(query.get('sig')).toBe(v.sig)
    })
  }

  test('the query: every field Azure reads, percent-encoded; the version id beside the SAS; no start time', () => {
    const v = VECTORS[1] as (typeof VECTORS)[number]
    const raw = userDelegationSas(v.request)
    expect(raw.startsWith('versionid=2026-12-03T09%3A59%3A58.1234567Z&sv=2023-11-03&spr=https&se=2026-12-04T09%3A00%3A00Z&sr=bv&sp=r&')).toBe(true)
    const q = new URLSearchParams(raw)
    expect(Object.fromEntries([...q].filter(([k]) => k !== 'sig'))).toEqual({
      versionid: '2026-12-03T09:59:58.1234567Z',
      sv: AZURE_STORAGE_VERSION,
      spr: 'https',
      se: '2026-12-04T09:00:00Z',
      sr: 'bv',
      sp: 'r',
      skoid: key.signedOid,
      sktid: key.signedTid,
      skt: key.signedStart,
      ske: key.signedExpiry,
      sks: 'b',
      skv: '2025-11-05',
      rscd: `attachment; filename="a.txt"; filename*=UTF-8''a.txt`,
      rsct: 'application/pdf',
    })
    // spaces and quotes are percent-encoded, never `+`
    expect(raw).toContain('rscd=attachment%3B%20filename%3D%22a.txt%22')
    expect(raw).not.toContain('st=')
    // the key's value is never in the URL
    expect(raw).not.toContain(encodeURIComponent(key.value))
  })

  test('the string to sign: 24 lines in the 2020-12-06 layout', () => {
    const { stringToSign } = userDelegationSasParts(VECTORS[2]!.request)
    const lines = stringToSign.split('\n')
    expect(lines).toHaveLength(24)
    expect(lines[0]).toBe('cw')
    expect(lines[3]).toBe('/blob/nexgilestandin/nexgile-objects/users/0b1c2d3e-4f50-6172-8394-a5b6c7d8e9f0/personal_export/9a8b7c6d-5e4f-4321-8765-0fedcba98765')
    expect(lines.slice(14, 18)).toEqual(['', '2023-11-03', 'b', ''])
  })

  test('sasTime drops the fraction; a delegation key answer is read, a short one is refused', () => {
    expect(sasTime(new Date('2026-12-03T10:00:00.987Z'))).toBe('2026-12-03T10:00:00Z')
    const answer = `<?xml version="1.0" encoding="utf-8"?><UserDelegationKey><SignedOid>${key.signedOid}</SignedOid><SignedTid>${key.signedTid}</SignedTid><SignedStart>${key.signedStart}</SignedStart><SignedExpiry>${key.signedExpiry}</SignedExpiry><SignedService>b</SignedService><SignedVersion>2025-11-05</SignedVersion><Value>${key.value}</Value></UserDelegationKey>`
    expect(parseUserDelegationKey(answer)).toEqual(key)
    expect(parseUserDelegationKey(answer.replace(/<Value>[^<]*<\/Value>/, ''))).toBeNull()
    expect(parseUserDelegationKey('<Error><Code>AuthorizationPermissionMismatch</Code></Error>')).toBeNull()
  })
})
