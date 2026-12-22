/**
 * Where the code graph tools are offered: only with a host that keeps code graphs and while the setting is on, alike in
 * both backends' tool lists, the system prompt and the built-in skill about them.
 *
 * Storage resolves CONFIG_DIR at import, so each case runs in a subprocess with its own config folder.
 */
import { describe, expect, it } from 'bun:test'
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { classifyModeTool } from '../../modes/tool-groups.ts'
import { shouldAllowToolInMode } from '../../agent/mode-manager.ts'

const SRC = resolve(import.meta.dir, '..', '..')
const href = (file: string) => JSON.stringify(pathToFileURL(join(SRC, file)).href)
const TOOLS = ['nxgraph_explore', 'nxgraph_callers', 'nxgraph_callees', 'nxgraph_impact']

function run(script: string): { result: unknown; config: Record<string, unknown> } {
  const dir = mkdtempSync(join(tmpdir(), 'nexgile-code-graph-'))
  writeFileSync(join(dir, 'config.json'), JSON.stringify({ workspaces: [], activeWorkspaceId: null, activeSessionId: null, browserToolEnabled: true }))
  const skills = join(dir, 'builtin', 'code-graph')
  mkdirSync(skills, { recursive: true })
  writeFileSync(join(skills, 'SKILL.md'), '---\nname: code-graph\ndescription: Load this for flows.\n---\nBody\n')
  const setup = `
    import { getCodeGraphEnabled, isCodeGraphAvailable, isCodeGraphOffered, setCodeGraphEnabled, setCodeGraphHost } from ${href('code-graph/index.ts')}
    import { getSessionToolProxyDefs } from ${href('agent/backend/pi/session-tool-defs.ts')}
    import { getSystemPrompt } from ${href('prompts/system.ts')}
    import { loadBuiltinSkills } from ${href('skills/storage.ts')}
    const places = () => ({
      offered: isCodeGraphOffered(),
      pi: getSessionToolProxyDefs({ profile: 'coding' }).filter(def => def.name.includes('nxgraph_')).length,
      prompt: [getSystemPrompt(), getSystemPrompt(undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, 'coding')].map(text => text.includes('## Code Graph')),
      skill: loadBuiltinSkills().map(skill => skill.slug),
    })
  `
  const process_ = Bun.spawnSync([process.execPath, '--eval', `${setup}\n${script}`], {
    env: { ...process.env, NEXGILE_CONFIG_DIR: dir, HOME: dir, USERPROFILE: dir, NEXGILE_BUILTIN_SKILLS_DIR: join(dir, 'builtin') },
    stdout: 'pipe',
    stderr: 'pipe',
  })
  if (process_.exitCode !== 0) throw new Error(process_.stderr.toString())
  return { result: JSON.parse(process_.stdout.toString().trim().split('\n').at(-1)!), config: JSON.parse(readFileSync(join(dir, 'config.json'), 'utf8')) }
}

describe('the code graph gate', () => {
  it('offers nothing on a host without code graphs', () => {
    expect(run('console.log(JSON.stringify({ available: isCodeGraphAvailable(), enabled: getCodeGraphEnabled(), ...places() }))').result)
      .toEqual({ available: false, enabled: true, offered: false, pi: 0, prompt: [false, false], skill: [] })
  })

  it('offers the tools, the prompt section and the skill where the host keeps them, until the setting is turned off', () => {
    const { result, config } = run(`
      setCodeGraphHost(() => true)
      const on = places()
      setCodeGraphEnabled(false)
      console.log(JSON.stringify({ on, off: places() }))
    `)
    expect(result).toEqual({
      on: { offered: true, pi: 4, prompt: [true, true], skill: ['code-graph'] },
      off: { offered: false, pi: 0, prompt: [false, false], skill: [] },
    })
    expect(config.codeGraphEnabled).toBe(false)
  })

  it('follows a switch of the host', () => {
    expect(run('let on = true; setCodeGraphHost(() => on); const first = isCodeGraphOffered(); on = false; console.log(JSON.stringify([first, isCodeGraphOffered()]))').result).toEqual([true, false])
  })
})

describe('the code graph tools and modes', () => {
  it('count as reading, so every mode that reads has them and Explore runs them unasked', () => {
    for (const tool of TOOLS) {
      expect(classifyModeTool(`mcp__session__${tool}`)).toBe('read')
      expect(shouldAllowToolInMode(`mcp__session__${tool}`, {}, 'safe').allowed).toBe(true)
    }
  })

  it('reach both backends through the same gate', () => {
    for (const file of ['agent/session-scoped-tools.ts', 'agent/backend/pi/session-tool-defs.ts']) {
      expect(readFileSync(join(SRC, file), 'utf8')).toContain('includeCodeGraph: isCodeGraphOffered()')
    }
  })
})
