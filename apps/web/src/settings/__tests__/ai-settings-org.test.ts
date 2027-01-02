/**
 * The organisation AI page's rules (WEB-17 step 6, `ai-settings-org-model.ts`): who may change what, the presets an
 * organisation can share, each refusal of the acceptance criterion in the form before any request (with the reason
 * the server gives for the same body), the bodies sent, the policy form's null and empty lists, "Test a model id",
 * and the words for the server's refusals (409 `version_conflict`, the 51st connection, reason keys by field).
 */
import { describe, expect, test } from 'bun:test'
import {
  AI_CONNECTION_ERROR_CODES,
  AI_CONNECTIONS_PER_ORG,
  AI_POLICY_GLOB_MAX,
  AI_POLICY_LIST_MAX,
  CreateAiConnectionBody,
  ORG_ROLES,
  AiConnection as AiConnectionSchema,
  PutAiPolicyBody,
  UpdateAiConnectionBody,
  type AiConnection,
  type AiPolicy,
} from '@nexgile/platform-client'
import { i18n, setupI18n } from '@nexgile/shared/i18n'
import { orgConnectionProblems } from '@nexgile/shared/config/org-ai-connections'
import { PI_PREFERRED_DEFAULTS } from '@nexgile/shared/config/preferred-models'
import { orgSettingsRegistry } from '../pages/index'
import { pageAllowed, PENDING_PAGES } from '../registry'
import {
  addLine,
  aiPageControls,
  aiProblem,
  apiKeyProblem,
  atConnectionLimit,
  baseUrlKeysOf,
  connectionChoiceName,
  connectionFormOf,
  connectionProblems,
  createBody,
  defaultPermissionModes,
  emptyConnectionForm,
  keyHint,
  lastErrorView,
  linesOf,
  modelIdVerdict,
  modelsRequired,
  needsMoreThanKey,
  orgPresetOptions,
  policyBody,
  policyChanged,
  policyFormOf,
  policyProblems,
  presetLabel,
  presetOfKey,
  reloadedConnectionForm,
  reloadedPolicyForm,
  slugFromName,
  suggestedName,
  updateBody,
  withBypassPermissions,
  withPreset,
  workspaceSlugOf,
  type ConnectionForm,
  EMPTY_MODEL_DETAILS,
  modelDetailNumber,
  modelDetailProblem,
  modelDetailsOf,
  takesModelDetails,
} from '../ai-settings-org-model'
import { LAST_ERROR_KEYS } from '../ai-last-error'

setupI18n()

const WS_A = '0190a9b2-0000-7000-8000-00000000000a'
const WS_B = '0190a9b2-0000-7000-8000-00000000000b'
// A test key built from parts, so the repository holds no key-shaped literal
const KEY = ['test', 'key', 'abcd', '1234'].join('-')

function form(change: Partial<ConnectionForm> = {}): ConnectionForm {
  return { ...emptyConnectionForm('openai'), name: 'Acme OpenAI', apiKey: KEY, ...change }
}

function stored(change: Partial<AiConnection> = {}): AiConnection {
  return {
    id: '0190a9b2-0000-7000-8000-0000000000c1',
    slug: 'acme-openai',
    name: 'Acme OpenAI',
    providerType: 'pi',
    presetId: 'openai',
    baseUrl: null,
    models: ['gpt-4.1', 'gpt-4.1-mini'],
    defaultModel: 'gpt-4.1',
    modelDetails: {},
    keyLast4: '1234',
    lastError: null,
    workspaceScope: 'all',
    workspaceIds: [],
    version: 3,
    createdAt: '2026-12-01T10:00:00.000Z',
    updatedAt: '2026-12-01T10:00:00.000Z',
    ...change,
  }
}

function policy(change: Partial<AiPolicy> = {}): AiPolicy {
  return { allowedModels: null, allowedMcpServers: null, defaultPermissionMode: null, allowBypassPermissions: true, allowWorkspaceConnections: true, defaultConnectionSlug: null, version: 0, updatedAt: null, ...change }
}

describe('the page and who may change it', () => {
  test('every member sees AI (no action); owners and admins change connections and policies, the others read', () => {
    const def = orgSettingsRegistry.page('ai')!
    expect(def).toBeDefined()
    expect([def.titleKey, def.action]).toEqual(['web.settings.ai.title', undefined])
    expect(ORG_ROLES.filter(role => pageAllowed(def, { role }))).toEqual([...ORG_ROLES])
    expect('ai' in PENDING_PAGES).toBe(false)
    expect(aiPageControls({ role: 'owner' })).toEqual({ manageConnections: true, editPolicy: true })
    expect(aiPageControls({ role: 'admin' })).toEqual({ manageConnections: true, editPolicy: true })
    expect(aiPageControls({ role: 'editor' })).toEqual({ manageConnections: false, editPolicy: false })
    expect(aiPageControls({ role: 'viewer' })).toEqual({ manageConnections: false, editPolicy: false })
  })

  test('the key column shows only the last four characters', () => {
    expect(keyHint('abcd')).toBe('••••abcd')
    expect(keyHint(null)).toBe('••••')
  })
})

