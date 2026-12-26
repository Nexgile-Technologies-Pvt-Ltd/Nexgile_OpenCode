/**
 * ART-37 (#270): the one artifacts policy every surface asks, key by key, and the managed value
 * as each policy source writes it.
 */

import { describe, expect, it } from 'bun:test'
import { ARTIFACT_CAPABILITIES, ARTIFACT_TYPES } from '@nexgile/core/types'
import {
  DEFAULT_ARTIFACTS_POLICY,
  artifactTypeRefusal,
  artifactsPromptPolicy,
  artifactsSettingsRefusal,
  isArtifactTypeAllowed,
  isCapabilityAllowed,
  isExportFormatAllowed,
  isManagedArtifactsPolicySet,
  managedArtifactsEntries,
  parseManagedArtifactsPolicy,
  resolveArtifactsPolicy,
} from '../policy'
import { parseManagedSettings } from '../../managed-settings/parse'

const ON = { enabled: true, autoCreate: true, capabilities: true }

describe('resolveArtifactsPolicy', () => {
  it('without a managed value follows the person, with every type, format and capability', () => {
    expect(resolveArtifactsPolicy(ON)).toEqual(DEFAULT_ARTIFACTS_POLICY)
    const off = resolveArtifactsPolicy({ ...ON, enabled: false })
    expect(off.enabled).toBe(false)
    expect(off.managed).toEqual([])
    // Off means nothing to make, publish or grant. What is there can still be taken out, as the gallery
    // says ("You can open, export and delete the ones you have"), unless the organisation closed exports
    expect(off.exportEnabled).toBe(true)
    expect(resolveArtifactsPolicy({ ...ON, enabled: false }, { export: { enabled: false } }).exportEnabled).toBe(false)
    expect(off.publishToClaude).toBe(false)
    expect(off.capabilities).toEqual([])
    expect(resolveArtifactsPolicy({ ...ON, capabilities: false }).capabilities).toEqual([])
  })

  it('takes each managed key over the person, and names it as locked', () => {
    const policy = resolveArtifactsPolicy(ON, {
      enabled: true,
      autoCreate: false,
      allowedTypes: ['doc', 'sheet'],
      export: { enabled: true, formats: ['pdf'] },
      publishToClaude: false,
      renderCheck: false,
      capabilities: ['artifact'],
      retentionDays: 30,
    })
    expect(policy).toMatchObject({
      enabled: true,
      autoCreate: false,
      allowedTypes: ['doc', 'sheet'],
      exportEnabled: true,
      exportFormats: ['pdf'],
      publishToClaude: false,
      renderCheck: false,
      capabilities: ['artifact'],
      retentionDays: 30,
    })
    expect([...policy.managed].sort() as string[]).toEqual(
      ['allowedTypes', 'autoCreate', 'capabilities', 'enabled', 'export.enabled', 'export.formats', 'publishToClaude', 'renderCheck', 'retentionDays'].sort(),
    )
  })

  it('a managed enabled=false wins over the person turning artifacts on', () => {
    const policy = resolveArtifactsPolicy(ON, { enabled: false })
    expect(policy.enabled).toBe(false)
    expect(policy.managed).toEqual(['enabled'])
  })

  it('the person can narrow the capabilities the organisation allows, never widen them', () => {
    expect(resolveArtifactsPolicy({ ...ON, capabilities: false }, { capabilities: ['artifact', 'db'] }).capabilities).toEqual([])
    expect(resolveArtifactsPolicy(ON, { capabilities: [] }).capabilities).toEqual([])
    // Kept in the app's order whatever order the organisation wrote
    expect(resolveArtifactsPolicy(ON, { capabilities: ['db', 'artifact'] }).capabilities).toEqual(['artifact', 'db'])
  })
})

