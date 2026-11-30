/**
 * #297: the guide `create_artifact` returns for a type (no content) reaches the model whole. Each
 * backend summarizes a tool result over `resultTokenLimit` (Claude: `guardLargeMcpToolOutput`
 * with `estimateTokensDensityAware`; Pi: `wrapSingleTool` with `estimateTokens`), so the guide the
 * tool really returns, with a design system in force (its largest form), has to be under that limit
 * for the windows the app's models have.
 */

import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { getSessionToolRegistry, type SessionToolContext } from '@nexgile/session-tools-core'
import { lookUpDesignSystem } from '@nexgile/shared/design-system'
import { estimateTokens, estimateTokensDensityAware, resultTokenLimit } from '@nexgile/shared/utils/large-response'
import { ArtifactService } from '../service'
import { buildArtifactToolCallbacks, defaultArtifactQuickstart } from '../tool-callbacks'
import { AGENT_RESOURCES_ROOT } from '@nexgile/agent-resources'

const registry = getSessionToolRegistry()
const DOCS_DIR = join(AGENT_RESOURCES_ROOT, 'resources', 'docs')
const TOOL = 'mcp__session__create_artifact'
/** 200k: Claude; 128k: GPT-4o-class and DeepSeek on most gateways; 64k: smaller local and gateway models */
const WINDOWS = [200_000, 128_000, 64_000]

let root: string

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'artifact-guide-'))
  const project = join(root, 'project')
  mkdirSync(project, { recursive: true })
  writeFileSync(join(project, 'tailwind.config.js'), "module.exports = { theme: { extend: { colors: { primary: '#0f766e', background: '#fffdf8', foreground: '#1c1917' }, fontFamily: { heading: ['Fraunces', 'serif'] } } } }\n")
})

afterEach(() => rmSync(root, { recursive: true, force: true }))

async function guide(type: string): Promise<string> {
  const project = join(root, 'project')
  const artifacts = buildArtifactToolCallbacks({
    workspace: { id: 'ws-1', rootPath: join(root, 'workspace') },
    facts: () => ({ sessionId: 'chat-1', turnId: 'msg-1' }),
    workingDirectory: () => project,
    isAttended: () => true,
    confirm: async () => true,
    service: new ArtifactService(),
    quickstart: (t) => defaultArtifactQuickstart(t, DOCS_DIR),
    designSystem: () => lookUpDesignSystem({ cwd: project, configDir: join(root, 'config'), machineDir: join(root, 'machine') }),
  })
  const result = await registry.get('create_artifact')!.handler!({ artifacts } as unknown as SessionToolContext, { type } as never)
  return result.content.map((c) => ('text' in c ? c.text : '')).join('')
}

describe('the guide create_artifact returns is not summarized (#297)', () => {
  for (const type of ['html', 'slides', 'design', 'data', 'doc', 'sheet']) {
    it(`${type}: under the summarizing limit on ${WINDOWS.join(' and ')} token windows, for both backends' counts`, async () => {
      const text = await guide(type)
      expect(text).toContain(`GUIDE FOR A ${type.toUpperCase()} ARTIFACT`)
      // The types made with a look carry the system's starter: their largest form
      if (['html', 'slides', 'design', 'data'].includes(type)) expect(text).toContain('DESIGN SYSTEM')
      for (const window of WINDOWS) {
        const limit = resultTokenLimit(window, TOOL, { type })
        expect(estimateTokensDensityAware(text), `${type} at ${window} (Claude)`).toBeLessThanOrEqual(limit)
        expect(estimateTokens(text), `${type} at ${window} (Pi)`).toBeLessThanOrEqual(limit)
      }
    })
  }

  it('the html guide holds what a page needs: the page contract, the kit and the design system starter', async () => {
    const text = await guide('html')
    expect(text).toContain('--accent: #0f766e;')
    expect(text).toMatch(/kit:/)
  })
})
