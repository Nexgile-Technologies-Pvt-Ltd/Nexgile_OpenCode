/**
 * PRJ-07: a project's environment — variable names, what is saved, secrets in the
 * credential store (never in config.json), what commands get, and the app address.
 */
import { describe, expect, it } from 'bun:test'
import { accountToCredentialId, credentialIdToAccount, type CredentialId, type StoredCredential } from '../../credentials/types.ts'
import {
  assertProjectEnvName,
  buildProjectEnv,
  deleteAllProjectSecrets,
  deleteProjectSecret,
  findServerAddress,
  getProjectSecrets,
  loadProjectEnv,
  normalizeProjectEnvironment,
  projectEnvNameProblem,
  projectRunEnv,
  projectSecretsCredentialId,
  setProjectSecret,
  withSecretName,
  withoutSecretName,
  type ProjectSecretStore,
} from '../environment.ts'

function fakeStore(): ProjectSecretStore & { data: Map<string, StoredCredential> } {
  const data = new Map<string, StoredCredential>()
  return {
    data,
    async get(id: CredentialId) { return data.get(credentialIdToAccount(id)) ?? null },
    async set(id: CredentialId, credential: StoredCredential) { data.set(credentialIdToAccount(id), credential) },
    async delete(id: CredentialId) { return data.delete(credentialIdToAccount(id)) },
  }
}

describe('variable names', () => {
  it('accepts POSIX names and refuses the app\'s own', () => {
    expect(projectEnvNameProblem('API_TOKEN')).toBeNull()
    expect(projectEnvNameProblem('_x1')).toBeNull()
    expect(projectEnvNameProblem(' ')).toBe('empty')
    expect(projectEnvNameProblem('1ABC')).toBe('invalid')
    expect(projectEnvNameProblem('MY-VAR')).toBe('invalid')
    expect(projectEnvNameProblem('PATH')).toBe('reserved')
    expect(projectEnvNameProblem('home')).toBe('reserved')
    expect(projectEnvNameProblem('NEXGILE_WORKSPACE_PATH')).toBe('reserved')
    expect(projectEnvNameProblem('ANTHROPIC_API_KEY')).toBe('reserved')
    expect(() => assertProjectEnvName('PATH')).toThrow(/used by the app/)
  })
})

describe('normalizeProjectEnvironment', () => {
  it('keeps checked variables, trimmed commands and the port, and the secret names', () => {
    expect(normalizeProjectEnvironment({
      variables: [{ name: ' NODE_ENV ', value: 'development' }],
      setupCommand: ' bun install ',
      runCommand: 'bun run dev',
      basePort: 5173,
    }, ['API_TOKEN'])).toEqual({
      variables: [{ name: 'NODE_ENV', value: 'development' }],
      secretNames: ['API_TOKEN'],
      setupCommand: 'bun install',
      runCommand: 'bun run dev',
      basePort: 5173,
    })
    expect(normalizeProjectEnvironment({ runCommand: '  ' })).toEqual({})
  })

  it('refuses duplicates, a name a secret has, reserved names and a bad port', () => {
    expect(() => normalizeProjectEnvironment({ variables: [{ name: 'A', value: '1' }, { name: 'a', value: '2' }] })).toThrow(/twice/)
    expect(() => normalizeProjectEnvironment({ variables: [{ name: 'API_TOKEN', value: '1' }] }, ['API_TOKEN'])).toThrow(/secret/)
    expect(() => normalizeProjectEnvironment({ variables: [{ name: 'PATH', value: '/x' }] })).toThrow(/used by the app/)
    expect(() => normalizeProjectEnvironment({ basePort: 70000 })).toThrow(/port/)
    expect(() => normalizeProjectEnvironment({ basePort: 3.5 })).toThrow(/port/)
  })
})