describe('what each surface asks', () => {
  it('the prompt: off, made unasked, or only when asked; the organisation over a project', () => {
    expect(artifactsPromptPolicy(resolveArtifactsPolicy(ON))).toBe('auto')
    expect(artifactsPromptPolicy(resolveArtifactsPolicy(ON), false)).toBe('on_request')
    expect(artifactsPromptPolicy(resolveArtifactsPolicy({ ...ON, autoCreate: false }), true)).toBe('auto')
    expect(artifactsPromptPolicy(resolveArtifactsPolicy(ON, { autoCreate: false }), true)).toBe('on_request')
    expect(artifactsPromptPolicy(resolveArtifactsPolicy(ON, { enabled: false }), true)).toBe('off')
  })

  it('the tools: a type refused when off or not allowed, saying who decided', () => {
    expect(artifactTypeRefusal(resolveArtifactsPolicy(ON), 'doc')).toBeNull()
    expect(artifactTypeRefusal(resolveArtifactsPolicy({ ...ON, enabled: false }), 'doc')).toBe('Artifacts are turned off in Settings → Creations.')
    expect(artifactTypeRefusal(resolveArtifactsPolicy(ON, { enabled: false }), 'doc')).toBe('Artifacts are turned off by your organisation.')
    const limited = resolveArtifactsPolicy(ON, { allowedTypes: ['doc'] })
    expect(isArtifactTypeAllowed(limited, 'doc')).toBe(true)
    expect(isArtifactTypeAllowed(limited, 'html')).toBe(false)
    expect(artifactTypeRefusal(limited, 'html')).toBe('Your organisation does not allow html artifacts here; the types allowed are doc.')
    // A type that does not exist is nobody's decision
    expect(artifactTypeRefusal(limited, 'csv')).toBe('There is no artifact type "csv"; the types are doc.')
  })

  it('export: every format, a listed few, or none', () => {
    expect(isExportFormatAllowed(resolveArtifactsPolicy(ON), 'png')).toBe(true)
    const pdf = resolveArtifactsPolicy(ON, { export: { formats: ['pdf'] } })
    expect(isExportFormatAllowed(pdf, 'pdf')).toBe(true)
    expect(isExportFormatAllowed(pdf, 'PDF')).toBe(true)
    expect(isExportFormatAllowed(pdf, 'png')).toBe(false)
    expect(isExportFormatAllowed(pdf, 'md')).toBe(false)
    expect(isExportFormatAllowed(resolveArtifactsPolicy(ON, { export: { enabled: false } }), 'pdf')).toBe(false)
  })

  it('capabilities: only the ones allowed', () => {
    const policy = resolveArtifactsPolicy(ON, { capabilities: ['artifact'] })
    expect(isCapabilityAllowed(policy, 'artifact')).toBe(true)
    expect(isCapabilityAllowed(policy, 'files')).toBe(false)
  })

  it('Settings: the person cannot change what the organisation set, but can always narrow capabilities', () => {
    const managed = resolveArtifactsPolicy(ON, { enabled: true, autoCreate: false, capabilities: ['artifact'] })
    expect(artifactsSettingsRefusal(managed, { enabled: false })).toBe('enabled is set by your organisation.')
    expect(artifactsSettingsRefusal(managed, { enabled: false, autoCreate: true })).toBe('enabled, autoCreate are set by your organisation.')
    expect(artifactsSettingsRefusal(managed, { capabilities: false })).toBeNull()
    expect(artifactsSettingsRefusal(resolveArtifactsPolicy(ON), { enabled: false, autoCreate: false })).toBeNull()
  })
})

