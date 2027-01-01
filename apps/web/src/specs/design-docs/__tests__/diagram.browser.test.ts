/**
 * WRK-5: a ```mermaid block of an item, a comment or an answer, in Chromium with the real renderer and the real cleaning: nothing of an
 * attack runs or loads, several drawings on one page do not disturb each other, what cannot be drawn is text with a reason, and the
 * large view zooms, copies the text and saves a picture.
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { browserPage } from '../../../shell/__tests__/fixtures/browser-page'
import type { DiagramPage } from './fixtures/diagram-entry'

const fixture = await browserPage(join(import.meta.dir, 'fixtures/diagram-entry.tsx'))
const COLOURS = ':root { --background: #fff; --foreground: #111; --accent: #0b6b63; --foreground-3: #f4f4f4; --foreground-20: #ccc; --foreground-30: #aaa; --muted-foreground: #666; --border: #ddd; --scrim: rgb(0 0 0 / 0.4) }'
const FLOW = 'flowchart LR\n  A[Basket] -->|pay| B[Order]'

describe.skipIf(fixture.isMissing)('a diagram in a text', () => {
  beforeAll(fixture.start, 120_000)
  afterAll(fixture.stop, 30_000)

  const open = (work: (page: Page) => Promise<void>) => fixture.open(async (page) => {
    await page.addStyleTag({ content: `${COLOURS}\n${readFileSync(join(import.meta.dir, '../diagram.css'), 'utf8')}` })
    await page.waitForFunction(() => typeof (window as unknown as DiagramPage).show === 'function')
    await work(page)
  })
  const show = (page: Page, sources: string[], folded = 0) => page.evaluate(([all, n]) => (window as unknown as DiagramPage).show(all as string[], n as number), [sources, folded] as const)
  const blocks = (page: Page, kind: string) => page.locator(`[data-diagram="${kind}"]`)
  const until = async <T>(read: () => Promise<T>, wanted: T) => {
    let now = await read()
    for (let n = 0; n < 60 && !Bun.deepEquals(now, wanted); n++) {
      await Bun.sleep(50)
      now = await read()
    }
    expect<unknown>(now).toEqual(wanted)
  }

  test('no attack runs, loads or leads anywhere, and what it says stands there as words', async () => {
    await open(async (page) => {
      const asked: string[] = []
      page.on('request', (request) => { if (request.url().includes('evil.test')) asked.push(request.url()) })
      const attacks = await page.evaluate(() => [...(window as unknown as DiagramPage).attacks])
      expect(attacks).toHaveLength(12)
      await show(page, attacks)
      await until(() => blocks(page, 'drawn').count(), 12)
      const found = await page.locator('[data-diagram-drawing] svg').evaluateAll((drawings) => drawings.flatMap((drawing) => [drawing, ...drawing.querySelectorAll('*')].flatMap((part) => [
        ...(/^(?:script|foreignobject|iframe|object|embed|img|a)$/i.test(part.localName) ? [part.localName] : []),
        ...[...part.attributes].filter(({ name, value }) => /^on/i.test(name) || (!/^(?:data-|class$)/.test(name) && /javascript:|evil\.test|\\/i.test(value))).map(({ name, value }) => `${part.localName} ${name}=${value}`),
        ...(part.localName === 'style' && /evil|@import|url\(/i.test(part.textContent) ? [part.textContent] : []),
      ])))
      expect(found).toEqual([])
      expect(await page.locator('[data-diagram-drawing]').first().textContent()).toContain('<script>window.ran = 1</script>')

      // Over every drawing, and in the large view
      for (const part of await page.locator('[data-diagram-open]').all()) await part.hover()
      await page.locator('[data-diagram-open]').nth(3).click()
      await page.getByRole('dialog').locator('svg').click()
      await page.keyboard.press('Escape')
      expect(await page.evaluate(() => (window as unknown as { ran?: number }).ran)).toBeUndefined()
      expect(asked).toEqual([])
      expect(page.url()).toStartWith('http://127.0.0.1')
      expect(page.context().pages()).toHaveLength(1)
    })
  }, 60_000)

  test('every drawing has its own arrows and its own letters, also when the first one is folded in', async () => {
    await open(async (page) => {
      await page.evaluate(() => { document.body.insertAdjacentHTML('beforeend', '<svg id="other" width="50" height="20"><text y="15" style="font-family:monospace">x</text></svg>') })
      await page.addStyleTag({ content: '#other text { font-family: monospace }' })
      await show(page, [FLOW, FLOW, 'sequenceDiagram\n  A->>B: hi'], 1)
      await until(() => blocks(page, 'drawn').count(), 3)
      const ids = await page.locator('#root svg [id], #root svg[id]').evaluateAll((parts) => parts.map((part) => part.id))
      expect(new Set(ids).size).toBe(ids.length)
      const arrows = await page.locator('#root svg [marker-end]').evaluateAll((lines) => lines.map((line) => {
        const marker = document.querySelector(/url\((#[^)]+)\)/.exec(line.getAttribute('marker-end')!)![1]!)
        return marker !== null && marker.closest('svg') === line.closest('svg')
      }))
      expect(arrows).toEqual([true, true, true])
      expect(await page.locator('#other text').evaluate((text) => getComputedStyle(text).fontFamily)).toBe('monospace')
      expect(await page.locator('#root [data-diagram-drawing] text').last().evaluate((text) => getComputedStyle(text).fontFamily)).toContain('Inter')
      expect(await page.locator('#root [data-diagram-drawing] text').last().evaluate((text) => getComputedStyle(text).fill)).toBe('rgb(17, 17, 17)')
    })
  }, 60_000)

  test('a mistake, a kind that is not drawn and a text with nothing in it are words with a reason', async () => {
    await open(async (page) => {
      await show(page, ['flowchart XX\n  A --> B', 'gantt\n  title Plan', 'sequenceDiagram\n  no message', 'flowchart LR\n  A --> B\n  C[Start', ''])
      await until(() => page.locator('[data-diagram]').evaluateAll((all) => all.map((one) => one.getAttribute('data-diagram'))), ['error', 'notDrawn', 'nothing', 'drawn', 'empty'])
      expect(await page.locator('figcaption').allTextContents()).toEqual([
        expect.stringContaining('This diagram has an error: Invalid mermaid header'),
        'This kind of diagram cannot be drawn here.',
        'There is nothing to draw in this text.',
        'Not in the diagram, because it could not be read: C[Start',
      ])
      expect(await page.locator('[data-diagram="error"] pre').textContent()).toBe('flowchart XX\n  A --> B')
      expect(await page.locator('[data-diagram="drawn"] details').textContent()).toContain('C[Start')
    })
  }, 60_000)

  test('when the code that draws does not arrive the text stays, and Retry draws it', async () => {
    await open(async (page) => {
      await page.evaluate(() => { (window as unknown as DiagramPage).missing = 1 })
      await show(page, [FLOW])
      expect(await blocks(page, 'drawing').getAttribute('aria-busy')).toBe('true')
      await blocks(page, 'missing').waitFor()
      expect(await page.locator('[data-diagram] pre').textContent()).toBe(FLOW)
      await page.getByRole('button', { name: 'Retry' }).click()
      await blocks(page, 'drawn').waitFor()
      expect(await page.evaluate(() => (window as unknown as DiagramPage).started)).toBe(2)
    })
  }, 60_000)

  test('the name of the saved picture says of which page it is and what stands over the diagram', async () => {
    await open(async (page) => {
      await show(page, [FLOW])
      await blocks(page, 'drawn').waitFor()
      const nameAs = async (title: string, over: string) => {
        await page.evaluate(([title, over]) => {
          document.title = title!
          document.querySelector('[data-over]')?.remove()
          const text = Object.assign(document.createElement('section'), { innerHTML: over! })
          text.dataset.over = ''
          document.querySelector('[data-diagram]')!.before(text)
        }, [title, over])
        await page.getByRole('button', { name: 'Show the diagram large' }).click()
        const dialog = page.getByRole('dialog', { name: 'Diagram preview' })
        const [download] = await Promise.all([page.waitForEvent('download'), dialog.locator('[data-diagram-action="save"]').click()])
        await page.keyboard.press('Escape')
        await dialog.waitFor({ state: 'detached' })
        return download.suggestedFilename()
      }
      // The title of the window: page, organisation, product
      expect(await nameAs('Design: Größe prüfen · Acme Dev · Nexgile OpenCode', '')).toBe('design-grosse-prufen-diagram.png')
      // The nearest heading before it, not the first and not an empty one
      expect(await nameAs('Design · Acme Dev', '<h2>Purpose</h2><p>Text</p><h3>Sign in / out</h3><h4> </h4><p>Text</p>')).toBe('design-sign-in-out.png')
      expect(await nameAs('(2) 設計 · Acme Dev', '<h2>登录</h2>')).toBe('設計-登录.png')
      // The title of the page over its only diagram is not said twice
      expect(await nameAs('Pay by card · Acme Dev', '<h1>Pay by card</h1>')).toBe('pay-by-card-diagram.png')
      // A heading after it is another part
      await page.evaluate(() => { document.querySelector('[data-diagram]')!.after(Object.assign(document.createElement('h2'), { textContent: 'Afterwards' })) })
      expect(await nameAs('!', '')).toBe('diagram.png')
    })
  }, 60_000)

  test('the large view: larger, smaller, all of it, by button, key and wheel; the text copied and a picture saved, once for each press', async () => {
    await open(async (page) => {
      await page.context().grantPermissions(['clipboard-read', 'clipboard-write'])
      await show(page, [FLOW])
      await blocks(page, 'drawn').waitFor()
      await page.getByRole('button', { name: 'Show the diagram large' }).focus()
      await page.keyboard.press('Enter')
      const dialog = page.getByRole('dialog', { name: 'Diagram preview' })
      const percent = () => dialog.locator('output').textContent()
      const act = (action: string) => dialog.locator(`[data-diagram-action="${action}"]`)
      const own = Number(await page.locator('[data-diagram-drawing] svg').getAttribute('width'))
      // A small one opens larger than it is
      expect(await percent()).toBe('150%')
      expect(await dialog.locator('svg').evaluate((svg) => svg.getBoundingClientRect().width)).toBeCloseTo(own * 1.5, 0)
      await act('smaller').click()
      expect(await percent()).toBe('120%')
      await act('larger').click()
      expect(await percent()).toBe('150%')
      await page.keyboard.press('+')
      expect(await percent()).toBe('188%')
      await page.keyboard.press('-')
      expect(await percent()).toBe('150%')
      for (let n = 0; n < 12; n++) await page.keyboard.press('+')
      expect(await percent()).toBe('400%')
      expect(await act('larger').getAttribute('aria-disabled')).toBe('true')
      for (let n = 0; n < 30; n++) await page.keyboard.press('-')
      expect(await percent()).toBe('10%')
      await act('whole').click()
      const area = (await dialog.getByRole('region').boundingBox())!
      const drawing = (await dialog.locator('svg').boundingBox())!
      expect(drawing.width).toBeLessThanOrEqual(area.width)
      expect(drawing.height).toBeLessThanOrEqual(area.height)
      expect(Math.max(drawing.width / area.width, drawing.height / area.height)).toBeGreaterThan(0.85)
      const before = await percent()
      await dialog.locator('svg').hover()
      await page.keyboard.down('Control')
      await page.mouse.wheel(0, 200)
      await page.keyboard.up('Control')
      await until(async () => (await percent()) !== before, true)

      await act('copy').click()
      await until(() => dialog.locator('.spec-diagram-large-said').textContent(), 'Copied.')
      expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(FLOW)

      const saved: string[] = []
      page.on('download', (download) => saved.push(download.suggestedFilename()))
      const [download] = await Promise.all([page.waitForEvent('download'), act('save').evaluate((button: HTMLButtonElement) => { button.click(); button.click() })])
      await until(() => dialog.locator('.spec-diagram-large-said').textContent(), 'The picture is in your downloads.')
      const png = readFileSync(await download.path())
      expect(png.subarray(1, 4).toString()).toBe('PNG')
      expect(png.readUInt32BE(16)).toBe(Math.round(own * 2))
      // Light paper, and dark words on it: the colours of the page are in the picture
      const colours = await page.evaluate(async (bytes) => {
        const picture = await createImageBitmap(new Blob([new Uint8Array(bytes)], { type: 'image/png' }))
        const canvas = Object.assign(document.createElement('canvas'), { width: picture.width, height: picture.height })
        const pen = canvas.getContext('2d')!
        pen.drawImage(picture, 0, 0)
        const { data } = pen.getImageData(0, 0, picture.width, picture.height)
        let darkest = 255
        for (let n = 0; n < data.length; n += 4) darkest = Math.min(darkest, data[n]!)
        return { corner: [...data.subarray(0, 4)], darkest }
      }, [...png])
      expect(colours.corner).toEqual([251, 252, 251, 255])
      expect(colours.darkest).toBeLessThan(60)
      await Bun.sleep(300)
      expect(saved).toEqual(['fixture-diagram.png'])

      await page.keyboard.press('Escape')
      await dialog.waitFor({ state: 'detached' })
      expect(await page.evaluate(() => document.activeElement!.getAttribute('aria-label'))).toBe('Show the diagram large')
    })
  }, 60_000)
})
