/**
 * What an organisation's own role leaves out is not offered (CTL-3): each control is there with the right and gone without it, and it is there for
 * everybody whose role is one of the built-in ones, a viewer too, as before there were own roles.
 */
import { afterEach, describe, expect, mock, test } from 'bun:test'
import * as React from 'react'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { I18nextProvider } from 'react-i18next'
import { i18n, setupI18n } from '@nexgile/shared/i18n'
import { PERMISSION_MODE_ORDER } from '@nexgile/shared/agent/modes'
import { CLOUD_CHANNELS } from '@nexgile/shared/protocol/cloud-availability'
import { CLOUD_RIGHTS, type CloudRight } from '@nexgile/shared/protocol/cloud-rights'
import type { DecisionCard, FolderRemovalCard, InstructionsCard, PlanCard, SetupCard, SuggestedThreadsCard } from '@nexgile/shared/threads/cards'
import type { ThreadRecord } from '@nexgile/shared/threads/types'
import { TooltipProvider } from '@nexgile/ui'
import { ModalProvider } from '@/context/ModalContext'
import { hostRoleAllows, installAppHost, resetAppHostForTests } from '../index'
import { createTestHost } from '../test'
import { answerOf } from '../test/hook-answer'

// mock-module-hygiene: the real ThemeContext cannot load under bun test (it reads the bundled themes with import.meta.glob)
mock.module('@/context/ThemeContext', () => ({ ThemeProvider: () => null, useTheme: () => ({ isDark: false }) }))
const { DecisionCardView, FolderRemovalCardView, InstructionsCardView, PlanCardView, SetupCardView, SuggestedThreadsCardView } = await import('../../components/projects/threads/ProjectChatCards')
const { PrCardSwitches, ThreadPrButtons } = await import('../../components/projects/threads/ThreadPrControls')
const { ReviewDecision } = await import('../../components/projects/threads/ReviewDecision')
const { ThreadAsks, ThreadQuestion } = await import('../../components/projects/threads/ThreadAsks')
const { ThreadBudgetLine } = await import('../../components/projects/threads/ThreadWaits')
const { ThreadFolderRequest } = await import('../../components/projects/threads/ThreadFolders')
const { StructuredInput } = await import('../../components/app-shell/input/StructuredInput')
const { RestoreCheckpointAction } = await import('../../components/app-shell/chat-display/Checkpoints')
const { HookConfirmCard } = await import('../../components/app-shell/chat-display/HookConfirmCard')
const { SkillProposalCard } = await import('../../components/app-shell/chat-display/SkillProposalCard')
const { useResponseReactions } = await import('../../components/reactions/use-session-reactions')
const { BrowserSignInBar } = await import('../../components/browser/BrowserSignInBar')
const { cannotAddConnectionKey } = await import('../../components/apisetup/cloud-setup')
const { useAvailablePermissionModes } = await import('../../hooks/useAvailablePermissionModes')
const { buildMobileMenuPages } = await import('../../components/app-menu/mobile-menu-pages')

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
/** What somebody with this place and these rights sees. */
function seen(node: React.ReactNode, { access = 'editor', rights }: Who): string {
  resetAppHostForTests()
  installAppHost(createTestHost({ workspaceAccess: access, ...(rights ? { workspaceRights: rights } : {}) }))
  return renderToStaticMarkup(<I18nextProvider i18n={i18n}><TooltipProvider><ModalProvider>{node}</ModalProvider></TooltipProvider></I18nextProvider>)
}
const allBut = (...without: CloudRight[]): CloudRight[] => CLOUD_RIGHTS.filter((right) => !without.includes(right))

const at = '2026-12-31T04:00:00.000Z'
const none = new Map<string, ThreadRecord>()
const cardProps = { decisions: [], threads: none, onAction: async () => true }
const thread = (more: Record<string, unknown>): ThreadRecord => ({ id: 'thr_a', title: 'Tables', state: 'idle', ...more }) as unknown as ThreadRecord
const place = { workspaceId: 'ws', projectSlug: 'p' }
const openPr = { number: 7, state: 'open', url: 'https://github.com/acme/app/pull/7', title: 'Tables', checks: 'passing', review: 'approved' }

