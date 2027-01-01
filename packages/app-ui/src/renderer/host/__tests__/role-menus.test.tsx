/**
 * Whoever only looks at a workspace is offered nothing there that its server would refuse: the menus of its chats, workstreams, specs and
 * skills, and the buttons on the pages of specs, steering, workflows and hooks. What reads stays. Somebody with a role of the organisation
 * is offered what its rights open (CTL-3).
 */
import { afterEach, describe, expect, mock, test } from 'bun:test'
import * as React from 'react'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import * as DropdownMenuPrimitive from '@radix-ui/react-dropdown-menu'
import { I18nextProvider } from 'react-i18next'
import { i18n, setupI18n } from '@nexgile/shared/i18n'
import { CLOUD_RIGHTS, type CloudRight } from '@nexgile/shared/protocol/cloud-rights'
import type { LoadedProject } from '@nexgile/shared/projects/types'
import { TooltipProvider } from '@nexgile/ui'
import type { SessionMeta } from '@/atoms/sessions'
import { AppShellProvider, type AppShellContextType } from '@/context/AppShellContext'
import { ModalProvider } from '@/context/ModalContext'
import { installAppHost, resetAppHostForTests } from '../index'
import { createTestHost } from '../test'

// mock-module-hygiene: the real ThemeContext cannot load under bun test (it reads the bundled themes with import.meta.glob)
mock.module('@/context/ThemeContext', () => ({ ThemeProvider: () => null, useTheme: () => ({ isDark: false }) }))
const { SessionMenu } = await import('../../components/app-shell/SessionMenu')
const { HistorySessionMenu } = await import('../../components/app-shell/HistorySessionMenu')
const { SkillMenu } = await import('../../components/app-shell/SkillMenu')
const { SpecMenu } = await import('../../components/specs/SpecMenu')
const { SpecTasksPanel } = await import('../../components/specs/SpecTasksPanel')
const { SpecWorkflowBar } = await import('../../components/specs/SpecWorkflowBar')
const { SpecPropertyTestsPanel } = await import('../../components/specs/SpecPropertyTestsPanel')
const { NewSteeringFileButton, GenerateSteeringDocsButton } = await import('../../components/app-shell/SteeringListPanel')
const { ProjectLinksSection } = await import('../../components/projects/ProjectLinks')
const { ChatHeaderStatusButton } = await import('../../components/app-shell/chat-header/ChatHeaderStatusButton')
const { NewHookButton } = await import('../../components/hooks-panel/NewHookButton')
const { FieldsForRole } = await import('../../components/ui/fields-for-role')

const reactInternals = (React as unknown as { __SECRET_INTERNALS_DO_NOT_USE_OR_YOU_WILL_BE_FIRED?: { ReactDebugCurrentFrame?: unknown } })
  .__SECRET_INTERNALS_DO_NOT_USE_OR_YOU_WILL_BE_FIRED
const requireHere = createRequire(import.meta.url)
const { renderToStaticMarkup } = requireHere(
  reactInternals?.ReactDebugCurrentFrame
    ? 'react-dom/server'
    : join(dirname(requireHere.resolve('react-dom/server')), 'cjs/react-dom-server-legacy.node.production.min.js'),
) as typeof import('react-dom/server')

setupI18n()
afterEach(() => resetAppHostForTests())

type Who = { access?: 'owner' | 'editor' | 'viewer'; rights?: readonly CloudRight[] }
function seen(node: React.ReactNode, { access = 'editor', rights }: Who): string {
  resetAppHostForTests()
  installAppHost(createTestHost({ workspaceAccess: access, ...(rights ? { workspaceRights: rights } : {}) }))
  return renderToStaticMarkup(<I18nextProvider i18n={i18n}><TooltipProvider><ModalProvider><AppShellProvider value={{ workspaces: [], skills: [], sources: [] } as unknown as AppShellContextType}>{node}</AppShellProvider></ModalProvider></TooltipProvider></I18nextProvider>)
}
const inMenu = (items: React.ReactNode) => (
  <DropdownMenuPrimitive.Root open modal={false}><DropdownMenuPrimitive.Content forceMount>{items}</DropdownMenuPrimitive.Content></DropdownMenuPrimitive.Root>
)
const allBut = (...without: CloudRight[]): CloudRight[] => CLOUD_RIGHTS.filter((right) => !without.includes(right))
/** A text as it stands in the page's source. */
const text = (key: string, values?: Record<string, unknown>) => renderToStaticMarkup(<>{i18n.t(key, values ?? {})}</>)