describe('the presets an organisation can share', () => {
  const options = orgPresetOptions()
  const of = (id: string) => options.find(option => option.id === id)

  test('API-key presets are offered first, those that cannot be shared last with their reason', () => {
    for (const id of ['openai', 'anthropic', 'deepseek', 'openrouter', 'custom']) expect(of(id)?.problem, id).toBeNull()
    expect(of('vertex')?.problem).toBe('web.settings.ai.notShareable')
    expect(of('amazon-bedrock')?.problem).toBe('web.settings.ai.notShareable')
    expect(of('microsoft-foundry')?.problem).toBe('web.settings.ai.notShareable')
    expect(of('qwen-code')?.problem).toBe('cloud.ai.localCredentialFile')
    const firstRefused = options.findIndex(option => option.problem)
    expect(options.slice(firstRefused).every(option => option.problem)).toBe(true)
    // A sign-in is not an API-key preset, so it is not listed at all
    expect(of('claude-max')).toBeUndefined()
    // Every reason has words
    for (const option of options) if (option.problem) expect(i18n.exists(option.problem), option.problem).toBe(true)
  })

  test('a custom endpoint asks which API it speaks; picking a preset takes its usual provider type', () => {
    expect(of('custom')?.providerTypes).toEqual(['pi_compat', 'anthropic'])
    expect(of('anthropic')?.providerTypes).toEqual(['anthropic'])
    expect(withPreset(form(), 'anthropic').providerType).toBe('anthropic')
    expect(withPreset(form({ presetId: 'custom', providerType: 'anthropic' }), 'custom').providerType).toBe('anthropic')
    expect(withPreset(form({ providerType: 'anthropic' }), 'deepseek').providerType).toBe('pi')
  })

  test('a catalog provider offers its own list, another provider its current models, best first', () => {
    expect(of('sambanova')?.knownModels.length).toBeGreaterThan(0)
    expect(of('deepseek')?.knownModels).toEqual(PI_PREFERRED_DEFAULTS.deepseek!)
    expect(of('anthropic')?.knownModels).toEqual(PI_PREFERRED_DEFAULTS.anthropic!.slice(0, 8))
    // A region's preset has the provider's models
    expect(of('openai-eu')?.knownModels).toEqual(of('openai')!.knownModels)
    expect(of('openai')?.knownModels.length).toBe(8)
    // Nobody else knows the names on a server or in an Azure account of one's own
    for (const id of ['custom', 'litellm', 'azure-openai-responses']) expect(of(id)?.knownModels, id).toEqual([])
  })

  test('a key says whose it is by the way it starts; a plain sk- is several providers\' and says nothing', () => {
    const ownerOf = (key: string) => presetOfKey(key, options)?.id
    expect(ownerOf('sk-ant-e2e')).toBe('anthropic')
    expect(ownerOf('sk-or-e2e')).toBe('openrouter')
    expect(ownerOf('gsk_e2e')).toBe('groq')
    expect(ownerOf('AIzaE2e')).toBe('google')
    for (const key of ['', 's', 'sk-', 'sk-proj-e2e', 'sk-an', 'Paste your key here...', 'Cloudflare API token', 'an sk-ant-key']) expect(ownerOf(key), key).toBeUndefined()
    // one that no organisation can share is never picked by its key
    expect(ownerOf('AKIAE2E')).toBeUndefined()
    // no provider's keys start like another's, so the first match is the only one
    const starts = options.filter(option => presetOfKey(option.keyPlaceholder, options)).map(option => option.keyPlaceholder.slice(0, -3))
    for (const start of starts) expect(starts.filter(other => start.startsWith(other)), start).toEqual([start])
  })

  test('the short form names the connection after its provider, with a number when there is one already', () => {
    expect(suggestedName('openai', [], options)).toBe('OpenAI')
    expect(suggestedName('openai', ['openai'], options)).toBe('OpenAI 2')
    expect(suggestedName('openai', ['openai', 'openai-2', 'anthropic'], options)).toBe('OpenAI 3')
    // every suggestion can be saved as it is, and its slug is free
    for (const option of options) {
      const name = suggestedName(option.id, [slugFromName(option.label, [])], options)
      expect(connectionProblems(form({ name }), { mode: 'add' }).name, option.id).toBeUndefined()
      expect(slugFromName(name, []), option.id).not.toBe(slugFromName(option.label, []))
    }
  })

  test('only a provider with an address or models to say needs more than its key', () => {
    const needsMore = (presetId: string, over = {}) => needsMoreThanKey({ ...withPreset(emptyConnectionForm(), presetId), ...over })
    for (const id of ['openai', 'anthropic', 'openrouter', 'google', 'groq']) expect(needsMore(id), id).toBe(false)
    for (const id of ['custom', 'azure-openai-responses', 'litellm', 'cloudflare-ai-gateway']) expect(needsMore(id), id).toBe(true)
    // what it says holds for every provider: where the key is enough, the form can be saved with the key and the suggested name
    for (const option of options.filter(o => !o.problem)) {
      const filled = { ...withPreset(emptyConnectionForm(), option.id), name: suggestedName(option.id, [], options), apiKey: KEY }
      if (!needsMoreThanKey(filled, options)) expect(connectionProblems(filled, { mode: 'add' }), option.id).toEqual({})
    }
  })

  test('labels come from the setup screen', () => {
    expect(presetLabel('openai', options)).toBe('OpenAI')
    expect(presetLabel('gone-preset', options)).toBe('gone-preset')
  })
})

