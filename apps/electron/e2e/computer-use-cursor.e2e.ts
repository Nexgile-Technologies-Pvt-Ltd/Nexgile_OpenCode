import { test, expect, _electron as electron } from '@playwright/test'
import { build } from 'esbuild'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

test('desktop cursor is visible, click-through, reusable, and hidden for captures and failures', async ({}, testInfo) => {
  test.skip(process.platform !== 'win32', 'Exercises the native Windows input driver')
  const directory = mkdtempSync(join(tmpdir(), 'nexgile-cursor-test-'))
  const entry = join(directory, 'main.cjs')
  await build({
    stdin: { contents: `
      import { app, BrowserWindow } from 'electron';
      import { ElectronComputerUseHost } from './apps/electron/src/main/computer-use/host';
      import { Win32ComputerUseDriver } from './apps/electron/src/main/computer-use/driver-win32';
      app.whenReady().then(async () => {
        const target = new BrowserWindow({ x: 100, y: 100, width: 600, height: 400 });
        await target.loadURL('data:text/html,<body style="margin:0;background:white"><button style="width:200px;height:100px" onclick="this.textContent=String(Number(this.textContent)+1)">0</button></body>');
        target.setAlwaysOnTop(true); target.show(); target.focus();
        const driver = new Win32ComputerUseDriver();
        globalThis.cursorTest = { target, driver, host: new ElectronComputerUseHost({ driver }) };
      });`, resolveDir: resolve('.'), loader: 'ts' },
    outfile: entry, bundle: true, platform: 'node', format: 'cjs', external: ['electron'],
  })
  const app = await electron.launch({ args: [entry, `--user-data-dir=${join(directory, 'profile')}`] })
  try {
    const page = await app.firstWindow()
    await expect(page.getByRole('button')).toHaveText('0')
    await expect.poll(() => app.evaluate(() => Boolean((globalThis as any).cursorTest))).toBe(true)
    const point = await app.evaluate(() => {
      const { target } = (globalThis as any).cursorTest
      const bounds = target.getContentBounds()
      return { x: bounds.x + 70, y: bounds.y + 50 }
    })
    await app.evaluate(async (_, point) => {
      const { host, target } = (globalThis as any).cursorTest
      const handle = target.getNativeWindowHandle()
      await host.focusWindow(String(handle.length === 8 ? handle.readBigUInt64LE() : handle.readUInt32LE()))
      await host.click(point.x, point.y)
    }, point)
    await expect(page.getByRole('button')).toHaveText('1')
    const state = () => app.evaluate(({ BrowserWindow }) => {
      const cursor = BrowserWindow.getAllWindows().find(w => w.getTitle() === 'Nexgile computer-use cursor')!
      return { visible: cursor.isVisible(), focusable: cursor.isFocusable(), position: cursor.getPosition(),
        targetFocused: (globalThis as any).cursorTest.target.isFocused(), count: BrowserWindow.getAllWindows().length }
    })
    const visibleState = await state()
    expect(visibleState).toMatchObject({ visible: true, focusable: false, targetFocused: true, count: 2 })
    // Windows rounds native bounds to physical pixels at fractional display scaling.
    expect(Math.abs(visibleState.position[0]! - (point.x - 25))).toBeLessThanOrEqual(1)
    expect(Math.abs(visibleState.position[1]! - (point.y - 25))).toBeLessThanOrEqual(1)
    const cursorPage = app.windows().find(w => w !== page)!
    await testInfo.attach('agent-cursor.png', {
      body: await cursorPage.screenshot({ path: testInfo.outputPath('agent-cursor.png') }), contentType: 'image/png',
    })

    // Restoring the user's pointer must not move the agent indicator to that location.
    await app.evaluate(async () => { await (globalThis as any).cursorTest.host.mouseMove(10, 10, { indicate: false }) })
    expect((await state()).position).toEqual(visibleState.position)
    await expect.poll(async () => (await state()).visible).toBe(false)

    const dragPoint = await app.evaluate(async ({ screen }, point) => {
      await (globalThis as any).cursorTest.host.drag(point.x, point.y, point.x + 40, point.y + 20)
      return screen.getCursorScreenPoint()
    }, point)
    const dragState = await state()
    expect(dragState.visible).toBe(true)
    expect(Math.abs(dragState.position[0]! - (dragPoint.x - 25))).toBeLessThanOrEqual(1)
    expect(Math.abs(dragState.position[1]! - (dragPoint.y - 25))).toBeLessThanOrEqual(1)
    await app.evaluate(async () => { await (globalThis as any).cursorTest.host.mouseMove(10, 10, { indicate: false }) })
    expect((await state()).position).toEqual(dragState.position)

    await app.evaluate(async (_, point) => { await (globalThis as any).cursorTest.host.mouseMove(point.x, point.y) }, point)
    expect((await state()).visible).toBe(true)
    await app.evaluate(async () => { await (globalThis as any).cursorTest.host.captureScreen() })
    expect((await state()).visible).toBe(false)

    await app.evaluate(async (_, point) => {
      const { host, target } = (globalThis as any).cursorTest
      await host.mouseMove(point.x, point.y)
      const handle = target.getNativeWindowHandle()
      const id = String(handle.length === 8 ? handle.readBigUInt64LE() : handle.readUInt32LE())
      await host.captureWindow({ id, app: 'Cursor test', title: '', bounds: target.getBounds() })
    }, point)
    expect((await state()).visible).toBe(false)

    await app.evaluate(async (_, point) => {
      const { host } = (globalThis as any).cursorTest
      await host.mouseMove(point.x, point.y)
      await host.stackedWindows()
    }, point)
    expect((await state()).visible).toBe(false)

    const failure = await app.evaluate(async (_, point) => {
      const { host, driver } = (globalThis as any).cursorTest
      driver.click = async () => { throw new Error('Input failed') }
      try { await host.click(point.x, point.y) } catch (error) { return String(error) }
    }, point)
    expect(failure).toContain('Input failed')
    expect((await state()).visible).toBe(false)
    expect((await state()).count).toBe(2)
    const closed = app.waitForEvent('close')
    await app.evaluate(() => { (globalThis as any).cursorTest.target.close() })
    await closed
  } finally {
    await app.close().catch(() => {})
    rmSync(directory, { recursive: true, force: true })
  }
})

test('closing the last app window also closes the hidden cursor window', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'nexgile-cursor-close-test-'))
  const entry = join(directory, 'main.cjs')
  await build({
    stdin: { contents: `
      import { app, BrowserWindow } from 'electron';
      import { ComputerUseCursorOverlay } from './apps/electron/src/main/computer-use/cursor-overlay';
      app.whenReady().then(async () => {
        const target = new BrowserWindow({ show: false });
        await target.loadURL('data:text/html,Cursor lifecycle test');
        const cursor = new ComputerUseCursorOverlay();
        await cursor.show(100, 100);
        cursor.hide();
        globalThis.cursorTestTarget = target;
      });`, resolveDir: resolve('.'), loader: 'ts' },
    outfile: entry, bundle: true, platform: 'node', format: 'cjs', external: ['electron'],
  })
  const app = await electron.launch({ args: [entry, `--user-data-dir=${join(directory, 'profile')}`] })
  try {
    await expect.poll(() => app.evaluate(() => Boolean((globalThis as any).cursorTestTarget))).toBe(true)
    expect(await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().length)).toBe(2)
    const closed = app.waitForEvent('close')
    await app.evaluate(() => { (globalThis as any).cursorTestTarget.close() })
    await closed
  } finally {
    await app.close().catch(() => {})
    rmSync(directory, { recursive: true, force: true })
  }
})
