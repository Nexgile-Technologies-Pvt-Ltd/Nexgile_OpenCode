/**
 * SRC-2 (#896): the guides' Vite plugin (../guides.ts) on a copy of the repository's texts: the virtual module holds
 * them all, each file is watched, and a guide that is missing or cannot be shown fails the build with every problem listed.
 */
import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import type { Plugin } from 'vite'
import { GUIDE_FILES, GUIDES, type GuidePages } from '../../src/guides/guides'
import { guideBuildProblems, GUIDES_MODULE, webGuides } from '../guides'

const REPO = resolve(import.meta.dir, '../../../..')
let root: string

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'nexgile-guides-'))
  for (const file of Object.values(GUIDE_FILES)) {
    mkdirSync(dirname(join(root, file)), { recursive: true })
    copyFileSync(join(REPO, file), join(root, file))
  }
})
afterEach(() => rmSync(root, { recursive: true, force: true }))

type Hooks = {
  configResolved: (config: { command: 'build' | 'serve' }) => void
  buildStart: (this: { error: (message: string) => never; warn: (message: string) => void }) => void
  resolveId: (id: string) => string | null
  load: (this: { addWatchFile: (file: string) => void }, id: string) => string | null
}

function run(command: 'build' | 'serve') {
  const plugin = webGuides({ root }) as unknown as Plugin & Hooks
  plugin.configResolved({ command })
  const warnings: string[] = []
  const watched: string[] = []
  return {
    plugin,
    warnings,
    watched,
    start: () =>
      plugin.buildStart.call({
        error: (message: string) => {
          throw new Error(message)
        },
        warn: (message: string) => void warnings.push(message),
      }),
    load: () => JSON.parse(plugin.load.call({ addWatchFile: (file: string) => void watched.push(file) }, plugin.resolveId(GUIDES_MODULE)!)!.replace(/^export default /, '')) as GuidePages,
  }
}

describe("the guides' plugin", () => {
  test("the repository's guides build, and each file is watched", () => {
    const { plugin, start, load, watched } = run('build')
    start()
    const pages = load()
    expect(Object.keys(pages)).toEqual(GUIDES)
    // the shortest one, Allowed addresses, has 19
    for (const id of GUIDES) expect(pages[id]!.blocks.length, id).toBeGreaterThan(18)
    expect(watched).toEqual(GUIDES.map((id) => join(root, GUIDE_FILES[id])))
    expect(plugin.resolveId('virtual:something-else')).toBeNull()
    expect(plugin.load.call({ addWatchFile: () => {} }, 'x')).toBeNull()
  })

  test('a missing guide and one with something the page cannot show fail the build, every problem listed', () => {
    rmSync(join(root, GUIDE_FILES['connect-confluence']))
    writeFileSync(join(root, GUIDE_FILES['connect-sharepoint']), '# Title\n\n<script>alert(1)</script>\n\n[x](javascript:alert)\n')
    const { start } = run('build')
    expect(start).toThrow('docs/specs/connect-confluence.md is missing')
    expect(guideBuildProblems(root)).toEqual([
      'docs/specs/connect-sharepoint.md: line 3: HTML',
      'docs/specs/connect-sharepoint.md: line 5: the link "javascript:alert" (only /…, #…, https: and mailto: links)',
      'docs/specs/connect-confluence.md is missing',
    ])
  })

  test('the development server warns and serves what it can read', () => {
    rmSync(join(root, GUIDE_FILES['connect-confluence']))
    const { start, load, warnings } = run('serve')
    start()
    expect(warnings).toHaveLength(1)
    expect(Object.keys(load())).toEqual(['connect-sharepoint', 'connect-google-drive', 'connect-notion', 'connect-relay', 'connect-jira', 'connect-azure-boards', 'connect-github-issues', 'connect-gitlab-issues', 'connect-linear', 'connect-figma', 'connect-slack', 'connect-teams', 'connect-mcp', 'connect-teams-meetings', 'connect-zoom', 'connect-google-meet', 'meetings-arrive', 'connect-azure-devops', 'connect-bitbucket', 'connect-bitbucket-server', 'connect-gitlab', 'connect-git-server', 'connect-git-relay', 'signed-commits', 'repository-rights', 'inner-systems', 'allowed-addresses', 'message-rules', 'cloud-sign-in', 'benefit', 'api-threads', 'settings-api', 'settings-as-code', 'cowork-slack', 'cowork-teams', 'api-logs', 'test-accounts', 'good-examples', 'feedback-button'])
  })
})
