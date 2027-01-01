/** The addresses of the Console as people have them: from a mail with a sign too many, cut off, opened without a session, and left with "back" (#1639). */
import type { Page } from '@playwright/test'
import { expectAccessible } from './support/axe.ts'
import { expect, test } from './support/bench.ts'
import { fits } from './support/fits.ts'

const h1 = (page: Page) => page.getByRole('heading', { level: 1 })
const main = (page: Page) => page.getByRole('main')

test('a link with a sign too many, or in capital letters, opens its approval, question, result and run', async ({ page, context, bench }) => {
  const role = `lead-${crypto.randomUUID().slice(0, 8)}`
  const { id: approval, run } = await bench.tell('ask', { role, caseKey: 'INV-link', title: 'Pay the linked invoice' })
  const { id: question } = await bench.tell('question', { role, caseKey: 'INV-asked' })
  const { id: unknown } = await bench.tell('unknown', { caseKey: 'LOST-link' })
  await bench.signInAs(context, 'Mia', { finance: ['operator', role] })
  const titles = { [`inbox/${approval}`]: 'Pay the linked invoice', [`inbox/${question}`]: 'Which address is right?', [`inbox/unknown/${unknown}`]: 'Did “book-refund” happen?', [`runs/${run}`]: 'INV-link' }
  for (const [path, title] of Object.entries(titles)) {
    const id = path.slice(path.lastIndexOf('/') + 1)
    for (const wrong of [id, `${id}.`, `${id})`, `${id}%3E`, `${id},`, `${id}%20`, `${id}%3Futm_source=chat`, id.toUpperCase()]) {
      await page.goto(`${bench.address}/areas/finance/${path.replace(id, wrong)}`)
      await expect(h1(page), wrong).toHaveText(title)
      await expect(main(page).getByRole('alert')).toHaveCount(0)
    }
  }
})

test('"back" leads the keyboard to the link through which the person went, and a new page begins at its heading', async ({ page, context, bench }) => {
  const mark = crypto.randomUUID().slice(0, 8)
  const { id: outer } = await bench.tell('run', { caseKey: `${mark} outer`, isOver: false })
  for (let n = 1; n <= 3; n++) await bench.tell('run', { caseKey: `${mark} inner ${n}`, parentRunId: outer })
  for (let n = 1; n <= 30; n++) await bench.tell('run', { caseKey: `${mark} ${String(n).padStart(2, '0')}` })
  await bench.signInAs(context, 'Mia', { finance: ['operator'] })
  await page.goto(`${bench.address}/areas/finance/runs?search=${mark}`)
  const link = main(page).getByRole('link', { name: `${mark} 04` })
  await link.focus()
  const place = await link.boundingBox()
  await page.keyboard.press('Enter')
  await expect(h1(page)).toHaveText(`${mark} 04`)
  await expect(h1(page)).toBeFocused()
  await page.goBack()
  await expect(h1(page)).toHaveText('Runs')
  await expect(link).toBeFocused()
  await expect(link).toBeInViewport()
  expect(Math.abs((await link.boundingBox())!.y - place!.y)).toBeLessThan(30)
  // the keyboard goes on from there
  await page.keyboard.press('Tab')
  await expect(link).not.toBeFocused()
  await expect(main(page).locator(':focus')).toHaveCount(1)

  // forward is no way back: the page begins at its heading
  await page.goForward()
  await expect(h1(page)).toHaveText(`${mark} 04`)
  await expect(h1(page)).toBeFocused()
  // from the menu there is no link in the page
  await page.getByRole('navigation').getByRole('link', { name: 'Inbox' }).first().focus()
  await page.keyboard.press('Enter')
  await expect(h1(page)).toHaveText('Inbox')
  await page.goBack()
  await expect(h1(page)).toHaveText(`${mark} 04`)
  await expect(h1(page)).toBeFocused()
})

test('a link to a list that was cut off says that a part may be missing, in both languages', async ({ page, context, bench }) => {
  await bench.signInAs(context, 'Mia', { finance: ['operator'] })
  for (const path of ['runs?before=0199a3', 'inbox?after=0199a3', 'releases?before=0199a3']) {
    await page.goto(`${bench.address}/areas/finance/${path}`)
    await expect(main(page).getByRole('alert'), path).toContainText('If you came by a link, a part of it may be missing')
    await expect(main(page).getByRole('alert')).toContainText('Number for the people who run this')
  }
  await expectAccessible(page)
  await page.getByRole('combobox', { name: 'Language' }).selectOption('Deutsch')
  await expect(main(page).getByRole('alert')).toContainText('fehlt vielleicht ein Teil davon')
})

