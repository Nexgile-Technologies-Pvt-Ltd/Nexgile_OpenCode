/** CLI-4: the link that opens VS Code over SSH. Who is offered it, and the page of the settings, are in `apps/web/e2e/ssh-into-a-workspace.e2e.ts`. */
import { describe, expect, test } from 'bun:test'
import { sshName, vsCodeLink } from '../computer-editor'

describe('the link that opens VS Code', () => {
  const shop = { id: '01936f3c-7a2b-7c4d-8e5f-60718293a4b2', name: 'Shop Démo (neu)' }
  test('names the workspace as the program does, so that no other one of this name is meant', () => {
    expect(sshName(shop)).toBe('shop-demo-neu-93a4b2.nexgile')
    expect(sshName({ id: shop.id, name: '…' })).toBe('workspace-93a4b2.nexgile')
  })
  test('a folder, a file at its line, and nothing yet', () => {
    const name = 'shop-93a4b2.nexgile'
    expect(vsCodeLink(name, { folder: '/workspace/shop' })).toBe('vscode://vscode-remote/ssh-remote+shop-93a4b2.nexgile/workspace/shop')
    // VS Code takes a path for a file only when a line stands behind it
    expect(vsCodeLink(name, { folder: '/workspace/shop', file: '/workspace/shop/src/total.ts' })).toBe('vscode://vscode-remote/ssh-remote+shop-93a4b2.nexgile/workspace/shop/src/total.ts:1:1')
    expect(vsCodeLink(name, { file: '/workspace/shop/src/total.ts', line: 42, column: 7 })).toEndWith('/src/total.ts:42:7')
    expect(vsCodeLink(name, {})).toBe('vscode://vscode-remote/ssh-remote+shop-93a4b2.nexgile/')
  })
  test('signs in a path stay in the path', () => {
    const link = new URL(vsCodeLink('a-93a4b2.nexgile', { file: '/workspace/shop/a b#1?x=ü%.ts', line: 3 }))
    expect([link.search, link.hash, decodeURIComponent(link.pathname)]).toEqual(['', '', '/ssh-remote+a-93a4b2.nexgile/workspace/shop/a b#1?x=ü%.ts:3:1'])
  })
})
