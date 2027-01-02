/** Whose the settings of a whole cloud workspace are: the line that says it, and the controls that are off for everybody else. */
import { describe, expect, test } from 'bun:test'
import * as React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { cloudChannel } from '@nexgile/shared/protocol/cloud-availability'
import type { CloudRight } from '@nexgile/shared/protocol/cloud-rights'
import { OwnerOnlyNote, SettingsPageScope, WORKSPACE_SETTING_CHANNELS, WorkspaceSettingsPart } from '../OwnerOnlySettings'
import { SettingsInput, SettingsMenuSelect, SettingsRadioCard, SettingsSecretInput, SettingsSegmentedControl, SettingsSelect, SettingsTextarea, SettingsToggle } from '..'
import type { WorkspaceAccess } from '../../../host/types'
import type { SettingsSubpage } from '../../../../shared/settings-registry'
import { installAppHost, resetAppHostForTests } from '../../../host'
import { createTestHost } from '../../../host/test'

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

describe('the rows of a settings page', () => {
  const nothing = () => {}
  type Row = (changes?: string) => React.ReactNode
  /** Each kind of control that the settings pages are made of, and what its markup says when it is off. */
  const ROWS: Array<[string, Row, RegExp]> = [
    ['a switch', changes => <SettingsToggle label="A" checked onCheckedChange={nothing} changes={changes} />, /disabled=""/],
    ['a menu', changes => <SettingsMenuSelect value="a" onValueChange={nothing} options={[{ value: 'a', label: 'A' }]} changes={changes} />, /disabled=""/],
    ['a list', changes => <SettingsSelect value="a" onValueChange={nothing} options={[{ value: 'a', label: 'A' }]} changes={changes} />, /disabled=""/],
    ['a choice', changes => <SettingsRadioCard value="a" label="A" selected={false} onClick={nothing} changes={changes} />, /disabled=""/],
    ['a row of choices', changes => <SettingsSegmentedControl aria-label="Choice" value="a" onValueChange={nothing} options={[{ value: 'a', label: 'A' }, { value: 'b', label: 'B' }]} changes={changes} />, /disabled=""/],
    ['a line of text', changes => <SettingsInput label="A" value="a" onChange={nothing} changes={changes} />, /readonly=""/i],
    ['a key', changes => <SettingsSecretInput label="A" value="a" onChange={nothing} changes={changes} />, /readonly=""/i],
    ['a text', changes => <SettingsTextarea label="A" value="a" onChange={nothing} changes={changes} />, /readonly=""/i],
  ]
  type Who = { access: WorkspaceAccess; rights?: readonly CloudRight[] }
  const isOff = (node: React.ReactNode, off: RegExp, { access, rights }: Who) => {
    resetAppHostForTests()
    installAppHost(createTestHost({ workspaceAccess: access, ...(rights ? { workspaceRights: rights } : {}) }))
    try {
      return off.test(renderToStaticMarkup(node))
    } finally {
      resetAppHostForTests()
    }
  }
  const everybody: Who[] = [{ access: 'owner' }, { access: 'editor' }, { access: 'viewer' }]

  test.each(ROWS)('%s is off on a page of the whole workspace for whoever may not change it', (_name, row, off) => {
    for (const page of ['workspace', 'hooks', 'plugins', 'agents', 'memory'] as const) {
      const node = <SettingsPageScope page={page}>{row()}</SettingsPageScope>
      expect({ page, off: everybody.map(who => isOff(node, off, who)) }).toEqual({ page, off: [false, true, true] })
    }
  })

  test.each(ROWS)('%s stays the person’s own on a mixed page, and is off where it says what it changes', (_name, row, off) => {
    const owners = 'settings:setSpinnerVerbs'
    for (const page of ['appearance', 'ai', 'input', 'app', 'shortcuts'] as const) {
      const rows = (node: React.ReactNode) => everybody.map(who => isOff(<SettingsPageScope page={page}>{node}</SettingsPageScope>, off, who))
      expect({ page, own: rows(row()) }).toEqual({ page, own: [false, false, false] })
      expect({ page, named: rows(row(owners)) }).toEqual({ page, named: [false, true, true] })
      expect({ page, part: rows(<WorkspaceSettingsPart changes={owners}>{row()}</WorkspaceSettingsPart>) }).toEqual({ page, part: [false, true, true] })
      // A row that an editor may change stays on inside a part that only the owner may
      expect({ page, both: rows(<WorkspaceSettingsPart changes={owners}>{row('browser-settings:set')}</WorkspaceSettingsPart>) }).toEqual({ page, both: [false, false, true] })
    }
  })

  test('a role of the organisation also needs its right, and a right alone is not enough', () => {
    const [, row, off] = ROWS[0]!
    const node = <SettingsPageScope page="workspace">{row()}</SettingsPageScope>
    expect(isOff(node, off, { access: 'owner', rights: ['cowork.settings'] })).toBe(false)
    expect(isOff(node, off, { access: 'owner', rights: ['cowork.threads.start'] })).toBe(true)
    expect(isOff(node, off, { access: 'editor', rights: ['cowork.settings'] })).toBe(true)
    expect(isOff(node, off, { access: 'viewer', rights: ['cowork.settings'] })).toBe(true)
  })

  test('nothing is off in the desktop app', () => {
    for (const [, row, off] of ROWS) expect(off.test(renderToStaticMarkup(<SettingsPageScope page="workspace">{row()}</SettingsPageScope>))).toBe(false)
  })
})
