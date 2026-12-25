/**
 * Command lines for every exit code that a command says it can give. `every-exit-code.test.ts` runs them, and fails for a code without one.
 * `make` prepares an empty folder in which the command is started.
 */
import { cpSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'

export interface ExitCase {
  command: string
  exit: number
  says: string
  args: string[]
  make?(folder: string): void
  /** What the person reads, on either output. */
  reads: string | RegExp
}

export const FIXTURES = resolve(import.meta.dir, '../../../../agent-spec/fixtures/v1')
export const refund = (folder: string): void => cpSync(join(FIXTURES, 'refund'), folder, { recursive: true })
export const broken = (folder: string): void => {
  refund(folder)
  writeFileSync(join(folder, 'models.yaml'), 'models:\n  main: { size: 3 }\n')
}

export const EXIT_CASES: ExitCase[] = [
  { command: 'init', exit: 0, says: 'an empty folder', args: ['init', 'mine'], reads: 'mine/agent-package.yaml' },
  { command: 'init', exit: 1, says: 'a file that is there', args: ['init'], make: (folder) => writeFileSync(join(folder, 'models.yaml'), 'x'), reads: 'models.yaml is there already' },
  { command: 'init', exit: 2, says: 'a name that cannot be', args: ['init', 'x', '--name', 'Größe'], reads: '"Größe" cannot be the name of a package' },
  { command: 'check', exit: 0, says: 'the example package', args: ['check'], make: refund, reads: 'refund 1.0.0: 14 files, no findings.' },
  { command: 'check', exit: 1, says: 'a mistake', args: ['check'], make: broken, reads: /^models\.yaml:2:11 unknown_field models\.main\.size: /m },
  { command: 'check', exit: 2, says: 'no such folder', args: ['check', 'nowhere'], reads: 'There is no folder nowhere.' },
  { command: 'build', exit: 0, says: 'the example package', args: ['build'], make: refund, reads: '.nexgile/refund-1.0.0.tar.gz' },
  { command: 'build', exit: 1, says: 'a mistake', args: ['build'], make: broken, reads: 'models.main.size' },
  { command: 'build', exit: 2, says: 'an archive in the package itself', args: ['build', '--out', 'refund.tar.gz'], make: refund, reads: 'would become a part of the package' },
  { command: 'version', exit: 0, says: 'the version', args: ['version'], reads: 'nexgile.agents/v1' },
  { command: 'version', exit: 2, says: 'a word too many', args: ['version', 'x'], reads: '"version" takes nothing after its name' },
]
