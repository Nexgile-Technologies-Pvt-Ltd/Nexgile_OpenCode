/**
 * The audit log's operator script (PLT-10). Run from the package folder (PLT-01 step 2):
 *
 *   cd apps/platform-api && bun scripts/audit.ts catalogue --markdown
 *
 * Commands:
 * - `catalogue --markdown`: the catalogue as the Markdown table of docs/cloud/audit-log.md (a test keeps it current);
 *   `catalogue` alone prints one action per line.
 *
 * It exits 0 on success, 1 when a check fails and 2 on a usage error.
 */
import { AUDIT_ACTIONS, catalogueMarkdown } from '../src/audit/catalogue.ts'

export const AUDIT_SCRIPT_USAGE = 'Usage: bun scripts/audit.ts catalogue [--markdown]'

export interface ScriptIo {
  out(line: string): void
  err(line: string): void
}

export async function runAuditScript(argv: string[], io: ScriptIo): Promise<number> {
  const [command, ...rest] = argv
  switch (command) {
    case 'catalogue': {
      if (rest.length > 1 || (rest[0] !== undefined && rest[0] !== '--markdown')) {
        io.err(AUDIT_SCRIPT_USAGE)
        return 2
      }
      if (rest[0] === '--markdown') io.out(catalogueMarkdown())
      else for (const action of Object.keys(AUDIT_ACTIONS)) io.out(action)
      return 0
    }
    default:
      io.err(AUDIT_SCRIPT_USAGE)
      return 2
  }
}

if (import.meta.main) {
  const code = await runAuditScript(process.argv.slice(2), { out: (l) => console.log(l), err: (l) => console.error(l) })
  process.exit(code)
}
