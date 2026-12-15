/**
 * DSK-05: the app's check of a Windows update's publisher fails closed. PowerShell is a stub here; the Windows signing
 * workflow runs the real one against installers signed by the expected publisher and by another one.
 */
import { describe, expect, it } from 'bun:test'
import {
  judgeSignature,
  matchesPublisher,
  parseDn,
  powershellErrorText,
  powershellPath,
  verifyUpdatePublisher,
  PUBLISHER_CHECK_TIMEOUT_MS,
  type RunPowerShell,
  type SignatureReport,
} from '../update-publisher'

const FILE = 'C:\\Users\\dana\\AppData\\Local\\@nexgileelectron-updater\\pending\\temp-Nexgile-Code-arm64.exe'
const PUBLISHER = 'Nexgile Code Test Signing (not for release)'

function answering(report: unknown, stderr = ''): { run: RunPowerShell; calls: Array<{ script: string; env: Record<string, string>; timeoutMs: number }> } {
  const calls: Array<{ script: string; env: Record<string, string>; timeoutMs: number }> = []
  const run: RunPowerShell = async (script, env, timeoutMs) => {
    calls.push({ script, env, timeoutMs })
    return { stdout: typeof report === 'string' ? report : JSON.stringify(report), stderr }
  }
  return { run, calls }
}

function failing(error: Error): RunPowerShell {
  return async () => { throw error }
}

function logs(): { info: string[]; warn: string[]; logger: { info(m: string): void; warn(m: string): void } } {
  const info: string[] = []
  const warn: string[] = []
  return { info, warn, logger: { info: (m) => info.push(m), warn: (m) => warn.push(m) } }
}

const valid: SignatureReport = { Status: 0, StatusMessage: 'Signature verified.', Path: FILE, Subject: `CN=${PUBLISHER}` }

describe('parseDn', () => {
  it('reads Windows subjects, with quoted values and spaces', () => {
    const dn = parseDn('CN="Nexgile, Inc.", O="Nexgile, Inc.", L=Pune, S=Maharashtra, C=IN')
    expect([...dn]).toEqual([['CN', 'Nexgile, Inc.'], ['O', 'Nexgile, Inc.'], ['L', 'Pune'], ['S', 'Maharashtra'], ['C', 'IN']])
  })

  it('reads doubled quotes, backslash escapes, hex escapes and + separators', () => {
    expect(parseDn('CN="Say ""hi""", O=A\\,B, OU=\\41x + SERIALNUMBER=7').get('CN')).toBe('Say "hi"')
    expect(parseDn('O=A\\,B').get('O')).toBe('A,B')
    expect(parseDn('OU=\\41x + SERIALNUMBER=7')).toEqual(new Map([['OU', 'Ax'], ['SERIALNUMBER', '7']]))
  })

  it('has no attributes for a plain name', () => {
    expect(parseDn(PUBLISHER).size).toBe(0)
  })
})

describe('matchesPublisher', () => {
  it('compares a plain name with the common name only', () => {
    expect(matchesPublisher([PUBLISHER], `CN=${PUBLISHER}, O=Anyone`)).toBe(true)
    expect(matchesPublisher([PUBLISHER], 'CN=Not The Nexgile Code Publisher')).toBe(false)
    expect(matchesPublisher([PUBLISHER], `O=${PUBLISHER}`)).toBe(false)
    expect(matchesPublisher([PUBLISHER], '')).toBe(false)
  })

  it('compares every part of a distinguished name', () => {
    const subject = 'CN="Nexgile, Inc.", O="Nexgile, Inc.", L=Pune, C=IN'
    expect(matchesPublisher(['CN="Nexgile, Inc.", C=IN'], subject)).toBe(true)
    expect(matchesPublisher(['CN="Nexgile, Inc.", C=US'], subject)).toBe(false)
    expect(matchesPublisher(['CN=Nexgile'], subject)).toBe(false)
  })

  it('accepts any of several publishers', () => {
    expect(matchesPublisher(['Someone Else', PUBLISHER], `CN=${PUBLISHER}`)).toBe(true)
    expect(matchesPublisher([], `CN=${PUBLISHER}`)).toBe(false)
  })
})

describe('judgeSignature', () => {
  it('accepts a valid signature by the publisher on the downloaded file', () => {
    expect(judgeSignature([PUBLISHER], FILE, valid)).toBeNull()
    // Windows paths compare without regard to case
    expect(judgeSignature([PUBLISHER], FILE, { ...valid, Path: FILE.toUpperCase() })).toBeNull()
  })

  it('refuses any status but Valid', () => {
    for (const Status of [1, 2, 3, 4, 5, 6]) {
      expect(judgeSignature([PUBLISHER], FILE, { ...valid, Status })).toContain('no valid signature')
    }
    expect(judgeSignature([PUBLISHER], FILE, { ...valid, Status: '0' as unknown as number })).toContain('no valid signature')
  })

  it('refuses another file, another publisher and a missing signer', () => {
    expect(judgeSignature([PUBLISHER], FILE, { ...valid, Path: 'C:\\Windows\\notepad.exe' })).toContain('not C:\\Users')
    expect(judgeSignature([PUBLISHER], FILE, { ...valid, Subject: 'CN=Not The Nexgile Code Publisher' })).toContain('signed by another publisher')
    expect(judgeSignature([PUBLISHER], FILE, { ...valid, Subject: '' })).toContain('signed by another publisher')
    expect(judgeSignature([PUBLISHER], FILE, {} as SignatureReport)).toContain('no valid signature')
  })
})

