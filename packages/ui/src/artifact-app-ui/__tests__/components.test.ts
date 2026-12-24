/**
 * ART-69 (#311): every component of `@nexgile/ui` draws the kit:ui.css markup it promises, and the
 * inputs and overlays work from the keyboard. The scenarios (`harness.tsx`) are an app bundled against
 * the kit's built modules only (kit:app/nexgile-ui.mjs among them), run in Chromium under a policy with
 * no network and no eval. Skipped where no Chromium is installed.
 */
import { afterAll, beforeAll, describe, expect, it } from 'bun:test'
import * as path from 'node:path'
import { appPage, bundleApp, launchChromium, type Browser } from './support.ts'
import { releaseTestBrowser } from '../../../../shared/src/artifacts/__tests__/test-browser.ts'

type Page = import('playwright').Page
// The callbacks below run in the page; the test has no DOM of its own.
declare const window: { __mount: (name: string) => void; __log: unknown[][]; __toast: (message: string, options?: object) => number }
declare const document: any
declare function getComputedStyle(element: unknown): any

let browser: Browser | null = null
let html = ''
const problems: string[] = []

beforeAll(async () => {
  browser = await launchChromium()
  if (browser) html = await appPage(await bundleApp(path.join(import.meta.dir, 'harness.tsx')))
})
afterAll(async () => {
  await releaseTestBrowser(browser)
})

/** A fresh page with one scenario drawn; errors and refused loads are collected for the last test. */
async function mount(name: string): Promise<Page> {
  const page = await browser!.newPage({ viewport: { width: 1024, height: 800 } })
  page.setDefaultTimeout(3000)
  page.on('pageerror', error => problems.push(`${name}: ${error.message}`))
  page.on('console', message => {
    if (message.type() === 'error') problems.push(`${name}: ${message.text()}`)
  })
  page.on('request', request => {
    if (!/^(data|about):/.test(request.url())) problems.push(`${name}: request ${request.url()}`)
  })
  await page.setContent(html)
  await page.evaluate(scenario => window.__mount(scenario), name)
  await page.waitForTimeout(30)
  return page
}

const log = (page: Page) => page.evaluate(() => window.__log)
/** The element with focus: its own id when the test gave it one, else its words. */
const focused = (page: Page) =>
  page.evaluate(() => {
    const element = document.activeElement
    return element?.id && !element.id.startsWith(':') ? element.id : element?.textContent?.trim() || element?.tagName
  })
const attr = (page: Page, selector: string, name: string) => page.locator(selector).first().getAttribute(name)

/** Runs `body` with a page of `name` drawn, and closes the page after. */
function scenario(name: string, title: string, body: (page: Page) => Promise<void>) {
  it(`${name}: ${title}`, async () => {
    if (!browser) return
    const page = await mount(name)
    try {
      await body(page)
    } finally {
      await page.close()
    }
  }, 20_000)
}

