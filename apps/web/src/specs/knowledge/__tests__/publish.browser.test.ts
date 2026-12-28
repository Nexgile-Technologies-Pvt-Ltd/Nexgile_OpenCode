/**
 * KNW-3, in Chromium: publishing what somebody kept for themselves: into a folder or among the requirements, under another name when that one is
 * taken, with a reason when personal data is in it, and every refusal in words. And the place it is kept in, which is made with the first thing.
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { browserPage } from '../../../shell/__tests__/fixtures/browser-page'
import type { PublishPage } from './fixtures/publish-entry'

const fixture = await browserPage(join(import.meta.dir, 'fixtures/publish-entry.tsx'))

describe.skipIf(fixture.isMissing)('only you', () => {
  beforeAll(fixture.start, 120_000)
  afterAll(fixture.stop, 30_000)

  const did = (page: Page) => page.evaluate(() => (window as unknown as PublishPage).did)
  const start = (what: string, work: (page: Page) => Promise<void>, refuse: PublishPage['refuse'] = []) =>
    fixture.open(async (page) => {
      await page.evaluate((next) => void ((window as unknown as PublishPage).refuse = next), refuse)
      await page.getByRole('button', { name: `Open ${what}`, exact: true }).click()
      await work(page)
    })
  const publish = (page: Page) => page.locator('[data-knowledge-publish-save]').click()
  const isClosed = (page: Page) => page.locator('output', { hasText: 'closed' }).waitFor({ timeout: 5_000 })
  const places = (page: Page) => page.locator('[data-knowledge-move-places] label').evaluateAll((labels) => labels.map((label) => [...label.querySelectorAll('span')].map((part) => part.textContent).join(' - ')))
  const alert = (page: Page) => page.getByRole('alert')
  const text = (page: Page) => page.locator('[data-knowledge-publish-text]').innerText()

  describe('publishing', () => {
    test('says what happens, and what stays when pages are below it', async () => {
      await start('page', async (page) => {
        expect(await page.getByRole('dialog').getAttribute('aria-labelledby').then((id) => page.locator(`[id="${id}"]`).innerText())).toBe('Publish Ideas for payment')
        expect(await text(page)).toBe('Everybody here can read it from then on, and it cannot become private again. Nobody sees what you changed before.')
      })
      await start('page with pages', async (page) => {
        expect(await text(page)).toEndWith('What is below it stays with you: publish each page on its own.')
      })
    }, 60_000)

    test('at the top level unless another place is chosen; the fifth level takes it, too', async () => {
      await start('page', async (page) => {
        expect(await places(page)).toEqual(['The top level', 'Prices', 'Research', 'Interviews', 'Third', 'Fourth', 'Fifth'])
        expect(await page.getByRole('radio', { name: 'The top level' }).isChecked()).toBe(true)
        await publish(page)
        await isClosed(page)
        expect(await did(page)).toEqual([['publish', { to: { kind: 'knowledge', folderId: null } }]])
      })
      await start('page', async (page) => {
        await page.getByRole('searchbox', { name: 'Find a folder' }).fill('fifth')
        expect(await places(page)).toEqual(['Research / Interviews / Third / Fourth / Fifth'])
        // what was chosen is out of sight, so it does not count any more
        expect(await page.locator('[data-knowledge-publish-save]').isDisabled()).toBe(true)
        await page.getByRole('radio', { name: /Fifth/ }).check()
        await publish(page)
        await isClosed(page)
        expect(await did(page)).toEqual([['publish', { to: { kind: 'knowledge', folderId: 'f5' } }]])
      })
    }, 60_000)

    test('a page goes among the requirements, under one that holds more; a file does not', async () => {
      await start('page', async (page) => {
        await page.getByRole('radio', { name: 'Requirements', exact: true }).check()
        await page.getByRole('radio', { name: 'Payment' }).waitFor()
        expect(await places(page)).toEqual(['The top level', 'Basket', 'Basket merge', 'Rounding', 'Cents', 'Half a cent - Too deep', 'Payment'])
        expect(await page.getByRole('radio', { name: /Half a cent/ }).isDisabled()).toBe(true)
        await page.getByRole('searchbox', { name: 'Find a requirement' }).fill('merge')
        expect(await places(page)).toEqual(['Basket / Basket merge', 'Basket / Basket merge / Rounding', 'Basket / Basket merge / Rounding / Cents', 'Basket / Basket merge / Rounding / Cents / Half a cent - Too deep'])
        await page.getByRole('radio', { name: 'Basket / Basket merge', exact: true }).check()
        await publish(page)
        await isClosed(page)
        expect(await did(page)).toEqual([['requirements'], ['publish', { to: { kind: 'requirements', parentId: 'r2' } }]])
      })
      await start('file', async (page) => {
        expect(await page.getByRole('radio', { name: 'Requirements', exact: true }).count()).toBe(0)
      })
    }, 60_000)

    test('back from the requirements it goes to the top of Knowledge, not to the requirement that was chosen', async () => {
      await start('page', async (page) => {
        await page.getByRole('radio', { name: 'Requirements', exact: true }).check()
        await page.getByRole('radio', { name: 'Payment' }).check()
        await page.getByRole('searchbox', { name: 'Find a requirement' }).fill('pay')
        await page.getByRole('radio', { name: 'Knowledge' }).check()
        expect(await page.getByRole('searchbox', { name: 'Find a folder' }).inputValue()).toBe('')
        await publish(page)
        await isClosed(page)
        expect((await did(page)).at(-1)).toEqual(['publish', { to: { kind: 'knowledge', folderId: null } }])
      })
    }, 60_000)

    test('while it is being published the place stays as it was sent, and a second press sends nothing', async () => {
      await start('page', async (page) => {
        await page.evaluate(() => (window as unknown as PublishPage).hold())
        await publish(page)
        await page.locator('[data-knowledge-publish-save]', { hasText: 'Publishing…' }).waitFor()
        expect(await page.locator('[data-knowledge-move-places] input:enabled').count()).toBe(0)
        await page.locator('[data-knowledge-publish-save]').click({ force: true })
        await page.evaluate(() => (window as unknown as PublishPage).letGo())
        await isClosed(page)
        expect(await did(page)).toHaveLength(1)
      })
    }, 60_000)

    test('the requirements could not be read: it says so, and reads them again', async () => {
      await start('page', async (page) => {
        await page.getByRole('radio', { name: 'Requirements', exact: true }).check()
        await page.locator('[data-specs-problem]').getByRole('button').click()
        await page.getByRole('radio', { name: 'Payment' }).waitFor()
      }, [{ status: 500, code: 'internal' }])
    }, 60_000)

    test('a name that is taken there: another one is asked for, and the ending of a file stays', async () => {
      const taken = { status: 409, code: 'name_taken', details: { fileId: 'x' } }
      await start('file', async (page) => {
        await publish(page)
        const name = page.getByRole('textbox', { name: 'Name there' })
        await name.waitFor()
        expect(await name.inputValue()).toBe('Numbers')
        await name.fill('  ')
        await publish(page)
        expect(await name.getAttribute('aria-invalid')).toBe('true')
        await name.fill('Numbers of May')
        await publish(page)
        await isClosed(page)
        expect(await did(page)).toEqual([['publish', { to: { kind: 'knowledge', folderId: null } }], ['publish', { to: { kind: 'knowledge', folderId: null }, name: 'Numbers of May.xlsx' }]])
      }, [taken])
    }, 60_000)

    test('personal data in it: what it is, and a reason of at least five characters to keep it', async () => {
      const found = { status: 422, code: 'personal_data_found', details: { found: [{ kind: 'email', count: 2 }] } }
      await start('page', async (page) => {
        await publish(page)
        const box = page.locator('[data-knowledge-publish-personal]')
        await box.waitFor()
        expect(await box.innerText()).toContain('This note holds personal data: 2 email addresses')
        expect(await alert(page).innerText()).toContain('This holds personal data. Hide it, or say why it stays.')
        await box.getByRole('checkbox').check()
        const reason = box.getByRole('textbox')
        await reason.fill('abc')
        await publish(page)
        expect(await box.innerText()).toContain('Say in at least 5 characters why the data has to stay.')
        await reason.fill('Our own address of the desk')
        await publish(page)
        await isClosed(page)
        expect(await did(page)).toEqual([['publish', { to: { kind: 'knowledge', folderId: null } }], ['publish', { to: { kind: 'knowledge', folderId: null }, keepPersonalData: 'Our own address of the desk' }]])
      }, [found])
    }, 60_000)

    test('personal data that the rules do not allow: no way to keep it', async () => {
      await start('page', async (page) => {
        await publish(page)
        expect(await alert(page).innerText()).toContain("your organisation's rules don't allow")
        expect(await page.locator('[data-knowledge-publish-personal]').count()).toBe(0)
      }, [{ status: 422, code: 'personal_data_refused', details: { found: [{ kind: 'iban', count: 1 }] } }])
    }, 60_000)

    for (const [reason, words] of [
      ['not_ready', 'It is still being read, could not be read, or waits for a decision about personal data. Try again once that is done.'],
      ['open_suggestions', 'Accept or reject the open suggestions in it first.'],
      ['attached', 'This was attached to an email, and goes where the email goes.'],
      ['too_large', 'This page is larger than a page may be.'],
      ['changed', 'This changed just now. Look at it once more, then try again.'],
      ['not_private', 'Everybody here can read this already.'],
    ] as const) {
      test(`refused (${reason}): it says why, and stays open`, async () => {
        await start('page', async (page) => {
          await publish(page)
          expect(await alert(page).innerText()).toContain(words)
          expect(await page.getByRole('dialog').isVisible()).toBe(true)
        }, [{ status: 409, code: 'conflict', details: { reason } }])
      }, 60_000)
    }
  })

  describe('the place it is kept in', () => {
    const own = (page: Page) => page.locator('[data-own]')
    const press = (page: Page, name: string) => page.getByRole('button', { name, exact: true }).click()
    const says = (page: Page, words: string) => page.locator('[data-own]', { hasText: new RegExp(`^${words}$`) }).waitFor({ timeout: 5_000 })

    test('is made with the first thing, and known on the next page at once', async () => {
      await fixture.open(async (page) => {
        await press(page, 'Shop')
        await says(page, 'may none')
        await press(page, 'Make it')
        await says(page, 'may area-1')
        await press(page, 'Part')
        expect(await own(page).innerText()).toBe('may not none')
        await press(page, 'Shop')
        await says(page, 'may area-1')
        expect(await did(page)).toEqual([['specs.knowledge.private.get', { orgId: 'org', projectId: 'shop' }], ['specs.knowledge.private.open', { orgId: 'org', projectId: 'shop' }], ['specs.knowledge.private.get', { orgId: 'org', projectId: 'shop' }]])
      })
    }, 60_000)

    test('one that the server made with something else is taken over', async () => {
      await fixture.open(async (page) => {
        await press(page, 'Desk')
        await says(page, 'may none')
        await press(page, 'Found it')
        await says(page, 'may area-2')
      })
    }, 60_000)

    test('without an answer there is no such place, and nothing breaks', async () => {
      await fixture.open(async (page) => {
        await page.evaluate(() => void ((window as unknown as PublishPage).refuse = [{ status: 503, code: 'unavailable' }]))
        await press(page, 'Desk')
        await page.waitForFunction(() => (window as unknown as PublishPage).did.length === 1)
        await says(page, 'may not none')
      })
    }, 60_000)
  })
})