describe('verifyUpdatePublisher', () => {
  it('accepts a valid signature by the publisher and logs as electron-updater did', async () => {
    const { run } = answering(valid)
    const log = logs()
    expect(await verifyUpdatePublisher([PUBLISHER], FILE, { run, logger: log.logger })).toBeNull()
    expect(log.info[0]).toBe(`Verifying signature ${FILE}`)
    expect(log.info[1]).toContain(`is signed by CN=${PUBLISHER}`)
    expect(log.warn).toEqual([])
  })

  it('passes the file in the environment, never in the script, with the default limit', async () => {
    const tricky = "C:\\Users\\o'brien\\pending\\temp-a’;calc;’.exe"
    const { run, calls } = answering({ ...valid, Path: tricky })
    expect(await verifyUpdatePublisher([PUBLISHER], tricky, { run })).toBeNull()
    expect(calls).toHaveLength(1)
    expect(calls[0]!.env).toEqual({ NEXGILE_UPDATE_INSTALLER: tricky })
    expect(calls[0]!.script).not.toContain('brien')
    expect(calls[0]!.script).toContain('Get-AuthenticodeSignature -LiteralPath $env:NEXGILE_UPDATE_INSTALLER')
    expect(calls[0]!.timeoutMs).toBe(PUBLISHER_CHECK_TIMEOUT_MS)
    expect(PUBLISHER_CHECK_TIMEOUT_MS).toBeGreaterThanOrEqual(120_000)
  })

  it('refuses the update when PowerShell times out, where electron-updater accepted it unchecked', async () => {
    const timeout = Object.assign(new Error('spawnSync C:\\Windows\\system32\\cmd.exe ETIMEDOUT'), { code: 'ETIMEDOUT', killed: true })
    const log = logs()
    const reason = await verifyUpdatePublisher([PUBLISHER], FILE, { run: failing(timeout), logger: log.logger })
    expect(reason).toContain("could not read the installer's signature")
    expect(reason).toContain('ETIMEDOUT')
    expect(log.warn[0]).toContain('ETIMEDOUT')
  })

  it('refuses the update when PowerShell fails or answers something else', async () => {
    expect(await verifyUpdatePublisher([PUBLISHER], FILE, { run: failing(new Error('Command failed: exit code 1')) })).toContain('exit code 1')
    expect(await verifyUpdatePublisher([PUBLISHER], FILE, { run: answering('').run })).toContain("could not read PowerShell's answer")
    expect(await verifyUpdatePublisher([PUBLISHER], FILE, { run: answering('Get-AuthenticodeSignature : not found').run })).toContain("could not read PowerShell's answer")
    expect(await verifyUpdatePublisher([PUBLISHER], FILE, { run: answering('null').run })).toContain('no valid signature')
    expect(await verifyUpdatePublisher([PUBLISHER], FILE, { run: answering('42').run })).toContain('no valid signature')
  })

  it('refuses an installer signed by another publisher', async () => {
    const { run } = answering({ ...valid, Subject: 'CN=Not The Nexgile Code Publisher' })
    expect(await verifyUpdatePublisher([PUBLISHER], FILE, { run })).toContain('signed by another publisher')
  })

  it('reads an answer with a byte order mark and a trailing newline', async () => {
    const { run } = answering(`\uFEFF${JSON.stringify(valid)}\r\n`)
    expect(await verifyUpdatePublisher([PUBLISHER], FILE, { run })).toBeNull()
  })

  it('decides on the answer, not on text PowerShell wrote to stderr', async () => {
    expect(await verifyUpdatePublisher([PUBLISHER], FILE, { run: answering(valid, 'WARNING: something').run })).toBeNull()
    const other = answering({ ...valid, Subject: 'CN=Other' }, 'WARNING: something')
    expect(await verifyUpdatePublisher([PUBLISHER], FILE, { run: other.run })).toContain('another publisher')
  })
})

describe('powershellPath', () => {
  it('uses Windows PowerShell from the system folder', () => {
    expect(powershellPath({ SystemRoot: 'D:\\Win' })).toBe('D:\\Win\\System32\\WindowsPowerShell\\v1.0\\powershell.exe')
    expect(powershellPath({})).toBe('C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe')
  })
})

describe('powershellErrorText', () => {
  it('reads the text out of CLIXML error output', () => {
    const clixml = '#< CLIXML\r\n<Objs Version="1.1.0.1" xmlns="http://schemas.microsoft.com/powershell/2004/04"><S S="Error">_x001B_[31;1mException: _x001B_[31;1mCannot find path_x001B_[0m_x000A_</S></Objs>'
    expect(powershellErrorText(clixml)).toBe('Exception: Cannot find path')
    expect(powershellErrorText('plain error\n')).toBe('plain error')
    expect(powershellErrorText('')).toBe('no error output')
  })
})