const nothing = () => {}
const chat = { id: 's1', name: 'Tables', workspaceId: 'ws', lastMessageAt: 1, messageCount: 2, lastFinalMessageId: 'm2', lastReadMessageId: 'm2', labels: [] } as unknown as SessionMeta
const chatActions = {
  item: chat, sessionStatuses: [], onRename: nothing, onFlag: nothing, onUnflag: nothing, onArchive: nothing, onUnarchive: nothing, onMarkRead: nothing,
  onMarkUnread: nothing, onSessionStatusChange: nothing, onOpenInNewWindow: nothing, onDelete: nothing, projects: [{ id: 'p', slug: 'p', name: 'Payments' }], onSetProjectId: nothing,
}
const tasks = '# Tasks\n\n- [ ] 1. Add the table\n- [ ] 2. Fill the table\n'
const workflow = { flow: 'requirements-first', approvals: { requirements: '2027-01-01T00:00:00.000Z' } } as never
const project = { config: { id: 'p', slug: 'p', name: 'Payments', contextUrls: [{ id: 'u', url: 'https://example.com', title: 'Notes' }] } } as unknown as LoadedProject

/** Each place: what reads and stays for everybody, and what changes something, with the rights that open it. */
const PLACES: Array<{ name: string; node: React.ReactNode; stays: string[]; changes: string[]; needs: CloudRight[] }> = [
  {
    name: 'the menu of a chat', node: inMenu(<SessionMenu {...chatActions} />), needs: ['cowork.threads.start'],
    stays: ['sessionMenu.openInNewPanel', 'sessionMenu.copyPath', 'sessionMenu.exportMarkdown'],
    changes: ['common.rename', 'sessionMenu.regenerateTitle', 'sessionMenu.status', 'sessionMenu.projects', 'sessionMenu.memory', 'sessionMenu.flag', 'sessionMenu.archive', 'common.delete'],
  },
  {
    name: 'the menu of a chat in the side bar', node: inMenu(<HistorySessionMenu {...chatActions} />), needs: ['cowork.threads.start'],
    stays: ['historyMenu.openIn', 'sessionMenu.exportMarkdown'],
    changes: ['common.rename', 'historyMenu.pin', 'sessionMenu.status', 'sessionMenu.projects', 'sessionMenu.memory', 'sessionMenu.archive', 'common.delete'],
  },
  {
    name: 'the menu of a skill', node: inMenu(<SkillMenu skillSlug="a" skillName="A" onOpenInNewWindow={nothing} onShowInFinder={nothing} onDelete={nothing} />), needs: ['cowork.settings'],
    stays: ['sidebarMenu.openInNewWindow'], changes: ['sidebarMenu.deleteSkill'],
  },
  { name: 'the menu of a spec', node: inMenu(<SpecMenu onOpenInEditor={nothing} onShowInFolder={nothing} onDelete={nothing} />), needs: ['cowork.threads.start'], stays: [], changes: ['specs.delete'] },
  { name: 'the tasks of a spec', node: <SpecTasksPanel markdown={tasks} onRun={nothing} onStop={nothing} onSync={nothing} />, needs: ['cowork.threads.start'], stays: ['specs.tasks.title'], changes: ['specs.tasks.runAll', 'specs.tasks.runTask'] },
  { name: 'the check of a spec against the files', node: <SpecTasksPanel markdown={tasks} onRun={nothing} onStop={nothing} onSync={nothing} />, needs: ['cowork.files.change'], stays: [], changes: ['specs.sync.button'] },
  { name: 'the property tests of a spec', node: <SpecPropertyTestsPanel properties={undefined} onGenerate={nothing} />, needs: ['cowork.threads.start'], stays: ['specs.properties.title'], changes: ['specs.properties.generate'] },
  { name: 'the approval of a spec', node: <SpecWorkflowBar workflow={workflow} docExists={() => true} onApprove={nothing} onReopen={nothing} />, needs: ['cowork.approve'], stays: [], changes: ['specs.workflow.approveShort'] },
  { name: 'a new steering file', node: <NewSteeringFileButton workspaceId="ws" variant="button" />, needs: ['cowork.files.change'], stays: [], changes: ['steering.newFile'] },
  { name: 'steering files made by the agent', node: <GenerateSteeringDocsButton workspaceId="ws" variant="button" />, needs: ['cowork.threads.start'], stays: [], changes: ['steering.generate.title'] },
  { name: 'the links of a workstream', node: <ProjectLinksSection workspaceId="ws" project={project} />, needs: ['cowork.files.change'], stays: ['projectInfo.linksTitle'], changes: ['projectInfo.addLink'] },
]

