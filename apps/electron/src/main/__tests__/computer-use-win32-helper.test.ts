/**
 * The Windows computer use helper (issues #10, #11, #13, #18 of the Windows Server test report).
 * Win32 itself cannot run here: the C# source is compiled as C# 5 with warnings as errors (what
 * Windows PowerShell's Add-Type accepts) and its pure parts are run, when Mono's compiler is
 * installed. The TypeScript side (output decoding, typing result, timeouts, errors) always runs.
 */
import { describe, expect, it } from 'bun:test'
import { execFileSync, spawnSync } from 'node:child_process'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { WIN32_HELPER_SOURCE } from '@nexgile/shared/computer-use/win32-helper'
import { decodeHelperOutput, parseTypeResult, typeTimeoutMs } from '../computer-use/driver-win32'
import { run, runFailureDetail } from '../computer-use/driver'

const hasMono = spawnSync('mcs', ['--version']).status === 0 && spawnSync('mono', ['--version']).status === 0

describe('helper output', () => {
  it('#18 decodes base64 UTF-8, so titles in any language arrive intact', () => {
    const title = '◐ Application run and analysis — 测试-café.txt'
    const json = JSON.stringify([{ title }])
    expect(JSON.parse(decodeHelperOutput(`${Buffer.from(json, 'utf8').toString('base64')}\r\n`))[0].title).toBe(title)
    expect(decodeHelperOutput('')).toBe('')
    expect(decodeHelperOutput('  \r\n')).toBe('')
  })

  it('#3 reads how much TypeText typed and who took the focus', () => {
    expect(parseTypeResult('{"typed":1500,"total":1500}')).toEqual({ typed: 1500 })
    expect(parseTypeResult('{"typed":393,"total":1500,"stoppedBy":"WindowsTerminal \\"PowerShell\\""}'))
      .toEqual({ typed: 393, interruptedBy: 'WindowsTerminal "PowerShell"' })
    expect(parseTypeResult('{"typed":0,"total":5,"stoppedBy":""}')).toEqual({ typed: 0, interruptedBy: 'another window' })
  })

  it('#11 the typing timeout grows with the text', () => {
    expect(typeTimeoutMs(10)).toBeGreaterThanOrEqual(15_000)
    // ~10 ms per character on Windows: 9,000 and 40,000 characters must fit.
    expect(typeTimeoutMs(9_000)).toBeGreaterThan(9_000 * 12)
    expect(typeTimeoutMs(40_000)).toBeGreaterThan(40_000 * 12)
  })
})

describe('#11 a failed helper call never repeats its command line', () => {
  it('reports stderr, a timeout or the error code, not the arguments', async () => {
    const secret = 'my-secret-text-'.repeat(20)
    const failure = (promise: Promise<string>): Promise<Error> => promise.then(() => new Error('it did not fail'), (e: unknown) => e as Error)
    const error = await failure(run(process.execPath, ['-e', 'setTimeout(() => {}, 5000)', secret], { timeoutMs: 200 }))
    expect(error.message).toContain('did not finish within')
    expect(error.message).not.toContain('my-secret-text')
    const failed = await failure(run(process.execPath, ['-e', 'process.exit(3)', secret]))
    expect(failed.message).toContain('exit code 3')
    expect(failed.message).not.toContain('my-secret-text')
    const missing = await failure(run('definitely-not-a-program-xyz', [secret]))
    expect(missing.message).toContain('ENOENT')
    expect(missing.message).not.toContain('my-secret-text')
  })

  it('runFailureDetail prefers what the program wrote to stderr', () => {
    expect(runFailureDetail({ message: 'Command failed: x secret', code: 1 }, 'Exception: bad\n', 1000)).toBe('Exception: bad')
    expect(runFailureDetail({ message: 'spawn E2BIG', code: 'E2BIG' }, '', 1000)).toBe('the command was too long')
  })
})

describe.skipIf(!hasMono)('C# helper (compiled with Mono)', () => {
  const dir = mkdtempSync(join(tmpdir(), 'cu-win32-helper-'))
  const compile = (): void => {
    writeFileSync(join(dir, 'helper.cs'), WIN32_HELPER_SOURCE)
    execFileSync('mcs', ['-langversion:5', '-warn:4', '-warnaserror', '-target:library', `-out:${join(dir, 'helper.dll')}`, join(dir, 'helper.cs')], { stdio: 'pipe' })
  }

  it('compiles as C# 5 without warnings (Add-Type treats warnings as errors)', () => {
    expect(compile).not.toThrow()
  })

  it('#13 #18 escapes every control character; the JSON parses and keeps the exact title', () => {
    compile()
    const all = Array.from({ length: 0x80 }, (_, i) => String.fromCharCode(i)).join('') + '◐ 测试-café  "\\'
    const program = `
using System; using System.Text;
public static class Check {
  public static void Main() {
    string input = Encoding.UTF8.GetString(Convert.FromBase64String("${Buffer.from(all, 'utf8').toString('base64')}"));
    Console.Out.Write(Convert.ToBase64String(Encoding.UTF8.GetBytes("\\"" + NexgileComputerUse.Esc(input) + "\\"")));
  }
}`
    writeFileSync(join(dir, 'check.cs'), program)
    execFileSync('mcs', ['-langversion:5', `-r:${join(dir, 'helper.dll')}`, `-out:${join(dir, 'check.exe')}`, join(dir, 'check.cs')], { stdio: 'pipe' })
    const out = execFileSync('mono', [join(dir, 'check.exe')], { env: { ...process.env, MONO_PATH: dir } }).toString()
    const parsed = JSON.parse(decodeHelperOutput(out)) as string
    // Line breaks and tabs become spaces (one line per window in the app list); everything else is kept.
    expect(parsed).toBe(all.replace(/[\n\r\t]/g, ' '))
  })

  it('#10 navigation keys get the extended-key flag, letters and Enter do not', () => {
    compile()
    const program = `
using System;
public static class Check {
  public static void Main() {
    ushort[] keys = { 0x25, 0x26, 0x27, 0x28, 0x24, 0x23, 0x21, 0x22, 0x2D, 0x2E, 0x5B, 0x0D, 0x09, 0x41, 0x10, 0x11, 0x70 };
    foreach (var k in keys) Console.Write(NexgileComputerUse.IsExtendedKey(k) ? "1" : "0");
  }
}`
    writeFileSync(join(dir, 'keys.cs'), program)
    execFileSync('mcs', ['-langversion:5', `-r:${join(dir, 'helper.dll')}`, `-out:${join(dir, 'keys.exe')}`, join(dir, 'keys.cs')], { stdio: 'pipe' })
    const out = execFileSync('mono', [join(dir, 'keys.exe')], { env: { ...process.env, MONO_PATH: dir } }).toString()
    // Left Up Right Down Home End PgUp PgDn Insert Delete LWin | Enter Tab A Shift Ctrl F1
    expect(out).toBe('11111111111000000')
  })
})
