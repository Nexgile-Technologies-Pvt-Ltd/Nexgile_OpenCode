/** Who gets which words, and who the button, above the message box of a chat in a folder that is not trusted. */
import { afterEach, describe, expect, test } from 'bun:test'
import { I18nextProvider } from 'react-i18next'
import { renderToStaticMarkup } from 'react-dom/server'
import { i18n, setupI18n } from '@nexgile/shared/i18n'
import type { TrustThroughRepository } from '@nexgile/shared/protocol'
import { cloudChannel } from '@nexgile/shared/protocol/cloud-availability'
import { installAppHost, resetAppHostForTests } from '@/host'
import type { WorkspaceAccess } from '@/host/types'
import { FolderTrustNotice } from '../FolderTrustBanner'

setupI18n()
const REFUSAL = 'Only a connected repository can be trusted in the cloud.'

function notice(workspaceAccess: WorkspaceAccess, refusal: string | null, repository: TrustThroughRepository | null = null): string {
  resetAppHostForTests()
  installAppHost({
    capabilities: { kind: 'web', isMethodAvailable: () => true },
    workspaceAccess,
    minRoleOf: (channel: string) => cloudChannel(channel)?.minRole,
  } as unknown as Parameters<typeof installAppHost>[0])
  return renderToStaticMarkup(
    <I18nextProvider i18n={i18n}><FolderTrustNotice folder="/data/workspace/e2e" onTrust={() => {}} refusal={refusal} repository={repository} /></I18nextProvider>,
  )
}

describe('the notice about a folder that is not trusted', () => {
  afterEach(() => resetAppHostForTests())

  test('the owner gets the button, an editor who can do it', () => {
    expect(notice('owner', null)).toContain('Trust folder')
    const editor = notice('editor', null)
    expect(editor).not.toContain('<button')
    expect(editor).toContain('owner can trust it')
  })

  test('a folder nobody can trust says why, to everyone, and offers no button that is refused (#1112)', () => {
    for (const access of ['owner', 'editor', 'viewer'] as const) {
      const html = notice(access, REFUSAL)
      expect(html).toContain(REFUSAL)
      expect(html).not.toContain('<button')
      expect(html).not.toContain('owner can trust it')
    }
  })

  test('a folder in a connected repository names it, and the owner may trust that one', () => {
    const shop = { nameWithOwner: 'acme/shop', path: '/data/workspace/acme/shop' }
    expect(notice('owner', null, shop)).toContain('Trust its repository, acme/shop, to change that.')
    expect(notice('owner', null, shop)).toContain('Trust repository')
    expect(notice('viewer', null, shop)).toContain('Trust its repository, acme/shop')
    expect(notice('viewer', null, shop)).not.toContain('<button')
  })

  test('a workstream there is not told to wait until the folder is trusted', () => {
    const notice = (refusal: string | null) => renderToStaticMarkup(<FolderTrustNotice folder="/data/workspace/e2e" onTrust={() => {}} refusal={refusal} repository={null} message="none can start until you trust it." neverTrustedMessage="Threads can&#39;t start here." />)
    expect(notice(REFUSAL)).toContain(`Threads can&#x27;t start here. ${REFUSAL}`)
    expect(notice(REFUSAL)).not.toContain('until you trust it')
    expect(notice(null)).toContain('until you trust it')
  })
})