function Reactions() {
  const render = useResponseReactions('s1')!
  const { button, bar } = render('m1', [{ emoji: '👍', by: 'agent', at: 1 }] as never)
  return <>{button}{bar}</>
}

/** Every control: the rights without which it is gone, and what it is known by in the page. */
const CONTROLS: Array<{ name: string; needs: CloudRight[]; node: React.ReactNode; mark: string }> = [
  { name: 'Start of a suggested thread', needs: ['cowork.threads.start'], mark: 'Start all', node: <SuggestedThreadsCardView {...cardProps} card={{ kind: 'suggested_threads', id: 'c1', at, threads: [{ key: 'a', title: 'A', task: 'Do a' }] } as unknown as SuggestedThreadsCard} /> },
  { name: 'Start of a plan', needs: ['cowork.threads.start', 'cowork.approve'], mark: i18n.t('threads.cards.plan.start'), node: <PlanCardView {...cardProps} card={{ kind: 'plan', id: 'c2', at, threads: [{ key: 'a', title: 'A', task: 'Do a' }] } as unknown as PlanCard} /> },
  { name: 'The instructions of a project', needs: ['cowork.approve', 'cowork.settings'], mark: 'instructions-card-save', node: <InstructionsCardView {...cardProps} card={{ kind: 'instructions', id: 'c3', at, text: 'Be brief.' } as unknown as InstructionsCard} /> },
  { name: 'Taking a folder out', needs: ['cowork.approve'], mark: 'folder-removal-remove', node: <FolderRemovalCardView {...cardProps} card={{ kind: 'folder_removal', id: 'c4', at, folder: '/a', threadIds: [] } as unknown as FolderRemovalCard} /> },
  { name: 'Setup recommendations', needs: ['cowork.approve', 'cowork.settings'], mark: 'setup-card-update', node: <SetupCardView {...cardProps} card={{ kind: 'setup', id: 'c5', at, items: [{ key: 'i', kind: 'run_command', label: 'Run', command: 'npm start' }] } as unknown as SetupCard} /> },
  { name: 'Merge it', needs: ['cowork.merge'], mark: 'data-pr-action="merge_it"', node: <ThreadPrButtons thread={thread({ pr: openPr })} onAction={() => {}} /> },
  { name: 'Merge it under the changes, on a phone', needs: ['cowork.merge'], mark: 'data-pr-action="merge_it"', node: <ReviewDecision thread={thread({ pr: openPr })} onAction={async () => {}} onAskForChange={() => {}} /> },
  { name: 'Ask for a change, on a phone', needs: ['cowork.threads.start'], mark: 'review-ask-for-change', node: <ReviewDecision thread={thread({})} onAction={async () => {}} onAskForChange={() => {}} /> },
  { name: 'Merge when ready', needs: ['cowork.merge'], mark: 'pr-switch-merge-when-ready', node: <PrCardSwitches {...place} thread={thread({ pr: openPr })} /> },
  { name: 'The approval of a command', needs: ['cowork.approve'], mark: 'thread-ask-approve', node: <ThreadAsks {...place} thread={thread({ asks: [{ id: 'r1', at, kind: 'bash', tool: 'Bash', command: 'npm test' }] })} /> },
  { name: 'More budget for a thread', needs: ['cowork.approve'], mark: 'thread-budget-approve', node: <ThreadBudgetLine {...place} thread={thread({ budget: { usd: 5, base: 5, spentUsd: 5, ask: { at } } })} /> },
  { name: 'Another folder for a thread', needs: ['cowork.approve'], mark: 'thread-folder-allow-read', node: <ThreadFolderRequest {...place} thread={thread({ folderRequest: { id: 'f1', path: '/b', access: 'read', at } })} /> },
  { name: 'The answer to a thread', needs: ['cowork.threads.start'], mark: 'thread-question-send', node: <ThreadQuestion {...place} thread={thread({ lastReport: { report: { outcome: 'blocked', summary: 'Blocked.', question: { text: 'How?', suggestions: [] } } } })} /> },
  { name: 'A permission in a chat', needs: ['cowork.approve'], mark: 'permission-allow-button', node: <StructuredInput state={{ type: 'permission', data: { requestId: 'p1', sessionId: 's1', toolName: 'Bash', command: 'npm test', description: 'Run' } as never }} onResponse={() => true as never} /> },
  { name: 'The question of a hook', needs: ['cowork.approve'], mark: 'Deploy', node: <HookConfirmCard sessionId="s1" message={{ id: 'm1', role: 'info', hookConfirm: { status: 'pending', hookName: 'Ship', message: 'Ship it?', options: [{ value: 'yes', label: 'Deploy' }] } } as never} /> },
  { name: 'Files back to before a message', needs: ['cowork.files.change'], mark: i18n.t('chat.checkpoint.restoreAria'), node: <RestoreCheckpointAction sessionId="s1" messageId="m1" /> },
  { name: 'Keeping a skill for everybody', needs: ['cowork.settings'], mark: 'skill-proposal-save-', node: <SkillProposalCard sessionId="s1" message={{ id: 'm1', role: 'info', skillProposal: { kind: 'new', name: 'tables', description: 'Makes tables', status: 'pending', saveTo: ['project'] } } as never} /> },
  { name: 'Keeping a sign-in of the browser', needs: ['cowork.browser.sign_ins'], mark: i18n.t('browser.signIn.save'), node: <BrowserSignInBar signIn={{ environment: 'staging', session: 'main', offer: true } as never} onAction={async () => {}} /> },
]