describe('parseManagedArtifactsPolicy', () => {
  it('reads a JSON policy file object, nested export included', () => {
    const { policy, problems } = parseManagedArtifactsPolicy({
      enabled: false,
      autoCreate: true,
      allowedTypes: ['doc', 'HTML'],
      export: { enabled: true, formats: ['pdf', 'png'] },
      publishToClaude: false,
      renderCheck: true,
      capabilities: ['artifact', 'downloads'],
      retentionDays: 30,
    })
    expect(problems).toEqual([])
    expect(policy).toEqual({
      enabled: false,
      autoCreate: true,
      allowedTypes: ['doc', 'html'],
      export: { enabled: true, formats: ['pdf', 'png'] },
      publishToClaude: false,
      renderCheck: true,
      capabilities: ['artifact', 'downloads'],
      retentionDays: 30,
    })
  })

  it('reads registry and plist forms: DWORDs, strings, numbered lists, JSON in a string, flat keys', () => {
    const { policy, problems } = parseManagedArtifactsPolicy('{"enabled": 0, "auto_create": "yes"}', [
      ['export.formats', '["pdf"]'],
      ['allowedTypes', { 2: 'sheet', 1: 'doc' }],
      ['capabilities', false],
      ['retention-days', '45'],
      ['publishToClaude', 'off'],
    ])
    expect(problems).toEqual([])
    expect(policy).toEqual({
      enabled: false,
      autoCreate: true,
      export: { formats: ['pdf'] },
      allowedTypes: ['doc', 'sheet'],
      capabilities: [],
      retentionDays: 45,
      publishToClaude: false,
    })
    expect(parseManagedArtifactsPolicy({ capabilities: true }).policy.capabilities).toEqual([...ARTIFACT_CAPABILITIES])
    expect(parseManagedArtifactsPolicy({}, [['allowedTypes', 'doc, sheet']]).policy.allowedTypes).toEqual(['doc', 'sheet'])
  })

  it('leaves out and names each value it cannot use, and applies the rest', () => {
    const { policy, problems } = parseManagedArtifactsPolicy({
      enabled: 'maybe',
      allowedTypes: ['doc', 'poster'],
      export: { formats: ['pdf', '../x'] },
      capabilities: ['camera'],
      retentionDays: 0,
      colour: 'red',
      autoCreate: false,
    })
    expect(policy).toEqual({ autoCreate: false })
    expect(problems.map((p) => p.key).sort()).toEqual(
      ['artifacts.allowedTypes', 'artifacts.capabilities', 'artifacts.colour', 'artifacts.enabled', 'artifacts.export.formats', 'artifacts.retentionDays'].sort(),
    )
    expect(problems.find((p) => p.key === 'artifacts.allowedTypes')!.message).toContain(`not types: poster`)
    expect(problems.find((p) => p.key === 'artifacts.retentionDays')!.message).toBe('Expected a whole number of days from 1 to 3650.')
    expect(parseManagedArtifactsPolicy(42).problems).toEqual([{ key: 'artifacts', message: 'Expected an object of artifact settings.' }])
    expect(parseManagedArtifactsPolicy('{oops').problems[0]!.key).toBe('artifacts')
  })

  it('isManagedArtifactsPolicySet: an empty object or an empty export sets nothing', () => {
    expect(isManagedArtifactsPolicySet(undefined)).toBe(false)
    expect(isManagedArtifactsPolicySet({})).toBe(false)
    expect(isManagedArtifactsPolicySet({ export: {} })).toBe(false)
    expect(isManagedArtifactsPolicySet({ enabled: false })).toBe(true)
  })
})

describe('managed settings carry artifacts', () => {
  it('as one object, or as flat artifacts.<key> values beside it', () => {
    expect(parseManagedSettings({ artifacts: { enabled: false } }, 'file').settings.artifacts).toEqual({ enabled: false })
    const flat = parseManagedSettings({ 'artifacts.enabled': 0, 'artifacts.export.formats': 'pdf', 'Artifacts.RetentionDays': 30 }, 'registry')
    expect(flat.problems).toEqual([])
    expect(flat.settings.artifacts).toEqual({ enabled: false, export: { formats: ['pdf'] }, retentionDays: 30 })
  })

  it('reports a bad value with where it came from, and sets nothing for it', () => {
    const parsed = parseManagedSettings({ artifacts: { enabled: 'perhaps' } }, '/etc/nexgile/managed-settings.json')
    expect(parsed.settings.artifacts).toBeUndefined()
    expect(parsed.problems).toEqual([{ location: '/etc/nexgile/managed-settings.json', key: 'artifacts.enabled', message: 'Expected true or false.' }])
  })

  it('lists what the organisation set, as written', () => {
    expect(managedArtifactsEntries({ enabled: false, export: { formats: ['pdf', 'png'] }, retentionDays: 30 })).toEqual([
      { key: 'enabled', value: 'false' },
      { key: 'export.formats', value: 'pdf, png' },
      { key: 'retentionDays', value: '30' },
    ])
    expect(managedArtifactsEntries(undefined)).toEqual([])
  })

  it('every type is allowed by default', () => {
    expect(DEFAULT_ARTIFACTS_POLICY.allowedTypes).toEqual([...ARTIFACT_TYPES])
  })
})

