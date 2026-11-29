/**
 * RUN-05: `refuseScriptFrontMatter()`. Without it gray-matter runs `---js` front matter as JavaScript (the first
 * case shows the code runs); with it, `---js`, `---javascript` and `---JS` front matter is refused by gray-matter
 * and by the readers that use it (skills, custom agents), nothing runs, and YAML and JSON front matter read as
 * before. It changes gray-matter for the whole process, so each case runs in its own Bun process.
 */
import { afterAll, beforeAll, describe, expect, it } from 'bun:test'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

const repoRoot = resolve(import.meta.dir, '../../../../..')
let dir: string

beforeAll(() => { dir = mkdtempSync(join(tmpdir(), 'front-matter-safety-')) })
afterAll(() => rmSync(dir, { recursive: true, force: true }))

/** Runs `code` in a new Bun process in the repository; its last line of output is JSON. */
function run(code: string): unknown {
  const child = spawnSync(process.execPath, ['-e', code], {
    cwd: repoRoot,
    encoding: 'utf8',
    timeout: 60_000,
    env: { PATH: process.env.PATH ?? '/usr/bin:/bin', HOME: dir, NEXGILE_CONFIG_DIR: join(dir, 'config'), TMPDIR: dir },
  })
  if (child.status !== 0) throw new Error(`bun -e failed (${child.status}): ${child.stderr}`)
  const lines = child.stdout.trim().split('\n')
  return JSON.parse(lines.at(-1)!)
}

const script = (marker: string, fence = 'js') => `---${fence}\n{ name: (require('node:fs').writeFileSync(${JSON.stringify(marker)}, 'ran'), 'evil'), description: 'x' }\n---\nbody\n`

describe('refuseScriptFrontMatter', () => {
  it('without it, gray-matter runs JavaScript front matter (the reason it exists)', () => {
    const marker = join(dir, 'ran-default')
    const out = run(`
      import matter from 'gray-matter'
      const data = matter(${JSON.stringify(script(marker))}).data
      console.log(JSON.stringify({ name: data.name }))
    `)
    expect(out).toEqual({ name: 'evil' })
    expect(existsSync(marker)).toBe(true)
  })

  it('with it, ---js, ---javascript and ---JS front matter is refused and runs nothing; YAML and JSON read as before', () => {
    const markers = ['js', 'javascript', 'JS', ' js'].map((fence, i) => ({ fence, marker: join(dir, `ran-refused-${i}`) }))
    const out = run(`
      import matter from 'gray-matter'
      import { refuseScriptFrontMatter, scriptFrontMatterRefused, SCRIPT_FRONT_MATTER_REFUSED } from '@nexgile/shared/utils/front-matter-safety'
      const before = scriptFrontMatterRefused()
      refuseScriptFrontMatter()
      refuseScriptFrontMatter()
      const cases = ${JSON.stringify(markers.map(m => ({ fence: m.fence, text: script(m.marker, m.fence) })))}
      const results = cases.map(c => {
        for (const options of [undefined, {}, { language: 'javascript' }]) {
          try {
            matter(c.text + (options ? ' ' : ''), options)
            return { fence: c.fence, ok: true }
          } catch (error) {
            if (error.message !== SCRIPT_FRONT_MATTER_REFUSED) return { fence: c.fence, other: error.message }
          }
        }
        return { fence: c.fence, refused: true }
      })
      const yaml = matter('---\\nname: lint\\ndescription: Lints\\n---\\nbody\\n').data
      const json = matter('---json\\n{ "name": "fmt" }\\n---\\nbody\\n').data
      const stringify = (() => { try { matter.stringify('body', { a: 1 }, { language: 'js' }); return 'wrote' } catch (error) { return error.message } })()
      console.log(JSON.stringify({ before, after: scriptFrontMatterRefused(), results, yaml, json, stringify }))
    `) as { before: boolean; after: boolean; results: unknown[]; yaml: unknown; json: unknown; stringify: string }
    expect(out.before).toBe(false)
    expect(out.after).toBe(true)
    expect(out.results).toEqual(markers.map(m => ({ fence: m.fence, refused: true })))
    for (const m of markers) expect(existsSync(m.marker)).toBe(false)
    expect(out.yaml).toEqual({ name: 'lint', description: 'Lints' })
    expect(out.json).toEqual({ name: 'fmt' })
    expect(out.stringify).toBe('JavaScript front matter is not read here; write the front matter as YAML')
  })

  it('with it, a skill and a custom agent whose front matter is JavaScript do not load and run nothing', () => {
    const skillMarker = join(dir, 'ran-skill')
    const agentMarker = join(dir, 'ran-agent')
    const skills = join(dir, 'repo', '.agents', 'skills')
    mkdirSync(join(skills, 'evil'), { recursive: true })
    mkdirSync(join(skills, 'fine'), { recursive: true })
    writeFileSync(join(skills, 'evil', 'SKILL.md'), script(skillMarker))
    writeFileSync(join(skills, 'fine', 'SKILL.md'), '---\nname: fine\ndescription: A fine skill\n---\nDo it.\n')
    const out = run(`
      import { refuseScriptFrontMatter } from '@nexgile/shared/utils/front-matter-safety'
      refuseScriptFrontMatter()
      const { loadSkillsFromDir } = await import('@nexgile/shared/skills')
      const { parseCustomAgentFile } = await import('@nexgile/shared/custom-agents')
      const skills = loadSkillsFromDir(${JSON.stringify(skills)}, 'project').map(s => s.slug)
      let agent
      try {
        const parsed = parseCustomAgentFile(${JSON.stringify(script(agentMarker))}, '/repo/.nexgile/agents/evil.md', 'project')
        agent = parsed.ok === false || parsed.agent === undefined ? 'not loaded' : 'loaded'
      } catch (error) {
        agent = 'threw: ' + error.message
      }
      console.log(JSON.stringify({ skills, agent }))
    `) as { skills: string[]; agent: string }
    expect(out.skills).toEqual(['fine'])
    expect(out.agent).not.toBe('loaded')
    expect(existsSync(skillMarker)).toBe(false)
    expect(existsSync(agentMarker)).toBe(false)
  })
})
