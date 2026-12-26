/** The pure parts of signatures (SGN-11): the seal, the printed moment, where a request stands, and the parts of files. */
import { describe, expect, test } from 'bun:test'
import { SIGNATURE_LIMITS } from '@nexgile/platform-client'
import { documentTree, parseSpecMarkdown } from '@nexgile/spec-editor'
import { translator } from '../../doc-files/words.ts'
import { signaturesFile, signerWords, withSignatures, type PrintedSignature } from '../print.ts'
import { localMoment, printedMoment, sealOf, sealState, type SealKeys, type SignatureRecord } from '../record.ts'
import { pageOf, requireMeaning, signInAgainUrl, signingState } from '../requests.ts'
import type { SignatureRow } from '../store.ts'

const T0 = Date.parse('2026-12-23T15:26:12.345Z')
const at = (seconds: number) => new Date(T0 + seconds * 1000)
const SHA = 'a'.repeat(64)

const record: SignatureRecord = {
  id: 'id', orgId: 'org', specId: 'spec', phase: 'design', approvalId: 'approval', printedName: 'Kim Example', guestDomain: null, signedFor: null, meaning: 'Approver',
  signedAt: at(0), signedLocal: '2026-12-23T20:56:12+05:30', timeZone: 'Asia/Kolkata', method: 'account', provedAt: at(-20), sessionId: 'session',
  text: { documentId: 'doc', versionId: 'version', revision: 3, sha256: SHA },
  contracts: [{ name: 'orders.yaml', documentId: 'c', versionId: 'cv', revision: 1, sha256: 'b'.repeat(64) }],
}

describe('the seal', () => {
  const keys: SealKeys = [Buffer.alloc(32, 1)]

  test('covers every field of the record', () => {
    const { seal, sealKey } = sealOf(keys, record)
    expect(sealState(keys, record, seal, sealKey)).toBe('intact')
    const changed: Array<Partial<SignatureRecord>> = [
      { id: 'x' }, { orgId: 'x' }, { specId: 'x' }, { phase: 'tasks' }, { approvalId: 'x' }, { printedName: 'Kim Exampel' }, { guestDomain: 'x.test' }, { signedFor: 'Olivia' }, { meaning: 'Author' },
      { signedAt: at(1) }, { signedLocal: '2026-12-23T20:56:13+05:30' }, { timeZone: 'UTC' }, { method: 'email_code' }, { provedAt: at(-21) }, { sessionId: 'x' },
      { text: { ...record.text, documentId: 'x' } }, { text: { ...record.text, versionId: 'x' } }, { text: { ...record.text, revision: 4 } }, { text: { ...record.text, sha256: 'c'.repeat(64) } },
      { contracts: [] }, { contracts: [{ ...record.contracts[0]!, name: 'x' }] }, { contracts: [{ ...record.contracts[0]!, sha256: SHA }] },
    ]
    expect(new Set(changed.flatMap((c) => Object.keys(c)))).toEqual(new Set(Object.keys(record)))
    for (const change of changed) expect([change, sealState(keys, { ...record, ...change }, seal, sealKey)]).toEqual([change, 'changed'])
    expect(sealState(keys, record, Buffer.alloc(32), sealKey)).toBe('changed')
    expect(sealState(keys, record, seal.subarray(1), sealKey)).toBe('changed')
  })

  test('an earlier key still tells; without the key nobody can say', () => {
    const { seal, sealKey } = sealOf(keys, record)
    const next = Buffer.alloc(32, 2)
    expect(sealState([next, ...keys], record, seal, sealKey)).toBe('intact')
    expect(sealState([next, ...keys], { ...record, meaning: 'x' }, seal, sealKey)).toBe('changed')
    expect(sealState([next], record, seal, sealKey)).toBe('unknown')
  })
})

describe('the moment', () => {
  test('is on the clock where they signed, with its offset', () => {
    expect(localMoment(at(0), 'Asia/Kolkata')).toBe('2026-12-23T20:56:12+05:30')
    expect(localMoment(at(0), 'UTC')).toBe('2026-12-23T15:26:12+00:00')
    expect(localMoment(at(0), 'America/St_Johns')).toBe('2026-12-23T11:56:12-03:30')
    // midnight is 00, not 24, and the clock of the summer is another one
    expect(localMoment(new Date('2026-07-01T22:00:00Z'), 'Europe/Berlin')).toBe('2026-07-02T00:00:00+02:00')
    expect(localMoment(new Date('2026-12-31T23:30:00Z'), 'Europe/Berlin')).toBe('2027-01-01T00:30:00+01:00')
    for (const zone of ['Mars/Olympus', '', '<b>']) expect(localMoment(at(0), zone)).toBeNull()
    expect(printedMoment({ signedLocal: '2026-12-23T20:56:12+05:30', timeZone: 'Asia/Kolkata' })).toBe('2026-12-23 20:56:12 +05:30 (Asia/Kolkata)')
  })
})

