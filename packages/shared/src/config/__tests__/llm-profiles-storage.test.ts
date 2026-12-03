/**
 * PRV-03 configuration profiles: storage, migration and shared sign-in.
 *
 * Each test runs in a subprocess with its own NEXGILE_CONFIG_DIR, because
 * CONFIG_DIR is read once at import time (same pattern as
 * storage-update-llm-connection.test.ts).
 */
import { describe, expect, it } from 'bun:test'
import { existsSync, mkdtempSync, mkdirSync, readFileSync, writeFileSync } from 'fs'
import { join } from 'path'
import { tmpdir } from 'os'
import { pathToFileURL } from 'url'

const STORAGE_MODULE_PATH = pathToFileURL(join(import.meta.dir, '..', 'storage.ts')).href
const CREDENTIALS_MODULE_PATH = pathToFileURL(join(import.meta.dir, '..', '..', 'credentials', 'index.ts')).href
const PI_RESOLVER_SETUP_PATH = pathToFileURL(join(import.meta.dir, '..', '..', '..', 'tests', 'setup', 'register-pi-model-resolver.ts')).href

function setup(llmConnections: unknown[], extra: Record<string, unknown> = {}) {
  const configDir = mkdtempSync(join(tmpdir(), 'nexgile-profiles-'))
  const workspaceRoot = join(configDir, 'workspaces', 'my-workspace')
  mkdirSync(workspaceRoot, { recursive: true })
  writeFileSync(join(workspaceRoot, 'config.json'), JSON.stringify({
    id: 'ws-config-1', name: 'My Workspace', slug: 'my-workspace', createdAt: 1, updatedAt: 1,
  }, null, 2))
  const configPath = join(configDir, 'config.json')
  const config = {
    workspaces: [{ id: 'ws-1', name: 'My Workspace', rootPath: workspaceRoot, createdAt: 1 }],
    activeWorkspaceId: 'ws-1',
    activeSessionId: null,
    defaultLlmConnection: (llmConnections[0] as { slug?: string } | undefined)?.slug,
    llmConnections,
    ...extra,
  }
  writeFileSync(configPath, JSON.stringify(config, null, 2))

  /** Run `body` (async JS with `storage` and `credentials` in scope); returns what it prints as JSON. */
  function run(body: string): any {
    const script = `
      import '${PI_RESOLVER_SETUP_PATH}';
      import * as storage from '${STORAGE_MODULE_PATH}';
      import * as credentials from '${CREDENTIALS_MODULE_PATH}';
      const manager = credentials.getCredentialManager();
      const result = await (async () => { ${body} })();
      process.stdout.write('\\n__RESULT__' + JSON.stringify(result ?? null));
    `
    const proc = Bun.spawnSync([process.execPath, '--eval', script], {
      env: { ...process.env, NEXGILE_CONFIG_DIR: configDir },
      stdout: 'pipe',
      stderr: 'pipe',
    })
    const out = proc.stdout.toString()
    if (proc.exitCode !== 0 || !out.includes('__RESULT__')) {
      throw new Error(`subprocess failed (exit ${proc.exitCode})\nstdout:\n${out}\nstderr:\n${proc.stderr.toString()}`)
    }
    return JSON.parse(out.slice(out.lastIndexOf('__RESULT__') + '__RESULT__'.length))
  }

  const readConfig = () => JSON.parse(readFileSync(configPath, 'utf-8'))
  return { configDir, configPath, run, readConfig }
}

// Connections as they were saved before profiles existed, on current models so
// no unrelated model migration applies.
const LEGACY_CONNECTIONS = [
  {
    slug: 'anthropic-api',
    name: 'Anthropic (API Key)',
    providerType: 'anthropic',
    authType: 'api_key',
    models: ['claude-opus-5-5', 'claude-sonnet-5-5', 'claude-haiku-5-5'],
    defaultModel: 'claude-opus-5-5',
    modelSelectionMode: 'userDefined3Tier',
    midStreamBehavior: 'queue',
    createdAt: 1700000000000,
    lastUsedAt: 1700000001000,
  },
  {
    slug: 'ollama',
    name: 'Local model (Ollama)',
    providerType: 'pi_compat',
    authType: 'none',
    baseUrl: 'http://localhost:11434/v1',
    models: ['qwen3-coder:30b'],
    defaultModel: 'qwen3-coder:30b',
    modelSelectionMode: 'userDefined3Tier',
    customEndpoint: { api: 'openai-completions', supportsImages: false, maxTokens: 16384 },
    midStreamBehavior: 'steer',
    createdAt: 1700000002000,
  },
]

