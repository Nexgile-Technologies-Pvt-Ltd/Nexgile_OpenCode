/**
 * ART-14 (#247): the `## Artifacts` section per policy and per place, and where it goes.
 */
import { describe, expect, it } from 'bun:test'
import type { ArtifactPlace } from '@nexgile/core/types'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { COORDINATOR_APP_RULE, WHEN_TABLE, artifactsSectionAutoCreates, getArtifactsPromptSection, type ArtifactsPolicy } from '../artifacts-section.ts'
import { COORDINATOR_PROMPT } from '../../modes/prompts/coordinator-prompt.ts'
import { getSystemPrompt } from '../system.ts'
import { ensureConfigDir } from '../../config/storage.ts'
import { AGENT_RESOURCES_ROOT } from '@nexgile/agent-resources'

// The prompt reads config-defaults.json, which the test run's throwaway config folder needs first
ensureConfigDir()

const POLICIES: ArtifactsPolicy[] = ['auto', 'on_request', 'off']
const PLACES: ArtifactPlace[] = ['chat', 'project-chat', 'thread', 'scheduled', 'automation']

describe('the Artifacts section', () => {
  for (const policy of POLICIES) {
    for (const place of PLACES) {
      it(`${policy} in ${place}`, () => {
        expect(getArtifactsPromptSection({ policy, place })).toMatchSnapshot()
      })
    }
  }

  it('auto-create on has the table; off keeps only "make one when asked"; artifacts off has neither', () => {
    const auto = getArtifactsPromptSection({ policy: 'auto', place: 'chat' })
    expect(auto).toContain('| A page would be clearer than text, or people would use it')
    expect(auto).toContain('| Only a verdict or advice on the code in front of the person, and no page asked for | Answer in chat, no artifact |')
    expect(auto).toContain('| A follow-up on an artifact ("make it shorter") | Update the same artifact, never a second one |')
    expect(auto).toContain('reply in one line naming it')
    expect(auto).toContain('One artifact per deliverable.')
    expect(auto).toContain('prefer `edits`')
    expect(auto).toContain('`create_artifact` with only `type`')

    const onRequest = getArtifactsPromptSection({ policy: 'on_request', place: 'chat' })
    expect(onRequest).toContain('turned off making artifacts unasked')
    // A plan or a report stays in the chat, also one for a team: "a document to keep" was read as each of them
    expect(onRequest).toContain('What the person asks you to write (a plan, a report, a comparison, for a team too) is your answer in the chat, however long')
    expect(onRequest).not.toContain('a document to keep')
    expect(onRequest).not.toContain('| Situation |')
    // The coordinator makes them on request whatever the setting: nothing is turned off for it
    const coordinator = getArtifactsPromptSection({ policy: 'auto', place: 'project-chat' })
    expect(coordinator).toContain('Make an artifact only when the person asks for one')
    expect(coordinator).not.toContain('turned off')

    const off = getArtifactsPromptSection({ policy: 'off', place: 'chat' })
    expect(off).toContain('Artifacts are turned off')
    expect(off).toContain('never offer or promise one')
    expect(off).not.toContain('create_artifact')
  })

  it('a named format is that file, not an artifact (ART-44)', () => {
    for (const policy of ['auto', 'on_request'] as const) {
      expect(getArtifactsPromptSection({ policy, place: 'chat' })).toMatch(/named format .*not an artifact/)
    }
  })

  it('an app or tool asked for is an app when it is used, html when it is read, data when it refreshes; html while app is not allowed (ART-72)', () => {
    const auto = getArtifactsPromptSection({ policy: 'auto', place: 'chat' })
    expect(auto).toContain('`app` if people use it (state, steps, inputs that change it: a tracker, calculator, quiz, form, filtered dashboard); `html` if they read it (a dashboard of given figures too); `data` only if its numbers refresh from a source |')
    expect(auto).toContain('A page people use is an `app` artifact, one they read `html`')
    expect(getArtifactsPromptSection({ policy: 'on_request', place: 'chat' })).toContain('A page people use is an `app` artifact')
    expect(getArtifactsPromptSection({ policy: 'auto', place: 'chat', allowedTypes: ['doc', 'html', 'app'] })).toContain('`app` if people use it')

    for (const allowedTypesBy of ['organisation', 'settings'] as const) {
      const noApp = getArtifactsPromptSection({ policy: 'auto', place: 'chat', allowedTypes: ['doc', 'html', 'mermaid'], allowedTypesBy })
      expect(noApp).toContain('("build me a habit tracker", "a landing page for my studio") | An html artifact, never files and a local server; files only when they point at a codebase |')
      expect(noApp).not.toContain('`app`')
      expect(noApp).toContain('Pages are html artifacts')
      // Still the auto-create table, with html in the app row
      expect(artifactsSectionAutoCreates(noApp)).toBe(true)
    }
  })

  it('each place says what it does with its artifacts', () => {
    expect(getArtifactsPromptSection({ policy: 'auto', place: 'thread' })).toContain("`report_to_project`'s `artifacts`")
    const coordinator = getArtifactsPromptSection({ policy: 'auto', place: 'project-chat' })
    expect(coordinator).toContain('Point the person to an artifact by its name')
    // The coordinator makes one only when asked: threads make the deliverables.
    expect(coordinator).not.toContain('| Situation |')
    expect(getArtifactsPromptSection({ policy: 'auto', place: 'scheduled' })).toContain('End your final reply with one line per artifact')
    expect(getArtifactsPromptSection({ policy: 'auto', place: 'chat' })).not.toMatch(/report_to_project|final reply with one line/)
  })
})

