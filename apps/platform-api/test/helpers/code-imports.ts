/** DBR-1.2 in tests: an export goes the whole way of a person's upload, up to the repository that is made of it. */
import { createHash } from 'node:crypto'
import type { AppDeps } from '../../src/http/deps.ts'
import { createCapturingLogger } from '../../src/observability/logger.ts'
import { codeImportsEnv } from '../../src/specs/code-imports/routes.ts'
import { addVersion, createImport, readVersion } from '../../src/specs/code-imports/service.ts'
import { exportText, type ExportedObject } from '../../src/testing/db-export.ts'

export interface ImportedCode {
  importId: string
  versionId: string
  number: number
}

/** One procedure of a database `shop`, for tests that need an import and do not look at what is in it. */
export const ONE_PROCEDURE: ExportedObject[] = [{ kind: 'procedure', schema: 'sales', name: 'close_day', text: 'create procedure sales.close_day()\nlanguage sql\nas $$ update orders set closed = true $$;' }]

export async function importExport(
  deps: AppDeps,
  o: { orgId: string; projectId: string; userId: string; text?: string; name?: string; importId?: string; bytes?: Uint8Array; fileName?: string },
): Promise<ImportedCode> {
  const bytes = o.bytes ?? new TextEncoder().encode(o.text ?? exportText('postgresql', ONE_PROCEDURE, o.name ? { name: o.name } : {}))
  const env = codeImportsEnv(deps)
  const actor = { userId: o.userId, source: 'person' as const }
  const body = { fileName: o.fileName ?? 'export.txt', contentType: 'text/plain' as const, sizeBytes: bytes.byteLength, sha256: createHash('sha256').update(bytes).digest('hex') }
  const made = await deps.db.withOrg(o.orgId, (tx) => (o.importId ? addVersion(tx, env, actor, o.importId, body) : createImport(tx, env, actor, o.projectId, body)), { userId: o.userId })
  const { objectId } = made.upload
  const key = await deps.db.withOrg(o.orgId, async (tx) => (await tx.sql<{ key: string }>`select key from objects where id = ${objectId}`)[0]!.key)
  await deps.objectStore.put('objects', key, bytes, { contentType: body.contentType, sizeBytes: bytes.byteLength })
  await deps.db.withOrg(o.orgId, (tx) => deps.objects.complete(tx, objectId, o.userId), { userId: o.userId })
  await deps.objects.verify(o.orgId, objectId)
  await readVersion(env, o.orgId, made.version.id, { attempt: 1, maxAttempts: 1, log: createCapturingLogger({ env: 'test', version: 'test' }).logger })
  return { importId: made.import.id, versionId: made.version.id, number: made.version.number }
}
