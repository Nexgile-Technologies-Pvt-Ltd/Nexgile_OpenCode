/** The line that says whose the settings of a whole cloud workspace are. */
import { describe, expect, test } from 'bun:test'
import * as React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { cloudChannel } from '@nexgile/shared/protocol/cloud-availability'
import { OwnerOnlyNote, SettingsPageScope, WORKSPACE_SETTING_CHANNELS } from '../OwnerOnlySettings'
import type { WorkspaceAccess } from '../../../host/types'
import type { SettingsSubpage } from '../../../../shared/settings-registry'
import { installAppHost, resetAppHostForTests } from '../../../host'

function note(page: SettingsSubpage, workspaceAccess: WorkspaceAccess): string {
  installAppHost({
    capabilities: {},
    workspaceAccess,
    minRoleOf: (channel: string) => cloudChannel(channel)?.minRole,
  } as unknown as Parameters<typeof installAppHost>[0])
  try {
    return renderToStaticMarkup(<SettingsPageScope page={page}><OwnerOnlyNote /></SettingsPageScope>)
  } finally {
    resetAppHostForTests()
  }
}

describe('OwnerOnlyNote', () => {
  test('every page it names has a setting that only the owner may change', () => {
    for (const [page, channel] of Object.entries(WORKSPACE_SETTING_CHANNELS)) {
      expect({ page, role: cloudChannel(channel)?.minRole }).toEqual({ page, role: 'owner' })
    }
  })

  test('shows to an editor and a viewer, never to the owner', () => {
    expect(note('app', 'editor')).toContain('settings-owner-only')
    expect(note('ai', 'editor')).toContain('settings-owner-only')
    expect(note('hooks', 'viewer')).toContain('settings-owner-only')
    expect(note('app', 'owner')).toBe('')
  })

  test('says nothing on a page of the person’s own, and outside a settings page', () => {
    expect(note('shortcuts', 'viewer')).toBe('')
    expect(renderToStaticMarkup(<OwnerOnlyNote />)).toBe('')
  })
})