describe('each refusal of the acceptance criterion shows in the form before any request, as the server words it', () => {
  test('a 7-character key, a 4,097-character key and one with a space are refused; 8 and 4,096 pass', () => {
    expect(apiKeyProblem('a'.repeat(7))).toEqual({ key: 'web.settings.ai.keyTooShort', values: { min: 8 } })
    expect(apiKeyProblem('a'.repeat(8))).toBeNull()
    expect(apiKeyProblem('a'.repeat(4096))).toBeNull()
    expect(apiKeyProblem('a'.repeat(4097))).toEqual({ key: 'web.settings.ai.keyTooLong', values: { max: 4096 } })
    expect(apiKeyProblem('abcd efgh')?.key).toBe('web.settings.ai.keyInvalid')
    expect(apiKeyProblem('abcdefgh\n')?.key).toBe('web.settings.ai.keyInvalid')
    expect(apiKeyProblem('abcdéfgh')?.key).toBe('web.settings.ai.keyInvalid')
    expect(apiKeyProblem('')?.key).toBe('web.settings.ai.keyRequired')
    expect(connectionProblems(form({ apiKey: 'a'.repeat(7) }), { mode: 'add' }).apiKey?.key).toBe('web.settings.ai.keyTooShort')
    // Edit never asks for the key (Replace key does)
    expect(connectionProblems(form({ apiKey: '' }), { mode: 'edit' }).apiKey).toBeUndefined()
  })

  // platform-api's `connectionIssues` maps the same shared `orgConnectionProblems` to `body.<field>` details (its own
  // validate.test.ts); the browser test org-ai-settings.e2e.ts sends these bodies by hand and reads the 400
  test('http://10.0.0.5/v1 and http://localhost:1234/v1 are refused with the reason platform-api gives', () => {
    for (const [baseUrl, key] of [['http://10.0.0.5/v1', 'cloud.ai.url.privateAddress'], ['http://localhost:1234/v1', 'cloud.ai.url.localAddress']] as const) {
      const f = form({ presetId: 'custom', providerType: 'pi_compat', baseUrl, models: 'fake-model' })
      expect(connectionProblems(f, { mode: 'add' }).baseUrl?.key, baseUrl).toBe(key)
      const server = orgConnectionProblems({ presetId: f.presetId, providerType: f.providerType, baseUrl, models: ['fake-model'] })
      expect(server.map(p => [p.field, p.reasonKey])).toEqual([['baseUrl', key]])
    }
    // In development the local stack's fake model passes on both sides
    const dev = form({ presetId: 'custom', providerType: 'pi_compat', baseUrl: 'http://127.0.0.1:4120/v1', models: 'fake-model' })
    expect(connectionProblems(dev, { mode: 'add', allowHosts: ['127.0.0.1:4120'] })).toEqual({})
    expect(orgConnectionProblems({ presetId: 'custom', providerType: 'pi_compat', baseUrl: 'http://127.0.0.1:4120/v1', models: ['fake-model'] }, { allowHosts: ['127.0.0.1:4120'] })).toEqual([])
  })

  test('the address: only a provider that has one of its own calls it optional, and an empty one is asked for in so many words', () => {
    for (const presetId of ['custom', 'litellm', 'lmstudio']) {
      expect(baseUrlKeysOf(presetId), presetId).toEqual({ label: 'web.settings.ai.baseUrl', hint: 'web.settings.ai.baseUrlHint' })
      expect(connectionProblems(withPreset(form({ baseUrl: '', models: 'm' }), presetId), { mode: 'add' }).baseUrl?.key, presetId).toBe('web.settings.ai.baseUrlRequired')
    }
    // an installation of one organisation runs no workspace on our servers (CTL-10)
    expect(baseUrlKeysOf('custom', true).hint).toBe('web.settings.ai.baseUrlHintOwn')
    for (const presetId of ['openai', 'anthropic', 'deepseek', 'sambanova']) {
      expect(baseUrlKeysOf(presetId), presetId).toEqual({ label: 'web.settings.ai.baseUrlOptional', hint: 'web.settings.ai.baseUrlOptionalHint' })
      expect(connectionProblems(withPreset(form({ baseUrl: '', models: 'm' }), presetId), { mode: 'add' }).baseUrl, presetId).toBeUndefined()
    }
  })

  test('a preset the cloud does not offer and one that cannot be shared are refused on the preset', () => {
    expect(connectionProblems(withPreset(form(), 'qwen-code'), { mode: 'add' }).presetId?.key).toBe('cloud.ai.localCredentialFile')
    expect(connectionProblems(withPreset(form(), 'amazon-bedrock'), { mode: 'add' }).presetId?.key).toBe('web.settings.ai.notShareable')
  })

  test('models: required where the provider brings no list, at most 100, no spaces; the default must be listed', () => {
    const custom = form({ presetId: 'custom', providerType: 'pi_compat', baseUrl: 'https://llm.example.com/v1' })
    expect(modelsRequired(custom)).toBe(true)
    expect(connectionProblems(custom, { mode: 'add' }).models?.key).toBe('web.settings.ai.modelRequired')
    expect(modelsRequired(form())).toBe(false)
    expect(connectionProblems(form(), { mode: 'add' })).toEqual({})
    const many = Array.from({ length: 101 }, (_, i) => `m-${i}`).join('\n')
    expect(connectionProblems(form({ models: many }), { mode: 'add' }).models?.key).toBe('web.settings.ai.tooManyModels')
    expect(connectionProblems(form({ models: 'gpt 4' }), { mode: 'add' }).models?.key).toBe('web.settings.ai.modelInvalid')
    expect(connectionProblems(form({ models: 'gpt-4.1', defaultModel: 'gpt-4o' }), { mode: 'add' }).defaultModel?.key).toBe('web.settings.ai.defaultModelNotListed')
  })

  test('a name is required, at most 100 characters; chosen workspaces need at least one', () => {
    expect(connectionProblems(form({ name: '  ' }), { mode: 'add' }).name?.key).toBe('web.settings.ai.nameRequired')
    expect(connectionProblems(form({ name: 'x'.repeat(101) }), { mode: 'add' }).name?.key).toBe('web.settings.ai.nameTooLong')
    expect(connectionProblems(form({ scope: 'selected' }), { mode: 'add' }).workspaceIds?.key).toBe('web.settings.ai.chooseWorkspaces')
    expect(connectionProblems(form({ scope: 'selected', workspaceIds: [WS_A] }), { mode: 'add' }).workspaceIds).toBeUndefined()
  })

  test('the 51st connection is refused before any request', () => {
    expect(atConnectionLimit(AI_CONNECTIONS_PER_ORG - 1)).toBe(false)
    expect(atConnectionLimit(AI_CONNECTIONS_PER_ORG)).toBe(true)
  })

  test('101 globs and a 201-character glob are refused; 100 globs of 200 characters pass, as PUT ai-policy takes them', () => {
    const globs = (n: number, length = 10) => Array.from({ length: n }, (_, i) => `${String(i).padStart(3, '0')}${'x'.repeat(length - 3)}`).join('\n')
    const on = (models: string) => ({ ...policyFormOf(policy()), limitModels: true, models })
    expect(policyProblems(on(globs(AI_POLICY_LIST_MAX + 1)), []).allowedModels).toEqual({ key: 'web.settings.ai.tooManyGlobs', values: { max: 100, n: '101' } })
    expect(policyProblems(on(`gpt-*\n${'g'.repeat(AI_POLICY_GLOB_MAX + 1)}`), []).allowedModels).toEqual({ key: 'web.settings.ai.globTooLong', values: { line: 2, max: 200 } })
    const ok = on(globs(AI_POLICY_LIST_MAX, AI_POLICY_GLOB_MAX))
    expect(policyProblems(ok, [])).toEqual({})
    expect(PutAiPolicyBody.safeParse(policyBody(ok, 0)).success).toBe(true)
    // What the form refuses, the schema refuses too
    expect(PutAiPolicyBody.safeParse(policyBody(on(globs(101)), 0)).success).toBe(false)
    expect(PutAiPolicyBody.safeParse(policyBody(on('g'.repeat(201)), 0)).success).toBe(false)
    expect(policyProblems(on('gpt\t4*'), []).allowedModels?.key).toBe('web.settings.ai.globInvalid')
    expect(PutAiPolicyBody.safeParse(policyBody(on('gpt\t4*'), 0)).success).toBe(false)
  })

  test('every key the form or the server names has English words', () => {
    const keys = [
      'web.settings.ai.notShareable', 'web.settings.ai.baseUrl', 'web.settings.ai.baseUrlHint', 'web.settings.ai.baseUrlHintOwn', 'web.settings.ai.baseUrlOptional', 'web.settings.ai.baseUrlOptionalHint', 'web.settings.ai.baseUrlRequired', 'web.settings.ai.providerTypeMismatch', 'web.settings.ai.defaultModelNotListed', 'web.settings.ai.modelRequired',
      'web.settings.ai.workspaceUnknown', 'web.settings.ai.chooseWorkspaces', 'web.settings.ai.defaultConnectionUnknown', 'web.settings.ai.changedElsewhere',
      'web.settings.ai.limitReached', 'cloud.ai.orgConnection', 'cloud.enterprise.source', 'cloud.ai.orgPolicy.managed', 'cloud.ai.orgPolicy.workspaceConnectionsOff',
    ]
    for (const key of keys) expect(i18n.exists(key), key).toBe(true)
    expect(i18n.t('web.settings.ai.changedElsewhere')).toBe('Someone else changed these settings. Reload to see their change; your edits are kept below.')
  })
})

