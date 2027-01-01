/**
 * RUN-14 step 7: the Browser panel's other channels on the cloud's host, with no Chromium.
 *
 * - The manager is an `IBrowserPanelHost` and an `IBrowserLiveViewHost` (C34's cloud side).
 * - `sign-in` and `record` (RUN-18): a page of no environment is told so, Stop with no recording answers
 *   null, a missing browser is refused, a viewer may not record; `dock` and `undock` do nothing (C23, C31).
 * - Issues and steps (C30): a copy of RUN-06's buffers; Clear empties them with one state push after
 *   `LIST_STATE_DELAY_MS`; a step's file opens as a workspace-relative path, copied into the session
 *   folder when the runner keeps it elsewhere (a trace with its whole folder); any other file is refused;
 *   a session's recordings and traces go with the session.
 * - The empty state's launch opens an http(s) address in a new browser of the member; any other
 *   route is not handled, with the reason (C24).
 * - Close in the session bar removes the browser and tells the agent's next call (C7, C22).
 * - A person's answer to a page card counts as input: `interacted` at most once a second (C22).
 */

import { describe, expect, test } from 'bun:test'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Browser } from 'playwright-core'
import type { BrowserInstanceInfo } from '@nexgile/shared/protocol'
import type { BrowserPanelCaller, IBrowserLiveViewHost, IBrowserPanelHost } from '@nexgile/server-core/handlers'
import { recordDiagnostic } from '../instances'
import { HeadlessBrowserPaneManager, LIST_STATE_DELAY_MS } from '../manager'
import type { PageDialogLike } from '../page-cards'
import { NOT_ON_ENVIRONMENT } from '../sign-ins'
import { loopbackOnlyNetwork } from '../network'
import { NO_SITE_RULES } from '../site-policy'

const A: BrowserPanelCaller = { clientId: 'client-a', sub: 'member-a', name: 'Member A', role: 'editor' }

function setup(options: { workspaceRoot?: string | null; sessionPath?: string | null } = {}) {
  const clock = { now: 5_000_000 }
  const configDir = mkdtempSync(join(tmpdir(), 'browser-host-panel-'))
  const lines: string[] = []
  const manager = new HeadlessBrowserPaneManager({
    configDir,
    network: loopbackOnlyNetwork(),
    sitePolicy: NO_SITE_RULES,
    sweep: false,
    now: () => clock.now,
    log: { info: (line: string) => { lines.push(line) }, warn: (line: string) => { lines.push(line) }, error: (line: string) => { lines.push(line) } },
    uploadRules: () => ({ allowedDirs: options.workspaceRoot ? [options.workspaceRoot] : [], configDir, workspaceRoot: options.workspaceRoot ?? null }),
    launch: async (): Promise<Browser> => { throw new Error('Chromium was started') },
  })
  if (options.sessionPath !== undefined) manager.setSessionPathResolver(() => options.sessionPath ?? null)
  const pushes: BrowserInstanceInfo[] = []
  const removed: string[] = []
  const lost: string[] = []
  const interacted: string[] = []
  manager.onStateChange(info => { pushes.push(info) })
  manager.onRemoved((id, end) => { removed.push(id); if (end === 'lost') lost.push(id) })
  manager.onInteracted(id => { interacted.push(id) })
  return { manager, clock, configDir, lines, pushes, removed, lost, interacted }
}

function confirmDialog(): PageDialogLike & { answers: boolean[] } {
  const answers: boolean[] = []
  return {
    answers,
    type: () => 'confirm',
    message: () => 'Sure?',
    defaultValue: () => '',
    accept: async () => { answers.push(true) },
    dismiss: async () => { answers.push(false) },
  }
}