describe('PRV-03 migration: existing connections open unchanged', () => {
  it('keeps every field of connections saved before profiles existed', () => {
    const { run, readConfig } = setup(structuredClone(LEGACY_CONNECTIONS))
    const before = readConfig().llmConnections

    const listed = run(`
      storage.migrateLegacyLlmConnectionsConfig();
      return storage.getLlmConnections();
    `)

    const after = readConfig().llmConnections
    expect(after).toEqual(before)
    expect(listed).toEqual(before)
    // No profile fields are invented for them, so they behave exactly as before
    for (const connection of after) {
      expect(connection.modelSettings).toBeUndefined()
      expect(connection.credentialsFrom).toBeUndefined()
    }
  })

  it('keeps model settings and a shared sign-in through migration and unrelated saves', () => {
    const profile = {
      ...structuredClone(LEGACY_CONNECTIONS[0]),
      slug: 'deep-thinker',
      name: 'Deep thinker',
      modelSettings: { reasoningEffort: 'max', temperature: 0.2, rateLimitSeconds: 10, consecutiveMistakeLimit: 3 },
      credentialsFrom: 'anthropic-api',
    }
    const { run, readConfig } = setup([structuredClone(LEGACY_CONNECTIONS[0]), profile])

    run(`
      storage.migrateLegacyLlmConnectionsConfig();
      storage.updateLlmConnection('deep-thinker', { lastUsedAt: 1700000009000 });
      storage.updateLlmConnection('deep-thinker', { midStreamBehavior: 'steer' });
    `)

    const saved = readConfig().llmConnections.find((c: any) => c.slug === 'deep-thinker')
    expect(saved.modelSettings).toEqual(profile.modelSettings)
    expect(saved.credentialsFrom).toBe('anthropic-api')
    expect(saved.midStreamBehavior).toBe('steer')
  })
})

