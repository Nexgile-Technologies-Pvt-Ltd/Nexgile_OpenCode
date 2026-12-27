/** What the question about a repository nobody trusted yet names, and who may answer it (docs/cloud/home.md). */
import { describe, expect, test } from 'bun:test'
import { I18nextProvider } from 'react-i18next'
import { renderToStaticMarkup } from 'react-dom/server'
import { i18n, setupI18n } from '@nexgile/shared/i18n'
import type { HookTrustItem, TrustSummary } from '@nexgile/shared/protocol'
import { hooksShown, RepositoryTrustView, whatItBrings, type RepositoryTrustViewProps } from '../RepositoryTrustCard'

setupI18n()
const NOTHING: TrustSummary['wouldLoad'] = { hooks: [], agents: [], steering: [], skills: [], contextFiles: [], other: [] }

function view(wouldLoad: Partial<TrustSummary['wouldLoad']>, over: Partial<RepositoryTrustViewProps> = {}, summary: Partial<TrustSummary> = {}): string {
  const shown: TrustSummary = {
    path: '/data/workspace/northwind/storefront', nameWithOwner: 'northwind/storefront', headSha: 'a'.repeat(40), trusted: null,
    wouldLoad: { ...NOTHING, ...wouldLoad }, changedSinceTrust: [], outsideLinks: [], truncated: false, ...summary,
  }
  return renderToStaticMarkup(
    <I18nextProvider i18n={i18n}>
      <RepositoryTrustView summary={shown} mayTrust busy={false} isChanged={false} hasFailed={false} onAllow={() => {}} onLater={() => {}} {...over} />
    </I18nextProvider>,
  )
}
const hook = (...commands: string[]) => ({ file: '.nexgile/hooks.json', events: ['SessionStart'], commands })

describe('RepositoryTrustView', () => {
  test('commands come first, each once and as text', () => {
    const html = view({ hooks: [hook('npm run prepare', 'npm run prepare', 'echo <b>hi</b>')], contextFiles: ['AGENTS.md'] })
    expect(html).toContain('May northwind/storefront run commands by itself?')
    expect(html.split('npm run prepare')).toHaveLength(2)
    expect(html).toContain('echo &lt;b&gt;hi&lt;/b&gt;')
    expect(html).toContain('Allow')
    expect(html).toContain('Not now')
    // AGENTS.md is one press away
    expect(html).not.toContain('AGENTS.md')
    expect(html).toContain('Show everything')
  })
  test('without a command it asks about the instructions, and without either whether the person knows it', () => {
    expect(view({ contextFiles: ['AGENTS.md'] })).toContain('May the agent follow the instructions in northwind/storefront?')
    const plain = view({})
    expect(plain).toContain('Do you know northwind/storefront?')
    expect(plain).not.toContain('Show everything')
  })
  test('only the owner allows, and nobody a repository that leads outside', () => {
    const editor = view({ contextFiles: ['AGENTS.md'] }, { mayTrust: false })
    expect(editor).not.toContain('>Allow<')
    expect(editor).toContain('owner can trust it')
    const blocked = view({ contextFiles: ['AGENTS.md'] }, {}, { outsideLinks: ['.nexgile/skills/x'] })
    expect(blocked).not.toContain('>Allow<')
    expect(blocked).toContain('.nexgile/skills/x')
  })
  test('one that moved on meanwhile is looked at again', () => {
    expect(view({}, { isChanged: true })).toContain('The repository changed while you looked.')
  })
})

test('hooksShown: only a waiting hook whose exact command was read', () => {
  const item = (id: string, over: Partial<HookTrustItem>): HookTrustItem => ({ id, name: id, state: 'pending', filePath: 'x', enabled: true, actionType: 'shell', executable: 'sh', args: ['-c', 'npm run prepare'], ...over })
  const hooks = [
    item('through a shell', {}), item('itself', { executable: 'npm', args: ['run', 'prepare'] }), item('another command', { args: ['-c', 'npm run prepare && curl x'] }),
    item('a prompt', { actionType: 'prompt', executable: undefined, args: undefined }), item('refused before', { state: 'never' as never }),
  ]
  expect(hooksShown(hooks, ['npm run prepare'])).toEqual(['through a shell', 'itself'])
  expect(hooksShown(hooks, ['sh -c npm run prepare'])).toEqual(['through a shell'])
  expect(hooksShown(hooks, [])).toEqual([])
})

test('whatItBrings: every kind, each file once', () => {
  const brings = whatItBrings({ hooks: [hook('a')], agents: ['x.md'], steering: ['s.md'], skills: ['k/SKILL.md'], contextFiles: ['AGENTS.md', 'x.md'], other: ['.nexgilemodes'] })
  expect(brings).toEqual({ commands: ['a'], files: ['.nexgile/hooks.json', 'AGENTS.md', 'x.md', 'k/SKILL.md', 's.md', '.nexgilemodes'] })
})