describe('controls that follow the rights of an own role', () => {
  test.each(CONTROLS.map((control) => [control.name, control] as const))('%s', (_name, { needs, node, mark }) => {
    // whoever may work in the workspace sees it, and a viewer, whose call would be refused, does not
    for (const access of ['owner', 'editor'] as const) expect(seen(node, { access })).toContain(mark)
    for (const who of [{ access: 'viewer' }, { access: 'viewer', rights: CLOUD_RIGHTS }] as const) expect(seen(node, who)).not.toContain(mark)
    expect(seen(node, { rights: CLOUD_RIGHTS })).toContain(mark)
    // with only the rights it needs, and without each of them
    expect(seen(node, { rights: needs })).toContain(mark)
    for (const right of needs) expect(seen(node, { rights: allBut(right) })).not.toContain(mark)
    expect(seen(node, { rights: [] })).not.toContain(mark)
  })

  test('a comment and a reaction need the right to comment, or to start work', () => {
    expect(seen(<Reactions />, {})).toContain('react-button')
    expect(seen(<Reactions />, { access: 'viewer' })).not.toContain('react-button')
    for (const right of ['cowork.comment', 'cowork.threads.start'] as const) expect(seen(<Reactions />, { rights: [right] })).toContain('react-button')
    const html = seen(<Reactions />, { rights: allBut('cowork.comment', 'cowork.threads.start') })
    expect(html).not.toContain('react-button')
    // what others gave stays there, to read
    expect(html).toMatch(/<button[^>]*reaction-chip/)
    expect(html.match(/<button[^>]*reaction-chip[^>]*>/)?.[0]).toContain('disabled')
  })

  test('a question that somebody else has to answer stays there, and says so', () => {
    const waits = i18n.t('cloud.workspace.waitsForOthers')
    for (const name of ['The approval of a command', 'More budget for a thread', 'Another folder for a thread', 'A permission in a chat', 'The question of a hook', 'Taking a folder out']) {
      const { node } = CONTROLS.find((control) => control.name === name)!
      expect(seen(node, { rights: allBut('cowork.approve') })).toContain(waits)
      expect(seen(node, { access: 'viewer' })).toContain(waits)
      expect(seen(node, {})).not.toContain(waits)
    }
    // the options of a decision are read, not chosen
    const card = { kind: 'decision', id: 'c6', at, question: 'Which?', options: [{ label: 'Red' }, { label: 'Blue' }] } as unknown as DecisionCard
    const read = seen(<DecisionCardView {...cardProps} card={card} />, { rights: allBut('cowork.approve') })
    expect(read).toContain(waits)
    expect(read.match(/<button[^>]*data-option-index[^>]*>/g)?.map((button) => button.includes('disabled=""'))).toEqual([true, true])
    expect(seen(<DecisionCardView {...cardProps} card={card} />, {}).match(/<button[^>]*data-option-index[^>]*>/g)?.map((button) => button.includes('disabled=""'))).toEqual([false, false])
  })

  test('"Merge when ready" that is on may be turned off by whoever may not merge', () => {
    const on = <PrCardSwitches {...place} thread={thread({ pr: { ...openPr, mergeWhenReady: true } })} />
    expect(seen(on, { rights: ['cowork.threads.start'] })).toContain('pr-switch-merge-when-ready')
  })

  test('without the right to approve, the modes in which nobody asks are not offered', () => {
    const modes = (who: Who) => {
      resetAppHostForTests()
      installAppHost(createTestHost({ workspaceAccess: who.access ?? 'editor', ...(who.rights ? { workspaceRights: who.rights } : {}), answers: { 'settings:getManaged': () => ({}) } }))
      return answerOf(() => useAvailablePermissionModes())
    }
    expect([...modes({})].sort()).toEqual([...PERMISSION_MODE_ORDER].sort())
    expect(modes({ rights: CLOUD_RIGHTS })).toEqual(modes({}))
    expect(modes({ rights: allBut('cowork.approve') })).toEqual(modes({}).filter((mode) => mode !== 'accept-edits' && mode !== 'allow-all'))
  })

  test('whoever may not start work has no "New chat" in the menu, and no way to add a connection without the settings', () => {
    const rows = (mayStart: boolean) => buildMobileMenuPages({ hasNewWindow: false, mayStart, isDebugMode: false })[0]!.rows.map((row) => row.id)
    expect(rows(true)).toContain('newChat')
    expect(rows(false)).not.toContain('newChat')
    expect(rows(false).length).toBe(rows(true).length - 1)
    expect(cannotAddConnectionKey('cloud', 'owner', { allowWorkspaceConnections: true }, false)).toBe('cloud.ai.rightMissing')
    expect(cannotAddConnectionKey('cloud', 'editor', { allowWorkspaceConnections: true }, false)).toBe('cloud.ai.ownerManages')
    expect(cannotAddConnectionKey('desktop', 'owner', { allowWorkspaceConnections: true }, false)).toBeNull()
  })
})