describe('a request', () => {
  const row = { createdAt: at(0), expiresAt: at(SIGNATURE_LIMITS.requestMinutes * 60), closedAt: null, signed: false, spent: false }
  const session = { sessionId: 's', createdAt: at(30), provedAt: at(30), signInWay: 'account' as const }
  const state = (r: Partial<typeof row>, s: Partial<Omit<typeof session, 'provedAt' | 'signInWay'>> & { provedAt?: Date | null; signInWay?: null } = {}, now = 40) => signingState({ ...row, ...r }, { ...session, ...s } as never, T0 + now * 1000)

  test('is ready for five minutes after a sign-in that came after the choice', () => {
    expect(state({})).toEqual({ state: 'ready', signBy: at(330) })
    expect(state({}, {}, 329.9).state).toBe('ready')
    expect(state({}, {}, 330)).toEqual({ state: 'sign_in', signBy: null })
    // the request itself ends first
    expect(state({}, { createdAt: at(800), provedAt: at(800) }, 810)).toEqual({ state: 'ready', signBy: at(900) })
    expect(state({}, { createdAt: at(800), provedAt: at(800) }, 900).state).toBe('ended')
  })

  test('asks for a sign-in otherwise, and says when the provider let an old one pass', () => {
    expect(state({}, { createdAt: at(-1), provedAt: at(-1) }).state).toBe('sign_in')
    expect(state({}, { createdAt: at(0) }).state).toBe('sign_in')
    expect(state({ spent: true }).state).toBe('sign_in')
    expect(state({}, { signInWay: null }).state).toBe('sign_in')
    expect(state({}, { provedAt: null }).state).toBe('old_sign_in')
    expect(state({}, { provedAt: at(-1.1) }).state).toBe('old_sign_in')
    // a provider says it to the second
    expect(state({}, { provedAt: at(-0.345) }).state).toBe('ready')
    expect(state({ signed: true, closedAt: at(35) } as never).state).toBe('signed')
    expect(state({ closedAt: at(35) } as never).state).toBe('ended')
  })

  test('asks for the sign-in of the account: the one of the organisation whose single sign-on it has, whichever organisation the spec is in', () => {
    const page = '/o/acme/specs/S/s/pay?sign=id'
    const asked = 'prompt=login&maxAge=0&returnTo=%2Fo%2Facme%2Fspecs%2FS%2Fs%2Fpay%3Fsign%3Did'
    expect(signInAgainUrl({ signInWay: 'account', signInOrgSlug: null }, page)).toBe(`/api/v1/auth/sign-in?${asked}`)
    expect(signInAgainUrl({ signInWay: 'single_sign_on', signInOrgSlug: 'partner bank' }, page)).toBe(`/api/v1/auth/sso/partner%20bank?${asked}`)
    expect(signInAgainUrl({ signInWay: 'email_code', signInOrgSlug: null }, page)).toBe('/sign-in?returnTo=%2Fo%2Facme%2Fspecs%2FS%2Fs%2Fpay%3Fsign%3Did&again=1')
  })

  test('comes back to a page of ours', () => {
    expect(pageOf('/o/acme/specs/S/s/pay/design?tab=1', 'id')).toBe('/o/acme/specs/S/s/pay/design?tab=1&sign=id')
    expect(pageOf('/o/acme?sign=old', 'id')).toBe('/o/acme?sign=id')
    for (const bad of ['https://evil.example/x', '//evil.example/x', '/\\evil.example', undefined]) expect(new URL(pageOf(bad, 'id'), 'https://ours.test').origin).toBe('https://ours.test')
  })

  test('has a meaning that the policy offers', () => {
    const reasonOf = (run: () => void) => {
      try {
        run()
        return null
      } catch (err) {
        return (err as { details?: { reason?: string } }).details?.reason
      }
    }
    expect(reasonOf(() => requireMeaning({ meanings: ['Approver'] }, 'Approver'))).toBeNull()
    expect(reasonOf(() => requireMeaning({ meanings: ['Approver'] }, 'approver'))).toBe('meaning_gone')
    expect(reasonOf(() => requireMeaning(undefined, 'Approver'))).toBe('no_signature_asked')
  })
})

