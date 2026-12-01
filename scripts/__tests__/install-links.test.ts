/**
 * DSK-09 step 5: the README and the bundled docs send people to https://code.nexgile.com/download/, not to the
 * private repository's GitHub Releases page. The fixture cases show the check can fail.
 */
import { describe, expect, it } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { DOCS_DIR, findReleasesPageLinks, formatProblems, installLinkFiles } from '../check-install-links'

const ROOT = join(import.meta.dir, '..', '..')

describe('install links', () => {
  it('reports the old README link with its file and line', () => {
    const oldReadme = [
      '# Nexgile Code',
      '',
      '## Install',
      '',
      'Signed installers are published on the [Releases page](https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/releases) once they are available.',
    ].join('\n')
    const problems = findReleasesPageLinks([{ path: 'README.md', text: oldReadme }])
    expect(problems).toEqual([{
      path: 'README.md',
      line: 5,
      text: 'Signed installers are published on the [Releases page](https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/releases) once they are available.',
    }])
    expect(formatProblems(problems)).toStartWith('README.md:5: links to the GitHub Releases page')
  })

  it('finds a release link in any case and with a path after it, on CRLF lines', () => {
    const text = 'one\r\nsee https://GitHub.com/nexgile-technologies-pvt-ltd/nexgile_opencode/releases/tag/v0.16.0\r\nthree'
    expect(findReleasesPageLinks([{ path: 'docs/x.md', text }]).map(p => [p.path, p.line])).toEqual([['docs/x.md', 2]])
  })

  it('passes text that names the download page, the repository, or another repository\'s releases', () => {
    const text = [
      'Download from https://code.nexgile.com/download/.',
      'Clone https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode.git to build from source.',
      'Issues: https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/issues',
      'Upstream: https://github.com/craft-ai-agents/craft-agents-oss/releases',
      'https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/releasesX is another path',
    ].join('\n')
    expect(findReleasesPageLinks([{ path: 'README.md', text }])).toEqual([])
  })

  it('the real README and every bundled doc link the download page, not the Releases page', () => {
    const files = installLinkFiles()
    expect(files.map(file => file.path)).toContain('README.md')
    expect(files.map(file => file.path)).toContain(join('packages', 'agent-resources', 'resources', 'docs', 'installing.md'))
    expect(files.length).toBeGreaterThan(30)
    const problems = findReleasesPageLinks(files)
    expect(formatProblems(problems)).toBe('')
  })

  it('the README and installing.md name the same place: the download page and the release feed', () => {
    const readme = readFileSync(join(ROOT, 'README.md'), 'utf-8')
    const installing = readFileSync(join(DOCS_DIR, 'installing.md'), 'utf-8')
    const install = readme.slice(readme.indexOf('## Install'), readme.indexOf('### Build from source'))
    for (const place of ['https://code.nexgile.com/download/', 'https://code.nexgile.com/releases/<version>/', 'https://code.nexgile.com/releases/latest/', 'install-app.sh', 'install-app.ps1']) {
      expect({ place, readme: install.includes(place), installing: installing.includes(place) }).toEqual({ place, readme: true, installing: true })
    }
    expect(readme).toContain('### Build from source')
  })
})