describe('a small app asked for in the project chat (#336)', () => {
  it('the coordinator makes it itself as an app artifact, in the turn, needing no folder or thread', () => {
    const coordinator = getArtifactsPromptSection({ policy: 'on_request', place: 'project-chat' })
    expect(coordinator).toContain(COORDINATOR_APP_RULE)
    expect(coordinator).toContain('make it yourself now as an `app` artifact')
    expect(coordinator).toContain('It needs no folder, no setup and no thread.')
    expect(coordinator).toContain('call `create_artifact` in the same turn')
    // Only the coordinator gets it
    for (const place of PLACES.filter(p => p !== 'project-chat')) expect(getArtifactsPromptSection({ policy: 'auto', place })).not.toContain(COORDINATOR_APP_RULE)
  })

  it('names html instead while app is not an allowed type', () => {
    const coordinator = getArtifactsPromptSection({ policy: 'on_request', place: 'project-chat', allowedTypes: ['doc', 'html'] })
    expect(coordinator).toContain('make it yourself now as an `html` artifact with `create_artifact`')
    expect(coordinator).not.toContain('`app` artifact')
  })

  it('is in the coordinator\'s prompt, whose app-building rule points to it', () => {
    expect(COORDINATOR_PROMPT).toContain('Building an app as code is several pieces of work, not one change (an app the person will use here, with no codebase, server or deploy named, is an artifact you make yourself: see ## Artifacts)')
  })
})

describe('in the system prompt', () => {
  const prompt = (artifacts: Parameters<typeof getSystemPrompt>[15], profile?: 'coding', mode?: string) =>
    getSystemPrompt(undefined, undefined, '/tmp/workspace', '/tmp/workspace', undefined, undefined, undefined, undefined, profile, undefined, undefined, undefined, mode, undefined, undefined, artifacts)

  it('replaces ## Pages in both base prompts, by policy', () => {
    for (const profile of [undefined, 'coding'] as const) {
      const auto = prompt({ policy: 'auto', place: 'chat' }, profile)
      expect(auto).toContain('## Artifacts')
      expect(auto).toContain('| Situation | What to do |')
      expect(auto).not.toContain('## Pages')
      expect(prompt({ policy: 'on_request', place: 'chat' }, profile)).not.toContain('| Situation | What to do |')
      expect(prompt({ policy: 'off', place: 'chat' }, profile)).toContain('Artifacts are turned off')
    }
  })

  it('is left out in Explore, which cannot make one', () => {
    expect(prompt({ policy: 'auto', place: 'chat' }, 'coding', 'explore')).not.toContain('## Artifacts')
    expect(prompt({ policy: 'auto', place: 'chat' }, 'coding', 'code')).toContain('## Artifacts')
  })
})

describe('the artifacts guide', () => {
  it('has the same when-to-make table, word for word', () => {
    const guide = readFileSync(join(AGENT_RESOURCES_ROOT, 'resources', 'docs', 'artifacts.md'), 'utf-8')
    expect(guide).toContain('## When to make one')
    expect(guide).toContain(WHEN_TABLE)
  })
})