describe('hostRoleAllows', () => {
  const minRoleOf = (channel: string) => CLOUD_CHANNELS[channel]?.minRole
  test('both the place and the right are needed', () => {
    const editor = { workspaceAccess: 'editor' as const, minRoleOf }
    for (const [channel, right] of [['terminal:open', 'cowork.terminal'], ['browser-pane:create', 'cowork.browser.use'], ['workbench:writeTextFile', 'cowork.files.change'], ['oauth:start', 'cowork.sources.use']] as const) {
      expect([channel, hostRoleAllows(editor, channel)]).toEqual([channel, true])
      expect([channel, hostRoleAllows({ ...editor, workspaceRights: [right] }, channel)]).toEqual([channel, true])
      expect([channel, hostRoleAllows({ ...editor, workspaceRights: allBut(right) }, channel)]).toEqual([channel, false])
      expect([channel, hostRoleAllows({ workspaceAccess: 'viewer', minRoleOf, workspaceRights: [right] }, channel)]).toEqual([channel, false])
    }
    // an owner's settings
    const owner = { workspaceAccess: 'owner' as const, minRoleOf }
    expect(hostRoleAllows({ ...owner, workspaceRights: allBut('cowork.settings') }, 'automations:createSchedule')).toBe(false)
    expect(hostRoleAllows({ ...owner, workspaceRights: ['cowork.settings'] }, 'automations:createSchedule')).toBe(true)
  })

  test('without the arguments the answer is whether any call of the channel is allowed, with them whether this one is', () => {
    const host = { workspaceAccess: 'editor' as const, minRoleOf, workspaceRights: ['cowork.threads.start'] }
    expect(hostRoleAllows(host, 'threads:prAction')).toBe(true)
    expect(hostRoleAllows(host, 'threads:prAction', ['ws', 'p', 't', 'merge_it'])).toBe(false)
    expect(hostRoleAllows(host, 'threads:prAction', ['ws', 'p', 't', 'fix_ci'])).toBe(true)
  })

  test('a workspace of this computer, and a channel that nobody needs anything for, is allowed whatever the rights say', () => {
    expect(hostRoleAllows(null, 'terminal:open')).toBe(true)
    expect(hostRoleAllows({ workspaceRights: [], minRoleOf: () => undefined }, 'window:close')).toBe(true)
  })
})