describe('the bodies the page sends', () => {
  test('Add: a slug from the name not already used, nothing empty, the key only here; the schema takes it', () => {
    const body = createBody(form({ models: 'gpt-4.1\n gpt-4.1-mini \ngpt-4.1', defaultModel: 'gpt-4.1-mini' }), ['acme-openai'])
    expect(body).toEqual({
      slug: 'acme-openai-2',
      name: 'Acme OpenAI',
      presetId: 'openai',
      providerType: 'pi',
      models: ['gpt-4.1', 'gpt-4.1-mini'],
      defaultModel: 'gpt-4.1-mini',
      apiKey: KEY,
      workspaceScope: 'all',
    })
    expect(CreateAiConnectionBody.safeParse(body).success).toBe(true)
    const chosen = createBody(form({ scope: 'selected', workspaceIds: [WS_A, WS_B], baseUrl: ' https://eu.api.openai.com/v1 ' }), [])
    expect(chosen.workspaceIds).toEqual([WS_A, WS_B])
    expect(chosen.baseUrl).toBe('https://eu.api.openai.com/v1')
    expect(CreateAiConnectionBody.safeParse(chosen).success).toBe(true)
  })

  test('slugs: lower-case letters, digits and -, at most 40 characters, a number added when taken', () => {
    expect(slugFromName('Acme OpenAI', [])).toBe('acme-openai')
    expect(slugFromName('Acme OpenAI', ['acme-openai', 'acme-openai-2'])).toBe('acme-openai-3')
    expect(slugFromName('  Équipe données — prod!! ', [])).toBe('equipe-donnees-prod')
    expect(slugFromName('日本語', [])).toBe('connection')
    const long = slugFromName('a'.repeat(60), [])
    expect(long).toHaveLength(40)
    expect(slugFromName('a'.repeat(60), [long])).toBe(`${'a'.repeat(38)}-2`)
    expect(workspaceSlugOf('acme-openai')).toBe('org-acme-openai')
    // ACC-5: the slug of Nexgile's own model is never offered for a connection
    expect(slugFromName('Platform default', [])).toBe('platform-default-2')
    expect(slugFromName('Platform default', ['platform-default-2'])).toBe('platform-default-3')
  })

  test('Edit after Reload: their change and the edits, so Save sends only the edits', () => {
    const before = stored()
    const theirs = stored({ version: 4, name: 'Acme OpenAI EU', models: [...before.models, 'gpt-6-luna'] })
    const edited = { ...connectionFormOf(before), models: `${connectionFormOf(before).models}\ngpt-6-sol`, scope: 'selected' as const, workspaceIds: [WS_A] }
    expect(updateBody(reloadedConnectionForm(edited, before, theirs), theirs)).toEqual({ expectedVersion: 4, models: [...theirs.models, 'gpt-6-sol'], workspaceScope: 'selected', workspaceIds: [WS_A] })
    expect(updateBody(reloadedConnectionForm(connectionFormOf(before), before, theirs), theirs)).toBeNull()
  })

  test('Edit: only what changed, with the version the page read; nothing when nothing changed; never a key', () => {
    const connection = stored()
    expect(updateBody(connectionFormOf(connection), connection)).toBeNull()
    const renamed = updateBody({ ...connectionFormOf(connection), name: 'Acme OpenAI EU', baseUrl: 'https://eu.api.openai.com/v1' }, connection)
    expect(renamed).toEqual({ expectedVersion: 3, name: 'Acme OpenAI EU', baseUrl: 'https://eu.api.openai.com/v1' })
    expect(UpdateAiConnectionBody.safeParse(renamed).success).toBe(true)
    const scoped = updateBody({ ...connectionFormOf(connection), scope: 'selected', workspaceIds: [WS_B, WS_A] }, connection)
    expect(scoped).toEqual({ expectedVersion: 3, workspaceScope: 'selected', workspaceIds: [WS_A, WS_B] })
    const cleared = updateBody({ ...connectionFormOf(stored({ baseUrl: 'https://eu.api.openai.com/v1' })), baseUrl: '', models: '', defaultModel: '' }, stored({ baseUrl: 'https://eu.api.openai.com/v1' }))
    expect(cleared).toEqual({ expectedVersion: 3, baseUrl: null, models: [], defaultModel: null })
    expect(JSON.stringify([renamed, scoped, cleared])).not.toContain('apiKey')
  })

  test('the form of a stored connection holds no key', () => {
    expect(connectionFormOf(stored()).apiKey).toBe('')
  })

  test('lists typed one a line: trimmed, no empty lines or repeats; a known model is added once', () => {
    expect(linesOf(' a \n\nb\r\na\n')).toEqual(['a', 'b'])
    expect(addLine('a\nb', 'c')).toBe('a\nb\nc')
    expect(addLine('a\nc', 'c')).toBe('a\nc')
  })
})

