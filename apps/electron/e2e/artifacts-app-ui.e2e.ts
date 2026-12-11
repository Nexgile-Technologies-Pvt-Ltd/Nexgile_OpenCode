/**
 * ART-69 (#311): `@nexgile/ui`, the React components for app artifacts, in the running app.
 *
 * The showcase app (`fixtures/artifacts/app-ui-showcase.tsx`) is bundled the way the app compiler
 * (ART-67) bundles an app: every import answered by its kit module from the built kit
 * (dist/resources/artifact-kit/app/, kit:app/nexgile-ui.mjs among them). The page links a design style
 * and kit:ui.css by `kit:`, as an app's built page does, and the app's own kit handler serves them. Each
 * of the twelve styles is drawn as the render check draws a page (`support/artifact-render.ts`) at 390
 * and 1280 px, light and dark, network blocked: no finding (overflow, clipping, contrast, console,
 * blocked loads) and no missing kit file. Then the overlays from the keyboard, in one style.
 *
 * Pictures go to the test's output folder (`app-ui-<style>-<width>-<theme>.png`).
 */
import { readFileSync, writeFileSync } from 'node:fs'
import { dirname, isAbsolute, join } from 'node:path'
import { build, type Plugin } from 'esbuild'
import { expect, test } from './support/fixtures'
import { REPO_ROOT } from './support/app'
import { renderArtifactPage, type ArtifactTheme } from './support/artifact-render'
import { FAILING_IMPACTS, formatViolations, scanAccessibility } from './support/axe'
import { DESIGN_STYLES } from '@nexgile/shared/artifacts/design-styles'
import { artifactKitAppModuleOf } from '@nexgile/shared/artifacts/kit-catalog'

const BUILT_KIT = join(REPO_ROOT, 'apps', 'electron', 'dist', 'resources', 'artifact-kit')
const SHOWCASE = join(REPO_ROOT, 'apps', 'electron', 'e2e', 'fixtures', 'artifacts', 'app-ui-showcase.tsx')
const WIDTHS = [390, 1280] as const
const THEMES: ArtifactTheme[] = ['light', 'dark']

/** Every bare import answered by its module in the built kit, as in an app artifact; anything else fails. */
const kitOnly: Plugin = {
  name: 'kit-only',
  setup(build) {
    build.onResolve({ filter: /^[^./]/ }, args => {
      // A Windows path (D:\\…) is a file, not a package (DSK-06)
      if (isAbsolute(args.path)) return undefined
      const file = artifactKitAppModuleOf(args.path)
      return file ? { path: file, namespace: 'kit' } : { errors: [{ text: `"${args.path}" is not in the kit` }] }
    })
    build.onLoad({ filter: /.*/, namespace: 'kit' }, args => ({ contents: readFileSync(join(BUILT_KIT, ...args.path.split('/')), 'utf8'), loader: 'js' }))
  },
}

let script: string | undefined
async function showcaseScript(): Promise<string> {
  if (script) return script
  // The app exports its App as the default; the entry mounts it, as the app compiler's entry does
  const mount = `import App from ${JSON.stringify(SHOWCASE)}\nimport { createRoot } from 'react-dom/client'\nimport { jsx } from 'react/jsx-runtime'\ncreateRoot(document.getElementById('root')).render(jsx(App, {}))\n`
  const result = await build({ stdin: { contents: mount, resolveDir: dirname(SHOWCASE), loader: 'js' }, bundle: true, write: false, format: 'iife', jsx: 'automatic', target: 'es2020', minify: true, logLevel: 'silent', plugins: [kitOnly] })
  script = result.outputFiles[0]!.text.replace(/<\/(script)/gi, '<\\/$1')
  return script
}

