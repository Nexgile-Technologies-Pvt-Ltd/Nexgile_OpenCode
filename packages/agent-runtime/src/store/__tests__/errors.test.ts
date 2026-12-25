import { describe, expect, test } from 'bun:test'
import { encryptionProblem, openingError, StoreError } from '../errors.ts'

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