describe('@nexgile/ui layout (ART-69)', () => {
  scenario('Container', 'is the page width, narrow when asked', async page => {
    expect(await attr(page, '#plain', 'class')).toBe('ui-container')
    expect(await attr(page, '#narrow', 'class')).toBe('ui-container ui-container--narrow')
  })
  scenario('Section', 'has its tone and a heading of eyebrow, title and lead', async page => {
    expect(await attr(page, '#section', 'class')).toBe('ui-section ui-section--alt ui-section--tight')
    expect(await page.locator('#section > .ui-container > *').evaluateAll(nodes => nodes.map(node => node.className))).toEqual(['ui-section-head', ''])
    expect(await page.locator('#section .ui-section-head > *').evaluateAll(nodes => nodes.map(node => `${node.tagName}.${node.className}`))).toEqual(['P.ui-eyebrow', 'H2.ui-h2', 'P.ui-lead'])
  })
  scenario('SectionActions', 'draws actions beside the heading, under it when centred, and never as an attribute (#339)', async page => {
    expect(await page.locator('#beside > .ui-container > .ui-section-bar > *').evaluateAll(nodes => nodes.map(node => node.className))).toEqual(['ui-section-head', 'ui-row ui-section-actions'])
    expect(await page.locator('#beside .ui-section-actions button').textContent()).toBe('Add habit')
    expect(await page.locator('#centred .ui-section-head > *').evaluateAll(nodes => nodes.map(node => `${node.tagName}.${node.className}`))).toEqual(['H2.ui-h2', 'DIV.ui-row ui-section-actions'])
    expect(await page.locator('#centred .ui-section-actions .ui-badge').textContent()).toBe('New')
    expect(await page.locator('#alone .ui-section-actions button').textContent()).toBe('Only actions')
    expect(await page.locator('#none .ui-section-actions').count()).toBe(0)
    expect(await page.locator('#none .ui-section-head > *').count()).toBe(1)
    for (const id of ['beside', 'centred', 'alone', 'none']) expect(await attr(page, `#${id}`, 'actions')).toBeNull()
  })
  scenario('Grid', 'sets columns or a minimum width, and the gap from the style', async page => {
    expect(await attr(page, '#fixed', 'class')).toBe('ui-grid')
    expect(await attr(page, '#fixed', 'style')).toBe('--cols: 4; --gap: var(--space-3);')
    expect(await attr(page, '#auto', 'class')).toBe('ui-grid-auto')
    expect(await attr(page, '#auto', 'style')).toBe('--min: 180px;')
  })
  scenario('Stack', 'stacks with a gap of the style', async page => {
    expect(await attr(page, '#stack', 'class')).toBe('ui-stack')
    expect(await page.locator('#stack').evaluate(node => getComputedStyle(node).rowGap)).toBe(await page.evaluate(() => getComputedStyle(document.body).getPropertyValue('--space-6').trim()))
  })
  scenario('Row', 'puts children side by side, pushed apart', async page => {
    expect(await attr(page, '#row', 'class')).toBe('ui-row ui-row--between')
    expect(await page.locator('#row').evaluate(node => getComputedStyle(node).columnGap)).toBe('20px')
  })
})

