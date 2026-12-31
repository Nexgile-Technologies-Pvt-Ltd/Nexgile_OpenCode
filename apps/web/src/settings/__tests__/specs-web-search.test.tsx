/**
 * AGT-8: "Web search for the agent" on the organisation's AI page (`SpecsWebSearchPanel.tsx`). Owners and admins get
 * a switch (the role check is the route's own, `org.update`), labelled and described, disabled while its request runs;
 * editors and viewers read the value in words; a stored change says what follows. The page is listed for every role.
 */
import { describe, expect, test } from 'bun:test'
import { createElement } from 'react'
import { ORG_ROLES, roleAllows } from '@nexgile/platform-client'
import { render, textOf } from '../../specs/__tests__/fixtures'
import { aiPageControls } from '../ai-settings-org-model'
import { orgSettingsRegistry } from '../pages/index'
import { pageAllowed } from '../registry'
import { SpecsWebSearchView, type SpecsWebSearchViewProps } from '../SpecsWebSearchPanel'

const view = (over: Partial<SpecsWebSearchViewProps> = {}) =>
  render(createElement(SpecsWebSearchView, { enabled: true, canEdit: true, busy: false, saved: false, problem: null, onChange: () => {}, ...over }))

describe('web search for the agent (AGT-8)', () => {
  test('owners and admins switch it (org.update, as the route checks); editors and viewers read it', () => {
    for (const role of ORG_ROLES) {
      expect([role, aiPageControls({ role }).editPolicy]).toEqual([role, roleAllows(role, 'org.update')])
      expect([role, aiPageControls({ role }).editPolicy]).toEqual([role, role === 'owner' || role === 'admin'])
      // the AI page, where the section is, is listed for every member
      expect([role, pageAllowed(orgSettingsRegistry.page('ai')!, { role })]).toEqual([role, true])
    }
  })

  test('the switch: checked when on, labelled, described by the help, and disabled while its request runs', () => {
    const on = view()
    expect(on).toContain('role="switch"')
    expect(on).toContain('checked=""')
    expect(on).toContain('data-specs-web-search="on"')
    expect(textOf(on)).toContain('The agent may search the web')
    expect(textOf(on)).toContain('It is told to search with general words only, never text from your documents.')
    const described = /aria-describedby="([^"]+)"/.exec(on)?.[1]
    expect(described).toBeTruthy()
    expect(on).toContain(`id="${described}"`)
    expect(on).not.toContain('disabled=""')
    const off = view({ enabled: false })
    expect(off).not.toContain('checked=""')
    expect(off).toContain('data-specs-web-search="off"')
    expect(view({ busy: true })).toContain('disabled=""')
  })

  test('editors and viewers read the value in words, with who may change it, and get no switch', () => {
    const on = view({ canEdit: false })
    expect(on).not.toContain('role="switch"')
    expect(textOf(on)).toContain('On: the agent may search the web. Only owners and admins can change this.')
    expect(textOf(view({ canEdit: false, enabled: false }))).toContain('Off: the agent cannot search the web. Only owners and admins can change this.')
  })

  test('a stored change says what the next answers do', () => {
    expect(textOf(view({ saved: true }))).toContain("Web search is on. The agent's next answers may search the web.")
    expect(textOf(view({ saved: true, enabled: false }))).toContain("Web search is off. The agent's next answers will say it cannot search the web.")
    expect(view({ saved: true })).toContain('role="status"')
    expect(textOf(view())).not.toContain('Web search is on.')
  })
})