test('a page to print that is opened without a session: words and a way in place of JSON, and after the sign-in its answer', async ({ page, context, bench }) => {
  const { id } = await bench.tell('run', { caseKey: 'INV-print' })
  const path = `/api/v1/areas/finance/runs/${id}/decision/page?language=de`
  expect((await page.goto(`${bench.address}${path}`))!.status()).toBe(401)
  await expect(h1(page)).toHaveText('Sign in to see this page')
  await expectAccessible(page)
  await page.setViewportSize({ width: 320, height: 640 })
  await fits(page)
  await page.getByRole('link', { name: 'Sign in' }).click()
  // the browser remembers for a day where the person wanted to go
  const [kept] = (await context.cookies(bench.address)).filter(({ name }) => name.includes('-try-'))
  expect(kept!.expires - Date.now() / 1000).toBeGreaterThan(23 * 3600)
  await page.getByRole('link', { name: /Olivia Owner/ }).or(page.getByRole('button', { name: /Olivia Owner/ })).click()
  await expect(page).toHaveURL(`${bench.address}${path}`)
  // whom the role does not let read it
  await expect(h1(page)).toHaveText('Your role does not allow this')
  await expect(page.getByText('Only an operator, an auditor')).toBeVisible()
  await expectAccessible(page)
  await fits(page)
  await page.getByRole('link', { name: 'Go to the first page' }).click()
  await expect(page).toHaveURL(new RegExp(`^${bench.address}/areas/`))
})

test('the same pages in German, for whoever has a German browser', async ({ browser, bench }) => {
  const context = await browser.newContext({ locale: 'de-DE' })
  const page = await context.newPage()
  await page.goto(`${bench.address}/api/v1/areas/finance/runs`)
  await expect(h1(page)).toHaveText('Melden Sie sich an, um diese Seite zu sehen')
  await expect(page.locator('html')).toHaveAttribute('lang', 'de')
  await expect(page.getByRole('link', { name: 'Anmelden' })).toBeVisible()
  await context.close()
})

test('a search that is too long to be remembered over the sign-in opens its list, and never an error', async ({ page, bench }) => {
  await page.goto(`${bench.address}/areas/finance/runs?search=${'票'.repeat(400)}&state=done`)
  await page.getByRole('link', { name: 'Sign in' }).click()
  await page.getByRole('link', { name: /Olivia Owner/ }).or(page.getByRole('button', { name: /Olivia Owner/ })).click()
  await expect(page).toHaveURL(new RegExp(`^${bench.address}/areas/finance/runs$`))
})

test('a link from a colleague: somebody with another role reads for which role the page is, which one they have, and as whom they are signed in', async ({ browser, bench }) => {
  const { id: run } = await bench.tell('run', { caseKey: 'INV-sent' })
  const opened = async (roles: string[], path: string, area = 'finance') => {
    const context = await browser.newContext({ locale: 'en-GB' })
    const { id } = await bench.signInAs(context, 'Lee', roles.length ? { [area]: roles } : { sales: ['operator'] })
    const page = await context.newPage()
    await page.goto(`${bench.address}/areas/${area}/${path}`)
    return { page, context, id, email: `${id}@acme.test` }
  }
  const other = await opened(['approver', 'finance-lead'], 'new-parts?part=files')
  await expect(h1(other.page)).toHaveText('Your role does not show this page')
  await expect(other.page).toHaveTitle(/^Your role does not show this page/)
  await expect(main(other.page)).toContainText('The page “New parts” is for people with the role “Auditor” or “Administrator” in the area “Finance”.')
  await expect(main(other.page)).toContainText('You have other roles there: “Approver” and “finance lead”.')
  await expect(main(other.page)).toContainText(other.email)
  await expectAccessible(other.page)
  await other.page.setViewportSize({ width: 320, height: 640 })
  await fits(other.page)
  // somebody gives them the role, and the same address shows the page
  await bench.tell('role', { person: other.id, area: 'finance', role: 'auditor' })
  await other.page.reload()
  await expect(h1(other.page)).toHaveText('New parts')
  await other.context.close()

  // a page that they have, with a part that is not for them
  const part = await opened(['builder'], `quality/tests/${crypto.randomUUID()}`, 'arietta')
  await expect(main(part.page)).toContainText(`Your role does not allow this.It is for people with the role “Operator” or “Auditor”. You are signed in as ${part.email}.`)
  await part.context.close()

  // what is not theirs to know: whether there is such a run, and such an area
  const nobody = await opened([], `runs/${run}`)
  await expect(h1(nobody.page)).toHaveText('There is no such area, or you have no role in it')
  await expect(main(nobody.page)).toContainText(`You are signed in as ${nobody.email}. If somebody sent you this address, tell them what you read here.`)
  await expect(main(nobody.page)).not.toContainText('Finance')
  await nobody.page.goto(`${bench.address}/areas/sales/runs/${run}`)
  await expect(main(nobody.page)).toContainText('This does not exist, or you may not see it.')
  await expect(main(nobody.page)).toContainText(`You are signed in as ${nobody.email}.`)
  await nobody.context.close()
})