describe('PRV-03 add, rename and delete profiles', () => {
  it('refuses to delete the only profile with the reference message', () => {
    const { run, readConfig } = setup([structuredClone(LEGACY_CONNECTIONS[0])])
    const result = run(`
      const sync = storage.deleteLlmConnection('anthropic-api');
      const profile = await storage.deleteLlmProfile('anthropic-api');
      return { sync, profile };
    `)
    expect(result.sync).toBe(false)
    expect(result.profile).toEqual({ success: false, code: 'cannotDeleteOnlyProfile' })
    expect(readConfig().llmConnections).toHaveLength(1)
  })

  it('adds a profile on the same provider that uses the same sign-in', () => {
    const { run, readConfig } = setup(structuredClone(LEGACY_CONNECTIONS))
    const result = run(`
      await manager.setLlmApiKey('anthropic-api', 'sk-ant-test-key');
      const profile = storage.duplicateLlmConnection('anthropic-api', '  Deep thinker ');
      storage.updateLlmConnection(profile.slug, { modelSettings: { reasoningEffort: 'high' } });
      storage.updateLlmConnection('anthropic-api', { modelSettings: { reasoningEffort: 'low' } });
      return {
        profile,
        key: await manager.getLlmApiKey(profile.slug),
        hasCredentials: await manager.hasLlmCredentials(profile.slug, 'api_key'),
        ownKey: await manager.get({ type: 'llm_api_key', connectionSlug: profile.slug }),
      };
    `)
    expect(result.profile.slug).toBe('deep-thinker')
    expect(result.profile.name).toBe('Deep thinker')
    expect(result.profile.providerType).toBe('anthropic')
    expect(result.profile.models).toEqual(LEGACY_CONNECTIONS[0]!.models)
    expect(result.profile.credentialsFrom).toBe('anthropic-api')
    expect(result.key).toBe('sk-ant-test-key')
    expect(result.hasCredentials).toBe(true)
    // Reads go to the owner; nothing secret is copied
    expect(result.ownKey?.value).toBe('sk-ant-test-key')

    const connections = readConfig().llmConnections
    const byslug = Object.fromEntries(connections.map((c: any) => [c.slug, c]))
    expect(byslug['anthropic-api'].modelSettings).toEqual({ reasoningEffort: 'low' })
    expect(byslug['deep-thinker'].modelSettings).toEqual({ reasoningEffort: 'high' })
  })

  it('refuses empty and duplicate names when adding or renaming', () => {
    const { run } = setup(structuredClone(LEGACY_CONNECTIONS))
    const result = run(`
      const attempt = (fn) => { try { fn(); return 'ok'; } catch (e) { return e.code ?? String(e); } };
      return {
        addEmpty: attempt(() => storage.duplicateLlmConnection('anthropic-api', '  ')),
        addExisting: attempt(() => storage.duplicateLlmConnection('anthropic-api', 'local model (ollama)')),
        addMissing: attempt(() => storage.duplicateLlmConnection('nope', 'X')),
        renameEmpty: attempt(() => storage.renameLlmConnection('ollama', '')),
        renameExisting: attempt(() => storage.renameLlmConnection('ollama', 'Anthropic (API Key)')),
        renameSelf: attempt(() => storage.renameLlmConnection('ollama', 'Local model (Ollama)')),
        renameOk: attempt(() => storage.renameLlmConnection('ollama', 'Ollama on my desk')),
        name: storage.getLlmConnection('ollama').name,
      };
    `)
    expect(result).toEqual({
      addEmpty: 'nameEmpty',
      addExisting: 'nameExists',
      addMissing: 'profileNotFound',
      renameEmpty: 'nameEmpty',
      renameExisting: 'nameExists',
      renameSelf: 'ok',
      renameOk: 'ok',
      name: 'Ollama on my desk',
    })
  })

  it('keeps a shared sign-in working when the profile that owns it is deleted', () => {
    const { run, readConfig } = setup(structuredClone(LEGACY_CONNECTIONS))
    const result = run(`
      await manager.setLlmApiKey('anthropic-api', 'sk-ant-owner-key');
      const a = storage.duplicateLlmConnection('anthropic-api', 'Profile A');
      const b = storage.duplicateLlmConnection(a.slug, 'Profile B');
      const deleted = await storage.deleteLlmProfile('anthropic-api');
      return {
        bSharedFrom: b.credentialsFrom,
        deleted,
        aKey: await manager.getLlmApiKey(a.slug),
        bKey: await manager.getLlmApiKey(b.slug),
      };
    `)
    // A copy of a copy shares the original sign-in, not a chain
    expect(result.bSharedFrom).toBe('anthropic-api')
    expect(result.deleted).toEqual({ success: true })
    expect(result.aKey).toBe('sk-ant-owner-key')
    expect(result.bKey).toBe('sk-ant-owner-key')
    const bySlug = Object.fromEntries(readConfig().llmConnections.map((c: any) => [c.slug, c]))
    expect(bySlug['anthropic-api']).toBeUndefined()
    expect(bySlug['profile-a'].credentialsFrom).toBeUndefined()
    expect(bySlug['profile-b'].credentialsFrom).toBe('profile-a')
  })

  it('gives a profile its own key when it is edited, leaving the original alone', () => {
    const { run } = setup(structuredClone(LEGACY_CONNECTIONS))
    const result = run(`
      await manager.setLlmApiKey('anthropic-api', 'sk-ant-original');
      const p = storage.duplicateLlmConnection('anthropic-api', 'Work key');
      await storage.detachLlmProfileCredentials(p.slug);
      const copied = await manager.getLlmApiKey(p.slug);
      await manager.setLlmApiKey(p.slug, 'sk-ant-work');
      return {
        copied,
        profileKey: await manager.getLlmApiKey(p.slug),
        originalKey: await manager.getLlmApiKey('anthropic-api'),
        link: storage.getLlmConnection(p.slug).credentialsFrom ?? null,
      };
    `)
    expect(result).toEqual({
      copied: 'sk-ant-original',
      profileKey: 'sk-ant-work',
      originalKey: 'sk-ant-original',
      link: null,
    })
  })
})

