/**
 * ART-35 (#268): Settings → Artifacts beyond ART-37's switches (Types allowed, Keep versions,
 * Thumbnails) and a project's own Create artifacts automatically, as each surface reads them.
 */

import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { ARTIFACT_TYPES, type ArtifactProvenance } from '@nexgile/core/types'
import {
  ARTIFACT_BETA_TYPES,
  ARTIFACT_KEEP_VERSIONS_CHOICES,
  artifactTypeRefusal,
  artifactsPromptPolicy,
  isArtifactTypeAllowed,
  normalizeKeepVersions,
  resolveArtifactsPolicy,
} from '../policy'
import { createArtifact, listArtifactVersions, setArtifactVersionReference, updateArtifact } from '../store'
import { COORDINATOR_PROJECT_ON_REQUEST_NOTE, getArtifactsPromptSection } from '../../prompts/artifacts-section'
import { createProject, loadProject, updateProject } from '../../projects/storage'

const ON = { enabled: true, autoCreate: true, capabilities: true }

describe('Types allowed', () => {
  it('a type the person turned off is not allowed, and the refusal names the setting', () => {
    const policy = resolveArtifactsPolicy({ ...ON, typesOff: ['sheet'] })
    expect(policy.allowedTypes).not.toContain('sheet')
    expect(policy.allowedTypes.length).toBe(ARTIFACT_TYPES.length - 1)
    expect(policy.typesOff).toEqual(['sheet'])
    expect(isArtifactTypeAllowed(policy, 'sheet')).toBe(false)
    expect(artifactTypeRefusal(policy, 'sheet')).toContain('Settings → Artifacts → Types allowed')
    expect(artifactTypeRefusal(policy, 'doc')).toBeNull()
    // Nothing is locked: the person decided
    expect(policy.managed).toEqual([])
  })

  it('narrows what the organisation allows, never widens it, and an org-refused type stays its refusal', () => {
    const policy = resolveArtifactsPolicy({ ...ON, typesOff: ['sheet', 'html'] }, { allowedTypes: ['doc', 'sheet', 'slides'] })
    expect(policy.allowedTypes).toEqual(['doc', 'slides'])
    // html: the organisation's no, said as the organisation's
    expect(policy.typesOff).toEqual(['sheet'])
    expect(artifactTypeRefusal(policy, 'html')).toContain('Your organisation does not allow html')
    expect(artifactTypeRefusal(policy, 'sheet')).toContain('Types allowed')
  })

  it('ignores unknown types, and Whiteboard and App are the Beta ones', () => {
    const policy = resolveArtifactsPolicy({ ...ON, typesOff: ['nope' as never] })
    expect(policy.allowedTypes).toEqual([...ARTIFACT_TYPES])
    expect(ARTIFACT_BETA_TYPES).toEqual(['whiteboard', 'app'])
  })
})

describe('Keep versions and Thumbnails', () => {
  it('Keep versions is all, 50 or 20; anything else reads as all', () => {
    expect(ARTIFACT_KEEP_VERSIONS_CHOICES).toEqual([null, 50, 20])
    expect(normalizeKeepVersions(20)).toBe(20)
    expect(normalizeKeepVersions(50)).toBe(50)
    expect(normalizeKeepVersions(7)).toBeNull()
    expect(normalizeKeepVersions('20')).toBeNull()
    expect(resolveArtifactsPolicy({ ...ON, keepVersions: 20 }).keepVersions).toBe(20)
    expect(resolveArtifactsPolicy(ON).keepVersions).toBeNull()
  })

  it('Thumbnails are on unless turned off', () => {
    expect(resolveArtifactsPolicy(ON).thumbnails).toBe(true)
    expect(resolveArtifactsPolicy({ ...ON, thumbnails: false }).thumbnails).toBe(false)
  })
})

