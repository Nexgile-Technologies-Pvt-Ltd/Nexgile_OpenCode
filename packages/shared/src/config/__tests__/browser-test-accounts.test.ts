/**
 * BRW-12 (#138): test accounts by name. The agent types `STAGING_ADMIN_PASSWORD`; the value comes
 * from where the approved project file says (here an `env:` ref and a `.env` file), only for that
 * environment's pages, and is scrubbed from everything shown afterwards.
 */

import { describe, expect, it } from 'bun:test'
import { mkdtempSync, writeFileSync } from 'fs'
import { join } from 'path'
import { tmpdir } from 'os'
import { parseBrowserProjectFile } from '../browser-project-file.ts'
import {
  cookieBelongsToEnvironment,
  environmentForUrl,
  findFillTarget,
  parseDotEnv,
  redactFilledValues,
  resolveFillValue,
  testAccountsNote,
  totpCode,
  unapprovedAccountsNote,
} from '../browser-test-accounts.ts'

const FILE = parseBrowserProjectFile(JSON.stringify({
  environments: {
    staging: {
      kind: 'staging',
      url: 'https://staging.shop.example',
      sites: ['auth.shop.example'],
      accounts: {
        admin: { email: 'admin@shop.example', password: 'env:NX_TEST_STAGING_PASSWORD', authenticator: 'env:NX_TEST_OTP_KEY' },
        buyer: { username: 'buyer1', password: 'generate' },
      },
    },
    local: { kind: 'local', url: 'http://localhost:4200' },
  },
}))

