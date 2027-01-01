/**
 * SHW-8 (#2346): 3D models in the app and for the agent, in real workspace containers (docs/cloud/files-in-the-browser.md#3d-models).
 *
 * - Each format opens, is turned, zoomed, seen from above and as wire, with the mouse, the keyboard and one finger; its size and triangles are right; a picture of it goes to
 *   the message box. Light, dark and on a phone, each checked for accessibility.
 * - A model that names files elsewhere loads nothing from there. One that is damaged, empty, packed or too large says so.
 * - The agent sees a model from the sides it asks for, and none that is kept from it.
 */
import type { Page } from '@playwright/test'
import { offeredToolName, toolResultTexts } from '../../electron/e2e/support/fake-llm-server.ts'
import { expectNoSeriousViolations } from './support/axe.ts'
import { expect, test } from './support/fixtures.ts'
import { glbOf, gltfOf, housing, objOf, stlOf } from './support/models.ts'
import { putFiles } from './support/put-files.ts'
import { NEEDS_RUNNER_CONTAINERS, runnerContainers } from './support/runners.ts'
import { hasTools } from './support/scripted.ts'
import { en } from './support/session-checks.ts'
import { createReadyWorkspace, deleteWorkspaces } from './support/workspace.ts'

const m = (key: string, values?: Record<string, string>) => en(`preview.model.${key}`, values)
const viewer = (page: Page) => page.getByTestId('model-viewer')
const canvas = (page: Page) => page.getByTestId('model-canvas')
const facts = (page: Page) => page.getByTestId('model-facts')
const button = (page: Page, key: string) => viewer(page).getByRole('button', { name: m(key), exact: true })
const viewOf = async (page: Page) => JSON.parse((await canvas(page).getAttribute('data-view'))!) as { around: number; above: number; zoom: number; moved: [number, number] }

/** From Quick Open, as a person finds a file. */
async function openModel(page: Page, name: string): Promise<void> {
  await page.keyboard.press('Control+p')
  const quickOpen = page.getByRole('dialog', { name: en('shortcuts.action.quickOpen') })
  await quickOpen.getByRole('combobox').fill(name)
  await expect(quickOpen.getByRole('option', { name: new RegExp(name.replace('.', '\\.')) }).first()).toBeVisible()
  await page.keyboard.press('Enter')
  await expect(quickOpen).toHaveCount(0)
}
async function close(page: Page): Promise<void> {
  await page.keyboard.press('Escape')
  await expect(viewer(page)).toHaveCount(0)
}
/** The colour in the middle of the model: [red, green, blue], each 0 to 255. */
const middleOf = (page: Page, png: Buffer) => page.evaluate(async (base64) => {
  const picture = await createImageBitmap(new Blob([Uint8Array.from(atob(base64), c => c.charCodeAt(0))], { type: 'image/png' }))
  const one = new OffscreenCanvas(1, 1).getContext('2d')!
  one.drawImage(picture, picture.width * 0.4, picture.height * 0.4, picture.width * 0.2, picture.height * 0.2, 0, 0, 1, 1)
  return [...one.getImageData(0, 0, 1, 1).data.slice(0, 3)] as [number, number, number]
}, png.toString('base64'))
/** A new chat beside the files. */
async function openChat(page: Page): Promise<void> {
  await page.getByTestId('project-threads-button').click()
  await page.getByTestId('threads-panel-new-chat').click()
  await expect(page.getByRole('button', { name: en('shortcuts.sendMessage') })).toBeVisible()
}
test.use({ actionTimeout: 30_000 })