describe('@nexgile/ui content (ART-69)', () => {
  scenario('Card', 'has a head with its title, description and actions', async page => {
    expect(await page.locator('#card').evaluate(node => `${node.tagName}.${node.className}`)).toBe('SECTION.ui-card ui-card--raised')
    expect(await page.locator('#card .ui-card-title').textContent()).toBe('Revenue')
    expect(await page.locator('#card .ui-card-head .ui-badge').textContent()).toBe('Live')
  })
  scenario('Kpi', 'shows the label, the value and unit, and the change with its trend read out', async page => {
    expect(await attr(page, '#kpis', 'style')).toBe('--min: 200px;')
    expect(await attr(page, '#kpi', 'class')).toBe('ui-kpi ui-kpi--bar')
    expect(await page.locator('#kpi .ui-kpi-value').textContent()).toBe('12,480users')
    const delta = page.locator('#kpi .ui-delta')
    expect([await delta.getAttribute('data-tone'), await delta.getAttribute('data-trend'), await delta.textContent()]).toEqual(['good', 'up', 'Up +8.2%'])
  })
  scenario('Badge', 'takes a tone, a dot and an outline', async page => {
    expect([await attr(page, '#good', 'class'), await attr(page, '#good', 'data-tone')]).toEqual(['ui-badge ui-badge--dot', 'good'])
    expect(await attr(page, '#plain', 'data-tone')).toBeNull()
    expect(await attr(page, '#outline', 'class')).toBe('ui-badge ui-badge--outline')
  })
  scenario('Callout', 'has a tone, a title and its text in a paragraph', async page => {
    expect(await attr(page, '#callout', 'data-tone')).toBe('warn')
    expect(await page.locator('#callout > *').evaluateAll(nodes => nodes.map(node => `${node.className}:${node.textContent}`))).toEqual(['ui-callout-title:Check the dates', ':Two invoices share a number.'])
  })
  scenario('Table', 'sorts by a header button, with the mouse and the keyboard, and says how in aria-sort', async page => {
    const names = () => page.locator('#table tbody tr td:first-child').allTextContents()
    expect(await names()).toEqual(['Northwind', 'Acme', 'Globex'])
    expect(await page.locator('#table caption').textContent()).toBe('Invoices')
    expect(await attr(page, '#table table', 'class')).toBe('ui-table ui-table--zebra ui-table--compact ui-table--sortable')
    await page.getByRole('button', { name: 'Amount' }).click()
    expect(await page.locator('#table tbody tr td:nth-child(2)').allTextContents()).toEqual(['$90', '$310', '$1200'])
    expect(await attr(page, 'th:nth-child(2)', 'aria-sort')).toBe('ascending')
    expect(await attr(page, 'th:nth-child(1)', 'aria-sort')).toBe('none')
    expect(await attr(page, 'th:nth-child(3)', 'aria-sort')).toBeNull()
    // Keyboard: the header button takes focus and Enter sorts
    await page.getByRole('button', { name: 'Customer' }).focus()
    await page.keyboard.press('Enter')
    expect(await names()).toEqual(['Acme', 'Globex', 'Northwind'])
    await page.keyboard.press('Space')
    expect(await names()).toEqual(['Northwind', 'Globex', 'Acme'])
    expect(await attr(page, 'th:nth-child(1)', 'aria-sort')).toBe('descending')
    expect(await log(page)).toEqual([
      ['sort', 'amount', 'ascending'],
      ['sort', 'name', 'ascending'],
      ['sort', 'name', 'descending'],
    ])
  })
  scenario('TableEmpty', 'shows its empty line across the columns when there are no rows', async page => {
    expect(await page.locator('#table tbody td').textContent()).toBe('No invoices yet.')
  })
  scenario('Tabs', 'move with the arrow keys, Home and End, skipping a disabled tab, with one in the Tab order', async page => {
    const selected = () => page.locator('[role="tab"][aria-selected="true"]').textContent()
    const visible = () => page.locator('[role="tabpanel"]:not([hidden])').textContent()
    expect(await page.getByRole('tablist').getAttribute('aria-label')).toBe('Report views')
    expect([await selected(), await visible()]).toEqual(['Summary', 'Summary panel'])
    expect(await page.locator('[role="tab"]').evaluateAll(tabs => tabs.map(tab => tab.getAttribute('tabindex')))).toEqual(['0', '-1', '-1', '-1'])
    await page.locator('[role="tab"]').first().focus()
    await page.keyboard.press('ArrowRight')
    expect([await selected(), await visible(), await focused(page)]).toEqual(['Details', 'Details panel', 'Details'])
    await page.keyboard.press('ArrowRight')
    expect(await selected()).toBe('Notes')
    await page.keyboard.press('ArrowRight')
    expect(await selected()).toBe('Summary')
    await page.keyboard.press('End')
    expect(await selected()).toBe('Notes')
    await page.keyboard.press('Home')
    expect(await selected()).toBe('Summary')
    await page.keyboard.press('ArrowLeft')
    expect(await focused(page)).toBe('Notes')
    // The panel is labelled by its tab, and Tab goes from the tab to the panel
    const panel = page.locator('[role="tabpanel"]:not([hidden])')
    expect(await page.locator(`#${(await panel.getAttribute('aria-labelledby'))!.replace(/:/g, '\\:')}`).textContent()).toBe('Notes')
    await page.locator('[role="tab"]').getByText('Details').click()
    expect(await log(page)).toEqual([['tab', 'details'], ['tab', 'notes'], ['tab', 'summary'], ['tab', 'notes'], ['tab', 'summary'], ['tab', 'notes'], ['tab', 'details']])
  })
  scenario('Accordion', 'opens a part with Enter or Space on its title, one at a time', async page => {
    const open = () => page.locator('#accordion details').evaluateAll(parts => parts.map(part => (part as { open: boolean }).open))
    // The part opened by the key closes the other only once its toggle event (a task of its own) has run and React
    // has drawn again: 30 ms was not always enough on the macOS runner (DSK-12), so wait for the state, up to 2 s
    const settled = (want: boolean[]) => page.waitForFunction(
      w => [...document.querySelectorAll('#accordion details')].map(part => (part as HTMLDetailsElement).open).join() === w.join(),
      want, { timeout: 2_000 },
    ).catch(() => {})
    expect(await open()).toEqual([true, false])
    await page.locator('summary').nth(1).focus()
    await page.keyboard.press('Enter')
    await settled([false, true])
    expect(await open()).toEqual([false, true])
    await page.keyboard.press('Space')
    await settled([false, false])
    expect(await open()).toEqual([false, false])
    expect(await page.locator('.ui-accordion-body').first().textContent()).toBe('Everything in the plan.')
  })
  scenario('Progress', 'is a progressbar with its value, clamped, read out as written', async page => {
    const bar = page.locator('#progress')
    expect([await bar.getAttribute('role'), await bar.getAttribute('aria-label'), await bar.getAttribute('aria-valuenow'), await bar.getAttribute('aria-valuemax'), await bar.getAttribute('aria-valuetext'), await bar.getAttribute('data-tone')]).toEqual([
      'progressbar',
      'Storage used',
      '42',
      '60',
      '42 of 60 GB',
      'warn',
    ])
    expect(await bar.getAttribute('style')).toBe('--value: 70;')
    expect(await attr(page, '#over', 'aria-valuenow')).toBe('100')
  })
  scenario('Avatar', 'draws initials, names the person, and groups avatars', async page => {
    expect([await attr(page, '#ana', 'role'), await attr(page, '#ana', 'aria-label'), await page.locator('#ana').textContent()]).toEqual(['img', 'Ana María López', 'AM'])
    expect([await attr(page, '#group', 'class'), await attr(page, '#group', 'role'), await attr(page, '#group', 'aria-label')]).toEqual(['ui-avatars', 'group', 'Assigned to'])
    expect(await page.locator('#group .ui-avatar').nth(1).evaluate(node => getComputedStyle(node).width)).toBe('48px')
  })
  scenario('EmptyState', 'says what is missing and offers one action', async page => {
    expect(await page.locator('#empty > *').evaluateAll(nodes => nodes.map(node => node.className))).toEqual(['ui-empty-title', '', 'ui-btn ui-btn--primary'])
  })
})

