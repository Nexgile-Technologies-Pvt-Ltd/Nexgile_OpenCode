import { expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { parse } from 'yaml'
import { STUDIO_FORMAT_PARTS as FORMAT_PARTS } from '@nexgile/platform-client'
import { FORMAT_PARTS_ABOUT, formatHelp } from '../format-help.ts'

const root = join(import.meta.dir, '../../../../../..')

test('every part of the guide is there, short enough to be read, without links and marks', () => {
  for (const part of FORMAT_PARTS) {
    const text = formatHelp(part)
    expect([part, text.length > 1_000 && text.length < 15_000, /\]\([^)]*\.md|\]\(#|<!--/.test(text)]).toEqual([part, true, false])
    expect(FORMAT_PARTS_ABOUT).toContain(`${part}: `)
  }
})

test('the examples in it are whole, with their references', () => {
  const example = /```yaml\n([\s\S]*?)\n```/.exec(formatHelp('workflows'))![1]!
  expect(parse(example)).toMatchObject({ id: 'refund', case: { key: '${input.invoiceId}' } })
  expect(formatHelp('calls')).toContain('principal == Workflow::"refund"')
  expect(formatHelp('steps')).toContain('| Field | Needed |')
})

// a model writes no notes
test('no section of the format is left out, but those that are not for a model', () => {
  const all = FORMAT_PARTS.map(formatHelp).join('\n')
  const page = readFileSync(join(root, 'docs/agents/package-format.md'), 'utf8')
  const headings = page.replaceAll(/^```[\s\S]*?^```/gm, '').match(/^###? .+$/gm)!
  expect(headings.filter((heading) => !all.includes(`${heading}\n`))).toEqual(['## Your first package', '## Notes', '## From a package to a release', '## Editors', '## For the developers of this repository: changing the format'])
})

test('the image of the service has the pages', () => {
  const dockerfile = readFileSync(join(root, 'infra/Dockerfile.api'), 'utf8')
  const ignored = readFileSync(join(root, '.dockerignore'), 'utf8').split('\n')
  const copied = /^COPY ((?:docs\/agents\/\S+\.md )+)docs\/agents\/$/m.exec(dockerfile)![1]!.trim().split(' ')
  expect(copied).toEqual(['docs/agents/package-format.md', 'docs/agents/expressions.md', 'docs/agents/questions.md'])
  for (const page of copied) expect(ignored.indexOf(`!/${page}`)).toBeGreaterThan(ignored.indexOf('/docs/'))
})
