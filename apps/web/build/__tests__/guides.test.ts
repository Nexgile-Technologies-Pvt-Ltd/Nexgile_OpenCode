/**
 * SRC-2 (#896): the guides' Vite plugin (../guides.ts) on a copy of the repository's texts: the virtual module holds
 * them all, each file is watched, and a guide that is missing or cannot be shown fails the build with every problem listed.
 * WLK-5 (#2287): a picture beside a text is a file of the app with its size, and one that is missing or no WebP file is named.
 */
import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { copyFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import type { Plugin } from 'vite'
import { GUIDE_FILES, GUIDES, type GuidePages } from '../../src/guides/guides'
import { guideBuildProblems, GUIDES_MODULE, webGuides, webpSize } from '../guides'

const REPO = resolve(import.meta.dir, '../../../..')
let root: string

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'nexgile-guides-'))
  for (const file of Object.values(GUIDE_FILES)) {
    mkdirSync(dirname(join(root, file)), { recursive: true })
    copyFileSync(join(REPO, file), join(root, file))
  }
  cpSync(join(REPO, 'docs/specs/assets'), join(root, 'docs/specs/assets'), { recursive: true })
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
    text: () => plugin.load.call({ addWatchFile: (file: string) => void watched.push(file) }, plugin.resolveId(GUIDES_MODULE)!)!,
    /** The pages, with the file of a picture in the place of its address. */
    load(): GuidePages {
      const [, imports, pages] = /^((?:import .+\n)*)export default (.+)$/.exec(this.text())!
      const files = Object.fromEntries([...imports!.matchAll(/^import (picture\d+) from (".+")$/gm)].map((m) => [m[1]!, JSON.parse(m[2]!) as string]))
      return JSON.parse(pages!.replace(/"src":(picture\d+)/g, (_, name: string) => `"src":${JSON.stringify(files[name])}`)) as GuidePages
    },
  }
}

/** The first bytes of a WebP file of this form. */
function webp(form: string, size: (head: Buffer) => void): Buffer {
  const head = Buffer.alloc(32)
  head.write('RIFF', 0, 'latin1')
  head.write('WEBP', 8, 'latin1')
  head.write(form, 12, 'latin1')
  size(head)
  return head
}

describe("the guides' plugin", () => {
  test("the repository's guides build, and each file is watched", () => {
    const plugged = run('build')
    const { plugin, watched } = plugged
    plugged.start()
    const pages = plugged.load()
    expect(Object.keys(pages)).toEqual(GUIDES)
    // the shortest one, Allowed addresses, has 19
    for (const id of GUIDES) expect(pages[id]!.blocks.length, id).toBeGreaterThan(18)
    expect(watched).toEqual(GUIDES.map((id) => join(root, GUIDE_FILES[id])))
    // every picture is one of the repository's files, never inside the page's code, and has its size
    const pictures = Object.values(pages).flatMap((page) => page.blocks.filter((block) => block.type === 'image'))
    expect(pictures.length).toBeGreaterThan(5)
    for (const { src, width, height } of pictures) {
      expect(src).toEndWith('.webp?url&no-inline')
      expect(existsSync(src.slice(0, src.indexOf('?')))).toBe(true)
      expect([width! > 300, height! > 100]).toEqual([true, true])
    }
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
    const plugged = run('serve')
    plugged.start()
    expect(plugged.warnings).toHaveLength(1)
    expect(Object.keys(plugged.load())).toEqual(['connect-sharepoint', 'connect-google-drive', 'connect-notion', 'connect-relay', 'connect-jira', 'connect-azure-boards', 'connect-github-issues', 'connect-gitlab-issues', 'connect-linear', 'connect-figma', 'connect-slack', 'connect-teams', 'connect-mcp', 'connect-teams-meetings', 'connect-zoom', 'connect-google-meet', 'meetings-arrive', 'connect-azure-devops', 'connect-bitbucket', 'connect-bitbucket-server', 'connect-gitlab', 'connect-git-server', 'connect-git-relay', 'signed-commits', 'repository-rights', 'inner-systems', 'workspace-machines', 'allowed-addresses', 'message-rules', 'plugin-rules', 'cloud-sign-in', 'customer-keys', 'benefit', 'knowledge', 'phone-voice-languages', 'weak-code', 'api-threads', 'settings-api', 'terminal-cloud', 'workspace-ssh', 'settings-as-code', 'cowork-slack', 'cowork-teams', 'show-others', 'automations', 'company-control', 'ticket-agents', 'comment-commands', 'threads-from-tools', 'api-logs', 'test-accounts', 'good-examples', 'feedback-button', 'whats-new'])
  })

  test('a picture that is missing, is no WebP file or is too large is named; the development server shows the text without it', () => {
    const file = GUIDE_FILES['whats-new']
    const picture = (name: string) => `![The words that say what is to be seen](assets/${name}.webp)`
    writeFileSync(join(root, file), `# New\n\nBefore.\n\n${picture('gone')}\n\n${picture('text')}\n\n${picture('large')}\n\nAfter.\n`)
    writeFileSync(join(root, 'docs/specs/assets/text.webp'), 'no picture')
    const large = Buffer.alloc(301 * 1024)
    webp('VP8X', (head) => {
      head.writeUIntLE(1279, 24, 3)
      head.writeUIntLE(799, 27, 3)
    }).copy(large)
    writeFileSync(join(root, 'docs/specs/assets/large.webp'), large)
    expect(guideBuildProblems(root)).toEqual([
      `${file}: the picture assets/gone.webp is missing`,
      `${file}: the picture assets/text.webp is no WebP file`,
      `${file}: the picture assets/large.webp has 301 KB, more than 300`,
    ])
    expect(run('build').start).toThrow('the picture assets/gone.webp is missing')
    expect(run('serve').load()['whats-new']!.blocks.map((block) => block.type)).toEqual(['paragraph', 'paragraph'])
  })

  test('the size of a WebP file is read from its beginning, in each of its three forms', () => {
    expect(webpSize(webp('VP8X', (head) => void (head.writeUIntLE(1279, 24, 3), head.writeUIntLE(799, 27, 3))))).toEqual({ width: 1280, height: 800 })
    expect(webpSize(webp('VP8 ', (head) => void (head.writeUInt16LE(1280, 26), head.writeUInt16LE(800, 28))))).toEqual({ width: 1280, height: 800 })
    expect(webpSize(webp('VP8L', (head) => void head.writeUInt32LE(1279 + 799 * 2 ** 14, 21)))).toEqual({ width: 1280, height: 800 })
    expect(webpSize(webp('ALPH', () => {}))).toBeNull()
    expect(webpSize(Buffer.from('RIFF'))).toBeNull()
  })
})
