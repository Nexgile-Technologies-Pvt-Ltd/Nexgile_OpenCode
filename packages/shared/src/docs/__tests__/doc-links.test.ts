import { describe, expect, it } from 'bun:test'
import { existsSync, readFileSync, readdirSync } from 'fs'
import { join, resolve } from 'path'
import { DOCS, DOCS_INDEX_PAGE, GET_HELP_PAGE, INSTALLING_PAGE, getDocPageUrl, getDocTarget, getDocUrl, getDocsIndexUrl, parseDocUrl, type DocFeature } from '../doc-links.ts'
import { DEFAULT_NEXGILE_SITE_URL, getNexgileDocsUrl } from '../../nexgile-services.ts'
import { AGENT_RESOURCES_ROOT } from '@nexgile/agent-resources'

const REPO_ROOT = resolve(import.meta.dir, '../../../../..')
const BUNDLED_DOCS = join(AGENT_RESOURCES_ROOT, 'resources', 'docs')

/** Same slug rule the app and the site builder use for heading anchors. */
function headingSlug(text: string): string {
  return text.trim().toLowerCase().replace(/[^\p{L}\p{N}\s-]/gu, '').replace(/\s/g, '-')
}

function headingSlugs(markdown: string): Set<string> {
  const withoutCode = markdown.replace(/```[\s\S]*?```/g, '')
  return new Set(
    withoutCode.split('\n')
      .map(line => /^#{1,6}\s+(.+?)\s*#*\s*$/.exec(line)?.[1])
      .filter((h): h is string => !!h)
      .map(headingSlug),
  )
}

describe('doc links', () => {
  it('point at the Nexgile docs site', () => {
    expect(getNexgileDocsUrl()).toBe(`${DEFAULT_NEXGILE_SITE_URL}/docs`)
    for (const feature of Object.keys(DOCS) as DocFeature[]) {
      expect(getDocUrl(feature).startsWith(`${DEFAULT_NEXGILE_SITE_URL}/docs/`)).toBe(true)
      expect(getDocUrl(feature)).not.toContain('thecraftagents.com')
    }
    expect(getDocsIndexUrl()).toBe(`${DEFAULT_NEXGILE_SITE_URL}/docs/${DOCS_INDEX_PAGE}`)
  })

  it('every feature resolves to a bundled page and, when given, an existing heading', () => {
    for (const feature of Object.keys(DOCS) as DocFeature[]) {
      const target = getDocTarget(feature)
      const file = join(BUNDLED_DOCS, target.file)
      expect({ feature, exists: existsSync(file) }).toEqual({ feature, exists: true })
      if (target.anchor) {
        const slugs = headingSlugs(readFileSync(file, 'utf-8'))
        expect({ feature, anchor: target.anchor, found: slugs.has(target.anchor) })
          .toEqual({ feature, anchor: target.anchor, found: true })
      }
    }
    expect(existsSync(join(BUNDLED_DOCS, `${DOCS_INDEX_PAGE}.md`))).toBe(true)
  })

  it('the install guide and Get help pages (DSK-09) are bundled and open in-app by their URL', () => {
    for (const page of [INSTALLING_PAGE, GET_HELP_PAGE]) {
      expect(getDocPageUrl(page)).toBe(`${DEFAULT_NEXGILE_SITE_URL}/docs/${page}`)
      expect({ page, exists: existsSync(join(BUNDLED_DOCS, `${page}.md`)) }).toEqual({ page, exists: true })
      expect(parseDocUrl(getDocPageUrl(page))).toEqual({ file: `${page}.md` })
    }
  })

  it('has a Learn more entry for each Cloud screen (OPS-09), on that screen\'s own Cloud page', () => {
    const cloud: DocFeature[] = ['cloud-getting-started', 'cloud-workspaces', 'cloud-repositories', 'cloud-ai-connections', 'cloud-admin', 'cloud-notifications', 'cloud-billing', 'cloud-sso', 'cloud-api', 'cloud-help']
    for (const feature of cloud) {
      expect({ feature, file: getDocTarget(feature).file }).toEqual({ feature, file: `${feature}.md` })
      expect(getDocUrl(feature).startsWith(`${getNexgileDocsUrl()}/${feature}`)).toBe(true)
      expect({ feature, sentences: DOCS[feature].summary.split(/(?<=\.) /).length <= 2 }).toEqual({ feature, sentences: true })
    }
    expect(getDocTarget('cloud-notifications')).toEqual({ file: 'cloud-notifications.md', anchor: 'choosing-what-reaches-you' })
  })

  it('has a Learn more entry for each Specs page (OPS-09), opening that page', () => {
    const specs: DocFeature[] = ['specs-getting-started', 'specs-places', 'specs-editing', 'specs-approvals', 'specs-work-items', 'specs-agents', 'specs-knowledge', 'specs-sharing', 'specs-mcp']
    expect((Object.keys(DOCS) as DocFeature[]).filter(feature => feature.startsWith('specs-')).toSorted()).toEqual(specs.toSorted())
    for (const feature of specs) {
      expect({ feature, target: getDocTarget(feature) }).toEqual({ feature, target: { file: `${feature}.md` } })
      expect(getDocUrl(feature)).toBe(`${getNexgileDocsUrl()}/${feature}`)
      expect(parseDocUrl(getDocUrl(feature))).toEqual({ file: `${feature}.md` })
      expect({ feature, sentences: DOCS[feature].summary.split(/(?<=\.) /).length <= 2 }).toEqual({ feature, sentences: true })
      const page = readFileSync(join(BUNDLED_DOCS, `${feature}.md`), 'utf-8')
      expect({ feature, title: page.startsWith('# ') }).toEqual({ feature, title: true })
    }
  })

  it('every relative link between bundled docs points at an existing page and heading', () => {
    for (const file of readdirSync(BUNDLED_DOCS).filter(f => f.endsWith('.md'))) {
      const markdown = readFileSync(join(BUNDLED_DOCS, file), 'utf-8')
      for (const match of markdown.matchAll(/\]\(\.\/([a-z0-9-]+\.md)(?:#([^)]+))?\)/gi)) {
        const [, linked, anchor] = match
        const linkedPath = join(BUNDLED_DOCS, linked!)
        expect({ from: file, linked, exists: existsSync(linkedPath) }).toEqual({ from: file, linked, exists: true })
        if (anchor) {
          const found = headingSlugs(readFileSync(linkedPath, 'utf-8')).has(anchor)
          expect({ from: file, linked, anchor, found }).toEqual({ from: file, linked, anchor, found: true })
        }
      }
    }
  })
})

describe('parseDocUrl', () => {
  const base = 'https://code.nexgile.com/docs'

  it('maps doc URLs back to the bundled page and anchor', () => {
    for (const feature of Object.keys(DOCS) as DocFeature[]) {
      expect(parseDocUrl(getDocUrl(feature), base)).toEqual(getDocTarget(feature))
    }
    expect(parseDocUrl(`${base}`, base)).toEqual({ file: 'index.md' })
    expect(parseDocUrl(`${base}/`, base)).toEqual({ file: 'index.md' })
    expect(parseDocUrl(`${base}/sources/`, base)).toEqual({ file: 'sources.md' })
    expect(parseDocUrl(`${base}/sources.md#mcp-sources`, base)).toEqual({ file: 'sources.md', anchor: 'mcp-sources' })
  })

  it('ignores other URLs and anything that could leave the docs folder', () => {
    expect(parseDocUrl('https://thecraftagents.com/docs/sources', base)).toBeNull()
    expect(parseDocUrl('https://code.nexgile.com/docsx/sources', base)).toBeNull()
    expect(parseDocUrl('https://code.nexgile.com/releases/latest', base)).toBeNull()
    expect(parseDocUrl(`${base}/a/b`, base)).toBeNull()
    expect(parseDocUrl(`${base}/..%2Fconfig.json`, base)).toBeNull()
    expect(parseDocUrl(`${base}/%2e%2e`, base)).toBeNull()
    expect(parseDocUrl('not a url', base)).toBeNull()
  })

  it('follows NEXGILE_DOCS_URL when the docs are hosted elsewhere', () => {
    const previous = process.env.NEXGILE_DOCS_URL
    process.env.NEXGILE_DOCS_URL = 'http://127.0.0.1:8787/docs/'
    try {
      expect(getDocUrl('skills')).toBe('http://127.0.0.1:8787/docs/skills')
      expect(parseDocUrl('http://127.0.0.1:8787/docs/skills')).toEqual({ file: 'skills.md' })
    } finally {
      if (previous === undefined) delete process.env.NEXGILE_DOCS_URL
      else process.env.NEXGILE_DOCS_URL = previous
    }
  })
})

describe('no upstream docs links', () => {
  it('bundled docs, the system prompt and UI strings do not point at the upstream docs', () => {
    const files = [
      ...readdirSync(BUNDLED_DOCS).filter(f => f.endsWith('.md')).map(f => join(BUNDLED_DOCS, f)),
      join(REPO_ROOT, 'packages', 'shared', 'src', 'prompts', 'system.ts'),
      join(REPO_ROOT, 'apps', 'electron', 'src', 'main', 'menu.ts'),
      join(REPO_ROOT, 'packages', 'app-ui', 'src', 'shared', 'menu-schema.ts'),
      join(REPO_ROOT, 'packages', 'app-ui', 'src', 'renderer', 'components', 'app-shell', 'TopBar.tsx'),
      join(REPO_ROOT, 'packages', 'app-ui', 'src', 'renderer', 'components', 'ui', 'EditPopover.tsx'),
    ]
    for (const file of files) {
      expect({ file, upstream: readFileSync(file, 'utf-8').includes('thecraftagents.com/docs') })
        .toEqual({ file, upstream: false })
    }
  })
})