describe('@nexgile/ui inputs (ART-69)', () => {
  scenario('Button', 'is a button, not a submit; Enter and Space press it; busy ignores presses', async page => {
    expect(await attr(page, '#primary', 'class')).toBe('ui-btn ui-btn--primary')
    expect(await attr(page, '#small', 'class')).toBe('ui-btn ui-btn--ghost ui-btn--sm')
    expect(await attr(page, '#in-form', 'type')).toBe('button')
    await page.locator('#primary').focus()
    await page.keyboard.press('Enter')
    await page.keyboard.press('Space')
    await page.locator('#busy').click()
    await page.locator('#in-form').click()
    expect(await attr(page, '#busy', 'aria-busy')).toBe('true')
    expect(await page.locator('#busy .ui-spinner').count()).toBe(1)
    expect(await log(page)).toEqual([
      ['click', 'primary'],
      ['click', 'primary'],
    ])
  })
  for (const name of ['Input', 'Field', 'Label'] as const) {
    scenario(name, 'a field wires its label, hint and error to the control, and marks it invalid', async page => {
      const email = page.getByLabel('Email')
      expect(await email.getAttribute('class')).toBe('ui-input')
      expect(await email.getAttribute('required')).toBe('')
      const hintId = (await email.getAttribute('aria-describedby'))!
      expect(await page.locator(`[id="${hintId}"]`).textContent()).toBe('We only use it to send the receipt.')
      expect(await email.getAttribute('aria-invalid')).toBeNull()
      await email.focus()
      await page.keyboard.type('ana')
      expect(await email.getAttribute('aria-invalid')).toBe('true')
      const described = (await email.getAttribute('aria-describedby'))!.split(' ')
      expect(described).toHaveLength(2)
      expect(await page.locator(`[id="${described[1]}"]`).textContent()).toBe('Write an email address, like ana@example.com.')
      await page.keyboard.type('@example.com')
      expect(await email.getAttribute('aria-invalid')).toBeNull()
      expect(await page.locator('.ui-field--required .ui-error').textContent()).toBe('')
      // A prefix and a suffix put the box in a group; the field's label still names the input by its own id
      const budget = page.getByLabel('Budget')
      expect([await budget.getAttribute('id'), await budget.getAttribute('class')]).toEqual(['budget', 'ui-input ui-num'])
      expect(await page.locator('.ui-input-group > .ui-input-addon').allTextContents()).toEqual(['$', 'USD'])
      // A Label names its control and marks it required without reading the mark out
      expect(await page.getByLabel('Free text').getAttribute('id')).toBe('free')
      expect(await page.locator('label.ui-label [aria-hidden="true"]').textContent()).toBe(' *')
    })
  }
  scenario('Textarea', 'is a several-line box, invalid with its field error', async page => {
    const notes = page.getByLabel('Notes')
    expect([await notes.getAttribute('class'), await notes.getAttribute('aria-invalid')]).toEqual(['ui-textarea', 'true'])
    await notes.focus()
    await page.keyboard.type('a')
    await page.keyboard.press('Enter')
    await page.keyboard.type('b')
    expect((await log(page)).at(-1)).toEqual(['notes', 'a\nb'])
  })
  scenario('Select', 'is the browser list: the arrow keys pick, and onValueChange says what', async page => {
    const plan = page.getByLabel('Plan')
    expect([await plan.getAttribute('class'), await plan.inputValue()]).toEqual(['ui-select', 'team'])
    if (process.platform === 'darwin') {
      // On macOS the arrow keys open the list (the system's own convention) and leave the value: pick from it as a click does
      await plan.selectOption('business')
    } else {
      await plan.focus()
      await page.keyboard.press('ArrowDown')
    }
    expect(await plan.inputValue()).toBe('business')
    expect(await log(page)).toEqual([['plan', 'business']])
  })
  scenario('Checkbox', 'is ticked with Space, the row is its label, and mixed reads as mixed', async page => {
    const terms = page.getByLabel('I agree to the terms')
    expect(await page.locator('#terms').evaluate(node => node.parentElement.className)).toBe('ui-checkbox')
    await terms.focus()
    await page.keyboard.press('Space')
    expect(await terms.isChecked()).toBe(true)
    await page.getByText('I agree to the terms').click()
    expect(await terms.isChecked()).toBe(false)
    expect(await log(page)).toEqual([
      ['terms', true],
      ['terms', false],
    ])
    expect([await page.locator('#some').evaluate(node => node.indeterminate), await attr(page, '#some', 'aria-checked')]).toEqual([true, 'mixed'])
  })
  scenario('Switch', 'has the switch role and switches with Space', async page => {
    const yearly = page.getByRole('switch', { name: 'Billed yearly' })
    expect(await yearly.isChecked()).toBe(true)
    await yearly.focus()
    await page.keyboard.press('Space')
    expect(await yearly.isChecked()).toBe(false)
    expect(await page.locator('#yearly').evaluate(node => node.parentElement.className)).toBe('ui-switch')
    expect(await log(page)).toEqual([['yearly', false]])
  })
  scenario('Slider', 'moves with the arrow keys, Home and End, and reads its value out as written', async page => {
    const seats = page.getByLabel('Seats')
    expect([await seats.getAttribute('type'), await seats.getAttribute('class'), await seats.inputValue(), await seats.getAttribute('aria-valuetext')]).toEqual(['range', 'ui-range', '10', '10 seats'])
    await seats.focus()
    await page.keyboard.press('ArrowRight')
    await page.keyboard.press('ArrowRight')
    expect([await seats.inputValue(), await seats.getAttribute('aria-valuetext')]).toEqual(['12', '12 seats'])
    await page.keyboard.press('End')
    expect(await seats.inputValue()).toBe('50')
    await page.keyboard.press('Home')
    expect(await seats.inputValue()).toBe('1')
    expect(await log(page)).toEqual([['seats', 11], ['seats', 12], ['seats', 50], ['seats', 1]])
  })
  scenario('RadioGroup', 'is a labelled radiogroup; the arrow keys pick, skipping a disabled choice', async page => {
    const group = page.getByRole('radiogroup', { name: 'Billing' })
    expect(await group.count()).toBe(1)
    expect(await page.getByLabel('Monthly').isChecked()).toBe(true)
    await page.getByLabel('Monthly').focus()
    await page.keyboard.press('ArrowDown')
    expect(await page.getByRole('radio', { name: /Yearly/ }).isChecked()).toBe(true)
    await page.keyboard.press('ArrowDown')
    expect(await page.getByLabel('Monthly').isChecked()).toBe(true)
    expect(await log(page)).toEqual([['billing', 'yearly'], ['billing', 'monthly']])
    const hint = (await group.getAttribute('aria-describedby'))!
    expect(await page.locator(`[id="${hint}"]`).textContent()).toBe('You can change it later.')
  })
})

