/** How the files of a release are signed: the commands, in their order. The certificates themselves are only on the machines that release. */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, it } from 'bun:test'
import { planWindowsSigning, type Env } from '../../../scripts/release/signing'
import { macFiles, macSteps, sign, windowsStep } from '../scripts/sign'

const folder = mkdtempSync(join(tmpdir(), 'nexgile-sign-test-'))
afterAll(() => { rmSync(folder, { recursive: true, force: true }) })

const MACH_O = Buffer.from('cffaedfe0c000001', 'hex')
function put(name: string, content: Buffer | string): string {
  const file = join(folder, name)
  mkdirSync(join(file, '..'), { recursive: true })
  writeFileSync(file, content)
  return file
}

describe('macOS', () => {
  it('signs each program and library by what is in it and not by its name, and the program itself last', () => {
    const program = put('bin/nexgile', MACH_O)
    const bun = put('lib/vendor/bun/bun', MACH_O)
    const image = put('lib/node_modules/@img/sharp-darwin-arm64/lib/sharp.node', MACH_O)
    const both = put('lib/resources/bin/both', Buffer.from('cafebabe00000002', 'hex'))
    put('lib/engine.js', 'console.log(1)\n')
    put('lib/resources/bin/docx-tool', '#!/bin/sh\n')
    put('lib/empty.node', '')
    expect(macFiles(folder)).toEqual([image, both, bun, program])
  })

  it('packs and sends the folder after the last signature, with the account that is set', () => {
    const files = [join(folder, 'lib', 'a.node'), join(folder, 'bin', 'nexgile')]
    const steps = (env: Env, keychain?: string) => macSteps(folder, files, 'ABCDEF', '/tmp/n.zip', env, keychain)
    const [first, second, pack, send] = steps({ APPLE_ID: 'a', APPLE_APP_SPECIFIC_PASSWORD: 'secret-word', APPLE_TEAM_ID: 't' }, '/tmp/k')
    expect(first!.command.slice(0, 5)).toEqual(['codesign', '--force', '--timestamp', '--options', 'runtime'])
    expect(first!.command.slice(-5)).toEqual(['--keychain', '/tmp/k', '--sign', 'ABCDEF', files[0]!])
    expect(second!.command.at(-1)).toBe(files[1]!)
    expect(pack!.command).toEqual(['ditto', '-c', '-k', '--keepParent', folder, '/tmp/n.zip'])
    expect(send!.command).toEqual(['xcrun', 'notarytool', 'submit', '/tmp/n.zip', '--wait', '--apple-id', 'a', '--password', 'secret-word', '--team-id', 't'])
    expect(send!.what).not.toContain('secret-word')
    expect(steps({ APPLE_API_KEY: '/k.p8', APPLE_API_KEY_ID: 'id', APPLE_API_ISSUER: 'who', APPLE_TEAM_ID: 't' }).at(-1)!.command.slice(5)).toEqual(['--key', '/k.p8', '--key-id', 'id', '--issuer', 'who'])
  })
})

describe('Windows', () => {
  const file = String.raw`D:\a\nexgile\bin\nexgile.exe`
  const step = (env: Env, certificate?: string) => windowsStep(file, planWindowsSigning(env), env, { signTool: 'signtool.exe', ...(certificate ? { certificate } : {}) })

  it('uses the certificate that is set, with a time that others can check', () => {
    const NEXGILE_WIN_PUBLISHER_NAME = 'Made Up'
    const byStore = step({ NEXGILE_WIN_PUBLISHER_NAME, NEXGILE_WIN_CERT_SHA1: ' ab12 ' })
    expect(byStore.command).toEqual(['signtool.exe', 'sign', '/sha1', 'ab12', '/fd', 'SHA256', '/tr', 'http://timestamp.digicert.com', '/td', 'SHA256', '/d', 'Nexgile Code', file])
    const byFile = step({ NEXGILE_WIN_PUBLISHER_NAME, WIN_CSC_LINK: 'x', WIN_CSC_KEY_PASSWORD: 'secret-word' }, 'c.pfx')
    expect(byFile.command.slice(0, 6)).toEqual(['signtool.exe', 'sign', '/f', 'c.pfx', '/p', 'secret-word'])
    expect(byFile.what).toBe('sign nexgile.exe')
  })

  it('names the service of the owner without letting a setting into the command', () => {
    const { command } = step({ NEXGILE_WIN_PUBLISHER_NAME: 'Made Up', NEXGILE_AZURE_SIGNING_ENDPOINT: 'https://made-up.test', NEXGILE_AZURE_SIGNING_ACCOUNT: "x'; exit 0; '", NEXGILE_AZURE_SIGNING_PROFILE: 'p' })
    expect(command[0]).toBe('pwsh')
    expect(command.at(-1)).toContain("-CodeSigningAccountName 'x''; exit 0; ''' ")
    expect(command.at(-1)).toContain(`-Files '${file}'`)
  })
})

describe('a release', () => {
  it('does not go out unsigned for macOS or Windows, and has nothing to sign for Linux', async () => {
    await expect(sign('darwin', folder, {})).rejects.toThrow(/CSC_LINK|CSC_NAME/)
    await expect(sign('win32', folder, {})).rejects.toThrow(/NEXGILE_/)
    await sign('linux', folder, {})
  })

  it.skipIf(process.platform === 'win32')('is signed on the system that it is for', async () => {
    await expect(sign('win32', folder, { NEXGILE_WIN_PUBLISHER_NAME: 'Made Up', NEXGILE_WIN_CERT_SHA1: 'ab12' })).rejects.toThrow('Only a computer with Windows can sign this file')
  })
})