describe('what a role may not change is not offered', () => {
  test.each(PLACES.map((place) => [place.name, place] as const))('%s', (_name, { node, stays, changes, needs }) => {
    const offered = (who: Who) => changes.filter((key) => seen(node, who).includes(text(key, { task: '1 Add the table', file: 'design.md' })))
    for (const access of ['owner', 'editor'] as const) expect(offered({ access })).toEqual(changes)
    for (const who of [{ access: 'viewer' }, { access: 'viewer', rights: CLOUD_RIGHTS }, { rights: [] }] as const) {
      expect(offered(who)).toEqual([])
      for (const key of stays) expect(seen(node, who)).toContain(text(key))
    }
    expect(offered({ rights: needs })).toEqual(changes)
  })

  test('"Mark as unread" needs a place where one works, and no right', () => {
    for (const [node, key] of [[inMenu(<SessionMenu {...chatActions} />), 'sessionMenu.markAsUnread'], [inMenu(<HistorySessionMenu {...chatActions} />), 'historyMenu.markAsUnread']] as const) {
      expect([seen(node, {}), seen(node, { rights: [] }), seen(node, { access: 'viewer' })].map((html) => html.includes(text(key)))).toEqual([true, true, false])
    }
  })

  test('a menu that lost its actions has no line above nothing and no two lines in a row', () => {
    const lines = (node: React.ReactNode, who: Who) => seen(node, who).replaceAll(/<div[^>]*role="separator"[^>]*>\s*<\/div>/g, '|').replaceAll(/<[^>]*>/g, ' ').replaceAll(/\s+/g, '')
    for (const node of [inMenu(<SessionMenu {...chatActions} />), inMenu(<HistorySessionMenu {...chatActions} />)]) {
      const html = lines(node, { access: 'viewer' })
      expect(html).not.toContain('||')
      expect(html.startsWith('|')).toBe(false)
      expect(html.endsWith('|')).toBe(false)
    }
  })

  test('the link that is there is opened by everybody and taken out by whoever may', () => {
    const remove = text('projectInfo.removeLink', { name: 'Notes' })
    const section = <ProjectLinksSection workspaceId="ws" project={project} />
    expect(seen(section, { access: 'viewer' })).toContain(text('projectInfo.openLink'))
    expect(seen(section, { access: 'viewer' })).not.toContain(remove)
    expect(seen(section, {})).toContain(remove)
    expect(seen(section, { rights: allBut('cowork.files.change', 'cowork.threads.start') })).not.toContain(remove)
  })

  test('an empty place asks only whoever may fill it to do so', () => {
    const noLinks = <ProjectLinksSection workspaceId="ws" project={{ config: { ...project.config, contextUrls: [] } } as unknown as LoadedProject} />
    expect(seen(noLinks, {})).toContain(text('projectInfo.noLinks'))
    for (const who of [{ access: 'viewer' }, { rights: [] }] as const) {
      expect(seen(noLinks, who)).not.toContain(text('projectInfo.noLinks'))
      expect(seen(noLinks, who)).toContain(text('projectInfo.noLinksViewer'))
    }
  })

  test('the status of a chat is read by everybody, and a button only for whoever may change it', () => {
    const status = <ChatHeaderStatusButton sessionId="s1" statusId="todo" statuses={[]} onSelect={nothing} />
    const isButton = (who: Who) => /<button/.test(seen(status, who))
    expect([isButton({ access: 'owner' }), isButton({}), isButton({ rights: ['cowork.threads.start'] })]).toEqual([true, true, true])
    for (const who of [{ access: 'viewer' }, { rights: [] }] as const) {
      expect(isButton(who)).toBe(false)
      expect(seen(status, who)).toContain(text('chat.statusButton', { status: 'todo' }))
    }
  })

  test('a new hook runs as the workspace, so only its owner and a role with both rights make one', () => {
    const offered = (who: Who) => seen(<NewHookButton workspaceId="ws" />, who).includes(text('hooks.newHook'))
    expect([{ access: 'owner' }, { access: 'owner', rights: ['cowork.settings', 'cowork.terminal'] }].map(who => offered(who as Who))).toEqual([true, true])
    expect([{}, { access: 'viewer' }, { access: 'owner', rights: ['cowork.settings'] }, { access: 'owner', rights: allBut('cowork.terminal') }, { rights: CLOUD_RIGHTS }].map(who => offered(who as Who))).toEqual([false, false, false, false, false])
  })

  test('the settings of a workstream are read by everybody, and off for whoever may not change them', () => {
    const fields = <FieldsForRole channel="projects:update"><input defaultValue="Payments" /></FieldsForRole>
    const off = (who: Who) => /<fieldset disabled/.test(seen(fields, who))
    expect([off({ access: 'owner' }), off({}), off({ access: 'viewer' }), off({ rights: [] }), off({ rights: ['cowork.settings'] })]).toEqual([false, false, true, true, false])
    expect(seen(fields, { access: 'viewer' })).toContain('Payments')
    // one that only the owner of the workspace may change
    const environment = <FieldsForRole channel="projects:saveEnvironment"><input /></FieldsForRole>
    expect([/<fieldset disabled/.test(seen(environment, { access: 'owner' })), /<fieldset disabled/.test(seen(environment, {}))]).toEqual([false, true])
  })
})
