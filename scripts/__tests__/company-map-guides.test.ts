/**
 * The guides of the company map lead somebody who has nothing else (PRV-5): every link opens a page and, where it names a heading, that heading; every picture is there and says in words what it
 * shows; every command that they give is one of ours. What a button or a page is called is looked at by `docs-names.test.ts`, the words by `company-map-words.test.ts`.
 */
import { expect, test } from 'bun:test'
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { dirname, join, relative, resolve } from 'node:path'

const ROOT = resolve(import.meta.dir, '..', '..')
const read = (path: string): string => readFileSync(path, 'utf8')
const GUIDES = [
  ...readdirSync(join(ROOT, 'docs', 'cloud')).filter((name) => /^company-map.*\.md$/.test(name) || name === 'questions-over-several-sources.md').map((name) => join(ROOT, 'docs', 'cloud', name)),
  join(ROOT, 'docs', 'security', 'company-map.md'), join(ROOT, 'docs', 'runbooks', 'company-map.md'), join(ROOT, 'docs', 'agents', 'from-company-map.md'),
  join(ROOT, 'packages', 'agent-resources', 'resources', 'docs', 'cloud-company-map.md'),
]
/** What is written at the end of a task that is still open, by whoever does it. */
const SOON = ['docs/agents/sizing.md#the-company-map']

/** What is in a block of code is no link, and a `#` at its beginning no heading. */
const withoutCode = (text: string): string => text.replace(/^```[^\n]*\n[\s\S]*?^```/gm, '').replace(/`[^`\n]*`/g, (code) => code.replace(/[[\]()]/g, ''))
/** As GitHub names it. */
const ofLinks = (heading: string): string => heading.replace(/\[([^\]]*)\]\([^)]*\)/g, '$1').trim().toLowerCase().replace(/[^\p{L}\p{N}\s_-]/gu, '').replace(/\s/g, '-')
const anchorsIn = (path: string): Set<string> => {
  const text = read(path)
  return new Set([...withoutCode(text).matchAll(/^#{1,6} (.+)$/gm)].map(([, heading]) => ofLinks(heading!)).concat([...text.matchAll(/\b(?:id|name)="([^"]+)"/g)].map(([, id]) => id!)))
}

test('every link of a guide leads to a page that is there, and to a heading that it has', () => {
  const wrong: string[] = []
  let count = 0
  for (const guide of GUIDES) for (const [, to] of withoutCode(read(guide)).matchAll(/\]\(([^)\s]+)\)/g)) {
    if (/^(?:https?|mailto):/.test(to!)) continue
    count++
    const [path, heading] = to!.split('#') as [string, string?]
    const target = path ? resolve(dirname(guide), path) : guide
    const said = `${relative(ROOT, guide)}: ${to}`
    if (!existsSync(target)) wrong.push(`${said} is not there`)
    else if (heading && target.endsWith('.md') && !anchorsIn(target).has(heading) && !SOON.includes(`${relative(ROOT, target).replaceAll('\\', '/')}#${heading}`)) wrong.push(`${said}: the page has no such heading`)
  }
  expect(wrong).toEqual([])
  expect(count).toBeGreaterThan(300)
})

test('whoever begins, looks after the map, asks, connects a source or runs it sees the product in their guide, and hears what a picture shows', () => {
  for (const name of ['begin', 'entries', 'drafts', 'graph', 'ask', 'sources', 'run', 'quality', 'versions', 'same-things']) {
    const guide = join(ROOT, 'docs', 'cloud', `company-map-${name}.md`)
    const pictures = [...read(guide).matchAll(/!\[([^\]]*)\]\(([^)\s]+)\)/g)]
    expect([name, pictures.length > 0]).toEqual([name, true])
    for (const [, says, at] of pictures) {
      expect([name, at, says!.split(' ').length >= 6]).toEqual([name, at, true])
      const { size } = statSync(resolve(dirname(guide), at!))
      // a guide is opened on a phone too
      expect([name, at, size > 1_000 && size < 200_000]).toEqual([name, at, true])
    }
  }
})

test('every command that a guide gives is one of ours', () => {
  // those of the whole repository, and those of the web app, whose tests are started in its folder
  const scripts = Object.assign({}, ...['.', join('apps', 'web')].map((folder) => (JSON.parse(read(join(ROOT, folder, 'package.json'))) as { scripts: Record<string, string> }).scripts)) as Record<string, string>
  const given = GUIDES.flatMap((guide) => [...read(guide).matchAll(/\bbun run ([a-z][\w:-]*)/g)].map(([, name]) => `${relative(ROOT, guide)}: ${name}`))
  expect(given.length).toBeGreaterThan(5)
  expect(given.filter((one) => !Object.hasOwn(scripts, one.split(': ')[1]!))).toEqual([])
})