describe("what the models of the organisation's own server can do and cost (#1174)", () => {
  const own = (change: Partial<ConnectionForm> = {}) => ({ ...withPreset(form(), 'custom'), name: 'Acme gateway', apiKey: KEY, baseUrl: 'https://llm.acme.example/v1', models: 'acme-large\nacme-small', ...change })

  test("asked of a server of the organisation's own with models listed; a provider's own models are known", () => {
    expect(takesModelDetails(own())).toBe(true)
    expect(takesModelDetails(own({ models: ' ' }))).toBe(false)
    expect(takesModelDetails(form({ models: 'gpt-4.1' }))).toBe(false)
    expect(takesModelDetails(form({ presetId: 'anthropic', models: 'claude-sonnet-5' }))).toBe(false)
    expect(takesModelDetails(form({ presetId: 'anthropic', models: 'claude-sonnet-5', baseUrl: 'https://gw.acme.example' }))).toBe(true)
  })

  test('numbers as people type them: thousands with a comma, a point or a space, prices with a comma or a point', () => {
    for (const typed of ['131072', '131,072', '131.072', '131 072', "131'072", ' 131_072 ']) expect([typed, modelDetailNumber('contextWindow', typed)]).toEqual([typed, 131_072])
    for (const typed of ['131,07', '1e5', '-4096', '128k', '1.5']) expect([typed, modelDetailNumber('contextWindow', typed)]).toEqual([typed, null])
    expect(modelDetailNumber('inputPrice', '0.3')).toBe(0.3)
    expect(modelDetailNumber('cachedInputPrice', '0,006')).toBe(0.006)
    expect(modelDetailNumber('outputPrice', '15')).toBe(15)
    // A thousand and more, or little more than one? It is asked for again
    for (const typed of ['1,200', '$3', '3 USD', '-1', '.']) expect([typed, modelDetailNumber('outputPrice', typed)]).toEqual([typed, null])
  })

  test('what no agent could work with is refused under its field and named in the summary; nothing typed is fine', () => {
    expect(modelDetailProblem('contextWindow', '')).toBeNull()
    expect(modelDetailProblem('contextWindow', '4095')).toEqual({ key: 'web.settings.ai.modelTokensInvalid', values: { min: 4_096, max: 100_000_000 } })
    expect(modelDetailProblem('maxOutputTokens', '256')).toBeNull()
    expect(modelDetailProblem('outputPrice', '10001')).toEqual({ key: 'web.settings.ai.modelPriceInvalid', values: { max: 10_000 } })
    const typed = own({ modelDetails: { 'acme-small': { ...EMPTY_MODEL_DETAILS, inputPrice: 'cheap' } } })
    expect(connectionProblems(typed, { mode: 'add' }).modelDetails).toEqual({ key: 'web.settings.ai.modelDetailsInvalid', values: { model: 'acme-small' } })
    // Of a model that is no longer listed, nothing is asked
    expect(connectionProblems({ ...typed, models: 'acme-large' }, { mode: 'add' }).modelDetails).toBeUndefined()
  })

  test('Add sends what was typed about listed models; the schema takes it; Edit sends it only when it changed', () => {
    const typed = own({ modelDetails: { 'acme-large': { contextWindow: '1,000,000', maxOutputTokens: '64000', inputPrice: '0.3', cachedInputPrice: '0.006', outputPrice: '1.2', readsImages: true }, 'acme-small': EMPTY_MODEL_DETAILS, 'acme-gone': { ...EMPTY_MODEL_DETAILS, inputPrice: '1' } } })
    const large = { contextWindow: 1_000_000, maxOutputTokens: 64_000, inputPrice: 0.3, cachedInputPrice: 0.006, outputPrice: 1.2, readsImages: true }
    const body = createBody(typed, [])
    expect(body.modelDetails).toEqual({ 'acme-large': large })
    expect(CreateAiConnectionBody.safeParse(body).success).toBe(true)
    expect(createBody(own(), []).modelDetails).toBeUndefined()

    const connection = stored({ providerType: 'pi_compat', presetId: 'custom', baseUrl: 'https://llm.acme.example/v1', models: ['acme-large', 'acme-small'], defaultModel: null, modelDetails: { 'acme-large': large } })
    const read = connectionFormOf(connection)
    expect(read.modelDetails['acme-large']).toEqual({ contextWindow: '1000000', maxOutputTokens: '64000', inputPrice: '0.3', cachedInputPrice: '0.006', outputPrice: '1.2', readsImages: true })
    expect(updateBody(read, connection)).toBeNull()
    expect(updateBody({ ...read, modelDetails: {} }, connection)).toEqual({ expectedVersion: 3, modelDetails: {} })
    expect(modelDetailsOf({ ...read, models: 'acme-small' })).toEqual({})
  })
})