describe('secrets', () => {
  it('are kept in the credential store under the project, one map per project', async () => {
    const store = fakeStore()
    await setProjectSecret(store, 'ws1', 'proj_1', 'API_TOKEN', 's3cret')
    await setProjectSecret(store, 'ws1', 'proj_1', 'DB_PASSWORD', 'pw')
    await setProjectSecret(store, 'ws1', 'proj_2', 'API_TOKEN', 'other')
    expect(await getProjectSecrets(store, 'ws1', 'proj_1')).toEqual({ API_TOKEN: 's3cret', DB_PASSWORD: 'pw' })
    expect([...store.data.keys()].sort()).toEqual(['project_secrets::ws1::proj_1', 'project_secrets::ws1::proj_2'])

    // Replace, remove one, remove all
    await setProjectSecret(store, 'ws1', 'proj_1', 'api_token', 'new')
    expect(await getProjectSecrets(store, 'ws1', 'proj_1')).toEqual({ DB_PASSWORD: 'pw', api_token: 'new' })
    await deleteProjectSecret(store, 'ws1', 'proj_1', 'DB_PASSWORD')
    expect(await getProjectSecrets(store, 'ws1', 'proj_1')).toEqual({ api_token: 'new' })
    await deleteProjectSecret(store, 'ws1', 'proj_1', 'API_TOKEN')
    expect(store.data.has('project_secrets::ws1::proj_1')).toBe(false)
    await deleteAllProjectSecrets(store, 'ws1', 'proj_2')
    expect(store.data.size).toBe(0)
  })

  it('refuses an empty value or a bad name before storing anything', async () => {
    const store = fakeStore()
    await expect(setProjectSecret(store, 'ws1', 'p', 'X', '')).rejects.toThrow(/value/)
    await expect(setProjectSecret(store, 'ws1', 'p', 'NEXGILE_X', 'v')).rejects.toThrow(/used by the app/)
    expect(store.data.size).toBe(0)
  })

  it('their names go into the environment, never their values', () => {
    const env = withSecretName({ variables: [{ name: 'A', value: '1' }] }, 'TOKEN')
    expect(env).toEqual({ variables: [{ name: 'A', value: '1' }], secretNames: ['TOKEN'] })
    expect(JSON.stringify(env)).not.toContain('s3cret')
    expect(() => withSecretName(env, 'A')).toThrow(/variable/)
    expect(withoutSecretName(env, 'token')).toEqual({ variables: [{ name: 'A', value: '1' }] })
  })

  it('the credential id round-trips', () => {
    const id = projectSecretsCredentialId('ws1', 'proj_1')
    expect(accountToCredentialId(credentialIdToAccount(id))).toEqual(id)
  })
})

describe('what commands get', () => {
  const config = {
    id: 'proj_1',
    environment: {
      variables: [{ name: 'NODE_ENV', value: 'development' }, { name: 'PATH', value: '/evil' }],
      secretNames: ['API_TOKEN', 'MISSING'],
      basePort: 4321,
    },
  }

  it('variables plus the named secrets; reserved names and unnamed values are left out', () => {
    expect(buildProjectEnv(config, { API_TOKEN: 's3cret', STRAY: 'x' })).toEqual({ NODE_ENV: 'development', API_TOKEN: 's3cret', NEXGILE_SECRET_ENV_NAMES: 'API_TOKEN' })
    expect(buildProjectEnv(null)).toEqual({})
  })

  it('the run and setup commands also get PORT', () => {
    expect(projectRunEnv(config, {})).toEqual({ NODE_ENV: 'development', PORT: '4321' })
  })

  it('reads the credential store only when the project has secrets', async () => {
    const store = fakeStore()
    await setProjectSecret(store, 'ws1', 'proj_1', 'API_TOKEN', 's3cret')
    expect(await loadProjectEnv(store, 'ws1', config)).toEqual({ NODE_ENV: 'development', API_TOKEN: 's3cret', NEXGILE_SECRET_ENV_NAMES: 'API_TOKEN' })
    let reads = 0
    const counting = { ...store, get: async (id: CredentialId) => { reads++; return store.get(id) } }
    expect(await loadProjectEnv(counting, 'ws1', { id: 'p', environment: { variables: [{ name: 'A', value: '1' }] } })).toEqual({ A: '1' })
    expect(reads).toBe(0)
  })
})

describe('findServerAddress', () => {
  it('ends before the marks of a Chinese sentence', () => {
    expect(findServerAddress('服务已启动：http://localhost:8080/（按 Ctrl+C 停止）')).toBe('http://localhost:8080/')
    expect(findServerAddress('地址 http://127.0.0.1:3100/doc.html。')).toBe('http://127.0.0.1:3100/doc.html')
  })

  it('reads the address a dev server prints', () => {
    expect(findServerAddress('\u001b[32m  ➜  Local:\u001b[39m   http://localhost:5173/\n  ➜  Network: http://192.168.1.5:5173/')).toBe('http://localhost:5173/')
    expect(findServerAddress('Listening on http://0.0.0.0:3000.')).toBe('http://localhost:3000')
    expect(findServerAddress('ready - started server on [::]:3000, url: http://[::]:3000')).toBe('http://localhost:3000')
    expect(findServerAddress('Serving at http://127.0.0.1:8080/app')).toBe('http://127.0.0.1:8080/app')
    expect(findServerAddress('compiled successfully')).toBeNull()
    expect(findServerAddress('see https://example.com/docs')).toBeNull()
  })
})
