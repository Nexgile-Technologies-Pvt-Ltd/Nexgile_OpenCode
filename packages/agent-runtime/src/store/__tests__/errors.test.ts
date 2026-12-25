import { describe, expect, test } from 'bun:test'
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
      ['Server does not support SSL', 'cannot encrypt'],
      ['The server does not support SSL connections', 'cannot encrypt'],
    ] as const) {
      const problem = openingError(new Error(message), 'open') as StoreError
      expect(problem).toBeInstanceOf(StoreError)
      expect([problem.code, problem.message]).toEqual(['wrong_encryption', expect.stringContaining(does)])
      expect(problem.message).not.toContain('10.0.0')
    }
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

  test.each(['23505', '42501', '42P01', '22001', '54000', 'XX000', '57014'])('%s does not, or only for a smaller question', (state) => {
    expect(isDown(said(state))).toBe(false)
  })
})
