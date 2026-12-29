/**
 * SPC-16: names and descriptions are plain text. A project named with an HTML `img` tag whose `onerror` runs script,
 * and a description with `<script>`, show those characters as text (React escapes them; the e2e test checks that no
 * dialog opens). No Specs file writes HTML itself.
 */
import { describe, expect, test } from 'bun:test'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import type { MySetupHandover } from '@nexgile/platform-client'
import { HandedOrg } from '../../shell/OrgRoute'
import { ProjectFrame } from '../components/ProjectFrame'
import { SpecList } from '../pages/SpecsSection'
import { SpecsHomeView } from '../pages/SpecsHomePage'
import { listItem, project, ready, render, spec, textOf } from './fixtures'

const IMG = '<img src=x onerror=alert(1)>'
const SCRIPT = '<script>alert(1)</script>'
const now = Date.parse('2026-12-01T12:00:00.000Z')
const HANDOVER = { orgId: '01890000-0000-7000-8000-000000000001', slug: 'acme-dev', orgName: 'Acme Dev', step: 'ai' } as unknown as MySetupHandover

function expectEscaped(html: string) {
  expect(html).not.toContain('<img')
  expect(html).not.toContain('<script')
  expect(html).toContain('&lt;img src=x onerror=alert(1)&gt;')
}

describe('names and descriptions are text', () => {
  test('the Specs home', () => {
    const html = render(<SpecsHomeView orgSlug="acme-dev" orgName={SCRIPT} mayCreate snapshot={ready([listItem({ name: IMG, description: SCRIPT })])} now={now} onRetry={() => {}} />)
    expectEscaped(html)
    expect(textOf(html)).toContain(IMG)
    expect(textOf(html)).toContain(SCRIPT)
  })

  test("a project's frame and its spec list", () => {
    const frame = render(<HandedOrg handover={HANDOVER}><ProjectFrame orgSlug="acme-dev" project={project({ name: IMG, description: SCRIPT })} current={null}><p /></ProjectFrame></HandedOrg>)
    expectEscaped(frame)
    const list = render(<SpecList orgSlug="acme-dev" projectKey="NEX" snapshot={ready([spec({ title: IMG })])} now={now} onRetry={() => {}} />)
    expectEscaped(list)
  })

  test('a name of the full 120 characters shows whole in the project heading and the Specs home (found by the live run)', () => {
    const name = `Bilingual Shopping App Launch — बाज़ार Cart ${'x'.repeat(120 - 'Bilingual Shopping App Launch — बाज़ार Cart '.length)}`
    expect(name).toHaveLength(120)
    const frame = render(<HandedOrg handover={HANDOVER}><ProjectFrame orgSlug="acme-dev" project={project({ name })} current={null}><p /></ProjectFrame></HandedOrg>)
    expect(textOf(frame)).toContain(name)
    expect(textOf(frame)).not.toContain('…')
    const home = render(<SpecsHomeView orgSlug="acme-dev" orgName="Acme Dev" mayCreate snapshot={ready([listItem({ name })])} now={now} onRetry={() => {}} />)
    expect(textOf(home)).toContain(name)
  })

  /** Reading it is no danger: a cut puts what the editor drew on the clipboard. */
  const WRITES_HTML = /dangerouslySetInnerHTML|insertAdjacentHTML|\b(?:inner|outer)HTML\b(?:['"`]?\]?\s*(?:\+|\?\?|\|\||&&)?=(?!=)|['"`]?\s*:)/
  test('no Specs source writes HTML (dangerouslySetInnerHTML, innerHTML, insertAdjacentHTML)', () => {
    for (const bad of ['a.innerHTML = b', 'a.outerHTML+=b', "a['innerHTML'] = b", 'a.innerHTML ??= b', 'Object.assign(a, { innerHTML: b })', "a.insertAdjacentHTML('x', b)"]) expect(bad).toMatch(WRITES_HTML)
    for (const good of ["data.setData('text/html', a.innerHTML)", "a.innerHTML === ''"]) expect(good).not.toMatch(WRITES_HTML)
    const root = join(import.meta.dir, '..')
    const files: string[] = []
    const walk = (dir: string) => {
      for (const name of readdirSync(dir)) {
        const path = join(dir, name)
        if (statSync(path).isDirectory()) {
          if (name !== '__tests__') walk(path)
        } else if (/\.tsx?$/.test(name)) files.push(path)
      }
    }
    walk(root)
    expect(files.length).toBeGreaterThan(20)
    for (const file of files) expect({ file, html: WRITES_HTML.test(readFileSync(file, 'utf8')) }).toEqual({ file, html: false })
  })
})
