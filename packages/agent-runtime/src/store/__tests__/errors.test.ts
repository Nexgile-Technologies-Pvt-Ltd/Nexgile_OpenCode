import { describe, expect, test } from 'bun:test'
import { awayCode } from '../../engine/outage.ts'
import { mapDbError } from '@nexgile/db/src/errors.ts'
import { encryptionProblem, isDown, openingError, StoreError, storeError } from '../errors.ts'

describe('a first connection that does not begin', () => {
  // the messages of Bun's client, of pg and of PostgreSQL 16, as they came from a server that forces TLS with an authority of its own
  test('says what to do about the encryption, and nothing of the address', () => {
    for (const [message, does] of [
      ['unable to verify the first certificate', 'NODE_EXTRA_CA_CERTS'],
      ['self-signed certificate in certificate chain', 'NODE_EXTRA_CA_CERTS'],
      ['certificate has expired', 'Renew it'],
      ["Hostname/IP does not match certificate's altnames: IP: 10.0.0.2 is not in the cert's list: ", 'Write the name that the certificate has'],
      ['no pg_hba.conf entry for host "10.0.0.3", user "agents_owner", database "agents", no encryption', '?sslmode=verify-full'],
      ['Unable to access caFile path', 'sslrootcert'],
      ['channel binding required, but SSL not in use', 'sslmode=verify-full'],
      ['Server does not support SSL', 'cannot encrypt'],
      ['The server does not support SSL connections', 'cannot encrypt'],
    ] as const) {
      const problem = openingError(new Error(message), 'open') as StoreError
      expect(problem).toBeInstanceOf(StoreError)
      expect([problem.code, problem.message]).toEqual(['wrong_encryption', expect.stringContaining(does)])
      expect(problem.message).not.toContain('10.0.0')
    }
  })

  test('says which part behind the "?" of the address the server does not take, and not what it was given', () => {
    for (const [message, does] of [
      ['unrecognized configuration parameter "sslmod"', 'has "sslmod" behind its "?", and the server knows no setting of this name'],
      ['invalid value for parameter "statement_timeout": "hidden"', 'has "statement_timeout" behind its "?", with a value that the server cannot use'],
    ] as const) {
      const problem = openingError(Object.assign(new Error(message), { code: '42704' }), 'open') as StoreError
      expect([problem.code, problem.message]).toEqual(['wrong_login', expect.stringContaining(does)])
      expect(problem.message).not.toContain('hidden')
    }
    // a piece of a password that was taken for a parameter
    expect((openingError(Object.assign(new Error('unrecognized configuration parameter "hidden@db.example.com/agents"'), { code: '42704' }), 'open') as StoreError).message).not.toContain('hidden')
  })

  test('leaves everything else to the other rules', () => {
    expect(encryptionProblem('password authentication failed for user "agents_owner"')).toBeNull()
    expect(openingError(Object.assign(new Error('password authentication failed'), { code: '28P01' }), 'open')).toMatchObject({ code: 'wrong_login' })
    expect(openingError(Object.assign(new Error('refused'), { code: 'ECONNREFUSED' }), 'open')).toMatchObject({ code: 'unreachable' })
    const own = new StoreError('older_database', 'a certificate')
    expect(openingError(own, 'open')).toBe(own)
    expect(openingError('text', 'open')).toBe('text')
  })
})

describe('what PostgreSQL says about itself and not about the statement', () => {
  const said = (code: string) => storeError(Object.assign(new Error('of a row with 4111'), { code }), 'save') as StoreError
  test('tells a database that only reads from one that is away', () => {
    expect(said('25006')).toMatchObject({ code: 'unreachable', takesNoChanges: true })
    for (const code of ['57P01', '53100', '53300', '28P01']) expect(said(code)).toMatchObject({ takesNoChanges: false })
    expect(storeError(Object.assign(new Error('refused'), { code: 'ECONNREFUSED' }), 'save')).toMatchObject({ code: 'unreachable', takesNoChanges: false })
  })
  test.each([
    ['53000', 'busy', 'not enough memory or another resource'],
    ['53100', 'full', 'disk of the database is full'],
    ['53200', 'busy', 'not enough memory or another resource'],
    ['53300', 'busy', 'takes no more connections'],
    ['53400', 'busy', 'not enough memory or another resource'],
    ['58000', 'unreachable', 'gives errors'],
    ['58030', 'unreachable', 'gives errors'],
    ['40001', 'busy', 'Other work in the database was in the way'],
    ['40P01', 'busy', 'Other work in the database was in the way'],
    ['55P03', 'busy', 'Other work in the database was in the way'],
    ['25006', 'unreachable', 'takes no changes now'],
    ['57P03', 'unreachable', 'does not answer'],
  ] as const)('%s passes by itself: whoever has time asks again', (state, code, text) => {
    const problem = said(state)
    expect([problem.code, isDown(problem), problem.message]).toEqual([code, true, expect.stringContaining(text)])
    expect(problem.message).not.toContain('4111')
  })

  test('a table that got a column while the statement was known: nothing was written, and whoever has time asks again', () => {
    const problem = storeError(mapDbError(Object.assign(new Error('cached plan must not change result type'), { code: '0A000' }), 'save'), 'save') as StoreError
    expect([problem.code, isDown(problem), problem.message]).toEqual(['busy', true, 'A table of the database has just got another shape (save). Nothing was written.'])
  })

  test('a transaction that ended for another one is as busy when it comes from the layer above the driver', () => {
    const problem = storeError(mapDbError(Object.assign(new Error('of a row with 4111'), { code: '40P01' }), 'save'), 'save') as StoreError
    expect([problem.code, isDown(problem), problem.message]).toEqual(['busy', true, said('40P01').message])
  })

  test.each(['28000', '28P01', '3D000'])('%s, a login that is refused: a program that works waits for the new one, and one that starts has a wrong setting', (state) => {
    expect([said(state).code, isDown(said(state))]).toEqual(['login_refused', true])
    const opening = openingError(Object.assign(new Error('of a row with 4111'), { code: state }), 'open') as StoreError
    expect([opening.code, isDown(opening), opening.message]).toEqual(['wrong_login', false, said(state).message])
  })

  // as Bun and Node.js name them
  test.each(['DEPTH_ZERO_SELF_SIGNED_CERT', 'SELF_SIGNED_CERT_IN_CHAIN', 'UNABLE_TO_VERIFY_LEAF_SIGNATURE', 'UNABLE_TO_GET_ISSUER_CERT_LOCALLY', 'CERT_HAS_EXPIRED', 'ERR_TLS_CERT_ALTNAME_INVALID'])('%s, a certificate that this program does not trust: the same', (code) => {
    expect([said(code).code, isDown(said(code))]).toEqual(['certificate_refused', true])
    expect(awayCode(Object.assign(new Error('x'), { code }))).toBe(code)
  })

  test.each(['23505', '42501', '42P01', '22001', '54000', 'XX000', '57014'])('%s does not, or only for a smaller question', (state) => {
    expect(isDown(said(state))).toBe(false)
  })
})