describe('test accounts by name (BRW-12)', () => {
  it('finds the account field a name stands for, and nothing for other text', () => {
    const target = findFillTarget(FILE, 'STAGING_ADMIN_PASSWORD')
    expect(target?.environment.name).toBe('staging')
    expect(target?.field).toBe('password')
    expect(target?.ref).toEqual({ kind: 'env', name: 'NX_TEST_STAGING_PASSWORD' })
    expect(findFillTarget(FILE, 'STAGING_ADMIN_OTP')?.field).toBe('authenticator')
    expect(findFillTarget(FILE, 'Hello world')).toBeNull()
    expect(findFillTarget(FILE, 'STAGING_NOBODY_PASSWORD')).toBeNull()
  })

  it('knows which environment a page or a cookie belongs to', () => {
    expect(environmentForUrl(FILE, 'https://staging.shop.example/login')?.name).toBe('staging')
    expect(environmentForUrl(FILE, 'https://auth.shop.example/sso')?.name).toBe('staging')
    expect(environmentForUrl(FILE, 'http://localhost:4200/')?.name).toBe('local')
    expect(environmentForUrl(FILE, 'http://localhost:4300/')).toBeNull()
    expect(environmentForUrl(FILE, 'https://evil.example/')).toBeNull()
    const staging = FILE.environments[0]!
    expect(cookieBelongsToEnvironment(staging, '.shop.example')).toBe(true)
    expect(cookieBelongsToEnvironment(staging, 'staging.shop.example')).toBe(true)
    expect(cookieBelongsToEnvironment(staging, 'tracker.example')).toBe(false)
  })

  it('tells the agent the names, with only plain values shown', () => {
    const note = testAccountsNote(FILE)!
    expect(note).toContain('STAGING_ADMIN_EMAIL (admin@shop.example)')
    expect(note).toContain('STAGING_ADMIN_PASSWORD')
    expect(note).toContain('STAGING_BUYER_USERNAME (buyer1)')
    expect(note).not.toContain('NX_TEST_STAGING_PASSWORD')
    expect(unapprovedAccountsNote(FILE)).toContain('not approved')
  })

  it('reads env refs from the process, then the project .env files; generates per session', async () => {
    const folder = mkdtempSync(join(tmpdir(), 'nexgile-test-accounts-'))
    writeFileSync(join(folder, '.env'), 'NX_TEST_STAGING_PASSWORD="from-dotenv-1"\n# NX_TEST_OTP_KEY=nope\n')
    const generated = new Map<string, string>()
    const context = { folder, parsed: FILE, generated }
    delete process.env.NX_TEST_STAGING_PASSWORD
    expect(await resolveFillValue(findFillTarget(FILE, 'STAGING_ADMIN_PASSWORD')!, context)).toBe('from-dotenv-1')
    process.env.NX_TEST_STAGING_PASSWORD = 'from-process-2'
    expect(await resolveFillValue(findFillTarget(FILE, 'STAGING_ADMIN_PASSWORD')!, context)).toBe('from-process-2')
    delete process.env.NX_TEST_STAGING_PASSWORD
    await expect(resolveFillValue(findFillTarget(FILE, 'STAGING_ADMIN_OTP')!, context)).rejects.toThrow('set the environment variable NX_TEST_OTP_KEY')
    process.env.NX_TEST_OTP_KEY = 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ' // gitleaks:allow: a test value, not a secret (OPS-05)
    expect(await resolveFillValue(findFillTarget(FILE, 'STAGING_ADMIN_OTP')!, context)).toMatch(/^\d{6}$/)
    delete process.env.NX_TEST_OTP_KEY
    const made = await resolveFillValue(findFillTarget(FILE, 'STAGING_BUYER_PASSWORD')!, context)
    expect(await resolveFillValue(findFillTarget(FILE, 'STAGING_BUYER_PASSWORD')!, context)).toBe(made)
    expect(await resolveFillValue(findFillTarget(FILE, 'STAGING_ADMIN_EMAIL')!, context)).toBe('admin@shop.example')
  })

  it('makes RFC 6238 codes, parses .env files and scrubs typed values', () => {
    // RFC 6238 test vector (SHA-1, key "12345678901234567890"): 94287082 at 59 s → last 6 digits
    expect(totpCode('GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ', 59_000)).toBe('287082')
    expect(totpCode('otpauth://totp/x?secret=GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ', 59_000)).toBe('287082') // gitleaks:allow: a test value, not a secret (OPS-05)
    expect(parseDotEnv('A=1\nexport B = two # note\nC=\'x y\'\n#D=4')).toEqual({ A: '1', B: 'two', C: 'x y' })
    const values = new Map([['hunter2-secret', 'STAGING_ADMIN_PASSWORD']])
    expect(redactFilledValues('textbox "Password" value="hunter2-secret"', values)).toBe('textbox "Password" value="[STAGING_ADMIN_PASSWORD]"')
  })

  it('hides the piece of a value that is left where a result was cut short (#1238)', () => {
    const values = new Map([['Rope-and-Karabiner-77', 'STAGING_SHOPPER_PASSWORD'], ['hunter2', 'STAGING_CLERK_PASSWORD']])
    const hidden = (text: string) => redactFilledValues(text, values)
    expect(hidden('Welcome. You typed Rope-and-Karabin…"')).toBe('Welcome. You typed [STAGING_SHOPPER_PASSWORD]…"')
    expect(hidden('You typed Rope-an... (cut at 64 KB)')).toBe('You typed [STAGING_SHOPPER_PASSWORD]... (cut at 64 KB)')
    expect(hidden('…rabiner-77 was typed')).toBe('…[STAGING_SHOPPER_PASSWORD] was typed')
    // Both ends of one cut, and one after the other
    expect(hidden('a Rope-and…biner-77, b hunte…')).toBe('a [STAGING_SHOPPER_PASSWORD]…[STAGING_SHOPPER_PASSWORD], b [STAGING_CLERK_PASSWORD]…')
    // Other text beside a cut stays, and so does a piece of three characters, which says nothing
    expect(hidden('A rope is… not here, Rop… neither')).toBe('A rope is… not here, Rop… neither')
    expect(hidden('no cut: Rope-and')).toBe('no cut: Rope-and')
  })

  it('hides a value as an address, a sent form, JSON and HTML write it (#1238)', () => {
    const value = 'Größe & "5€"/x\\y <z>'
    const values = new Map([[value, 'STAGING_SHOPPER_PASSWORD']])
    const shown = [
      value,
      new URLSearchParams({ password: value }).toString(),
      `https://shop.test/?p=${encodeURIComponent(value)}`,
      JSON.stringify({ password: value }),
      '<p>Größe &amp; "5€"/x\\y &lt;z&gt;</p>',
      '<input value="Größe &amp; &quot;5€&quot;/x\\y &lt;z&gt;">',
    ]
    for (const text of shown) {
      const hidden = redactFilledValues(text, values)
      expect(hidden).toContain('[STAGING_SHOPPER_PASSWORD]')
      expect(hidden).not.toMatch(/5€|5%E2/)
    }
    // Two spaces in a row, which a page shows as one
    expect(redactFilledValues('typed: a b c', new Map([['a  b  c', 'LOCAL_A_PASSWORD']]))).toBe('typed: [LOCAL_A_PASSWORD]')
  })
})