describe('files', () => {
  const t = translator()
  const signature: PrintedSignature = { phase: 'design', printedName: 'Kim | <b>Example</b>', guestDomain: null, signedFor: null, meaning: 'Approver', signedLocal: record.signedLocal, timeZone: record.timeZone, withdrawnAt: null, revision: 3, sha256: new Bun.CryptoHasher('sha256').update('# A\n').digest('hex'), contracts: [] }

  test('a text without a signature is untouched', () => {
    expect(withSignatures('# A\n', undefined, t)).toBe('# A\n')
    expect(withSignatures('# A\n', [], t)).toBe('# A\n')
  })

  test('a name cannot break the table or bring HTML', () => {
    const text = withSignatures('# A\n\n\n', [signature, { ...signature, printedName: 'Ann\n## Sorry', withdrawnAt: at(0) }], t)
    expect(text.startsWith('# A\n\n---\n\n## Signatures\n\n')).toBe(true)
    expect(text).not.toMatch(/(?<!\\)</)
    const rows = text.trimEnd().split('\n').slice(-2)
    for (const row of rows) expect(row.replaceAll('\\|', '').split('|')).toHaveLength(6)
    expect(rows[1]).toContain('2026-12-23')
    // the same text in the file is not the one with the blank lines, so it says that it changed
    expect(text).toContain(t('specs.signatures.file.changed'))
    expect(withSignatures('# A\n', [signature], t)).not.toContain(t('specs.signatures.file.changed'))
  })

  test('#1118: the day an approval was withdrawn is on the clock of the signature, not a day before it was signed', () => {
    // signed in Sydney at 05:41 on the 27th, which is 18:41 on the 26th in UTC, and withdrawn three minutes later
    const sydney = { ...signature, signedLocal: '2026-12-27T05:41:13+11:00', timeZone: 'Australia/Sydney', withdrawnAt: new Date('2026-12-26T18:44:41Z') }
    const text = withSignatures('# A\n', [sydney], t)
    expect(text).toContain('2026-12-27 05:41:13 +11:00 (Australia/Sydney)')
    expect(text).toContain(t('specs.signatures.file.withdrawn', { date: '2026-12-27' }))
    expect(text).not.toContain('2026-12-26')
    // west of Greenwich the other way round: an evening there is the next day in UTC
    const lima = { ...signature, signedLocal: '2026-12-23T21:10:00-05:00', timeZone: 'America/Lima', withdrawnAt: new Date('2026-12-24T02:30:00Z') }
    expect(withSignatures('# A\n', [lima], t)).toContain(t('specs.signatures.file.withdrawn', { date: '2026-12-23' }))
    // a zone this machine does not know: the day in UTC, as before
    expect(withSignatures('# A\n', [{ ...sydney, timeZone: 'Mars/Olympus' }], t)).toContain(t('specs.signatures.file.withdrawn', { date: '2026-12-26' }))
  })

  test('a page and a PDF, which are made from this text, show the words as they were written', () => {
    const text = withSignatures('# A\n', [{ ...signature, meaning: 'Geprüft & <i>frei</i> &lt;' }], t)
    const read = JSON.stringify(documentTree(parseSpecMarkdown(text, 'design').doc))
    expect(read).toContain('"text":"Kim | <b>Example</b>"')
    expect(read).toContain('"text":"Geprüft & <i>frei</i> &lt;"')
  })

  test('the file of one variant says that the text with every variant was signed (SCP-10)', () => {
    const germany = { name: 'Germany', markdown: '# A for Germany\n' }
    const text = withSignatures('# A\n', [signature], t, germany)
    expect(text.startsWith('# A for Germany\n\n---\n\n## Signatures\n\n')).toBe(true)
    expect(text).toContain('Signed with the text of every variant. This file shows the text for Germany.')
    // it is the document that is compared with what was signed, not what the file shows of it
    expect(text).not.toContain(t('specs.signatures.file.changed'))
    expect(withSignatures('# B\n', [signature], t, germany)).toContain(t('specs.signatures.file.changed'))
    expect(withSignatures('# A\n', undefined, t, germany)).toBe(germany.markdown)
    expect(withSignatures('# A\n', [signature], t)).not.toContain('variant')
  })

  test('a signed plan says that Nexgile itself writes into it once it is approved', () => {
    const later = withSignatures('# B\n', [{ ...signature, phase: 'tasks' }], t)
    expect(later).toContain('Nexgile itself writes the keys of the work items and the check marks into an approved plan.')
    expect(withSignatures('# A\n', [{ ...signature, phase: 'tasks' }], t)).not.toContain('Nexgile itself')
    expect(withSignatures('# B\n', [signature], t)).not.toContain('Nexgile itself')
  })

  test('a guest has their mail domain, a deputy whom they signed for', () => {
    expect(signerWords({ printedName: 'Gil', guestDomain: 'client.test', signedFor: null }, t)).toContain('client.test')
    expect(signerWords({ printedName: 'Dee', guestDomain: null, signedFor: 'Olivia' }, t)).toMatch(/Dee.*Olivia/)
  })

  test('the file of a folder has a line for the design and each API contract signed with it', () => {
    const row = { ...signature, specId: 'spec', phase: 'design', documentId: 'd', revision: 3, signedAt: at(0), contracts: [{ name: 'orders.yaml', documentId: 'c', versionId: 'cv', revision: 1, sha256: 'b'.repeat(64) }] } as unknown as SignatureRow
    const text = signaturesFile([row], new Map([['d', { path: 'design.md', sha256: signature.sha256 }]]), t)
    const lines = text.trimEnd().split('\n').slice(-2)
    expect(lines[0]).toContain('`design.md`')
    expect(lines[0]).not.toContain(t('specs.signatures.file.changed'))
    // the contract is not there any more: its name stays, and the sum of what was signed
    expect(lines[1]).toContain('orders.yaml')
    expect(lines[1]).toContain('b'.repeat(64))
    expect(lines[1]).toContain(t('specs.signatures.file.changed'))
  })
})