describe('the prompt', () => {
  it('names Settings, not the organisation, for the person\'s types', () => {
    const section = getArtifactsPromptSection({ policy: 'auto', place: 'chat', allowedTypes: ['doc', 'slides'], allowedTypesBy: 'settings' })
    expect(section).toContain('Only these artifact types are turned on in Settings → Artifacts → Types allowed: `doc`, `slides`.')
    expect(section).not.toContain('Your organisation')
    const org = getArtifactsPromptSection({ policy: 'auto', place: 'chat', allowedTypes: ['doc'] })
    expect(org).toContain('Your organisation allows only these artifact types: `doc`.')
  })

  it('a project override changes the prompt policy, never over the organisation', () => {
    const person = resolveArtifactsPolicy(ON)
    expect(artifactsPromptPolicy(person, false)).toBe('on_request')
    expect(artifactsPromptPolicy(person)).toBe('auto')
    expect(artifactsPromptPolicy(resolveArtifactsPolicy({ ...ON, autoCreate: false }), true)).toBe('auto')
    expect(artifactsPromptPolicy(resolveArtifactsPolicy(ON, { autoCreate: true }), false)).toBe('auto')
  })

  it('a thread of a project with the override off gets the on-request rules; its coordinator is told to brief threads so', () => {
    const thread = getArtifactsPromptSection({ policy: 'on_request', place: 'thread', projectAutoCreate: false })
    const threadAuto = getArtifactsPromptSection({ policy: 'auto', place: 'thread' })
    expect(thread).not.toBe(threadAuto)
    expect(thread).not.toContain('When to make one:')
    const coordinator = getArtifactsPromptSection({ policy: 'on_request', place: 'project-chat', projectAutoCreate: false })
    expect(coordinator).toContain(COORDINATOR_PROJECT_ON_REQUEST_NOTE)
    // Another project (no override) keeps its coordinator's section as it was
    expect(getArtifactsPromptSection({ policy: 'auto', place: 'project-chat' })).not.toContain(COORDINATOR_PROJECT_ON_REQUEST_NOTE)
  })
})

describe('stores', () => {
  let root: string
  beforeEach(() => { root = mkdtempSync(join(tmpdir(), 'art35-')) })
  afterEach(() => { if (existsSync(root)) rmSync(root, { recursive: true, force: true }) })

  it('Keep versions: the last 20 kept, plus v1 and a version a chat shows', async () => {
    const provenance: ArtifactProvenance = { sessionId: 's1', turnId: 't1', place: 'chat', createdBy: 'agent' }
    const { config } = await createArtifact(root, { type: 'doc', name: 'Launch plan', description: 'A plan.', icon: 'rocket', content: 'v1', provenance, owner: { kind: 'session', sessionId: 's1' } })
    await setArtifactVersionReference(root, config.id, 'chat:s1:m1', 3)
    for (let n = 1; n < 30; n++) {
      await updateArtifact(root, config.id, { base: n, content: `v${n + 1}`, author: 'agent' }, { maxVersions: 20 })
    }
    const kept = (await listArtifactVersions(root, config.id)).map(v => v.n)
    expect(kept.length).toBe(20)
    expect(kept).toContain(1)
    expect(kept).toContain(3)
    expect(kept).toContain(30)
    expect(kept).not.toContain(4)
    // A limit over the store's own is the store's own
    await updateArtifact(root, config.id, { base: 30, content: 'v31', author: 'agent' }, { maxVersions: 10_000 })
    expect((await listArtifactVersions(root, config.id)).length).toBe(21)
  }, 30_000)

  it("a project's Create artifacts automatically: on, off, or null to inherit", () => {
    const project = createProject(root, { name: 'Docs' })
    expect(project.artifactsAutoCreate).toBeUndefined()
    expect(updateProject(root, project.slug, { artifactsAutoCreate: false }).artifactsAutoCreate).toBe(false)
    expect(loadProject(root, project.slug)?.config.artifactsAutoCreate).toBe(false)
    expect(updateProject(root, project.slug, { artifactsAutoCreate: true }).artifactsAutoCreate).toBe(true)
    const inherit = updateProject(root, project.slug, { artifactsAutoCreate: null })
    expect('artifactsAutoCreate' in inherit).toBe(false)
    expect(loadProject(root, project.slug)?.config.artifactsAutoCreate).toBeUndefined()
  })
})
