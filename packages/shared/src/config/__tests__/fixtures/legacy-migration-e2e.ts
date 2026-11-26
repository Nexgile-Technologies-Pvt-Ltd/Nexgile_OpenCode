/**
 * Subprocess driver for legacy-config-migration.e2e.test.ts.
 *
 * CONFIG_DIR is resolved once when paths.ts loads, so each phase runs in its
 * own process with its own HOME / NEXGILE_CONFIG_DIR:
 *
 *   seed   — NEXGILE_CONFIG_DIR=<home>/.craft-agent: writes data with the real
 *            storage code, the way a pre-rename install laid it out.
 *   verify — default config dir (<home>/.nexgile-opencode): runs the migration, then
 *            reads everything back through the same storage code.
 *
 * Prints one JSON line with the results.
 */
import { join } from 'path';
import { CONFIG_DIR } from '../../paths.ts';
import { saveConfig, loadStoredConfig, addWorkspace } from '../../storage.ts';
import type { StoredConfig } from '../../storage.ts';
import { createSession, listSessions } from '../../../sessions/storage.ts';
import { SecureStorageBackend } from '../../../credentials/backends/secure-storage.ts';
import { migrateLegacyConfigDir } from '../../legacy-config-migration.ts';

const CREDENTIAL_ID = { type: 'llm_api_key' as const, connectionSlug: 'e2e-connection' };

async function seed(): Promise<void> {
  saveConfig({ workspaces: [], activeWorkspaceId: null } as unknown as StoredConfig);
  const workspace = addWorkspace({ name: 'E2E Workspace', rootPath: join(CONFIG_DIR, 'workspaces', 'e2e-ws') });
  const session = await createSession(workspace.rootPath, { name: 'E2E Session' });
  await new SecureStorageBackend().set(CREDENTIAL_ID, { value: 'sk-e2e-secret' });
  console.log(JSON.stringify({ configDir: CONFIG_DIR, workspaceRootPath: workspace.rootPath, sessionId: session.id }));
}

async function verify(): Promise<void> {
  const migration = migrateLegacyConfigDir();
  const config = loadStoredConfig();
  const workspace = config?.workspaces.find((w) => w.name === 'E2E Workspace');
  const sessions = workspace ? listSessions(workspace.rootPath) : [];
  const credential = await new SecureStorageBackend().get(CREDENTIAL_ID);
  console.log(
    JSON.stringify({
      configDir: CONFIG_DIR,
      migration,
      workspaceRootPath: workspace?.rootPath ?? null,
      sessionIds: sessions.map((s) => s.id),
      credentialValue: credential?.value ?? null,
    }),
  );
}

const mode = process.argv[2];
if (mode === 'seed') await seed();
else if (mode === 'verify') await verify();
else throw new Error(`unknown mode: ${mode}`);
