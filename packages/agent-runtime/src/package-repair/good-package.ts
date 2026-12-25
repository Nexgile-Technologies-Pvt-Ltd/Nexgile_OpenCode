/** The good packages on which the broken ones are based: `packages/agent-spec/fixtures/v1`. */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Example } from '@nexgile/agent-spec/check/examples'
import type { PackageFiles } from '@nexgile/agent-spec/files'

const root = join(import.meta.dir, '../../../agent-spec/fixtures/v1')
const read = new Map<string, PackageFiles>()

export function goodPackage(name: Example['base']): PackageFiles {
  let files = read.get(name)
  if (!files) {
    const folder = join(root, name)
    read.set(name, (files = new Map([...new Bun.Glob('**/*').scanSync({ cwd: folder, dot: true })].map((file) => [file.replaceAll('\\', '/'), new Uint8Array(readFileSync(join(folder, file)))]))))
  }
  return files
}
