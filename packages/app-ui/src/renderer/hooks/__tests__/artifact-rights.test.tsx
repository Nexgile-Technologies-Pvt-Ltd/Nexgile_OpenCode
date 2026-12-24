/** What a role in a shared workspace may do with creations: a viewer is offered nothing that would be refused. */
import { afterEach, describe, expect, test } from 'bun:test'
import { renderToStaticMarkup } from 'react-dom/server'
import { cloudChannel } from '@nexgile/shared/protocol/cloud-availability'
import { RPC_CHANNELS } from '@nexgile/shared/protocol'
import { installAppHost, resetAppHostForTests } from '../../host'
import type { WorkspaceAccess } from '../../host/types'
import { useArtifactRights, type ArtifactRights } from '../useArtifactRights'

function rightsOf(workspaceAccess?: WorkspaceAccess): ArtifactRights {
  resetAppHostForTests()
  if (workspaceAccess) {
    installAppHost({
      capabilities: {},
      workspaceAccess,
      minRoleOf: (channel: string) => cloudChannel(channel)?.minRole,
    } as unknown as Parameters<typeof installAppHost>[0])
  }
  let rights: ArtifactRights | undefined
  const Read = () => { rights = useArtifactRights(); return null }
  renderToStaticMarkup(<Read />)
  return rights!
}

describe('useArtifactRights', () => {
  afterEach(() => resetAppHostForTests())

  test('a viewer reads creations: none is made, changed, commented or exported', () => {
    const rights = rightsOf('viewer')
    expect(rights).toMatchObject({ mayChange: false, mayExport: false, mayMake: false })
    expect(rights.mayWrite('sheet')).toBe(false)
  })

  test('an editor, the owner and the person of the desktop app may', () => {
    for (const access of ['editor', 'owner', undefined] as const) {
      const rights = rightsOf(access)
      expect(rights).toMatchObject({ mayChange: true, mayExport: true, mayMake: true })
      expect(rights.mayWrite('sheet')).toBe(true)
    }
  })

  test('one answer stands for every change: the workspace asks the same role for each', () => {
    const { artifacts } = RPC_CHANNELS
    const changes = [artifacts.CREATE, artifacts.UPDATE, artifacts.RENAME, artifacts.PIN, artifacts.DUPLICATE, artifacts.DELETE, artifacts.RESTORE_VERSION,
      artifacts.ADD_COMMENT, artifacts.SEND_COMMENTS, artifacts.DELETE_COMMENT, artifacts.SET_WATCHED, artifacts.SAVE_DRAFT, artifacts.ASK_TO_CHANGE, artifacts.IMPORT_SHARED]
    expect(changes.filter(channel => cloudChannel(channel)?.minRole !== 'editor')).toEqual([])
  })
})