describe("WEB-17 an organisation's shared connection leaves a workspace", () => {
  const ORG = {
    slug: 'org-acme-openai',
    name: 'Acme OpenAI',
    providerType: 'pi',
    authType: 'api_key',
    piAuthProvider: 'openai',
    models: ['pi/gpt-4.1'],
    defaultModel: 'pi/gpt-4.1',
    modelSelectionMode: 'userDefined3Tier',
    createdAt: 1700000003000,
  }

  it('removes the only connection and its key, where deleteLlmConnection keeps it', () => {
    const { run, readConfig, configDir } = setup([structuredClone(ORG)], { lastSessionChoice: { llmConnection: 'org-acme-openai' } })
    const ws = readConfig().workspaces[0].rootPath
    writeFileSync(join(ws, 'config.json'), JSON.stringify({ id: 'ws-config-1', name: 'My Workspace', slug: 'my-workspace', createdAt: 1, updatedAt: 1, defaults: { defaultLlmConnection: 'org-acme-openai', model: 'pi/gpt-4.1' } }, null, 2))
    const result = run(`
      await manager.setLlmApiKey('org-acme-openai', 'sk-org-shared-key-0001');
      const kept = storage.deleteLlmConnection('org-acme-openai');
      const removed = await storage.removeManagedLlmConnection('org-acme-openai');
      const again = await storage.removeManagedLlmConnection('org-acme-openai');
      return { kept, removed, again, key: await manager.getLlmApiKey('org-acme-openai'), connections: storage.getLlmConnections().length, def: storage.getDefaultLlmConnection() };
    `)
    expect(result).toEqual({ kept: false, removed: true, again: false, key: null, connections: 0, def: null })
    const config = readConfig()
    expect([config.llmConnections, config.defaultLlmConnection, config.lastSessionChoice]).toEqual([[], undefined, undefined])
    expect(JSON.parse(readFileSync(join(ws, 'config.json'), 'utf-8')).defaults).toEqual({})
    // Nothing of the key is left in the folder (the store is encrypted; this is the file's own bytes)
    for (const name of ['config.json', 'credentials.enc']) {
      const path = join(configDir, name)
      if (existsSync(path)) expect(readFileSync(path).includes(Buffer.from('sk-org-shared-key-0001'))).toBe(false)
    }
  })

  it("never hands its key to a profile that used its sign-in, and leaves the workspace's own connections", () => {
    const { run, readConfig } = setup([structuredClone(ORG), structuredClone(LEGACY_CONNECTIONS[0]!), { ...structuredClone(LEGACY_CONNECTIONS[0]!), slug: 'borrower', name: 'Borrower', credentialsFrom: 'org-acme-openai' }])
    const result = run(`
      await manager.setLlmApiKey('org-acme-openai', 'sk-org-shared-key-0002');
      await manager.setLlmApiKey('anthropic-api', 'sk-ant-own-key-0002');
      const before = await manager.getLlmApiKey('borrower');
      const removed = await storage.removeManagedLlmConnection('org-acme-openai');
      return { before, removed, borrower: await manager.getLlmApiKey('borrower'), own: await manager.getLlmApiKey('anthropic-api'), org: await manager.getLlmApiKey('org-acme-openai'), def: storage.getDefaultLlmConnection() };
    `)
    expect(result).toEqual({ before: 'sk-org-shared-key-0002', removed: true, borrower: null, own: 'sk-ant-own-key-0002', org: null, def: 'anthropic-api' })
    expect(readConfig().llmConnections.map((c: { slug: string; credentialsFrom?: string }) => [c.slug, c.credentialsFrom ?? null])).toEqual([['anthropic-api', null], ['borrower', null]])
  })

  it("refuses a workspace's own connection", () => {
    const { run } = setup(structuredClone(LEGACY_CONNECTIONS))
    const result = run(`
      try { await storage.removeManagedLlmConnection('anthropic-api'); return 'removed' } catch (e) { return String(e.message) }
    `)
    expect(result).toBe('only an organisation connection (org-) is removed this way')
  })
})
