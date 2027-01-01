import { describe, expect, it } from 'bun:test'
import { detectWindowsBash, resolveWindowsBash, shellOfThisSystem, type WindowsBashProbe } from '../windows-bash.ts'

const GIT = String.raw`C:\Program Files\Git\bin\bash.exe`
const GIT_X86 = String.raw`C:\Program Files (x86)\Git\bin\bash.exe`
const PER_USER = String.raw`C:\Users\me\AppData\Local\Programs\Git\bin\bash.exe`
const WSL = String.raw`C:\Windows\System32\bash.exe`

const probe = (files: string[], onPath: string | null = null, extra: Partial<WindowsBashProbe> = {}): WindowsBashProbe => ({
  env: { ProgramFiles: String.raw`C:\Program Files`, 'ProgramFiles(x86)': String.raw`C:\Program Files (x86)` },
  exists: path => files.includes(path),
  whereBash: () => onPath,
  ...extra,
})

describe('the bash a Windows command runs in (as Pi finds it)', () => {
  it('is Git Bash under Program Files, then Program Files (x86), before anything on PATH', () => {
    expect(resolveWindowsBash(probe([GIT, GIT_X86], WSL))).toEqual({ kind: 'git-bash', path: GIT })
    expect(resolveWindowsBash(probe([GIT_X86], WSL))).toEqual({ kind: 'git-bash', path: GIT_X86 })
  })

  it("takes the Git Bash the app found for Claude's Bash tool (a per-user install) before PATH", () => {
    expect(resolveWindowsBash(probe([PER_USER], WSL, { savedGitBash: PER_USER }))).toEqual({ kind: 'git-bash', path: PER_USER })
    const fromEnv = probe([PER_USER], WSL)
    fromEnv.env.CLAUDE_CODE_GIT_BASH_PATH = PER_USER
    expect(resolveWindowsBash(fromEnv)).toEqual({ kind: 'git-bash', path: PER_USER })
    // A saved path that no longer exists counts for nothing
    expect(resolveWindowsBash(probe([], null, { savedGitBash: PER_USER }))).toEqual({ kind: 'none' })
  })

  it("is WSL's Linux bash when that is the bash.exe on PATH (Pi's legacy WSL path)", () => {
    expect(resolveWindowsBash(probe([], WSL))).toEqual({ kind: 'wsl', path: WSL })
    expect(resolveWindowsBash(probe([], 'c:/windows/sysnative/bash.exe'))).toEqual({ kind: 'wsl', path: 'c:/windows/sysnative/bash.exe' })
  })

  it('names another bash on PATH (MSYS2, Cygwin), and a Git one on PATH as Git Bash', () => {
    expect(resolveWindowsBash(probe([], String.raw`C:\msys64\usr\bin\bash.exe`))).toEqual({ kind: 'other', path: String.raw`C:\msys64\usr\bin\bash.exe` })
    expect(resolveWindowsBash(probe([], String.raw`D:\Tools\Git\usr\bin\bash.exe`))).toEqual({ kind: 'git-bash', path: String.raw`D:\Tools\Git\usr\bin\bash.exe` })
  })

  it('is none when nothing is found', () => {
    expect(resolveWindowsBash(probe([], null))).toEqual({ kind: 'none' })
  })

  it.if(process.platform === 'win32')('finds this machine\'s bash and keeps the answer for a minute', () => {
    const first = detectWindowsBash(undefined, 1_000)
    expect(first.kind).not.toBe('none')
    expect(detectWindowsBash(undefined, 30_000)).toBe(first)
  })
})

describe('a program that names the shell of Linux', () => {
  const found = (kind: 'git-bash' | 'wsl' | 'other', path: string) => () => ({ kind, path })

  it('gets that of Git for Windows, and any other program stays as it is', () => {
    for (const shell of ['/bin/bash', '/bin/sh']) expect(shellOfThisSystem(shell, 'win32', found('git-bash', GIT))).toBe(GIT)
    expect(shellOfThisSystem('node.exe', 'win32', found('git-bash', GIT))).toBe('node.exe')
  })

  it('is asked for nowhere else than on Windows', () => {
    const never = () => { throw new Error('asked for') }
    for (const system of ['linux', 'darwin'] as const) expect(shellOfThisSystem('/bin/bash', system, never)).toBe('/bin/bash')
  })

  it("gets no shell of WSL, which is another computer, and says what is missing", () => {
    expect(() => shellOfThisSystem('/bin/bash', 'win32', found('wsl', WSL))).toThrow('Git for Windows is not installed')
    expect(() => shellOfThisSystem('/bin/sh', 'win32', () => ({ kind: 'none' }))).toThrow('Git for Windows is not installed')
  })
})