describe('@nexgile/ui overlays (ART-69)', () => {
  scenario('Dialog', 'opens from its button with focus inside, keeps Tab inside, and Escape returns focus', async page => {
    const dialog = page.getByRole('dialog', { name: 'Edit the plan' })
    expect(await dialog.isVisible()).toBe(false)
    expect(await attr(page, '#open-dialog', 'aria-haspopup')).toBe('dialog')
    await page.locator('#open-dialog').focus()
    await page.keyboard.press('Enter')
    expect(await dialog.isVisible()).toBe(true)
    expect(await attr(page, '#open-dialog', 'aria-expanded')).toBe('true')
    expect(await focused(page)).toBe('seats')
    expect(await page.locator('dialog').evaluate(node => [node.open, node.matches(':modal'), node.className])).toEqual([true, true, 'ui-modal'])
    // The page behind is out of reach: Tab goes round the dialog's own parts
    const seen = new Set<string>()
    for (let i = 0; i < 6; i++) {
      await page.keyboard.press('Tab')
      seen.add(String(await focused(page)))
    }
    expect(seen.has('before') || seen.has('open-dialog')).toBe(false)
    // A field that says `cancel`, as a file field does when its chooser is closed, is not the dialog's own cancel
    await page.locator('#seats').dispatchEvent('cancel')
    await page.waitForTimeout(30)
    expect(await dialog.isVisible()).toBe(true)
    await page.keyboard.press('Escape')
    await page.waitForTimeout(30)
    expect(await dialog.isVisible()).toBe(false)
    expect(await focused(page)).toBe('open-dialog')
    // The footer's buttons close it through `close`; a click on the backdrop closes it too
    await page.locator('#open-dialog').click()
    await page.locator('#save').click()
    await page.waitForTimeout(30)
    expect(await dialog.isVisible()).toBe(false)
    await page.locator('#open-dialog').click()
    await page.mouse.click(5, 5)
    await page.waitForTimeout(30)
    expect(await dialog.isVisible()).toBe(false)
    await page.locator('#open-dialog').click()
    await page.getByRole('button', { name: 'Close' }).click()
    await page.waitForTimeout(30)
    expect(await dialog.isVisible()).toBe(false)
    expect(await log(page)).toEqual([['dialog', true], ['dialog', false], ['dialog', true], ['saved'], ['dialog', false], ['dialog', true], ['dialog', false], ['dialog', true], ['dialog', false]])
  })
  scenario('Popover', 'opens with Enter, takes focus, closes with Escape back on its button, and on a click outside', async page => {
    const trigger = page.locator('#filters')
    expect([await trigger.getAttribute('aria-haspopup'), await trigger.getAttribute('aria-expanded')]).toEqual(['dialog', 'false'])
    await trigger.focus()
    await page.keyboard.press('Enter')
    const panel = page.getByRole('dialog', { name: 'Filters' })
    expect(await panel.isVisible()).toBe(true)
    expect(await trigger.getAttribute('aria-expanded')).toBe('true')
    expect(await panel.getAttribute('id')).toBe(await trigger.getAttribute('aria-controls'))
    expect(await focused(page)).toBe('only-open')
    // Placed under its button, inside the window, in the body (no box clips it)
    const [box, button] = await Promise.all([panel.boundingBox(), trigger.boundingBox()])
    expect(box!.y).toBeGreaterThanOrEqual(button!.y + button!.height)
    expect(await panel.evaluate(node => node.parentElement === document.body)).toBe(true)
    await page.keyboard.press('Escape')
    expect(await panel.count()).toBe(0)
    expect(await focused(page)).toBe('filters')
    await trigger.click()
    await page.locator('#elsewhere').click()
    expect(await panel.count()).toBe(0)
    // Tab past its last part closes it and goes back to the button; `close` from inside does too
    await trigger.click()
    await page.keyboard.press('Tab')
    expect(await focused(page)).toBe('apply')
    await page.keyboard.press('Tab')
    expect([await panel.count(), await focused(page)]).toEqual([0, 'filters'])
    await trigger.click()
    await page.locator('#apply').click()
    expect([await panel.count(), await focused(page)]).toEqual([0, 'filters'])
    expect(await log(page)).toEqual([['popover', true], ['popover', false], ['popover', true], ['popover', false], ['popover', true], ['popover', false], ['popover', true], ['popover', false]])
  })
  scenario('Tooltip', 'shows on focus, names itself in aria-describedby, and Escape hides it', async page => {
    const tip = page.getByRole('tooltip')
    expect(await tip.isVisible()).toBe(false)
    await page.locator('#copy').focus()
    expect(await tip.isVisible()).toBe(true)
    expect(await attr(page, '#copy', 'aria-describedby')).toBe(await tip.getAttribute('id'))
    await page.keyboard.press('Escape')
    expect(await tip.isVisible()).toBe(false)
    await page.locator('#copy').blur()
    await page.locator('#copy').hover()
    expect(await tip.isVisible()).toBe(true)
  })
  scenario('Toast', 'shows in a polite live region, closes by itself, and an error stays until closed', async page => {
    const region = page.locator('.ui-toasts')
    expect([await region.getAttribute('role'), await region.getAttribute('aria-live'), await region.textContent()]).toEqual(['status', 'polite', ''])
    await page.locator('#notify').click()
    expect(await page.locator('.ui-toast').count()).toBe(1)
    expect([await attr(page, '.ui-toast', 'data-tone'), await page.locator('.ui-toast .ui-notice-body').textContent()]).toEqual(['good', 'SavedSaved the plan.'])
    await page.waitForTimeout(600)
    expect(await page.locator('.ui-toast').count()).toBe(0)
    await page.locator('#fail').click()
    await page.waitForTimeout(600)
    expect(await attr(page, '.ui-toast', 'data-tone')).toBe('bad')
    await page.getByRole('button', { name: 'Dismiss' }).click()
    expect(await page.locator('.ui-toast').count()).toBe(0)
  })
  scenario('ToastAlone', 'adds a toaster to the page when the app has none', async page => {
    expect(await page.locator('.ui-toasts').count()).toBe(0)
    await page.locator('#notify').click()
    await page.waitForTimeout(120)
    expect(await page.locator('.ui-toasts[role="status"] .ui-toast').textContent()).toBe('Added to the list.×')
  })
})

