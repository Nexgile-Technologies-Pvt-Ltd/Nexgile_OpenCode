/**
 * RUN-11 step 3: every AI provider host a preset or catalog entry names is in
 * `infra/runner/security/provider-hosts.json`, which the egress gateway adds to every runner's allow-list.
 */
import { describe, expect, it } from 'bun:test'
import { readFileSync } from 'node:fs'
import { allowListAnswer, parseAllowEntry, PROVIDER_HOSTS, readEgressRules, type AllowEntry } from '../../../apps/cloud-runner/src/egress-allow-list.ts'
import { PROVIDER_CATALOG, VERTEX_REGIONS } from '../../../packages/shared/src/config/provider-catalog.ts'
import { API_KEY_PRESETS, GOOGLE_PRESETS, OPENAI_PRESETS, PI_PRESETS } from '../../../packages/shared/src/config/provider-presets.ts'
import { BEDROCK_REGIONS, EXTRA_PROVIDER_HOSTS, PROVIDER_HOSTS_FILE, providerHosts, publicHostOf, renderProviderHostsFile } from '../provider-hosts.ts'

const fileHosts = (): string[] => (JSON.parse(readFileSync(PROVIDER_HOSTS_FILE, 'utf8')) as { hosts: string[] }).hosts
const entries = (): AllowEntry[] => fileHosts().map(text => parseAllowEntry(text) as AllowEntry)
const allowed = (host: string, port = 443) => allowListAnswer(entries(), host, port) === 'allowed'

describe('provider-hosts.json', () => {
  it('is what the generator writes today (run the script after changing a preset)', () => {
    expect(readFileSync(PROVIDER_HOSTS_FILE, 'utf8')).toBe(renderProviderHostsFile())
  })

  it('lists the host of every preset and catalog provider with a public address', () => {
    const urls = [...API_KEY_PRESETS, ...OPENAI_PRESETS, ...PI_PRESETS, ...GOOGLE_PRESETS].map(p => p.url).concat(PROVIDER_CATALOG.map(p => p.defaultBaseUrl ?? ''))
    const hosts = urls.map(publicHostOf).filter((host): host is string => host !== null)
    expect(hosts.length).toBeGreaterThan(25)
    for (const host of hosts) expect(allowed(host)).toBe(true)
    // Local defaults are no host of the cloud
    expect(fileHosts().some(host => host.includes('localhost'))).toBe(false)
  })

  it('covers tenant addresses by pattern or region, and the sign-in and usage hosts', () => {
    for (const host of ['acme.openai.azure.com', 'acme.cognitiveservices.azure.com', 'acme.services.ai.azure.com', 'api.individual.githubcopilot.com']) expect(allowed(host)).toBe(true)
    for (const region of BEDROCK_REGIONS) expect(allowed(`bedrock-runtime.${region}.amazonaws.com`)).toBe(true)
    for (const region of VERTEX_REGIONS) expect(allowed(region === 'global' ? 'aiplatform.googleapis.com' : `${region}-aiplatform.googleapis.com`)).toBe(true)
    for (const host of EXTRA_PROVIDER_HOSTS) expect(fileHosts()).toContain(host)
    // Not the whole of a cloud: no other amazonaws.com or azure.com host
    expect(allowed('s3.amazonaws.com')).toBe(false)
    expect(allowed('evil.blob.core.windows.net')).toBe(false)
    expect(allowed('openai.azure.com')).toBe(false)
    expect(allowed('api.openai.com', 8080)).toBe(false)
  })

  it('has entries the gateway accepts, and the gateway allows them after its starting list', () => {
    expect(PROVIDER_HOSTS).toEqual(fileHosts())
    expect(Object.isFrozen(PROVIDER_HOSTS)).toBe(true)
    for (const text of fileHosts()) expect('problem' in parseAllowEntry(text)).toBe(false)
    expect(new Set(fileHosts()).size).toBe(fileHosts().length)
    const { rules, problems } = readEgressRules({ NEXGILE_ENV: 'production' })
    expect(problems).toEqual([])
    expect(allowListAnswer(rules!.allow, 'api.deepseek.com', 443)).toBe('allowed')
    expect(allowListAnswer(rules!.allow, 'my-resource.openai.azure.com', 443)).toBe('allowed')
    // The runner's own check of its variable does not add them
    expect(readEgressRules({ NEXGILE_ENV: 'production' }, 'runner').rules!.allow).toEqual([])
  })

  it('is generated in a stable order', () => {
    expect(providerHosts()).toEqual(providerHosts())
    expect(fileHosts()).toEqual(providerHosts())
  })
})
