/**
 * Whiteboard artifacts, Beta (ART-50, #283), end to end in the artifact viewer:
 *
 * - "Map our release flow": the scripted agent writes a 6-node board with no positions; the app lays
 *   it out so no two nodes overlap, and the viewer draws 6 nodes and 6 connectors.
 * - Dragging a node moves its connectors with it; leaving the board writes a version by the person,
 *   and the moved position is still there after the app restarts.
 * - A sticky the person adds and types into is saved and shows in the agent's next read_artifact;
 *   the agent's edit by id adds a node and keeps the person's moved position.
 * - Keyboard: nodes have accessible names, Tab moves between them, Enter edits, Delete removes.
 * - PNG export holds the whole board (its pixel size is the board's bounds at 2x); SVG from the
 *   viewer's Export menu; light and dark screenshots.
 */

import { existsSync, mkdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { ElectronApplication, Page } from '@playwright/test'
import { overlappingNodes, parseWhiteboardContent, whiteboardBounds, type WhiteboardContent, type WhiteboardNode } from '@nexgile/shared/artifact-types/whiteboard'
import { expect, test } from './support/fixtures'
import { sendPrompt, setUpFakeModel } from './support/chat'
import { lastUserText, startFakeLlmServer, toolResultTexts, type FakeLlmServer } from './support/fake-llm-server'
import { isWritten } from './support/files'
import type { ElectronAPI } from '@nexgile/app-ui/shared/types'

type Api = ElectronAPI
const TOOL = (name: string) => `mcp__session__${name}`

const RELEASE_FLOW = {
  title: 'Release flow',
  nodes: [
    { id: 'plan', kind: 'shape', text: 'Plan the release' },
    { id: 'branch', kind: 'shape', text: 'Cut the branch' },
    { id: 'test', kind: 'shape', text: 'Run the tests: ReleaseDispatcherServiceTest.dispatch()' },
    { id: 'notes', kind: 'sticky', text: 'Write release notes', color: 'yellow' },
    { id: 'ship', kind: 'shape', text: 'Ship' },
    { id: 'announce', kind: 'text', text: 'Announce' },
  ],
  edges: [
    { id: 'e1', from: 'plan', to: 'branch' },
    { id: 'e2', from: 'branch', to: 'test' },
    { id: 'e3', from: 'branch', to: 'notes' },
    { id: 'e4', from: 'test', to: 'ship' },
    { id: 'e5', from: 'notes', to: 'ship' },
    { id: 'e6', from: 'ship', to: 'announce', label: 'after' },
  ],
}

async function setAppTheme(app: ElectronApplication, theme: 'light' | 'dark'): Promise<void> {
  await app.evaluate(({ nativeTheme }, value) => { nativeTheme.themeSource = value }, theme)
}

async function workspaceId(window: Page): Promise<string> {
  return window.evaluate(async () => (await (globalThis as unknown as { electronAPI: Api }).electronAPI.getWorkspaces())[0]!.id)
}

async function openArtifact(window: Page, id: string): Promise<void> {
  await window.evaluate((id) => {
    globalThis.dispatchEvent(new CustomEvent('craft-agent-navigate', { detail: { route: `artifacts/${id}` }, bubbles: true }))
  }, id)
  await expect(window.locator('[data-testid="artifact-view"][data-surface="viewer"]')).toHaveAttribute('data-artifact-id', id)
}

async function versions(window: Page, ws: string, id: string): Promise<Array<{ n: number; author: string }>> {
  return window.evaluate(async ({ ws, id }) => {
    const api = (globalThis as unknown as { electronAPI: Api }).electronAPI
    return (await api.listArtifactVersions(ws, id)).map((v) => ({ n: v.n, author: v.author }))
  }, { ws, id })
}

async function board(window: Page, ws: string, id: string, n: number): Promise<WhiteboardContent> {
  const text = await window.evaluate(async ({ ws, id, n }) => {
    const api = (globalThis as unknown as { electronAPI: Api }).electronAPI
    const version = await api.getArtifactVersion(ws, id, n)
    return 'content' in version ? version.content : ''
  }, { ws, id, n })
  const parsed = parseWhiteboardContent(text)
  if (!parsed.ok) throw new Error(parsed.error)
  return parsed.content
}

const node = (content: WhiteboardContent, id: string): WhiteboardNode => content.nodes.find((n) => n.id === id)!

/** A node's place on the board, as the viewer draws it (board units). */
async function drawnBox(window: Page, id: string): Promise<{ x: number; y: number; w: number; h: number }> {
  return window.locator(`[data-wb-node="${id}"]`).evaluate((el) => {
    const s = (el as HTMLElement).style
    return { x: parseFloat(s.left), y: parseFloat(s.top), w: parseFloat(s.width), h: parseFloat(s.height) }
  })
}

async function edgePoints(window: Page, id: string): Promise<Array<{ x: number; y: number }>> {
  const points = await window.locator(`[data-wb-edge="${id}"] polyline`).getAttribute('points')
  return points!.split(' ').map((p) => {
    const [x, y] = p.split(',').map(Number)
    return { x: x!, y: y! }
  })
}

/** Whether a point lies on the border of a box (within a pixel). */
function onBorder(p: { x: number; y: number }, b: { x: number; y: number; w: number; h: number }): boolean {
  const inside = p.x >= b.x - 1 && p.x <= b.x + b.w + 1 && p.y >= b.y - 1 && p.y <= b.y + b.h + 1
  const edge = Math.abs(p.x - b.x) <= 1 || Math.abs(p.x - b.x - b.w) <= 1 || Math.abs(p.y - b.y) <= 1 || Math.abs(p.y - b.y - b.h) <= 1
  return inside && edge
}

/** Back to the chat that made the board. */
async function openChat(window: Page): Promise<void> {
  const id = await window.evaluate(async () => {
    const sessions = await (globalThis as unknown as { electronAPI: Api }).electronAPI.getSessions()
    const at = (s: any): number => s.lastMessageAt ?? s.lastUsedAt ?? s.createdAt ?? 0
    return [...sessions].filter((s: any) => !s.hidden).sort((a, b) => at(b) - at(a))[0]!.id
  })
  await window.evaluate((id) => {
    globalThis.dispatchEvent(new CustomEvent('craft-agent-navigate', { detail: { route: `allSessions/session/${id}` }, bubbles: true }))
  }, id)
  await expect(window.locator('[contenteditable="true"]').first()).toBeVisible()
}

/** Leaves the board, as clicking elsewhere does: the board saves what is waiting. */
async function leaveBoard(window: Page): Promise<void> {
  await window.evaluate(() => (document.activeElement as HTMLElement | null)?.blur())
}

test('whiteboard artifacts: a laid-out release flow, drag with connectors, the person\'s sticky reaches the agent, keyboard, exports (ART-50)', async ({ launch, profile }, testInfo) => {
  test.setTimeout(360_000)
  let boardId = ''
  let base = 0
  const llm: FakeLlmServer = await startFakeLlmServer({
    reply: 'Hello from the fake model.',
    respond: (body: any) => {
      if (!Array.isArray(body?.tools) || body.tools.length === 0) return undefined
      const messages: any[] = Array.isArray(body?.messages) ? body.messages : []
      const last = messages[messages.length - 1]
      if (last?.role === 'tool') return { content: 'Done with the board.' }
      if (last?.role !== 'user') return undefined
      const text = lastUserText(body)
      if (text.includes('Map our release flow')) {
        return { toolCalls: [{ name: TOOL('create_artifact'), arguments: { type: 'whiteboard', name: 'Release flow', description: 'How a release goes, from plan to announcement.', icon: 'workflow', content: JSON.stringify(RELEASE_FLOW) } }] }
      }
      if (text.includes('What is on the board')) {
        return { toolCalls: [{ name: TOOL('read_artifact'), arguments: { id: boardId } }] }
      }
      if (text.includes('Add a follow-up')) {
        return {
          toolCalls: [{
            name: TOOL('update_artifact'),
            arguments: {
              id: boardId,
              base,
              changeNote: 'A follow-up after the announcement',
              edits: [
                { old: 'nodes.followup', new: JSON.stringify({ kind: 'sticky', text: 'Collect feedback', color: 'blue' }) },
                { old: 'edges.e9', new: JSON.stringify({ from: 'announce', to: 'followup' }) },
              ],
            },
          }],
        }
      }
      return undefined
    },
  })
  try {
    let running = await launch()
    const { window, app } = running
    await setUpFakeModel(window, llm)
    await setAppTheme(app, 'light')
    await window.setViewportSize({ width: 1440, height: 900 }).catch(() => {})
    const downloads = join(profile.home, 'Downloads-whiteboard')
    mkdirSync(downloads, { recursive: true })
    await app.evaluate(({ session, BrowserWindow }, target) => {
      const sessions = new Set([session.defaultSession, ...BrowserWindow.getAllWindows().map(w => w.webContents.session)])
      for (const ses of sessions) ses.on('will-download', (_event, item) => item.setSavePath(`${target}/${item.getFilename()}`))
    }, downloads)
    const toolResults = () => llm.requests.flatMap(r => toolResultTexts(r.body))

    // "Map our release flow": six nodes, no positions given, laid out without overlaps
    await sendPrompt(window, 'Map our release flow')
    await expect.poll(() => toolResults().find(t => t.includes('"action": "created"')) ?? '', { timeout: 90_000 }).toContain('"type": "whiteboard"')
    boardId = JSON.parse(toolResults().find(t => t.includes('"action": "created"'))!).id
    const ws = await workspaceId(window)
    const v1 = await board(window, ws, boardId, 1)
    expect(v1.nodes).toHaveLength(6)
    expect(overlappingNodes(v1)).toEqual([])
    expect(node(v1, 'plan').x).toBeLessThan(node(v1, 'ship').x)

    await openArtifact(window, boardId)
    const view = window.locator('[data-testid="artifact-view"][data-surface="viewer"]')
    const whiteboard = view.getByTestId('whiteboard-artifact')
    await expect(whiteboard).toHaveAttribute('data-whiteboard-editable', 'true')
    await expect(whiteboard.locator('[data-wb-beta]')).toHaveText('Beta')
    await expect(whiteboard.locator('[data-wb-node]')).toHaveCount(6)
    await expect(whiteboard.locator('[data-wb-edge]')).toHaveCount(6)
    // Drawn on screen, no two nodes overlap either
    const screenBoxes = await Promise.all((await whiteboard.locator('[data-wb-node]').all()).map(async n => (await n.boundingBox())!))
    for (let i = 0; i < screenBoxes.length; i++) {
      for (let j = i + 1; j < screenBoxes.length; j++) {
        const a = screenBoxes[i]!
        const b = screenBoxes[j]!
        expect(a.x + a.width <= b.x || b.x + b.width <= a.x || a.y + a.height <= b.y || b.y + b.height <= a.y).toBe(true)
      }
    }
    // A long name from the code breaks inside its shape; it was cut off at both sides
    const label = await whiteboard.locator('[data-wb-node="test"] > div').first().evaluate(el => [el.scrollWidth, el.clientWidth])
    expect(label[0]).toBeLessThanOrEqual(label[1]!)
    // Accessible names: what each node is and says
    await expect(whiteboard.getByRole('button', { name: 'Shape: Plan the release' })).toBeVisible()
    await expect(whiteboard.getByRole('button', { name: 'Sticky note: Write release notes' })).toBeVisible()
    await expect(whiteboard.getByRole('application', { name: 'Release flow' })).toBeVisible()
    await window.waitForTimeout(300)
    await window.screenshot({ path: testInfo.outputPath('whiteboard-light.png') })

    // Drag "Ship" down: its connectors follow, still joined to its border
    const shipBefore = await drawnBox(window, 'ship')
    const e4Before = await edgePoints(window, 'e4')
    const ship = whiteboard.locator('[data-wb-node="ship"]')
    const box = (await ship.boundingBox())!
    await window.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
    await window.mouse.down()
    for (let step = 1; step <= 10; step++) await window.mouse.move(box.x + box.width / 2, box.y + box.height / 2 + step * 12)
    await window.mouse.up()
    const shipAfter = await drawnBox(window, 'ship')
    expect(shipAfter.y).toBeGreaterThan(shipBefore.y + 40)
    const e4After = await edgePoints(window, 'e4')
    expect(e4After).not.toEqual(e4Before)
    expect(onBorder(e4After[e4After.length - 1]!, shipAfter)).toBe(true)
    const e6After = await edgePoints(window, 'e6')
    expect(onBorder(e6After[0]!, shipAfter)).toBe(true)

    // Leaving the board writes a version by the person
    await leaveBoard(window)
    await expect.poll(() => versions(window, ws, boardId)).toEqual([{ n: 1, author: 'agent' }, { n: 2, author: 'user' }])
    const v2 = await board(window, ws, boardId, 2)
    expect({ x: node(v2, 'ship').x, y: node(v2, 'ship').y }).toEqual({ x: shipAfter.x, y: shipAfter.y })

    // The person adds a sticky and types into it
    await whiteboard.getByRole('button', { name: 'Add sticky note' }).click()
    const editor = whiteboard.locator('[data-wb-editor]')
    await expect(editor).toBeFocused()
    await window.keyboard.type('Retro on Monday')
    await window.keyboard.press('Escape')
    await expect(whiteboard.getByRole('button', { name: 'Sticky note: Retro on Monday' })).toBeVisible()
    await leaveBoard(window)
    await expect.poll(async () => (await versions(window, ws, boardId)).length).toBe(3)
    const v3 = await board(window, ws, boardId, 3)
    expect((await versions(window, ws, boardId))[2]!.author).toBe('user')
    const retro = v3.nodes.find(n => n.text === 'Retro on Monday')!
    expect(retro.kind).toBe('sticky')
    // Added in the middle of the view, or the nearest free place: on top of nothing
    expect(overlappingNodes(v3).filter(pair => pair.includes(retro.id))).toEqual([])

    // The agent's next read sees the sticky and the moved node
    await openChat(window)
    await sendPrompt(window, 'What is on the board now?')
    await expect.poll(() => toolResults().find(t => t.includes('the board of version 3')) ?? '', { timeout: 90_000 }).toContain('Retro on Monday')
    const read = toolResults().find(t => t.includes('the board of version 3'))!
    expect(read).toContain(`- ship shape at (${node(v3, 'ship').x}, ${node(v3, 'ship').y})`)

    // The agent edits by id: a node and a connector added, the person's move and sticky kept
    base = 3
    await sendPrompt(window, 'Add a follow-up after the announcement')
    await expect.poll(() => toolResults().find(t => t.includes('"version": 4')) ?? '', { timeout: 90_000 }).toContain('"action": "updated"')
    const v4 = await board(window, ws, boardId, 4)
    expect(node(v4, 'ship')).toMatchObject({ x: node(v3, 'ship').x, y: node(v3, 'ship').y })
    expect(v4.nodes.find(n => n.text === 'Retro on Monday')).toMatchObject({ x: retro.x, y: retro.y })
    expect(node(v4, 'followup')).toMatchObject({ kind: 'sticky', text: 'Collect feedback', color: 'blue' })
    expect(v4.edges.find(e => e.id === 'e9')).toMatchObject({ from: 'announce', to: 'followup' })
    // The agent's node goes where nothing is
    expect(overlappingNodes(v4).filter(pair => pair.includes('followup'))).toEqual([])
    await openArtifact(window, boardId)
    await expect(whiteboard.locator('[data-wb-node]')).toHaveCount(8)
    await expect(whiteboard.locator('[data-wb-edge="e9"]')).toHaveCount(1)

    // Keyboard: Tab moves between nodes, Enter edits, Escape leaves the editor, Delete removes
    await whiteboard.getByRole('button', { name: 'Shape: Plan the release' }).focus()
    await window.keyboard.press('Tab')
    const focused = () => window.evaluate(() => document.activeElement?.getAttribute('data-wb-node') ?? null)
    expect(await focused()).toBe('branch')
    await window.keyboard.press('Enter')
    await expect(editor).toBeFocused()
    await window.keyboard.press('Escape')
    await expect(editor).toHaveCount(0)
    expect(await focused()).toBe('branch')
    await whiteboard.getByRole('button', { name: 'Sticky note: Collect feedback' }).focus()
    await window.keyboard.press('Delete')
    await expect(whiteboard.locator('[data-wb-node="followup"]')).toHaveCount(0)
    await expect(whiteboard.locator('[data-wb-edge="e9"]')).toHaveCount(0)
    await leaveBoard(window)
    await expect.poll(async () => (await versions(window, ws, boardId)).length).toBe(5)
    const v5 = await board(window, ws, boardId, 5)
    expect(v5.nodes.map(n => n.id)).not.toContain('followup')
    expect(v5.title).toBe('Release flow')

    // PNG of the whole board: the board's bounds at 2x
    await whiteboard.getByRole('button', { name: 'Export board as PNG' }).click()
    const png = join(downloads, 'Release-flow.png')
    await expect.poll(() => existsSync(png) && readFileSync(png).length > 24, { timeout: 20_000 }).toBe(true)
    const bytes = readFileSync(png)
    expect(Array.from(bytes.subarray(0, 4))).toEqual([0x89, 0x50, 0x4e, 0x47])
    const bounds = whiteboardBounds(v5, 40)
    expect([bytes.readUInt32BE(16), bytes.readUInt32BE(20)]).toEqual([Math.round(bounds.w * 2), Math.round(bounds.h * 2)])

    // SVG from the viewer's Export menu
    const svgPath = join(downloads, 'board.svg')
    await app.evaluate(({ dialog }, target) => {
      dialog.showSaveDialog = (async () => ({ canceled: false, filePath: target })) as typeof dialog.showSaveDialog
    }, svgPath)
    await view.getByRole('button', { name: 'Export', exact: true }).click()
    await window.getByRole('menuitem', { name: 'SVG image' }).click()
    await expect.poll(() => isWritten(svgPath), { timeout: 20_000 }).toBe(true)
    const svg = readFileSync(svgPath, 'utf8')
    expect(svg).toContain('<svg')
    expect(svg).toContain('Retro on Monday')
    expect(svg).toContain('Plan the release')

    // Dark
    await setAppTheme(app, 'dark')
    await expect(window.locator('html')).toHaveClass(/dark/)
    await window.waitForTimeout(400)
    await window.screenshot({ path: testInfo.outputPath('whiteboard-dark.png') })
    expect(running.pageErrors).toEqual([])

    // After a restart the moved node is where the person left it
    await running.app.close()
    running = await launch()
    await expect(running.window.getByRole('navigation', { name: 'Navigation' })).toBeVisible({ timeout: 60_000 })
    await setAppTheme(running.app, 'light')
    await openArtifact(running.window, boardId)
    await expect(running.window.locator('[data-wb-node]')).toHaveCount(7)
    expect(await drawnBox(running.window, 'ship')).toMatchObject({ x: shipAfter.x, y: shipAfter.y })
    await expect(running.window.getByRole('button', { name: 'Sticky note: Retro on Monday' })).toBeVisible()
  } finally {
    await llm.close()
  }
})
