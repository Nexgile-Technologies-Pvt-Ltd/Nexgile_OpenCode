/** DBR-1.2 and RPO-17 in tests: a file goes the whole way of a person's upload, up to the repository that is made of it. */
import { createHash } from 'node:crypto'
import type { AppDeps } from '../../src/http/deps.ts'
import { createCapturingLogger } from '../../src/observability/logger.ts'
import { codeImportsEnv } from '../../src/specs/code-imports/routes.ts'
import { addVersion, createImport, readVersion } from '../../src/specs/code-imports/service.ts'
import { addCodeVersion, completeUpload, createCodeUpload, putPart, readArchiveVersion, type CodeUploadsEnv } from '../../src/specs/code-imports/uploads.ts'
import { exportText, type ExportedObject } from '../../src/testing/db-export.ts'
import type { OrgsWorld } from './two-orgs.ts'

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

export interface UploadedCode {
  orgId: string
  projectId: string
  userId: string
  /** The archive. */
  bytes: Uint8Array
  name?: string
  importId?: string
  named?: string
  dated?: string
  fileName?: string
}

/** RPO-17: the start and the parts of an upload of code, without its end. */
export async function sendCode(deps: AppDeps, o: UploadedCode): Promise<ImportedCode> {
  const env = codeImportsEnv(deps)
  const actor = { userId: o.userId, source: 'person' as const }
  const version = { named: o.named ?? 'Delivery', dated: o.dated ?? '2026-03-01', fileName: o.fileName ?? 'code.zip', sizeBytes: o.bytes.byteLength }
  const made = await deps.db.withOrg(o.orgId, (tx) => (o.importId ? addCodeVersion(tx, env, actor, o.importId, version) : createCodeUpload(tx, env, actor, o.projectId, { ...version, name: o.name ?? 'Shop' })), { userId: o.userId })
  const { number, id } = made.version
  for (let part = 1; part <= made.parts; part++) {
    const bytes = o.bytes.slice((part - 1) * made.partBytes, part * made.partBytes)
    await putPart(env, o.orgId, { importId: made.import.id, number, part, sha256: createHash('sha256').update(bytes).digest('hex'), declaredLength: String(bytes.byteLength), body: new Response(bytes).body! })
  }
  return { importId: made.import.id, versionId: id, number }
}

/** The whole way of an uploaded archive, up to the repository that is made of it. */
export async function uploadCode(deps: AppDeps, o: UploadedCode, over: Partial<CodeUploadsEnv> = {}): Promise<ImportedCode> {
  const sent = await sendCode(deps, o)
  const env = { ...codeImportsEnv(deps), ...over }
  await completeUpload(env, o.orgId, sent.importId, sent.number)
  await readArchiveVersion(env, o.orgId, sent.versionId, { attempt: 1, maxAttempts: 1, log: createCapturingLogger({ env: 'test', version: 'test' }).logger })
  return sent
}

/** A running workspace with these repositories in it: a person's own, or the one of a project's agents. */
export async function workspaceWith(w: Pick<OrgsWorld, 't'>, repositoryIds: readonly string[], orgId: string, ownerUserId: string, agentsOfProject: string | null = null): Promise<string> {
  const id = Bun.randomUUIDv7()
  const now = new Date()
  await w.t.admin`
    insert into workspaces (id, org_id, name, owner_user_id, kind, spec_project_id, desired_state, state, state_changed_at, provider, created_at)
    values (${id}, ${orgId}, 'agent', ${ownerUserId}, ${agentsOfProject ? 'specs_agent' : 'interactive'}, ${agentsOfProject}, 'running', 'running', ${now}, 'fake', ${now})`
  for (const [position, repositoryId] of repositoryIds.entries()) await w.t.admin`insert into workspace_repositories (workspace_id, org_id, repository_id, position) values (${id}, ${orgId}, ${repositoryId}, ${position})`
  return id
}

/** The real `git`, as a runner calls it, with the token of its workspace. */
export async function runnersGit(args: readonly string[], o: { cwd?: string; token?: string } = {}): Promise<{ code: number; out: string; err: string }> {
  const auth = o.token ? ['-c', `http.extraHeader=Authorization: Basic ${Buffer.from(`x:${o.token}`).toString('base64')}`] : []
  const p = Bun.spawn(['git', '-c', 'credential.helper=', '-c', 'protocol.version=0', ...auth, ...args], { cwd: o.cwd, env: { ...process.env, GIT_TERMINAL_PROMPT: '0', GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_SYSTEM: '/dev/null', NO_PROXY: '*', HTTPS_PROXY: '', HTTP_PROXY: '', https_proxy: '', http_proxy: '' }, stdout: 'pipe', stderr: 'pipe' })
  const [out, err, code] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text(), p.exited])
  // `--filter`, which a runner always asks for, is a wish this server does not know
  return { code, out: out.trim(), err: err.replaceAll('warning: filtering not recognized by server, ignoring\n', '') }
}
