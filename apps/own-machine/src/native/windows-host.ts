/**
 * MCH-11 (#2336): `nexgile-host.exe` (../../windows/host.cs), which does for this program what Windows lets no script do. It is compiled here from the text that this
 * program carries, by the compiler of the .NET Framework that is a part of every Windows, and again when a new version of this program carries another text.
 */
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { win32 } from 'node:path'
import source from '../../windows/host.cs' with { type: 'text' }
import { Problem } from '../settings.ts'
import { run, type Run } from './account.ts'

/** Assemblies of the framework beside those that the compiler knows by itself. */
const PARTS = ['System.dll', 'System.Core.dll', 'Microsoft.CSharp.dll', 'System.DirectoryServices.dll', 'System.ServiceProcess.dll']

export interface WindowsHost {
  program: string
  /** The output of one piece of work. Throws a `Problem` with what it said. */
  ask(args: readonly string[], input?: string): Promise<string>
}

const compilers = (root: string): string[] => ['Framework64', 'FrameworkArm64', 'Framework'].map((kind) => win32.join(root, 'Microsoft.NET', kind, 'v4.0.30319', 'csc.exe'))

export async function windowsHost(folder: string, ran: Run = run, root = process.env.SystemRoot ?? 'C:\\Windows'): Promise<WindowsHost> {
  const at = win32.join(folder, 'host')
  const program = win32.join(at, `nexgile-host-${createHash('sha256').update(source).digest('hex').slice(0, 12)}.exe`)
  if (!existsSync(program)) {
    const compiler = compilers(root).find((path) => existsSync(path))
    if (!compiler) throw new Problem('This Windows has no .NET Framework 4, which the service needs. Switch the feature ".NET Framework 4.8" on.')
    mkdirSync(at, { recursive: true })
    const [text, beside] = [win32.join(at, 'host.cs'), `${program}.new.exe`]
    writeFileSync(text, source)
    const r = await ran([compiler, '/nologo', '/target:exe', '/platform:anycpu', '/optimize+', `/out:${beside}`, ...PARTS.map((part) => `/reference:${part}`), text], { timeoutMs: 120_000 })
    rmSync(text, { force: true })
    if (r.code !== 0) throw new Problem(`The program for the service could not be made: ${(r.out || r.err).split('\n').find((line) => /error/i.test(line))?.trim().slice(0, 300) ?? `exit ${r.code}`}`)
    renameSync(beside, program)
  }
  return {
    program,
    async ask(args, input) {
      const r = await ran([program, ...args], input === undefined ? {} : { input: `${input}\n` })
      if (r.code !== 0) throw new Problem((r.err || r.out).split('\n').at(-1)?.slice(0, 400) || `The program for the service ended with ${r.code}.`)
      return r.out
    },
  }
}
