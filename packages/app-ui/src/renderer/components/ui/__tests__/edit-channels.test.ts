/** Who is offered "ask the agent to change this": whoever may make the change by hand (WEB-16's table for sources). */
import { describe, expect, test } from 'bun:test'
import { cloudChannel } from '@nexgile/shared/protocol/cloud-availability'
import { EDIT_CHANNELS, type EditContextKey } from '../edit-channels'
import { hostRoleAllows } from '../../../host'
import type { WorkspaceAccess } from '../../../host/types'

const offered = (key: EditContextKey, workspaceAccess: WorkspaceAccess) =>
  hostRoleAllows({ workspaceAccess, minRoleOf: channel => cloudChannel(channel)?.minRole }, EDIT_CHANNELS[key])

describe('the edits an agent is asked for', () => {
  test('a viewer is offered none', () => {
    for (const key of Object.keys(EDIT_CHANNELS) as EditContextKey[]) expect({ key, offered: offered(key, 'viewer') }).toEqual({ key, offered: false })
  })

  test('an editor is not offered what is the owner’s to change: sources, tool permissions, scheduled tasks', () => {
    for (const key of ['source-config', 'source-guide', 'source-tool-permissions', 'source-permissions', 'add-source', 'workspace-permissions', 'add-automation', 'automation-config', 'preferences-notes'] as const) {
      expect({ key, offered: offered(key, 'editor') }).toEqual({ key, offered: false })
      expect({ key, offered: offered(key, 'owner') }).toEqual({ key, offered: true })
    }
    expect(offered('add-skill', 'editor')).toBe(true)
    expect(offered('add-label', 'editor')).toBe(true)
  })

  test('the desktop offers every one', () => {
    for (const channel of Object.values(EDIT_CHANNELS)) expect(hostRoleAllows(null, channel)).toBe(true)
  })
})
