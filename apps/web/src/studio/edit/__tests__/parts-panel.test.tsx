/** The list "All parts": which sign a thing has. What only waits for the approval of its owner is no mistake of whoever works on the project (#2211). */
import { describe, expect, test } from 'bun:test'
import { renderToStaticMarkup } from 'react-dom/server'
import { I18nextProvider } from 'react-i18next'
import { i18n, setupI18n } from '@nexgile/shared/i18n'
import type { Finding } from '@nexgile/agent-picture'
import { filePath } from '@nexgile/agent-spec/schema'
import { PartsPanel } from '../PartsPanel'
import type { Editing } from '../use-editing'

setupI18n()
const [ORDER, PRICE, HELP, CONNECTIONS] = [filePath('reads', 'order'), filePath('reads', 'price'), filePath('agents', 'help'), filePath('connections')]
const FILES = new Map(([
  [ORDER, 'title: Order\n'], [PRICE, 'title: Price\n'], [HELP, 'title: Help\n'], [CONNECTIONS, 'connections:\n  shop: { kind: http }\n  minutes: { kind: http }\n'],
] as const).map(([path, text]) => [path, new TextEncoder().encode(text)]))
const finding = (code: string, file: string, path: readonly string[] = [], severity: 'error' | 'warning' = 'error') => ({ code, file, path, severity, message: code }) as unknown as Finding
function signs(...findings: Finding[]): Record<string, string | null> {
  const editing = { files: FILES, findings, isLocked: false, groupsOn: new Set() } as unknown as Editing
  const html = renderToStaticMarkup(<I18nextProvider i18n={i18n}><PartsPanel editing={editing} onOpen={() => {}} onNew={() => {}} onClose={() => {}} /></I18nextProvider>)
  return Object.fromEntries([...html.matchAll(/data-open-part="([^"]+)"(.*?)<\/button>/g)].map(([, name, inner]) => [name, /aria-label="([^"]+)"/.exec(inner!)?.[1] ?? null]))
}

describe('the list of all parts', () => {
  test('without a finding nothing has a sign', () => {
    const all = signs()
    expect(Object.keys(all)).toEqual(expect.arrayContaining(['reads/order', 'reads/price', 'agents/help', 'connections/shop']))
    expect(Object.values(all).filter(Boolean)).toEqual([])
  })
  test('what waits for an approval says so, what is wrong is to repair, and a warning has no sign', () => {
    const all = signs(finding('READ_NOT_APPROVED', ORDER), finding('WRITE_NOT_APPROVED', PRICE), finding('AGENT_WITHOUT_MODEL', HELP), finding('ANY', CONNECTIONS, ['connections', 'shop'], 'warning'))
    expect(all).toMatchObject({ 'reads/order': 'Waits for the approval of its owner', 'reads/price': 'Waits for the approval of its owner', 'agents/help': 'To repair', 'connections/shop': null })
  })
  test('one that is wrong and waits is to repair: that comes first', () => {
    for (const both of [[finding('READ_NOT_APPROVED', ORDER), finding('ANY', ORDER)], [finding('ANY', ORDER), finding('READ_NOT_APPROVED', ORDER)]]) expect(signs(...both)).toMatchObject({ 'reads/order': 'To repair', 'reads/price': null })
  })
  test('a finding of one connection marks this one and no other', () => {
    expect(signs(finding('ANY', CONNECTIONS, ['connections', 'minutes']))).toMatchObject({ 'connections/minutes': 'To repair', 'connections/shop': null })
  })
})
