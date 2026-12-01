/**
 * SPC-18 step 4: the staging mode's storage-state files. The file name from the email, emails that
 * could leave the folder, a missing or malformed file naming its path, and the cookies read back.
 */
import { afterAll, describe, expect, it } from 'bun:test'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { readStagingCookies, stagingStatePath } from '../staging-state.ts'

const dir = mkdtempSync(join(tmpdir(), 'web-e2e-staging-'))
afterAll(() => rmSync(dir, { recursive: true, force: true }))

const cookie = { name: 'nexgile_session', value: 'v', domain: 'app.staging.example.test', path: '/', expires: -1, httpOnly: true, secure: true, sameSite: 'Lax' as const }

describe('stagingStatePath', () => {
  it('names the file after the part of the email before @', () => {
    expect(stagingStatePath('/states', 'owner@acme.test')).toBe(join('/states', 'owner.json'))
    expect(stagingStatePath('/states', 'first.last+e2e@example.test')).toBe(join('/states', 'first.last+e2e.json'))
  })

  it('refuses an email whose name could leave the folder or is empty', () => {
    for (const email of ['../x@acme.test', 'a/b@acme.test', '..@acme.test', '@acme.test', 'no-at-sign', 'sp ace@acme.test']) {
      expect(() => stagingStatePath('/states', email)).toThrow('is not an email address whose name can be a file name')
    }
  })
})

describe('readStagingCookies', () => {
  it('reads the cookies of a Playwright storage state', () => {
    writeFileSync(join(dir, 'owner.json'), JSON.stringify({ cookies: [cookie], origins: [] }))
    expect(readStagingCookies(dir, 'owner@acme.test')).toEqual([cookie])
  })

  it('names the missing file and the script that writes it', () => {
    expect(() => readStagingCookies(dir, 'viewer@acme.test')).toThrow(`${join(dir, 'viewer.json')} does not exist (OPS-03's scripts/deploy/staging-sign-in.ts writes it)`)
  })

  it('names a file that is not JSON, has no cookie list, or holds no cookies', () => {
    writeFileSync(join(dir, 'broken.json'), '{ not json')
    expect(() => readStagingCookies(dir, 'broken@acme.test')).toThrow(`${join(dir, 'broken.json')} is not JSON`)
    writeFileSync(join(dir, 'nolist.json'), JSON.stringify({ origins: [] }))
    expect(() => readStagingCookies(dir, 'nolist@acme.test')).toThrow('is not a Playwright storage state')
    writeFileSync(join(dir, 'empty.json'), JSON.stringify({ cookies: [{ bad: true }] }))
    expect(() => readStagingCookies(dir, 'empty@acme.test')).toThrow('holds no cookies')
  })
})
