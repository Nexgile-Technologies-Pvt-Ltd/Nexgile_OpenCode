/**
 * CWK-1: "Specs in Cowork" on the organisation's AI page (`CoworkSpecsPanel.tsx`). Owners and admins get a switch (the role
 * check is the route's own, `org.update`); editors and viewers read the value in words; a stored change says what follows.
 */
import { describe, expect, test } from 'bun:test'
import { createElement } from 'react'
import { ORG_ROLES, roleAllows } from '@nexgile/platform-client'
import { render, textOf } from '../../specs/__tests__/fixtures'
import { aiPageControls } from '../ai-settings-org-model'
import { CoworkSpecsView, type CoworkSpecsViewProps } from '../CoworkSpecsPanel'

const view = (over: Partial<CoworkSpecsViewProps> = {}) =>
  render(createElement(CoworkSpecsView, { enabled: true, canEdit: true, busy: false, saved: false, problem: null, onChange: () => {}, ...over }))

describe('specs in Cowork (CWK-1)', () => {
  test('who may switch it is who the route lets', () => {
    for (const role of ORG_ROLES) expect([role, aiPageControls({ role }).editPolicy]).toEqual([role, roleAllows(role, 'org.update')])
  })

  test('the switch says whose rights count, and waits while its request runs', () => {
    const on = view()
    expect(on).toContain('data-cowork-specs="on"')
    expect(on).toContain('checked=""')
    expect(textOf(on)).toContain('Cowork knows the specs of a repository')
    expect(textOf(on)).toContain('with the rights of the person who writes in the chat')
    expect(view({ enabled: false })).not.toContain('checked=""')
    expect(view({ busy: true })).toContain('disabled=""')
  })

  test('editors and viewers read the value in words and get no switch', () => {
    const on = view({ canEdit: false })
    expect(on).not.toContain('role="switch"')
    expect(textOf(on)).toContain('On: Cowork knows the specs of a repository. Only owners and admins can change this.')
    expect(textOf(view({ canEdit: false, enabled: false }))).toContain('Off: Cowork does not know the specs. Only owners and admins can change this.')
  })

  test('a stored change says what it does to chats that are open', () => {
    expect(textOf(view({ saved: true, enabled: false }))).toContain('Cowork no longer knows the specs. This counts for open chats too.')
    expect(textOf(view({ saved: true }))).toContain('Cowork knows the specs from its next answer on.')
  })
})