describe('the policy form', () => {
  test('off is not managed (null), on with an empty list allows nothing ([])', () => {
    const f = policyFormOf(policy())
    expect(policyBody(f, 0)).toEqual({ expectedVersion: 0, allowedModels: null, allowedMcpServers: null, defaultPermissionMode: null, allowBypassPermissions: true, allowWorkspaceConnections: true, defaultConnectionSlug: null })
    expect(policyBody({ ...f, limitModels: true, models: '' }, 0).allowedModels).toEqual([])
    expect(policyBody({ ...f, limitMcpServers: true, mcpServers: 'url:https://mcp.example.com/*\n' }, 4).allowedMcpServers).toEqual(['url:https://mcp.example.com/*'])
    const stored = policy({ allowedModels: ['gpt-4.1*'], defaultPermissionMode: 'ask', allowBypassPermissions: false, allowWorkspaceConnections: false, defaultConnectionSlug: 'acme-openai', version: 4 })
    const round = policyFormOf(stored)
    expect(round).toEqual({ limitModels: true, models: 'gpt-4.1*', limitMcpServers: false, mcpServers: '', permissionMode: 'ask', allowBypassPermissions: false, allowWorkspaceConnections: false, defaultConnectionSlug: 'acme-openai' })
    expect(policyBody(round, stored.version)).toMatchObject({ expectedVersion: 4, allowedModels: ['gpt-4.1*'], defaultPermissionMode: 'ask', allowBypassPermissions: false, allowWorkspaceConnections: false, defaultConnectionSlug: 'acme-openai' })
  })

  test('Save is offered only after a change', () => {
    const stored = policy({ allowedModels: ['gpt-4.1*'] })
    expect(policyChanged(policyFormOf(stored), stored)).toBe(false)
    expect(policyChanged({ ...policyFormOf(stored), models: 'gpt-4.1*\n' }, stored)).toBe(false)
    expect(policyChanged({ ...policyFormOf(stored), models: 'gpt-4.1*\nclaude-*' }, stored)).toBe(true)
    expect(policyChanged({ ...policyFormOf(stored), limitModels: false }, stored)).toBe(true)
    expect(policyChanged({ ...policyFormOf(stored), allowWorkspaceConnections: false }, stored)).toBe(true)
    // WIS-6: a service of before it existed hears nothing of the look back
    expect(policyBody(policyFormOf(stored), 1)).not.toHaveProperty('allowLookBack')
    const knows = { ...stored, allowLookBack: true }
    expect(policyChanged(policyFormOf(knows), knows)).toBe(false)
    expect(policyBody({ ...policyFormOf(knows), allowLookBack: false }, 1)).toMatchObject({ allowLookBack: false })
    expect(policyChanged({ ...policyFormOf(knows), allowLookBack: false }, knows)).toBe(true)
    expect(policyChanged({ ...policyFormOf(stored), allowBypassPermissions: false }, stored)).toBe(true)
  })

  test('Reload after somebody else saved first shows their change and keeps the edits, in a list the changes of both', () => {
    const before = policy({ allowedModels: ['gpt-4.1*', 'old-*'], version: 1 })
    const theirs = policy({ allowedModels: ['gpt-4.1*', 'old-*', 'claude-*'], defaultConnectionSlug: 'acme-openai', version: 2 })
    const edited = { ...policyFormOf(before), models: 'gpt-4.1*\nmistral-*', permissionMode: 'ask' as const, limitMcpServers: true, mcpServers: 'docs' }
    const reloaded = reloadedPolicyForm(edited, before, theirs)
    expect(policyBody(reloaded, theirs.version)).toEqual({
      expectedVersion: 2,
      allowedModels: ['gpt-4.1*', 'claude-*', 'mistral-*'],
      allowedMcpServers: ['docs'],
      defaultPermissionMode: 'ask',
      allowBypassPermissions: true,
      allowWorkspaceConnections: true,
      defaultConnectionSlug: 'acme-openai',
    })
    expect(reloadedPolicyForm(policyFormOf(before), before, theirs)).toEqual(policyFormOf(theirs))
    // they switched the list off that this person left alone
    expect(policyBody(reloadedPolicyForm({ ...policyFormOf(before), permissionMode: 'safe' }, before, policy({ version: 2 })), 2)).toMatchObject({ allowedModels: null, defaultPermissionMode: 'safe' })
  })

  test('Bypass permissions turned off is no default either: Auto takes its place, and the select no longer has it', () => {
    const f = { ...policyFormOf(policy()), permissionMode: 'allow-all' as const }
    expect(defaultPermissionModes(f)).toEqual(['safe', 'ask', 'accept-edits', 'guarded', 'allow-all'])
    const off = { ...f, ...withBypassPermissions(f, false) }
    expect([off.allowBypassPermissions, off.permissionMode]).toEqual([false, 'guarded'])
    expect(defaultPermissionModes(off)).toEqual(['safe', 'ask', 'accept-edits', 'guarded'])
    expect(policyProblems(off, [])).toEqual({})
    // Any other default stays, and turning it on again changes nothing else
    expect(withBypassPermissions({ ...f, permissionMode: 'ask' }, false)).toEqual({ allowBypassPermissions: false })
    expect(withBypassPermissions(off, true)).toEqual({ allowBypassPermissions: true })
    // One admin made it the default while the other turned it off: the form names the problem and still shows the level
    const before = policy({ version: 1 })
    const merged = reloadedPolicyForm({ ...policyFormOf(before), allowBypassPermissions: false }, before, policy({ defaultPermissionMode: 'allow-all', version: 2 }))
    expect(policyProblems(merged, []).defaultPermissionMode?.key).toBe('web.settings.ai.permissionModeForbidden')
    expect(defaultPermissionModes(merged)).toContain('allow-all')
  })

  test('the default shared connection must be one of the organisation\'s', () => {
    const f = { ...policyFormOf(policy()), defaultConnectionSlug: 'gone' }
    expect(policyProblems(f, ['acme-openai']).defaultConnectionSlug?.key).toBe('web.settings.ai.defaultConnectionUnknown')
    expect(policyProblems({ ...f, defaultConnectionSlug: 'acme-openai' }, ['acme-openai'])).toEqual({})
  })

  test('"Test a model id" uses the engine\'s matcher on the list as typed', () => {
    const f = { ...policyFormOf(policy()), limitModels: true, models: 'gpt-4.1*' }
    expect(modelIdVerdict(f, 'gpt-4.1-mini')).toBe('allowed')
    expect(modelIdVerdict(f, 'GPT-4.1')).toBe('allowed')
    expect(modelIdVerdict(f, 'pi/gpt-4.1')).toBe('allowed')
    expect(modelIdVerdict(f, 'gpt-4o')).toBe('notAllowed')
    expect(modelIdVerdict({ ...f, models: '' }, 'gpt-4.1')).toBe('notAllowed')
    expect(modelIdVerdict({ ...f, limitModels: false }, 'gpt-4o')).toBe('notManaged')
    expect(modelIdVerdict(f, '  ')).toBeNull()
  })
})