describe('ai in pages (ART-76)', () => {
  it('is a capability by default, which the person or the organisation can turn off', () => {
    expect(resolveArtifactsPolicy(ON).capabilities).toContain('ai')
    expect(isCapabilityAllowed(resolveArtifactsPolicy(ON), 'ai')).toBe(true)
    // The person's own switch leaves the other capabilities on
    const personOff = resolveArtifactsPolicy({ ...ON, ai: false })
    expect(personOff.capabilities).toEqual(['artifact', 'downloads', 'db', 'files'])
    expect(isCapabilityAllowed(personOff, 'ai')).toBe(false)
    // An organisation's list without ai turns it off and locks it; the person cannot turn it back on
    const orgOff = resolveArtifactsPolicy({ ...ON, ai: true }, { capabilities: ['db', 'files'] })
    expect(isCapabilityAllowed(orgOff, 'ai')).toBe(false)
    expect(orgOff.managed).toContain('capabilities')
    // Turning page capabilities off turns ai off too
    expect(resolveArtifactsPolicy({ ...ON, capabilities: false, ai: true }).capabilities).toEqual([])
  })

  it('has its limits by default, and the organisation\'s where it set them', () => {
    expect(resolveArtifactsPolicy(ON).ai).toEqual({ maxPromptBytes: 32 * 1024, maxTokens: 4_000, perMinute: 10, perDay: 200 })
    const policy = resolveArtifactsPolicy(ON, { ai: { perDay: 50, maxTokens: 1_000 } })
    expect(policy.ai).toEqual({ maxPromptBytes: 32 * 1024, maxTokens: 1_000, perMinute: 10, perDay: 50 })
    expect([...policy.managed].sort()).toEqual(['ai.maxTokens', 'ai.perDay'])
  })

  it('reads the limits nested, flat and as strings, and names a value out of range', () => {
    expect(parseManagedArtifactsPolicy({ ai: { perMinute: 5, perDay: '100' } })).toEqual({ policy: { ai: { perMinute: 5, perDay: 100 } }, problems: [] })
    const flat = parseManagedSettings({ 'artifacts.ai.maxTokens': 2000, 'artifacts.capabilities': 'artifact, db' }, 'registry')
    expect(flat.problems).toEqual([])
    expect(flat.settings.artifacts).toEqual({ ai: { maxTokens: 2000 }, capabilities: ['artifact', 'db'] })
    const bad = parseManagedArtifactsPolicy({ ai: { perMinute: 0, maxPromptBytes: 2.5, perDay: 30 } })
    expect(bad.policy).toEqual({ ai: { perDay: 30 } })
    expect(bad.problems.map(problem => problem.key).sort()).toEqual(['artifacts.ai.maxPromptBytes', 'artifacts.ai.perMinute'])
    expect(bad.problems[0]!.message).toMatch(/^Expected a whole number from \d+ to \d+\.$/)
    expect(isManagedArtifactsPolicySet({ ai: {} })).toBe(false)
    expect(managedArtifactsEntries({ ai: { perDay: 50 } })).toEqual([{ key: 'ai.perDay', value: '50' }])
  })
})