describe('the Browser panel\'s host in the cloud (RUN-14 step 7)', () => {
  test('the manager is the panel\'s host and the live view\'s (C34)', () => {
    const { manager } = setup()
    const panel: IBrowserPanelHost = manager
    const live: IBrowserLiveViewHost = manager
    expect(typeof panel.checkPanelCall).toBe('function')
    expect(typeof live.watch).toBe('function')
  })

  test('sign-in on a page of no environment says so (RUN-18); Stop with no recording answers null; dock and undock do nothing (C23, C31)', async () => {
    const { manager } = setup()
    const id = manager.createForSession('chat-1')
    expect(await manager.signInAction(id, 'save')).toEqual({ ok: false, error: NOT_ON_ENVIRONMENT })
    await expect(manager.signInAction('browser-gone', 'save')).rejects.toThrow('Browser instance not found: browser-gone')
    // Recordings are the panel's in the cloud too (RUN-18): Stop with none running keeps nothing
    expect(await manager.panelRecording(id, 'stop')).toBeNull()
    await expect(manager.panelRecording('browser-gone', 'start')).rejects.toThrow('Browser instance not found: browser-gone')
    expect(() => manager.dock(id, {}, { x: 0, y: 0, width: 10, height: 10 })).not.toThrow()
    expect(() => manager.undock(id)).not.toThrow()
    // Reload and Stop of a browser with no page: nothing starts
    manager.reload('browser-gone')
    manager.stop('browser-gone')
    expect(manager.isChromiumRunning()).toBe(false)
  })

  test('issues: a copy of the list; Clear empties it with one state push after the delay; nothing to clear pushes nothing (C30, C22)', async () => {
    const { manager, pushes } = setup()
    const id = manager.createForSession('chat-1')
    const instance = manager.inspect(id)!
    const before = pushes.length
    recordDiagnostic(instance, { kind: 'console', level: 'error', text: 'boom', at: 1 })
    recordDiagnostic(instance, { kind: 'console', level: 'error', text: 'again', at: 2 })
    const issues = manager.getDiagnostics(id)
    expect(issues.map(issue => issue.text)).toEqual(['boom', 'again'])
    issues[0]!.text = 'changed'
    expect(manager.getDiagnostics(id)[0]!.text).toBe('boom')
    // Two issues at once: one push, after the delay
    expect(pushes.length).toBe(before)
    await Bun.sleep(LIST_STATE_DELAY_MS + 80)
    expect(pushes.length).toBe(before + 1)
    manager.clearDiagnostics(id)
    expect(manager.getDiagnostics(id)).toEqual([])
    await Bun.sleep(LIST_STATE_DELAY_MS + 80)
    expect(pushes.length).toBe(before + 2)
    manager.clearDiagnostics(id)
    manager.clearDiagnostics('browser-gone')
    await Bun.sleep(LIST_STATE_DELAY_MS + 80)
    expect(pushes.length).toBe(before + 2)
    expect(manager.getDiagnostics('browser-gone')).toEqual([])
    expect(manager.getSteps('browser-gone')).toEqual([])
  })

  test('a trace\'s viewer opens with its folder copied beside it; a deleted chat takes its step files with it (RUN-18, C23)', async () => {
    const workspace = mkdtempSync(join(tmpdir(), 'browser-host-panel-ws-'))
    const sessionPath = join(workspace, 'sessions', 'chat-1')
    mkdirSync(sessionPath, { recursive: true })
    const { manager, configDir } = setup({ workspaceRoot: workspace, sessionPath })
    try {
      const id = manager.createForSession('chat-1')
      const traceDir = join(configDir, 'browser', 'artifacts', 'chat-1', 'traces', 'trace-2026-11-30T12-00-00-000Z')
      mkdirSync(join(traceDir, 'screenshots'), { recursive: true })
      writeFileSync(join(traceDir, 'index.html'), '<img src="screenshots/0001.jpg">')
      writeFileSync(join(traceDir, 'screenshots', '0001.jpg'), 'jpg')
      writeFileSync(join(traceDir, 'trace.har'), '{}')
      const recording = join(configDir, 'browser', 'artifacts', 'chat-1', 'recordings', 'demo.gif')
      mkdirSync(join(recording, '..'), { recursive: true })
      writeFileSync(recording, 'GIF89a')
      const steps = manager.inspect(id)!.steps
      steps.note('Trace saved', { artifact: { kind: 'trace', path: join(traceDir, 'index.html') } })
      steps.note('Recording saved', { artifact: { kind: 'recording', path: recording } })
      expect(await manager.openStepArtifact(id, join(traceDir, 'index.html'))).toEqual({ path: 'sessions/chat-1/browser-steps/trace-2026-11-30T12-00-00-000Z/index.html' })
      expect(readFileSync(join(sessionPath, 'browser-steps', 'trace-2026-11-30T12-00-00-000Z', 'screenshots', '0001.jpg'), 'utf8')).toBe('jpg')
      expect(readFileSync(join(sessionPath, 'browser-steps', 'trace-2026-11-30T12-00-00-000Z', 'trace.har'), 'utf8')).toBe('{}')
      expect(await manager.openStepArtifact(id, recording)).toEqual({ path: 'sessions/chat-1/browser-steps/demo.gif' })
      // Another chat's step files stay; this chat's go with it
      const other = join(configDir, 'browser', 'artifacts', 'chat-2', 'screenshots', 'x.png')
      mkdirSync(join(other, '..'), { recursive: true })
      writeFileSync(other, 'png')
      manager.destroyForSession('chat-1')
      await Bun.sleep(10)
      expect(existsSync(join(configDir, 'browser', 'artifacts', 'chat-1'))).toBe(false)
      expect(existsSync(other)).toBe(true)
    } finally {
      rmSync(workspace, { recursive: true, force: true })
    }
  })

  test('recording from the panel is checked like the panel\'s other calls: a viewer may not, an editor may (RUN-18)', () => {
    const { manager } = setup()
    const id = manager.createForSession('chat-1')
    const record = 'browser-pane:record'
    expect(() => manager.checkPanelCall(id, record, { clientId: 'c-v', sub: 'viewer-1', name: 'Vi', role: 'viewer' })).toThrow()
    expect(() => manager.checkPanelCall(id, record, A)).not.toThrow()
  })

  test('a workflow is recorded only in a browser that is open, and not by a viewer, before any page opens (RUN-18)', async () => {
    const { manager } = setup()
    const id = manager.createForSession('chat-1')
    await expect(manager.workflowContents('browser-gone', A)).rejects.toThrow('That browser tab is closed')
    const viewer = { clientId: 'c-v', sub: 'viewer-1', name: 'Vi', role: 'viewer' as const }
    await expect(manager.workflowContents(id, viewer)).rejects.toMatchObject({ code: 'FORBIDDEN_ROLE' })
    expect(() => manager.checkPanelCall(id, 'browser-workflow:start', viewer)).toThrow()
    expect(() => manager.checkPanelCall(id, 'browser-workflow:start', A)).not.toThrow()
    expect(manager.inspect(id)!.live).toBeNull()
  })

  test('a step\'s file opens as a workspace path; one the runner keeps elsewhere is copied into the session folder; any other is refused (C30)', async () => {
    const workspace = mkdtempSync(join(tmpdir(), 'browser-host-panel-ws-'))
    const sessionPath = join(workspace, 'sessions', 'chat-1')
    mkdirSync(sessionPath, { recursive: true })
    const { manager, configDir } = setup({ workspaceRoot: workspace, sessionPath })
    try {
      const id = manager.createForSession('chat-1')
      const steps = manager.inspect(id)!.steps
      const inWorkspace = join(workspace, 'out', 'page.pdf')
      mkdirSync(join(workspace, 'out'))
      writeFileSync(inWorkspace, '%PDF')
      const kept = join(configDir, 'browser', 'artifacts', 'shot.png')
      mkdirSync(join(configDir, 'browser', 'artifacts'), { recursive: true })
      writeFileSync(kept, 'png')
      steps.note('Saved the page as a PDF', { artifact: { kind: 'pdf', path: inWorkspace } })
      steps.note('Screenshot', { artifact: { kind: 'screenshot', path: kept } })
      expect(manager.getSteps(id).map(step => step.label)).toEqual(['Saved the page as a PDF', 'Screenshot'])
      expect(await manager.openStepArtifact(id, inWorkspace)).toEqual({ path: 'out/page.pdf' })
      expect(await manager.openStepArtifact(id, kept)).toEqual({ path: 'sessions/chat-1/browser-steps/shot.png' })
      expect(readFileSync(join(sessionPath, 'browser-steps', 'shot.png'), 'utf8')).toBe('png')
      // Opened again: the copy is reused
      expect(await manager.openStepArtifact(id, kept)).toEqual({ path: 'sessions/chat-1/browser-steps/shot.png' })
      for (const path of [join(workspace, 'secret.txt'), '/etc/passwd', 42 as unknown as string]) {
        await expect(manager.openStepArtifact(id, path)).rejects.toThrow('This file is not one of the browser’s steps.')
      }
      await expect(manager.openStepArtifact('browser-gone', inWorkspace)).rejects.toThrow('This file is not one of the browser’s steps.')
      rmSync(inWorkspace)
      await expect(manager.openStepArtifact(id, inWorkspace)).rejects.toThrow('This step’s file is no longer kept.')
    } finally {
      rmSync(workspace, { recursive: true, force: true })
    }
  })

  test('a GIF a person recorded in their own tab, which has no chat, opens from the workspace\'s folder', async () => {
    const workspace = mkdtempSync(join(tmpdir(), 'browser-host-panel-ws-'))
    const { manager, configDir } = setup({ workspaceRoot: workspace, sessionPath: null })
    try {
      const id = manager.createInstance(undefined, {}, A)
      const kept = join(configDir, 'browser', 'artifacts', 'form.gif')
      mkdirSync(join(configDir, 'browser', 'artifacts'), { recursive: true })
      writeFileSync(kept, 'gif')
      manager.inspect(id)!.steps.note('Recorded a GIF', { artifact: { kind: 'recording', path: kept } })
      expect(await manager.openStepArtifact(id, kept)).toEqual({ path: 'browser-steps/form.gif' })
      expect(readFileSync(join(workspace, 'browser-steps', 'form.gif'), 'utf8')).toBe('gif')
    } finally {
      rmSync(workspace, { recursive: true, force: true })
    }
  })

  test('a step\'s file is refused when the session folder is outside the workspace, or there is no workspace folder', async () => {
    const workspace = mkdtempSync(join(tmpdir(), 'browser-host-panel-ws-'))
    const elsewhere = mkdtempSync(join(tmpdir(), 'browser-host-panel-elsewhere-'))
    try {
      const outside = setup({ workspaceRoot: workspace, sessionPath: elsewhere })
      const id = outside.manager.createForSession('chat-1')
      const kept = join(outside.configDir, 'shot.png')
      writeFileSync(kept, 'png')
      outside.manager.inspect(id)!.steps.note('Screenshot', { artifact: { kind: 'screenshot', path: kept } })
      await expect(outside.manager.openStepArtifact(id, kept)).rejects.toThrow('This step’s file is kept outside the workspace, so the panel cannot open it.')
      // A link in the workspace that leads out is not the workspace's
      const link = join(workspace, 'link.png')
      symlinkSync(kept, link)
      outside.manager.inspect(id)!.steps.note('Link', { artifact: { kind: 'screenshot', path: link } })
      await expect(outside.manager.openStepArtifact(id, link)).rejects.toThrow('kept outside the workspace')

      const none = setup({ workspaceRoot: null })
      const other = none.manager.createForSession('chat-1')
      none.manager.inspect(other)!.steps.note('Screenshot', { artifact: { kind: 'screenshot', path: kept } })
      await expect(none.manager.openStepArtifact(other, kept)).rejects.toThrow('This browser belongs to no workspace folder, so its files cannot be opened from the panel.')
    } finally {
      rmSync(workspace, { recursive: true, force: true })
      rmSync(elsewhere, { recursive: true, force: true })
    }
  })

  test('launch: an http(s) address opens a new browser of the member; another route is not handled; none is missing (C24)', async () => {
    const { manager, lines } = setup()
    expect(await manager.handleEmptyStateLaunchFromRenderer(null, { route: 'https://shop.example/a?b=c' }, A)).toEqual({ ok: true, handled: true })
    const opened = manager.listInstances().filter(info => info.ownerType === 'manual')
    expect(opened.length).toBe(1)
    expect(manager.inspect(opened[0]!.id)!.openedBy).toEqual({ sub: 'member-a', name: 'Member A' })
    // The page opens after the answer; without Chromium here it says so in the log, by host only
    await Bun.sleep(20)
    expect(lines.some(line => line.startsWith(`[browser-host] launch did not open id=${opened[0]!.id} host=https://shop.example`))).toBe(true)
    expect(lines.some(line => line.includes('b=c'))).toBe(false)
    for (const route of ['settings', 'file:///etc/passwd', 'javascript:alert(1)', 'nexgilecode://x']) {
      expect(await manager.handleEmptyStateLaunchFromRenderer(null, { route }, A)).toEqual({ ok: true, handled: false, reason: 'not_a_web_address' })
    }
    for (const payload of [{ route: '' }, { route: '   ' }, {} as { route: string }, null as unknown as { route: string }]) {
      expect(await manager.handleEmptyStateLaunchFromRenderer(null, payload, A)).toEqual({ ok: false, handled: false, reason: 'missing_route' })
    }
    expect(manager.listInstances().filter(info => info.ownerType === 'manual').length).toBe(1)
    // A viewer opens none
    await expect(manager.handleEmptyStateLaunchFromRenderer(null, { route: 'https://shop.example' }, { ...A, role: 'viewer' })).rejects.toThrow('A viewer can watch the browsers here but not open one.')
  })

  test('Close in the session bar: the browser is removed, and the agent\'s next call is told it starts over (C7, C22)', async () => {
    const { manager, removed, lost, pushes } = setup()
    const id = manager.createForSession('chat-1')
    expect(pushes.at(-1)!.id).toBe(id)
    manager.closeBrowserSession(id)
    expect(removed).toEqual([id])
    expect(manager.listInstances()).toEqual([])
    expect(await manager.takeBrowserSessionEndAsync('chat-1')).toEqual({ reason: 'closed' })
    // A manual browser closes without an end for any chat
    const manual = manager.createInstance(undefined, {}, A)
    manager.closeBrowserSession(manual)
    expect(removed).toEqual([id, manual])
    manager.closeBrowserSession('browser-gone')
    expect(removed.length).toBe(2)
    expect(lost, 'somebody closed them: none is told as lost').toEqual([])
  })

  test('a page card is in the state push; a person\'s answer counts as input, told at most once a second (C22)', async () => {
    const { manager, clock, pushes, interacted } = setup()
    const id = manager.createForSession('chat-1')
    const cards = manager['cards']
    const first = confirmDialog()
    cards.onDialog(manager.inspect(id)!, first)
    const card = pushes.at(-1)!.pageCard!
    expect(card).toMatchObject({ type: 'dialog', kind: 'confirm', message: 'Sure?' })
    expect(await manager.answerPageCard(id, { type: 'dialog', id: card.id, accept: true }, A)).toEqual({ ok: true, result: 'Member A accepted the confirm dialog (OK).' })
    expect(first.answers).toEqual([true])
    expect(pushes.at(-1)!.pageCard).toBeUndefined()
    expect(interacted).toEqual([id])
    // Within the second: not told again; an answer that goes nowhere is no input
    cards.onDialog(manager.inspect(id)!, confirmDialog())
    const second = pushes.at(-1)!.pageCard!
    clock.now += 500
    await manager.answerPageCard(id, { type: 'dialog', id: second.id, accept: false }, A)
    expect(interacted).toEqual([id])
    clock.now += 600
    expect(await manager.answerPageCard(id, { type: 'dialog', id: second.id, accept: false }, A)).toEqual({ ok: false })
    expect(interacted).toEqual([id])
    cards.onDialog(manager.inspect(id)!, confirmDialog())
    await manager.answerPageCard(id, { type: 'dialog', id: pushes.at(-1)!.pageCard!.id, accept: true }, A)
    expect(interacted).toEqual([id, id])
    // The page going away takes its card
    cards.onDialog(manager.inspect(id)!, confirmDialog())
    manager.destroyInstance(id)
    expect(await manager.answerPageCard(id, { type: 'dialog', id: 'x', accept: true }, A)).toEqual({ ok: false })
  })
})