describe('the server\'s refusals', () => {
  test('409 version_conflict: changedElsewhere, the form keeps its edits', () => {
    expect(aiProblem({ status: 409, code: 'conflict', details: { reason: 'version_conflict', currentVersion: 5 } })).toEqual({ key: 'web.settings.ai.changedElsewhere', conflict: true })
  })

  test('402 for the 51st connection names the limit', () => {
    expect(aiProblem({ status: 402, code: 'quota_exceeded', details: { limit: 'ai_connections_per_org' } })).toEqual({ key: 'web.settings.ai.limitReached', values: { max: 50 } })
  })

  test('validation_failed with WEB-17\'s reason keys shows each under its field; other messages are not words', () => {
    const problem = aiProblem({
      status: 400,
      code: 'validation_failed',
      details: [
        { path: 'body.baseUrl', message: 'cloud.ai.url.privateAddress' },
        { path: 'body.workspaceIds', message: 'web.settings.ai.workspaceUnknown' },
        { path: 'body.name', message: 'String must contain at least 1 character(s)' },
      ],
    })
    expect(problem.key).toBe('web.settings.ai.checkFields')
    expect(problem.fieldReasons).toEqual({ baseUrl: { key: 'cloud.ai.url.privateAddress' }, workspaceIds: { key: 'web.settings.ai.workspaceUnknown' } })
    // Without a reason key: the settings pages' general words
    expect(aiProblem({ status: 400, code: 'validation_failed', details: [{ path: 'body.name', message: 'too long' }] }).key).toBe('web.settings.invalid')
  })

  test('403, 404 and anything else: the settings pages\' words', () => {
    expect(aiProblem({ status: 403, code: 'forbidden' })).toMatchObject({ key: 'web.settings.notAllowed', notAllowed: true })
    expect(aiProblem({ status: 404, code: 'not_found' })).toMatchObject({ key: 'web.settings.gone', gone: true })
    expect(aiProblem({ status: 500, code: 'internal', requestId: 'req_1' })).toEqual({ key: 'web.common.unexpectedWithId', values: { requestId: 'req_1' } })
  })
})