/** The app's page in a style: the style and kit:ui.css by `kit:`, `body.ui`, a root and the app. */
async function showcasePage(style: string): Promise<string> {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Workspace overview</title><link rel="stylesheet" href="kit:styles/${style}.css"><link rel="stylesheet" href="kit:ui.css"></head><body class="ui"><div id="root"></div><script>${await showcaseScript()}</script></body></html>`
}

for (const style of DESIGN_STYLES) {
  test(`ART-69: the @nexgile/ui showcase app in ${style.name} renders with no finding at 390 and 1280 px in light and dark`, async ({ launch }, testInfo) => {
    const { app, pageErrors } = await launch()
    const html = await showcasePage(style.id)
    for (const width of WIDTHS) {
      for (const theme of THEMES) {
        const rendered = await renderArtifactPage(app, html, { width, theme })
        try {
          const where = `${style.id} at ${width} px, ${theme}`
          await rendered.page.waitForFunction(() => document.querySelectorAll('.recharts-surface').length === 4)
          expect(rendered.findings, where).toEqual([])
          expect(rendered.kitMisses, where).toEqual([])
          expect(await rendered.page.evaluate(() => document.documentElement.scrollWidth), where).toBeLessThanOrEqual(width)
          // The style reached the components: the primary button is the style's accent
          const [button, accent] = await rendered.page.evaluate(() => {
            const probe = document.createElement('i')
            probe.style.color = getComputedStyle(document.body).getPropertyValue('--accent')
            document.body.appendChild(probe)
            const colours = [getComputedStyle(document.querySelector('.ui-btn--primary')!).backgroundColor, getComputedStyle(probe).color]
            probe.remove()
            return colours
          })
          expect(button, where).toBe(accent)
          const shot = `app-ui-${style.id}-${width}-${theme}.png`
          const picture = await rendered.screenshot()
          await testInfo.attach(shot, { body: picture, contentType: 'image/png' })
          writeFileSync(testInfo.outputPath(shot), picture)
        } finally {
          await rendered.close()
        }
      }
    }
    expect(pageErrors).toEqual([])
  })
}

/** axe's violations at the impacts that fail a test (apps/electron/quality/budgets.json). */
async function axeProblems(page: Parameters<typeof scanAccessibility>[0], include?: string): Promise<string> {
  const violations = await scanAccessibility(page, include)
  return formatViolations(violations.filter(violation => violation.impact && (FAILING_IMPACTS as readonly string[]).includes(violation.impact)))
}

test('ART-69: the overlays work from the keyboard in the app (dialog, popover, tooltip, toast), with no axe violation', async ({ launch }) => {
  const { app, pageErrors } = await launch()
  const rendered = await renderArtifactPage(app, await showcasePage('studio'), { width: 1280, theme: 'light' })
  const page = rendered.page
  try {
    // The whole app, then each overlay open, pass axe at the app's WCAG levels
    expect(await axeProblems(page)).toBe('')

    // The dialog: Enter opens it with focus in its first field; Escape closes it and focus comes back
    const invite = page.getByRole('button', { name: 'Invite people' })
    console.log(`[focus-diag] start: ${JSON.stringify(await page.evaluate(() => ({ hasFocus: document.hasFocus() })))} ${JSON.stringify(await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().map(w => ({ id: w.id, title: w.getTitle(), focused: w.isFocused(), visible: w.isVisible() }))))}`)
    await invite.focus()
    await page.keyboard.press('Enter')
    const dialog = page.getByRole('dialog', { name: 'Invite people' })
    await expect(dialog).toBeVisible()
    await expect(dialog.getByRole('textbox', { name: 'Email' })).toBeFocused()
    expect(await axeProblems(page, 'dialog')).toBe('')
    await page.keyboard.type('ana@example.com')
    await page.keyboard.press('Escape')
    await expect(dialog).toBeHidden()
    await expect(invite).toBeFocused()

    // Sending the invite closes it and says so in a toast, in the polite live region
    await page.keyboard.press('Enter')
    await dialog.getByRole('textbox', { name: 'Email' }).fill('ana@example.com')
    await page.getByRole('button', { name: 'Send invite' }).click()
    await expect(dialog).toBeHidden()
    await expect(page.locator('.ui-toasts[role="status"] .ui-toast')).toContainText('Invited ana@example.com.')
    console.log(`[focus-diag] after the toast: ${JSON.stringify(await page.evaluate(() => ({ hasFocus: document.hasFocus(), active: (document.activeElement?.outerHTML ?? 'none').slice(0, 120) })))}`)

    // The popover: Enter opens it with focus inside, the arrow keys pick, which closes it on its button
    const range = page.getByRole('button', { name: 'Last 6 weeks' })
    await range.focus()
    await page.keyboard.press('Enter')
    await expect(page.getByRole('dialog', { name: 'Date range' })).toBeVisible()
    // DIAG (scratch, branch only): where focus is on the macOS runner
    const focusState = async (when: string) => {
      const doc = await page.evaluate(() => ({ hasFocus: document.hasFocus(), active: (document.activeElement?.outerHTML ?? 'none').slice(0, 160), visibility: document.visibilityState }))
      const wins = await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().map(w => ({ id: w.id, title: w.getTitle(), focused: w.isFocused(), visible: w.isVisible(), url: w.webContents.getURL().slice(0, 60) })))
      console.log(`[focus-diag] ${when}: ${JSON.stringify(doc)} windows ${JSON.stringify(wins)}`)
    }
    await focusState('popover open')
    await page.waitForTimeout(1_000)
    await focusState('1 s later')
    await expect(page.getByRole('radio', { name: 'Last 6 weeks' })).toBeFocused()
    expect(await axeProblems(page, '.ui-popover')).toBe('')
    await page.keyboard.press('ArrowDown')
    await expect(page.getByRole('dialog', { name: 'Date range' })).toHaveCount(0)
    await expect(page.getByRole('button', { name: 'Last 12 weeks' })).toBeFocused()

    // The tooltip shows on focus and Escape hides it
    await page.getByRole('button', { name: 'Export' }).focus()
    await expect(page.getByRole('tooltip')).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(page.getByRole('tooltip')).toBeHidden()

    // Tabs move with the arrow keys and show their panel
    await page.getByRole('tab', { name: 'Accounts' }).focus()
    await page.keyboard.press('ArrowRight')
    await expect(page.getByRole('tab', { name: 'Settings' })).toHaveAttribute('aria-selected', 'true')
    await expect(page.getByLabel('Workspace name')).toBeVisible()
    expect(await axeProblems(page, '.ui-tabs')).toBe('')
    expect(rendered.findings).toEqual([])
  } finally {
    await rendered.close()
  }
  expect(pageErrors).toEqual([])
})

test('ART-69 DIAG with the login shell: the overlays work from the keyboard in the app (dialog, popover, tooltip, toast), with no axe violation', async ({ launch }) => {
  const { app, pageErrors } = await launch({ env: { NEXGILE_E2E_LOGIN_SHELL: '1' } })
  const rendered = await renderArtifactPage(app, await showcasePage('studio'), { width: 1280, theme: 'light' })
  const page = rendered.page
  try {
    // The whole app, then each overlay open, pass axe at the app's WCAG levels
    expect(await axeProblems(page)).toBe('')

    // The dialog: Enter opens it with focus in its first field; Escape closes it and focus comes back
    const invite = page.getByRole('button', { name: 'Invite people' })
    console.log(`[focus-diag] start: ${JSON.stringify(await page.evaluate(() => ({ hasFocus: document.hasFocus() })))} ${JSON.stringify(await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().map(w => ({ id: w.id, title: w.getTitle(), focused: w.isFocused(), visible: w.isVisible() }))))}`)
    await invite.focus()
    await page.keyboard.press('Enter')
    const dialog = page.getByRole('dialog', { name: 'Invite people' })
    await expect(dialog).toBeVisible()
    await expect(dialog.getByRole('textbox', { name: 'Email' })).toBeFocused()
    expect(await axeProblems(page, 'dialog')).toBe('')
    await page.keyboard.type('ana@example.com')
    await page.keyboard.press('Escape')
    await expect(dialog).toBeHidden()
    await expect(invite).toBeFocused()

    // Sending the invite closes it and says so in a toast, in the polite live region
    await page.keyboard.press('Enter')
    await dialog.getByRole('textbox', { name: 'Email' }).fill('ana@example.com')
    await page.getByRole('button', { name: 'Send invite' }).click()
    await expect(dialog).toBeHidden()
    await expect(page.locator('.ui-toasts[role="status"] .ui-toast')).toContainText('Invited ana@example.com.')
    console.log(`[focus-diag] after the toast: ${JSON.stringify(await page.evaluate(() => ({ hasFocus: document.hasFocus(), active: (document.activeElement?.outerHTML ?? 'none').slice(0, 120) })))}`)

    // The popover: Enter opens it with focus inside, the arrow keys pick, which closes it on its button
    const range = page.getByRole('button', { name: 'Last 6 weeks' })
    await range.focus()
    await page.keyboard.press('Enter')
    await expect(page.getByRole('dialog', { name: 'Date range' })).toBeVisible()
    // DIAG (scratch, branch only): where focus is on the macOS runner
    const focusState = async (when: string) => {
      const doc = await page.evaluate(() => ({ hasFocus: document.hasFocus(), active: (document.activeElement?.outerHTML ?? 'none').slice(0, 160), visibility: document.visibilityState }))
      const wins = await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().map(w => ({ id: w.id, title: w.getTitle(), focused: w.isFocused(), visible: w.isVisible(), url: w.webContents.getURL().slice(0, 60) })))
      console.log(`[focus-diag] ${when}: ${JSON.stringify(doc)} windows ${JSON.stringify(wins)}`)
    }
    await focusState('popover open')
    await page.waitForTimeout(1_000)
    await focusState('1 s later')
    await expect(page.getByRole('radio', { name: 'Last 6 weeks' })).toBeFocused()
    expect(await axeProblems(page, '.ui-popover')).toBe('')
    await page.keyboard.press('ArrowDown')
    await expect(page.getByRole('dialog', { name: 'Date range' })).toHaveCount(0)
    await expect(page.getByRole('button', { name: 'Last 12 weeks' })).toBeFocused()

    // The tooltip shows on focus and Escape hides it
    await page.getByRole('button', { name: 'Export' }).focus()
    await expect(page.getByRole('tooltip')).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(page.getByRole('tooltip')).toBeHidden()

    // Tabs move with the arrow keys and show their panel
    await page.getByRole('tab', { name: 'Accounts' }).focus()
    await page.keyboard.press('ArrowRight')
    await expect(page.getByRole('tab', { name: 'Settings' })).toHaveAttribute('aria-selected', 'true')
    await expect(page.getByLabel('Workspace name')).toBeVisible()
    expect(await axeProblems(page, '.ui-tabs')).toBe('')
    expect(rendered.findings).toEqual([])
  } finally {
    await rendered.close()
  }
  expect(pageErrors).toEqual([])
})
