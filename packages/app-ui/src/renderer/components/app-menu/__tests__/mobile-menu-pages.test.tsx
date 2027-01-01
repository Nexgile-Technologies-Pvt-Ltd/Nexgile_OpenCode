/** EVR-2: a phone has no sidebar, so the menu of its top bar leads where the sidebar does. */
import { describe, expect, test } from 'bun:test'
import { customizePlaces, morePlaces } from '../sidebar-places'
import { buildMobileMenuPages } from '../mobile-menu-pages'
import type { MenuPlace } from '../types'

const went: string[] = []
const go = (where: string) => () => { went.push(where) }
const t = (key: string) => key
const more = morePlaces(t, { hasUnseenReleaseNotes: false, onPinned: go('pinned'), onArchived: go('archived'), onBoard: go('board'), onSendFeedback: go('feedback') })
const places: MenuPlace[] = [
  { id: 'projects', title: 'Workstreams', icon: null, open: go('projects') },
  { id: 'customize', title: 'Customize', icon: null, places: customizePlaces(t, { onSources: go('sources'), onSkills: go('skills'), onSpecs: go('specs'), onAutomations: go('automations'), onHooks: go('hooks') }) },
  { id: 'more', title: 'More', icon: null, places: [...more.views, ...more.app] },
]
const pages = buildMobileMenuPages({ hasNewWindow: false, isDebugMode: false, places })
const rowsOf = (id: string) => pages.find(page => page.id === id)!.rows

describe("the phone's menu", () => {
  test('has the places of the sidebar between New chat and Settings', () => {
    expect(rowsOf('root').map(row => row.id)).toEqual(['newChat', 'place-projects', 'place-customize', 'place-more', 'settings', 'help'])
    const { action, title } = rowsOf('root')[1]!
    expect(title).toBe('Workstreams')
    if (action.kind === 'place') action.open()
    expect(went.splice(0)).toEqual(['projects'])
  })

  test('opens Customize and More as pages of their own, and every row there goes somewhere', () => {
    expect(rowsOf('root')[2]!.action).toEqual({ kind: 'navigate', to: 'place:customize' })
    expect(pages.find(page => page.id === 'place:more')!.title).toBe('More')
    for (const id of ['place:customize', 'place:more']) for (const { action } of rowsOf(id)) if (action.kind === 'place') action.open()
    // Workflows, What's new, Output and the keyboard shortcuts were not given, so they have no row
    expect(went.splice(0)).toEqual(['sources', 'skills', 'specs', 'automations', 'hooks', 'pinned', 'archived', 'board', 'feedback'])
  })

  test('is as before where no places are given', () => {
    expect(buildMobileMenuPages({ hasNewWindow: true, isDebugMode: true }).map(page => page.id)).toEqual(['root', 'settings', 'help', 'debug'])
  })
})