describe('the last error a workspace reported (WEB-17)', () => {
  const LAST = { code: 'invalid_api_key', at: '2026-12-09T22:40:00.000Z', workspaceId: WS_A, workspaceName: 'Docs' } as const

  test('every code the runner reports has words in en.json; the codes about the key say to replace it', () => {
    expect(Object.keys(LAST_ERROR_KEYS).sort()).toEqual([...AI_CONNECTION_ERROR_CODES].sort())
    for (const code of AI_CONNECTION_ERROR_CODES) {
      const key = LAST_ERROR_KEYS[code]
      expect(i18n.exists(key), key).toBe(true)
      expect(key.startsWith('web.settings.ai.lastError')).toBe(true)
    }
    for (const code of ['invalid_api_key', 'invalid_credentials', 'expired_oauth_token', 'token_expired'] as const) {
      expect(i18n.t(LAST_ERROR_KEYS[code])).toContain('Replace the key.')
    }
    for (const code of ['rate_limited', 'service_error', 'service_unavailable', 'network_error', 'proxy_error'] as const) {
      expect(i18n.t(LAST_ERROR_KEYS[code])).not.toContain('Replace the key.')
    }
    expect(i18n.t(LAST_ERROR_KEYS.invalid_model)).toBe('The provider did not find the model. Check the connection\'s models.')
    for (const key of ['web.settings.ai.columnLastError', 'web.settings.ai.lastErrorNone', 'web.settings.ai.lastErrorWhere', 'web.settings.ai.lastErrorDeletedWorkspace']) {
      expect(i18n.exists(key), key).toBe(true)
    }
  })

  test('the view: nothing for null (none reported, or a member who may not see it); the code, words, workspace and time otherwise', () => {
    expect(lastErrorView(null)).toBeNull()
    expect(lastErrorView(LAST)).toEqual({ code: 'invalid_api_key', messageKey: 'web.settings.ai.lastErrorInvalidApiKey', workspaceName: 'Docs', at: LAST.at })
    // a workspace deleted since: no name (the page says "a deleted workspace")
    expect(lastErrorView({ ...LAST, workspaceId: null, workspaceName: null })?.workspaceName).toBeNull()
    expect(lastErrorView({ ...LAST, workspaceName: null })?.workspaceName).toBeNull()
    // a code a newer platform knows and this page does not: the general words, never nothing
    const newer = { ...LAST, code: 'some_new_code' } as unknown as typeof LAST
    expect(lastErrorView(newer)?.messageKey).toBe('web.settings.ai.lastErrorProvider')
  })

  test('a connection the platform sends with or without a last error is one the client reads', () => {
    expect(AiConnectionSchema.parse(stored()).lastError).toBeNull()
    expect(AiConnectionSchema.parse(stored({ lastError: LAST })).lastError).toEqual(LAST)
    expect(AiConnectionSchema.safeParse(stored({ lastError: { ...LAST, message: 'Incorrect API key provided' } as never })).success).toBe(false)
  })
})

describe('choosing the default connection', () => {
  test('two connections of one name are told apart; a name of its own stays as it is', () => {
    const all = [{ slug: 'model', name: 'Test model' }, { slug: 'model-2', name: 'Test model' }, { slug: 'other', name: 'Other' }]
    expect(all.map(connection => connectionChoiceName(connection, all))).toEqual(['Test model (org-model)', 'Test model (org-model-2)', 'Other'])
  })
})
