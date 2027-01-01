import { expect, test } from 'bun:test'
import { signCommand, toSignName } from '../to-sign.ts'

test('each file that is signed elsewhere has a name of its own, which a command takes without quotes', () => {
  const name = toSignName('refunds-1.2.0', 'AAAA')
  expect(name).toMatch(/^to-sign-refunds-1\.2\.0-[0-9a-f]{8}\.bin$/)
  expect(toSignName('refunds-1.2.0', 'AAAA')).toBe(name)
  // the same number with other bytes: another key, or newer tests
  expect(toSignName('refunds-1.2.0', 'AAAB')).not.toBe(name)
  for (const odd of ['a b; rm *', '../../x', '', 'größe „1“', '-rf', 'x'.repeat(500)]) {
    const own = toSignName(odd, 'AAAA')
    expect(own).toMatch(/^to-sign-[\w.-]+\.bin$/)
    expect(own.length).toBeLessThan(110)
  }
  expect(signCommand(name)).toBe(`openssl pkeyutl -sign -rawin -inkey private-key.pem -in ${name} | base64 -w0`)
})
