/**
 * KNW-2, in Chromium: where a page goes and how the pages are found, how much is deleted with one and what happens when that is another number
 * by then, the question before others can open something, the pages below a page, and what was deleted in the last 30 days.
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { browserPage } from '../../../shell/__tests__/fixtures/browser-page'
import type { WindowsPage } from './fixtures/page-windows-entry'

const fixture = await browserPage(join(import.meta.dir, 'fixtures/page-windows-entry.tsx'))

describe.skipIf(fixture.isMissing)('pages inside pages', () => {
  beforeAll(fixture.start, 120_000)
  afterAll(fixture.stop, 30_000)

  const did = (page: Page) => page.evaluate(() => (window as unknown as WindowsPage).did)
  const start = (what: string, work: (page: Page) => Promise<void>, before: Partial<Omit<WindowsPage, 'did'>> = {}) =>
    fixture.open(async (page) => {
      await page.evaluate((change) => void Object.assign(window, change), before)
      await page.getByRole('button', { name: `Open ${what}`, exact: true }).click()
      await work(page)
    })
  const refuseNext = (page: Page, refuse: WindowsPage['refuse']) => page.evaluate((next) => void ((window as unknown as WindowsPage).refuse = next), refuse)
  const isClosed = (page: Page) => page.locator('output', { hasText: 'closed' }).waitFor({ timeout: 5_000 })
  const alert = (page: Page) => page.getByRole('alert')
  const words = async (page: Page, selector: string) => (await page.locator(selector).innerText()).replace(/\s+/g, ' ').trim()

  describe('another place', () => {
    const places = (page: Page) => page.locator('[data-knowledge-move-places] label').evaluateAll((labels) => labels.map((label) => [...label.querySelectorAll('span')].map((part) => part.textContent).join(' - ')))
    const field = (page: Page) => page.getByRole('searchbox', { name: 'Find a folder or a page' })
    const save = (page: Page) => page.locator('[data-knowledge-move-save]')

    test('the folders and the pages that hold others, as they stand; the place where it is cannot be chosen', async () => {
      await start('move', async (page) => {
        expect(await places(page)).toEqual(['The top level', 'Prices - It is here now', 'Research', 'Interviews', 'Third', 'Fourth', 'Fifth'])
        expect(await page.getByRole('radio', { name: /Prices/ }).isDisabled()).toBe(true)
        expect(await save(page).isDisabled()).toBe(true)
        await page.getByRole('radio', { name: 'Interviews' }).check()
        await save(page).click()
        await isClosed(page)
        expect(await did(page)).toEqual([['move', { folderId: 'f2' }]])
      })
    }, 60_000)

    test('by keyboard alone, to the top level', async () => {
      await start('move', async (page) => {
        await page.getByRole('radio', { name: 'The top level' }).focus()
        await page.keyboard.press('Space')
        await page.keyboard.press('Enter')
        await isClosed(page)
        expect(await did(page)).toEqual([['move', null]])
      })
    }, 60_000)

    test('a page with nothing below it is found by its name, once somebody stops typing, and never the page itself', async () => {
      await start('move', async (page) => {
        await field(page).pressSequentially('re', { delay: 20 })
        await page.getByRole('radio', { name: 'Returns' }).waitFor()
        // folders by any word of their way, pages with where they are
        expect(await places(page)).toEqual(['Research', 'Research / Interviews', 'Research / Interviews / Third', 'Research / Interviews / Third / Fourth', 'Research / Interviews / Third / Fourth / Fifth', 'Returns', 'Prices / Refunds'])
        await page.getByRole('radio', { name: 'Prices / Refunds' }).check()
        await save(page).click()
        await isClosed(page)
        expect(await did(page)).toEqual([['find', 're'], ['move', { fileId: 'refunds' }]])
      })
      await start('move', async (page) => {
        await field(page).fill('plan')
        await page.getByText('Nothing matches.').waitFor()
        expect(await places(page)).toEqual([])
      })
    }, 60_000)

    test('one that is below it, and one that is as deep as there is, say why it cannot go there', async () => {
      await start('move Research', async (page) => {
        // its own folders are not places, and with the four levels in it there is no room in another
        expect(await places(page)).toEqual(['The top level - It is here now', 'Prices - Too deep'])
        await field(page).fill('chapter')
        await page.getByText('Is below it now').waitFor()
        expect(await page.getByRole('radio', { name: /Chapter/ }).isDisabled()).toBe(true)
      })
      await start('move', async (page) => {
        await field(page).fill('depths')
        await page.getByText('Too deep').waitFor()
        expect(await page.getByRole('radio', { name: /Depths/ }).isDisabled()).toBe(true)
      })
    }, 60_000)

    test('the answer to the words before never stands below the new ones, and what was chosen is forgotten with them', async () => {
      await start('move', async (page) => {
        await field(page).fill('returns')
        await page.waitForFunction(() => (window as unknown as WindowsPage).did.length === 0)
        await page.waitForTimeout(600)
        await field(page).fill('refunds')
        await page.getByRole('radio', { name: 'Prices / Refunds' }).check()
        await page.waitForTimeout(1_200)
        expect(await places(page)).toEqual(['Prices / Refunds'])
        await field(page).fill('refund')
        expect(await save(page).isDisabled()).toBe(true)
      }, { slow: { returns: 1_000 } })
    }, 60_000)

    test('refused: the reason stands in the window, which stays as it is; the second try goes', async () => {
      await start('move', async (page) => {
        await page.getByRole('radio', { name: 'Fifth' }).check()
        await refuseNext(page, { status: 409, code: 'tree_invalid', details: { reason: 'too_deep' } })
        await save(page).click()
        await alert(page).waitFor()
        expect(await alert(page).innerText()).toContain('at most 5 levels deep')
        expect(await page.getByRole('radio', { name: 'Fifth' }).isChecked()).toBe(true)
        await save(page).click()
        await isClosed(page)
        expect(await did(page)).toHaveLength(2)
      })
    }, 60_000)

    test('pages that cannot be searched say so, and the folders are there all the same', async () => {
      await start('move', async (page) => {
        await refuseNext(page, { status: 500, code: 'internal' })
        await field(page).fill('research')
        await alert(page).waitFor()
        expect((await places(page))[0]).toBe('Research')
      })
    }, 60_000)
  })

  describe('delete with what is below it', () => {
    const confirm = (page: Page) => page.locator('[data-knowledge-delete-confirm]')
    test('how much goes along is said before, and is what the server is told', async () => {
      await start('delete', async (page) => {
        await page.locator('[data-knowledge-delete-counts="3"]').waitFor()
        expect(await words(page, '[data-knowledge-delete-counts]')).toBe('This also deletes what is below it: 2 pages, 1 file. You can bring all of it back for 30 days.')
        await confirm(page).click()
        await isClosed(page)
        expect(await did(page)).toEqual([['look'], ['remove', { pages: 3, files: 1, folders: 0 }]])
      })
    }, 60_000)
    test('one alone says only that it can come back', async () => {
      await start('delete', async (page) => {
        await page.locator('[data-knowledge-delete-counts="0"]').waitFor()
        expect(await words(page, '[data-knowledge-delete-counts]')).toBe('You can bring it back for 30 days.')
        expect(await page.locator('[data-knowledge-erase-ask]').count()).toBe(0)
      }, { inside: { counts: { pages: 1, files: 0, folders: 0 }, hidden: 0, refused: null } })
    }, 60_000)
    test('there is more in it by then: nothing is deleted, the new number stands there, and a second press deletes that', async () => {
      await start('delete', async (page) => {
        await page.locator('[data-knowledge-delete-counts="3"]').waitFor()
        await refuseNext(page, { status: 409, code: 'conflict', details: { reason: 'changed', counts: { pages: 5, files: 1, folders: 0 } } })
        await confirm(page).click()
        await page.locator('[data-knowledge-delete-counts="5"]').waitFor()
        expect(await alert(page).innerText()).toContain('Somebody changed something in it')
        await confirm(page).click()
        await isClosed(page)
        expect((await did(page)).at(-1)).toEqual(['remove', { pages: 5, files: 1, folders: 0 }])
      })
    }, 60_000)
    for (const [refused, hidden, sentence] of [['hidden', 1, 'It stays: 1 page in it is only for other people.'], ['hidden', 3, 'It stays: 3 pages in it are only for other people.'], ['connected', 0, 'It stays: a connected system keeps something in it.'], ['proof', 0, 'It stays: a file in it proves an earlier version of a document.']] as const) {
      test(`nothing to press when it has to stay: ${refused} ${hidden}`, async () => {
        await start('delete', async (page) => {
          await page.locator('[data-knowledge-delete-counts="3"]').waitFor()
          expect(await words(page, '[data-knowledge-delete-counts]')).toBe(sentence)
          expect(await confirm(page).count()).toBe(0)
          await page.getByRole('dialog').getByRole('button', { name: 'Close' }).last().click()
          await isClosed(page)
          expect(await did(page)).toEqual([['look']])
        }, { inside: { counts: { pages: 3, files: 1, folders: 0 }, hidden, refused } })
      }, 60_000)
    }
    test('the numbers that cannot be read are asked for again', async () => {
      await start('delete', async (page) => {
        await alert(page).waitFor()
        expect(await confirm(page).isDisabled()).toBe(true)
        await page.getByRole('button', { name: 'Retry' }).click()
        await page.locator('[data-knowledge-delete-counts="3"]').waitFor()
        expect(await alert(page).count()).toBe(0)
        expect(await confirm(page).isDisabled()).toBe(false)
      }, { refuse: { status: 500, code: 'internal' } })
    }, 60_000)
  })

  test('others could open it: moving and bringing back ask in their own words, and only the button does it', async () => {
    await start('opens', async (page) => {
      expect(await page.getByRole('dialog').innerText()).toContain('Let others open Plan?')
      await page.keyboard.press('Escape')
      await isClosed(page)
      expect(await did(page)).toEqual([])
    })
    await start('back', async (page) => {
      expect(await page.getByRole('dialog').innerText()).toContain('Bring back Plan for everybody?')
      await page.locator('[data-knowledge-open-to-all]').click()
      await isClosed(page)
      expect(await did(page)).toEqual([['go']])
    })
  }, 60_000)

  test('the pages below a page: each with what is below it, those of others as a number, and the rest on a press', async () => {
    await start('below', async (page) => {
      const list = page.getByRole('region', { name: 'Below this page' })
      expect((await list.getByRole('link').allInnerTexts()).map((one) => one.replace(/\s+/g, ' ').trim())).toEqual(expect.arrayContaining([expect.stringContaining('First'), expect.stringContaining('Second')]))
      expect(await list.innerText()).toContain('2 below it')
      expect(await list.innerText()).toContain('Could not be read')
      expect(await words(page, '[data-knowledge-hidden="1"]')).toBe('1 page you cannot open')
      expect(await page.locator('[data-knowledge-hidden] :is(a, button)').count()).toBe(0)
      await list.getByRole('button', { name: 'Show more' }).click()
      await list.getByRole('button', { name: 'New page' }).click()
      expect(await did(page)).toEqual([['more'], ['new']])
    })
  }, 60_000)

  test('what was deleted: who and when, until when, more on a press and none twice; one is brought back at a time', async () => {
    await start('deleted', async (page) => {
      const rows = page.locator('[data-knowledge-deletion]')
      await rows.nth(1).waitFor()
      expect(await words(page, '[data-knowledge-deletion="d1"]')).toMatch(/^Old page 1 ?1 page\. Deleted by Pia, Dec 20, 2026.*\. Gone for good on Jan 19, 2027\./)
      await page.getByRole('button', { name: 'Show more' }).click()
      await rows.nth(2).waitFor()
      expect(await rows.count()).toBe(3)
      expect(await words(page, '[data-knowledge-deletion="d3"]')).toMatch(/Deleted Dec 20, 2026/)
      expect(await page.getByRole('button', { name: 'Show more' }).count()).toBe(0)
      await page.getByRole('button', { name: 'Delete for good: Old page 2' }).click()
      await page.getByRole('button', { name: 'Bring back Old page 1' }).click()
      // its name is what stands on it, now that this is something else
      await page.locator('[data-knowledge-deletion="d1"]').getByRole('button', { name: 'Bringing back…', disabled: true }).waitFor()
      expect(await page.getByRole('button', { name: /^(Bring back|Delete) Old/, disabled: false }).count()).toBe(0)
      expect((await did(page)).slice(-2)).toEqual([['purge', 'd2'], ['restore', 'd1']])
      // read again behind the list, which stays when that fails
      await refuseNext(page, { status: 500, code: 'internal' })
      await page.getByRole('button', { name: 'Again' }).click()
      await page.waitForFunction(() => (window as unknown as WindowsPage).did.length === 5)
      expect(await rows.count()).toBe(3)
    })
  }, 60_000)

  test('what only the person saw stands below that, by itself; who only reads the project has that alone', async () => {
    const own = (page: Page) => page.getByRole('list', { name: 'Only you' })
    await start('deleted', async (page) => {
      await own(page).getByRole('listitem').nth(1).waitFor()
      expect(await page.getByRole('list', { name: 'Deleted' }).getByRole('listitem').count()).toBe(2)
      await own(page).getByRole('button', { name: 'Bring back My page 7' }).click()
      await own(page).getByRole('button', { name: 'Bringing back…', disabled: true }).waitFor()
      expect((await did(page)).at(-1)).toEqual(['restore', 'd7', 'private'])
    }, { own: 2 })
    await start('deleted', async (page) => {
      await own(page).getByRole('button', { name: 'Delete for good: My page 7' }).click()
      expect(await did(page)).toEqual([['specs.knowledge.tree.deleted', 'area'], ['purge', 'd7', 'private']])
      expect(await page.locator('[data-knowledge-deletion]').count()).toBe(1)
    }, { own: 1, canManage: false })
  }, 60_000)

  test('nothing deleted: it says so once; who may not see what was deleted is told that', async () => {
    await start('deleted', async (page) => {
      await page.getByRole('heading', { name: 'Nothing was deleted' }).waitFor()
      expect(await page.getByRole('list').count()).toBe(0)
    }, { own: 0, canManage: false })
    await start('deleted', async (page) => {
      await page.getByText('Only people who may change the files here see what was deleted.').waitFor()
      expect(await did(page)).toEqual([])
    }, { canManage: false })
  }, 60_000)

  test('a list that cannot be read says so, with the way to read it again', async () => {
    await start('deleted', async (page) => {
      await alert(page).waitFor()
      await page.getByRole('button', { name: 'Retry' }).click()
      await page.locator('[data-knowledge-deletion]').first().waitFor()
    }, { refuse: { status: 500, code: 'internal' } })
  }, 60_000)
})