describe('@nexgile/ui charts (ART-69)', () => {
  /** What a chart drew: series colours as drawn, the legend, the tip on hover, the table. */
  async function chartOf(page: Page, marks: string) {
    await page.waitForSelector(marks)
    return page.evaluate(selector => {
      const css = (name: string) => getComputedStyle(document.body).getPropertyValue(name).trim()
      const toRgb = (value: string) => {
        const probe = document.createElement('i')
        probe.style.color = value
        document.body.appendChild(probe)
        const rgb = getComputedStyle(probe).color
        probe.remove()
        return rgb
      }
      const marks = [...document.querySelectorAll(selector)]
      return {
        tokens: [toRgb(css('--chart-1')), toRgb(css('--chart-2'))],
        drawn: marks.map((mark: any) => {
          const style = getComputedStyle(mark)
          return mark.tagName === 'path' && style.fill !== 'none' && !mark.classList.contains('recharts-curve') ? style.fill : style.stroke
        }),
        legend: [...document.querySelectorAll('.ui-legend li')].map((item: any) => item.textContent),
        table: [...document.querySelectorAll('figure table tr')].map((row: any) => [...row.children].map((cell: any) => cell.textContent).join('|')),
        label: document.querySelector('figure')?.getAttribute('aria-label'),
      }
    }, marks)
  }

  async function hover(page: Page) {
    const surface = await page.locator('.recharts-surface').first().boundingBox()
    await page.mouse.move(surface!.x + surface!.width * 0.4, surface!.y + surface!.height / 2)
    await page.waitForSelector('.ui-chart-tip')
    return (await page.locator('.ui-chart-tip').innerText()).replace(/\s+/g, ' ')
  }

  scenario('LineChart', 'draws each series in the style chart colours, with a legend, a tip on hover and a table', async page => {
    const chart = await chartOf(page, '.recharts-line-curve')
    expect(chart.drawn).toEqual(chart.tokens)
    expect(chart.legend).toEqual(['visits', 'Sign-ups'])
    expect(chart.label).toBe('Visits and sign-ups')
    expect(chart.table).toEqual(['month|visits|Sign-ups', 'Jan|120|30', 'Feb|180|42', 'Mar|150|38', 'Apr|240|61'])
    expect(await hover(page)).toMatch(/^(Feb visits 180 Sign-ups 42|Mar visits 150 Sign-ups 38)$/)
  })
  scenario('BarChart', 'draws bars in the first chart colour, no legend for one series, a caption', async page => {
    const chart = await chartOf(page, '.recharts-bar-rectangle path')
    expect(new Set(chart.drawn)).toEqual(new Set([chart.tokens[0]]))
    expect(chart.drawn).toHaveLength(4)
    expect(chart.legend).toEqual([])
    expect(await page.locator('figcaption').textContent()).toBe('Source: analytics')
    expect(await hover(page)).toContain('Visits')
  })
  scenario('AreaChart', 'stacks the areas in the chart colours', async page => {
    const chart = await chartOf(page, '.recharts-area-curve')
    expect(chart.drawn).toEqual(chart.tokens)
    expect(chart.legend).toEqual(['visits', 'signups'])
  })
  scenario('PieChart', 'draws a slice per row in the chart colours, with a legend and a tip', async page => {
    const chart = await chartOf(page, '.recharts-pie-sector path')
    expect(chart.drawn.slice(0, 2)).toEqual(chart.tokens)
    expect(chart.drawn).toHaveLength(3)
    expect(chart.legend).toEqual(['Starter', 'Team', 'Business'])
    expect(chart.table).toEqual(['plan|count', 'Starter|40', 'Team|35', 'Business|25'])
    const sector = await page.locator('.recharts-pie-sector').first().boundingBox()
    await page.mouse.move(sector!.x + sector!.width / 2, sector!.y + 10)
    await page.waitForSelector('.ui-chart-tip')
    expect((await page.locator('.ui-chart-tip').innerText()).replace(/\s+/g, ' ')).toMatch(/^(Starter 40|Team 35|Business 25)$/)
  })
})

describe('@nexgile/ui in a sandboxed page', () => {
  it('logged no error and made no request in any scenario', () => {
    if (!browser) return
    expect(problems).toEqual([])
  })
})
