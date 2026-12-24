/** Who gets which words, and who the button, above the message box of a chat in a folder that is not trusted. */
import { afterEach, beforeAll, describe, expect, test } from 'bun:test'
import { initReactI18next } from 'react-i18next'
import { renderToStaticMarkup } from 'react-dom/server'
import { setupI18n } from '@nexgile/shared/i18n'
import { cloudChannel } from '@nexgile/shared/protocol/cloud-availability'
import { installAppHost, resetAppHostForTests } from '@/host'
import type { WorkspaceAccess } from '@/host/types'
import { FolderTrustNotice } from '../FolderTrustBanner'

const REFUSAL = 'Only a connected repository can be trusted in the cloud.'

function notice(workspaceAccess: WorkspaceAccess, refusal: string | null): string {
  resetAppHostForTests()
  installAppHost({
    capabilities: { kind: 'web', isMethodAvailable: () => true },
    workspaceAccess,
    minRoleOf: (channel: string) => cloudChannel(channel)?.minRole,
  } as unknown as Parameters<typeof installAppHost>[0])
  return renderToStaticMarkup(<FolderTrustNotice folder="/data/workspace/e2e" onTrust={() => {}} refusal={refusal} />)
}

describe('the notice about a folder that is not trusted', () => {
  beforeAll(() => { setupI18n([initReactI18next]) })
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
})