test.describe('3D models (SHW-8)', () => {
  test.skip(!runnerContainers(), NEEDS_RUNNER_CONTAINERS)
  test.beforeEach(async ({ page }) => {
    test.setTimeout(420_000)
    await page.setViewportSize({ width: 1440, height: 900 })
  })
  test.afterEach(({ org }) => deleteWorkspaces(org))

  test('each format is turned, zoomed and seen from above, by mouse, keys and finger; its picture goes to the chat', async ({ page, org, fakeGithub, fakeModel, consoleGuard }, testInfo) => {
    const model = housing(48)
    const { workspace } = await createReadyWorkspace(page, org, { fakeGithub, model: fakeModel, guard: consoleGuard }, { files: { 'README.md': '# Parts\n' } })
    putFiles(workspace.id, 'parts', { 'housing.glb': glbOf(gltfOf(model)), 'housing.stl': stlOf(model), 'housing.obj': objOf(model, 'mtllib paint.mtl\nusemtl green\n'), 'paint.mtl': Buffer.from('newmtl green\nKd 0.2 0.6 0.4\n') })
    const { json, bin } = gltfOf(model)
    putFiles(workspace.id, 'parts', { 'separate.gltf': Buffer.from(JSON.stringify({ ...json, buffers: [{ byteLength: bin.byteLength, uri: 'separate.bin' }] })), 'separate.bin': bin })

    // Without a chat there is nowhere to put a picture
    await openModel(page, 'housing.glb')
    await expect(facts(page)).toHaveText('156 triangles · 120 × 84 × 32 mm')
    await expect(button(page, 'picture')).toBeDisabled()
    await expect(viewer(page)).toContainText(m('noChat'))
    await close(page)
    await openChat(page)

    const colours: Record<string, readonly [number, number, number]> = {}
    for (const [name, says] of [['housing.glb', '156 triangles · 120 × 84 × 32 mm'], ['separate.gltf', '156 triangles · 120 × 84 × 32 mm'], ['housing.stl', '156 triangles · 120 × 84 × 32 (no unit in the file)'], ['housing.obj', '156 triangles · 120 × 84 × 32 (no unit in the file)']] as const) {
      await openModel(page, name)
      await expect(facts(page)).toHaveText(says)
      await expect(viewer(page).getByRole('status')).toHaveCount(0)
      colours[name] = await middleOf(page, await canvas(page).screenshot())
      if (name !== 'housing.obj') await close(page)
    }
    // Drawn, and each in its own colour: no file is black, and the last one is green as the file beside it says
    for (const [name, colour] of Object.entries(colours)) expect(Math.max(...colour), name).toBeGreaterThan(90)
    const [red, green, blue] = colours['housing.obj']!
    expect([green > red + 40, green > blue + 20]).toEqual([true, true])

    // The hand turns it, the wheel and the other hand zoom it, Shift moves it
    const box = (await canvas(page).boundingBox())!
    const at = { x: box.x + box.width / 2, y: box.y + box.height / 2 }
    const drag = async (dx: number, dy: number) => {
      await page.mouse.move(at.x, at.y)
      await page.mouse.down()
      await page.mouse.move(at.x + dx, at.y + dy, { steps: 4 })
      await page.mouse.up()
    }
    const first = await viewOf(page)
    await drag(200, 60)
    const turned = await viewOf(page)
    expect([turned.around < first.around, turned.above > first.above, turned.zoom]).toEqual([true, true, 1])
    await page.mouse.wheel(0, -400)
    await expect.poll(async () => (await viewOf(page)).zoom).toBeGreaterThan(1.3)
    await button(page, 'zoom').click()
    await expect(button(page, 'zoom')).toHaveAttribute('aria-pressed', 'true')
    const before = await viewOf(page)
    await drag(0, 120)
    expect((await viewOf(page)).zoom).toBeLessThan(before.zoom)
    await page.keyboard.down('Shift')
    await drag(100, 0)
    await page.keyboard.up('Shift')
    expect((await viewOf(page)).moved[0]).toBeLessThan(0)
    await button(page, 'fit').click()
    expect(await viewOf(page)).toMatchObject({ zoom: 1, moved: [0, 0] })
    await button(page, 'above').click()
    expect((await viewOf(page)).above).toBeCloseTo(Math.PI / 2)
    const whole = await canvas(page).screenshot()
    await button(page, 'wire').click()
    await expect(button(page, 'wire')).toHaveAttribute('aria-pressed', 'true')
    await expect.poll(async () => (await canvas(page).screenshot()).equals(whole)).toBe(false)
    await button(page, 'wire').click()

    // The same with the keyboard only
    await canvas(page).focus()
    await page.keyboard.press('ArrowRight')
    await page.keyboard.press('ArrowUp')
    await page.keyboard.press('+')
    const byKeys = await viewOf(page)
    expect([byKeys.around < 0, byKeys.above < Math.PI / 2, byKeys.zoom > 1.1]).toEqual([true, true, true])
    await page.keyboard.press('f')
    expect((await viewOf(page)).zoom).toBe(1)

    await expectNoSeriousViolations(page)
    await page.emulateMedia({ colorScheme: 'dark' })
    await expectNoSeriousViolations(page)
    await page.emulateMedia({ colorScheme: 'light' })
    await page.screenshot({ path: testInfo.outputPath('viewer.png') })

    // On a phone: nothing goes sideways, and every button is as high as a thumb needs it
    await page.setViewportSize({ width: 390, height: 844 })
    await expect(button(page, 'picture')).toBeInViewport()
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBe(0)
    for (const one of await viewer(page).getByRole('button').all()) expect((await one.boundingBox())!.height).toBeGreaterThanOrEqual(44)
    await expectNoSeriousViolations(page)
    await page.screenshot({ path: testInfo.outputPath('viewer-390.png') })
    await page.setViewportSize({ width: 1440, height: 900 })

    // What is seen now goes to the message box
    await button(page, 'picture').click()
    await expect(page.getByText(m('pictureAdded'))).toBeVisible()
    await close(page)
    await expect(page.getByRole('img', { name: 'housing.png' })).toBeVisible()
  })

  test('a model loads nothing from elsewhere, and one that cannot be shown says why', async ({ page, org, fakeGithub, fakeModel, consoleGuard }) => {
    const { workspace } = await createReadyWorkspace(page, org, { fakeGithub, model: fakeModel, guard: consoleGuard }, { files: { 'README.md': '# Parts\n' } })
    const model = housing()
    const { json, bin } = gltfOf(model)
    const pointing = { ...json, images: [{ uri: 'https://pictures.example.test/spy.png' }, { uri: 'wood.png' }], textures: [{ source: 0 }, { source: 1 }], materials: [{ pbrMetallicRoughness: { baseColorTexture: { index: 0 }, metallicRoughnessTexture: { index: 1 } } }], extras: { html: '<img src=x onerror=alert(1)>' } }
    putFiles(workspace.id, 'parts', {
      'pointing.glb': glbOf({ json: pointing, bin }),
      'damaged.glb': glbOf({ json, bin }).slice(0, 900),
      'empty.stl': stlOf([]),
      'packed.glb': glbOf({ json: { ...json, extensionsRequired: ['KHR_draco_mesh_compression'] }, bin }),
      'old.glb': glbOf({ json, bin }, 1),
      'alone.gltf': Buffer.from(JSON.stringify({ ...json, buffers: [{ byteLength: bin.byteLength, uri: 'gone.bin' }] })),
      'no-model.obj': Buffer.from('MZ this is a program'),
    })
    await openModel(page, 'pointing.glb')
    await expect(facts(page)).toContainText('triangles')
    await expect(viewer(page).getByRole('status')).toContainText('https://pictures.example.test/spy.png')
    await expect(viewer(page).getByRole('status')).toContainText('wood.png')
    // The guard of every test fails for an address that is not ours
    await close(page)
    for (const [name, key] of [['damaged.glb', 'broken'], ['empty.stl', 'empty'], ['packed.glb', 'compressed'], ['old.glb', 'version'], ['alone.gltf', 'missingFile'], ['no-model.obj', 'empty']] as const) {
      await openModel(page, name)
      await expect(page.getByText(m('failed'))).toBeVisible()
      await expect(page.getByText(m(`problem.${key}`))).toBeVisible()
      await expect(viewer(page)).toHaveCount(0)
      if (name === 'damaged.glb') await expectNoSeriousViolations(page)
      await page.keyboard.press('Escape')
      await expect(page.getByText(m('failed'))).toHaveCount(0)
    }
  })

  test('the agent sees a model from the sides it asks for, and none that is kept from it', async ({ page, org, fakeGithub, scriptedModel, consoleGuard }) => {
    const answers: string[] = []
    const pictures: number[] = []
    const scripted = await scriptedModel((body) => {
      if (!hasTools(body)) return undefined
      const tool = offeredToolName(body, /look_at_3d_model$/)
      if (!tool) return { content: 'The tool is not offered.' }
      const looks = [{ path: 'parts/housing.glb' }, { path: 'parts/housing.glb', sides: ['above'] }, { path: 'secrets/housing.glb' }, { path: '/etc/hostname.stl' }]
      answers.splice(0, answers.length, ...toolResultTexts(body))
      const done = answers.length
      pictures.push(JSON.stringify(body).split('iVBORw0KGgo').length - 1)
      return done < looks.length ? { toolCalls: [{ name: tool, arguments: looks[done]! }] } : { content: 'I looked at the housing.' }
    }, { reply: 'Ready.' })
    const { workspace } = await createReadyWorkspace(page, org, { fakeGithub, model: { ...scripted, seesImages: true }, guard: consoleGuard }, { files: { 'README.md': '# Parts\n' } })
    const file = glbOf(gltfOf(housing(48)))
    putFiles(workspace.id, 'parts', { 'housing.glb': file })
    putFiles(workspace.id, 'secrets', { 'housing.glb': file })
    await openChat(page)
    await page.locator('[contenteditable="true"]').first().click()
    await page.keyboard.type('How does the housing look?')
    await page.getByRole('button', { name: en('shortcuts.sendMessage') }).click()
    await expect(page.getByText('I looked at the housing.')).toBeVisible({ timeout: 120_000 })
    expect(answers).toHaveLength(4)
    expect(answers[0]).toContain('156 triangles, 120 × 84 × 32 mm')
    expect(answers[0]).toContain('corner, front, above, right')
    expect(answers[1]).toContain('Pictures, in this order: above.')
    for (const answer of answers.slice(2)) expect(answer).toContain('You may not read this file')
    // The pictures reach the model: four, then one more
    expect(pictures.at(-1)).toBe(5)
  })
})
