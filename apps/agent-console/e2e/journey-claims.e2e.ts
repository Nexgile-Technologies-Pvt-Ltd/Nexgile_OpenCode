/**
 * Company D of the acceptance (docs/agents/acceptance.md): a claims desk whose work begins with a photo or an archive and ends with a letter. A number on
 * the photo is not sure, so somebody puts it right. The letter is sent back once. One of five papers is broken. Two days later all files are gone, but
 * those of the case that is held for a court.
 *
 * Everything here is the real thing, also the recognition of the photo and the program that draws the pages. Only the archive and the model are made
 * up (infra/acceptance/claims.ts).
 */
import { cpSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { type Locator, type Page } from '@playwright/test'
import { expectAccessible } from './support/axe.ts'
import { type Company, expect, type Person, REPOSITORY, type Step, test } from './support/company.ts'
import { settled } from './support/settled.ts'

const FINANCE = '/areas/finance'
const main = (page: Page): Locator => page.getByRole('main')
/** A press that comes sooner after the form does not count: it may have been meant for what stood there before. */
const NOT_BY_ACCIDENT_MS = 800
test.use({ actionTimeout: 15_000, claims: true })

const picture = (name: string): Buffer => readFileSync(join(REPOSITORY, 'packages/text-recognition/src/__tests__/fixtures', name))
/** Turned by 15 degrees, and with a drop of water on the number of the pumps that came. */
const NOTE = { name: 'photo of the delivery note.jpg', mimeType: 'image/jpeg', buffer: picture('delivery-note.jpg') }
const ORDER = { name: 'order.csv', mimeType: 'text/csv', buffer: Buffer.from('Number,Name,Price\nP-20,Pump P-20,95.00\nP-40,Seal ring 40 mm,2.50\nP-50,"Hose, 5 m",12.00\nP-60,Filter set,31.00\n') }
/** Five papers, one of which is no Word file although it says so. */
const PAPERS = {
  'delivery note.jpg': NOTE.buffer, 'order.csv': ORDER.buffer, 'photos/box.webp': picture('empty.webp'),
  'notes/driver.txt': Buffer.from('The driver came at ten.'), 'notes/broken.docx': Buffer.from('PK\u0003\u0004 this was a letter once'),
}

test('company D: a claim begins with a photo that is not sure and with an archive with a broken paper, and ends with a letter that was sent back once', ({ browser, company, step }) => journey(browser, company, step))

async function journey(browser: import('@playwright/test').Browser, company: Company, step: Step): Promise<void> {
  test.setTimeout(8 * 60_000)
  const { world } = company
  const home = join(world.folder, 'adam')
  const desk = join(home, 'claims-desk')
  const ok = async (args: string[], env: Record<string, string> = {}): Promise<string> => {
    const { exit, said } = await company.command(args, desk, env)
    expect(exit, said).toBe(0)
    return said
  }
  /** What lies in the archive: names and digests. */
  const archived = async (): Promise<Array<{ name: string; sha256: string }>> => {
    const { filely } = (await (await fetch(`${world.business}/_dev/state`)).json()) as { filely: { files: Array<{ name: string; sha256: string }> } }
    return filely.files.map(({ name, sha256 }) => ({ name, sha256 }))
  }

  const release = await step('Adam, engineer', 'tests the package, and signs it', async () => {
    mkdirSync(home)
    cpSync(join(REPOSITORY, 'infra/acceptance/claims-desk'), desk, { recursive: true })
    expect(await ok(['check', '.'])).toContain('no findings')
    writeFileSync(join(desk, '.nexgile-dev.yaml'), `features: [files, memory]
connections:
  archive:
    kind: http
    settings: { url: "${world.business}/filely", sign_in: { header: X-Api-Key } }
    secret: { env: ARCHIVE_KEY }
    test: { worlds: "${world.business}/_dev/worlds", system: filely }
models:
  connections:
    played: { kind: openai-compatible, address: "${world.model}", key: none }
  roles:
    main: { connection: played, model: scripted, prices: { input: "0", output: "0" } }
`)
    const tested = await ok(['test', '.', '--report', '../report.json', '--by', 'person:adam@acme.test', '--database', 'TEST_DATABASE_URL', '--program', join(REPOSITORY, 'apps/agent-runtime/src/main.ts')], { ...company.testing(), ARCHIVE_KEY: 'made-up-filely-key' })
    expect(tested).toContain('claims-desk 0.1.0 may be released')
    await ok(['keygen', '../adam.pem'])
    const said = await ok(['sign', '.', '--released-by', 'person:adam@acme.test', '--key-file', '../adam.pem', '--report', '../report.json'])
    return said.split('\n').find((line) => line.trim().endsWith('.release.tar.gz'))!.trim()
  })

  await step('Olivia, administrator', 'trusts the key of the engineer and starts the Runtime', () => company.tell('start', { publicKey: readFileSync(join(home, 'adam.pem.pub'), 'utf8') }))
  const [olivia, adam, mia] = await step('Olivia, Adam and Mia', 'sign in', async () => {
    const all: Person[] = []
    for (const name of ['Olivia Owner', 'Adam Admin', 'Mia Member']) all.push(await company.signIn(browser, name))
    return all as [Person, Person, Person]
  })

  await step('Adam, operator', 'installs the release on the page, and activates it', async () => {
    const { page } = adam
    await page.goto(`${world.address}${FINANCE}/releases`)
    const install = main(page).getByRole('region', { name: 'Install a release from a file' })
    await install.getByLabel('A signed release, such as').setInputFiles(join(desk, release))
    await settled(page)
    await install.getByRole('button', { name: 'Install' }).click()
    await install.getByRole('link', { name: 'See what is different, and activate it' }).click()
    await main(page).getByRole('button', { name: 'Activate 0.1.0' }).click()
    const dialog = page.getByRole('dialog')
    await dialog.getByRole('textbox').first().fill('The first version')
    await dialog.getByRole('button', { name: 'Activate now' }).click()
    await expect(main(page).getByRole('button', { name: /^Activate/ })).toHaveCount(0)
  })

  await step('Olivia, administrator', 'says who answers for the workflow', async () => {
    const { page } = olivia
    await page.goto(`${world.address}${FINANCE}/access`)
    const give = main(page).getByRole('button', { name: /^Give access to “/ })
    // the agent only reads what it is given, so nobody has to answer for it
    await expect(give).toHaveCount(1)
    await give.click()
    const form = main(page).getByRole('form', { name: /^Who answers for “/ })
    await form.getByLabel('Who answers for it?').selectOption({ label: 'Adam Admin (admin@acme.test)' })
    await settled(page)
    await form.getByRole('button', { name: 'Save' }).click()
    await expect(form).toHaveCount(0)
    await expect(give).toHaveCount(0)
  })

  const runs = new Map<string, string>()
  const chosen = (page: Page, name: string): Locator => page.getByRole('listitem').filter({ hasText: name })
  /** Somebody begins a claim on the page, with its papers. */
  const begin = async ({ page }: Person, delivery: string, papers: Array<{ name: string; mimeType: string; buffer: Buffer }>): Promise<void> => {
    await page.goto(`${world.address}${FINANCE}/starts`)
    await main(page).getByRole('link', { name: /^Start “/ }).first().click()
    await main(page).getByLabel('Number of the delivery').fill(delivery)
    await main(page).locator('[data-chooser]').setInputFiles(papers)
    for (const { name } of papers) await expect(chosen(page, name)).toContainText(/kB|B/)
    await settled(page)
    await expect(main(page).getByRole('button', { name: 'Start the run' })).toBeEnabled()
    await expectAccessible(page)
    await main(page).getByRole('button', { name: 'Start the run' }).click()
    await page.waitForURL(/\/runs\/[0-9a-f-]{36}$/)
    runs.set(delivery, page.url().split('/').at(-1)!)
  }
  const waitsFor = (delivery: string, state: string, about: string | null = null) =>
    expect.poll(async () => { const { state: now, waitsFor: [first] } = await adam.call('GET', `${FINANCE}/runs/${runs.get(delivery)}`); return [now, first?.about ?? null] }, { timeout: 90_000, message: `the delivery ${delivery}` }).toEqual([state, about])
  /** Opens what waits for this person in the Inbox. */
  const openRequest = async ({ page }: Person, words: string | RegExp): Promise<void> => {
    await expect.poll(async () => { await page.goto(`${world.address}${FINANCE}/inbox`); await settled(page); return main(page).getByRole('listitem').filter({ hasText: words }).count() }, { timeout: 60_000 }).toBeGreaterThan(0)
    await main(page).getByRole('listitem').filter({ hasText: words }).getByRole('link').first().click()
    await settled(page)
  }

  await step('Adam, operator', 'begins a claim with a crooked photo and the list of the order', () => begin(adam, '4711', [NOTE, ORDER]))
  const answer = async ({ page }: Person, words: string | RegExp, sentence?: string): Promise<void> => {
    await main(page).getByRole('radio', { name: words }).check()
    if (sentence) await main(page).getByRole('textbox', { name: /^What it has to say/ }).fill(sentence)
    await settled(page)
    const send = main(page).getByRole('button', { name: 'Send the answer' })
    await send.click()
    // until then, whoever leaves the page may leave before the answer is there
    await expect(send).toHaveCount(0)
  }
  /** On the photo there are 10 pumps, and the program took them for 3. */
  const tenCame = async (page: Page): Promise<void> => {
    await main(page).getByRole('button', { name: '3', exact: true }).click()
    const word = main(page).getByRole('region', { name: 'The word that you look at' })
    await word.getByLabel('What stands there?').fill('10')
    await page.waitForTimeout(NOT_BY_ACCIDENT_MS)
    await word.getByRole('button', { name: 'Save' }).click()
    await expect(main(page)).toContainText('Every word of this page is sure or was checked.')
  }
  await step('Mia, goods desk', 'is asked for the numbers, sees that one is not sure, and puts it right on the photo', async () => {
    const { page } = mia
    await openRequest(mia, 'Are the numbers right?')
    await main(page).getByRole('button', { name: `Look at the pages: ${NOTE.name}` }).first().click()
    await expect(page.getByRole('img', { name: /^Page 1 of/ })).toBeVisible()
    await expectAccessible(page)
    await tenCame(page)
    await answer(mia, /^No, read them again/)
  })
  await step('Mia, goods desk', 'reads that two pumps are missing, and says yes', async () => {
    await openRequest(mia, 'Are the numbers right?')
    await answer(mia, 'Yes')
  })
  await step('Mia, goods desk', 'reads the letter, and sends it back with a sentence', async () => {
    const { page } = mia
    await openRequest(mia, 'Is this letter right?')
    await main(page).getByRole('button', { name: /^Look at the pages: Letter to Nordwerk GmbH/ }).first().click()
    await expect(page.getByRole('img', { name: /^Page 1 of/ })).toBeVisible({ timeout: 40_000 })
    await expectAccessible(page)
    await answer(mia, /^No, it has to say/, 'Our line stands still without the pumps.')
  })
  await step('Mia, goods desk', 'sees what is new in the second letter, and takes it', async () => {
    const { page } = mia
    await openRequest(mia, 'Is this letter right?')
    await main(page).getByRole('button', { name: /^Look at the pages: Letter to Nordwerk GmbH/ }).first().click()
    await main(page).getByRole('button', { name: 'Compare with 1' }).click()
    await expect(main(page).locator('ins')).toContainText(['Our line stands still without the pumps.'])
    await answer(mia, 'Yes, send it')
  })
  await step('Olivia, finance lead', 'sees the letter with its amount, and says yes', async () => {
    const { page } = olivia
    await openRequest(olivia, 'Send a letter to a supplier')
    await main(page).getByRole('button', { name: /^Send a letter to a supplier/ }).click()
    await waitsFor('4711', 'done')
    expect(await archived()).toEqual([{ name: 'Claim 4711.docx', sha256: expect.any(String) }])
  })

  const files = async ({ page }: Person): Promise<void> => {
    await page.goto(`${world.address}${FINANCE}/files`)
    await expect(main(page).getByRole('region', { name: 'Files', exact: true }).getByRole('row').first()).toBeVisible()
    await settled(page)
  }
  const row = ({ page }: Person, name: string | RegExp): Locator => main(page).getByRole('row').filter({ has: page.getByRole('rowheader', { name }) })
  /** The folders in the object store that hold the bytes of a file. */
  const stored = (): string[] => readdirSync(join(world.folder, 'agents-objects/finance/files')).toSorted()
  const ofCase = async (delivery: string): Promise<string[]> => ((await adam.call('GET', `${FINANCE}/runs/${runs.get(delivery)}/files`)).files as Array<{ id: string }>).map(({ id }) => id).toSorted()

  await step('Adam, operator', 'begins another claim with an archive of five papers, one of which is broken', async () => {
    const { base64 } = await company.tell('zip', { files: Object.fromEntries(Object.entries(PAPERS).map(([name, bytes]) => [name, bytes.toString('base64')])) })
    await begin(adam, '4712', [{ name: 'papers of 4712.zip', mimeType: 'application/zip', buffer: Buffer.from(base64, 'base64') }])
  })
  await step('Mia, goods desk', 'reads which paper nobody could read, puts the number right in the photo out of the archive, and takes the letter', async () => {
    const { page } = mia
    await openRequest(mia, 'Are the numbers right?')
    await expect(main(page)).toContainText('broken.docx')
    await main(page).getByRole('button', { name: 'Look at the pages: papers of 4712.zip' }).click()
    await expect(page.getByRole('img', { name: /^Page 1 of/ })).toBeVisible()
    await expectAccessible(page)
    await tenCame(page)
    await answer(mia, /^No, read them again/)
    await openRequest(mia, 'Are the numbers right?')
    await expect(main(page)).toContainText('worth 190.00 euros')
    await answer(mia, 'Yes')
    await openRequest(mia, 'Is this letter right?')
    await answer(mia, 'Yes, send it')
    await openRequest(olivia, 'Send a letter to a supplier')
    await main(olivia.page).getByRole('button', { name: /^Send a letter to a supplier/ }).click()
    await waitsFor('4712', 'done')
  })

  await step('Adam, operator', 'holds the first case for a court', async () => {
    const { page } = adam
    await files(adam)
    await page.getByRole('checkbox', { name: `Choose: ${NOTE.name}`, exact: true }).check()
    await main(page).getByRole('button', { name: 'Hold', exact: true }).click()
    const hold = page.getByRole('dialog', { name: 'Hold this case for a legal case?' })
    await hold.getByLabel(/^Why does it have to stay\?/).fill('Court file 4 O 17/26')
    await hold.getByRole('button', { name: 'Hold', exact: true }).click()
    await expect(hold).toBeHidden()
    await expect(row(adam, NOTE.name)).toContainText('Held: legal case')
  })
  await step('Adam, operator', 'looks again two days later: only the files of the case for the court are there', async () => {
    const { page } = adam
    const others = await ofCase('4712')
    const held = stored().filter((id) => !others.includes(id))
    // two papers and two letters here, an archive and a letter there
    expect([held.length, others.length, stored().length]).toEqual([4, 2, 6])
    expect(held).toEqual(expect.arrayContaining(await ofCase('4711')))
    await company.tell('daysGoBy', { days: 2 })
    await expect.poll(stored, { timeout: 60_000 }).toEqual(held)
    const again = await company.signIn(browser, 'Adam Admin')
    await files(again)
    await expectAccessible(again.page)
    await expect(row(again, NOTE.name)).toContainText('Held: legal case')
    await expect(row(again, 'papers of 4712.zip')).toHaveCount(0)
    for (const id of held) expect((await again.page.request.get(`${world.address}/api/v1${FINANCE}/files/${id}/content`)).status()).toBe(200)
    for (const id of others) expect((await again.page.request.get(`${world.address}/api/v1${FINANCE}/files/${id}/content`)).status()).toBe(404)
    await page.close()
    await again.page.goto(`${world.address}${FINANCE}/runs/${runs.get('4712')}`)
    await settled(again.page)
  })

  await step('Eddie, who has nothing to do with it', 'finds no file, no run and no page of it, not even with the addresses', async () => {
    const eddie = await company.signIn(browser, 'Eddie Editor')
    const { page } = eddie
    await expect(page.getByRole('navigation').getByRole('link', { name: 'Files', exact: true })).toHaveCount(0)
    const [file] = stored()
    const run = runs.get('4711')!
    const api = `${world.address}/api/v1${FINANCE}`
    const gets = [`files/${file}`, `files/${file}/content`, `files/${file}/pages`, `files/${file}/pages/1`, `files/${file}/pages/1/picture`, `files/${file}/table`, `runs/${run}`, `runs/${run}/files`, 'files', 'files-space', 'holds']
    const said = await Promise.all(gets.map(async (path) => [path, (await page.request.get(`${api}/${path}`)).status()] as const))
    expect(said.filter(([, status]) => ![403, 404].includes(status))).toEqual([])
    const write = (path: string, data: object) => page.request.post(`${api}/${path}`, { data, headers: { origin: world.address } }).then((response) => response.status())
    expect([403, 404]).toContain(await write(`files/${file}/pages/1/words/20`, { was: '10', now: '12' }))
    expect([403, 404]).toContain(await write('files/deletions', { files: [file], reason: 'I want it gone' }))
    for (const path of ['files', `runs/${run}`, 'inbox']) {
      await page.goto(`${world.address}${FINANCE}/${path}`)
      await expect(main(page).getByRole('heading', { level: 1 })).toBeVisible()
      await page.waitForLoadState('networkidle')
      await expect(page.locator('body')).not.toContainText(/delivery note|4711|Nordwerk/)
    }
    await page.close()
  })

  await step('Adam and Mia, on a phone, in German, with the keyboard alone', 'begin a claim and answer for its numbers', async () => {
    const phone = { locale: 'de-DE', viewport: { width: 390, height: 844 } }
    const [adamThere, miaThere] = [await company.signIn(browser, 'Adam Admin', phone), await company.signIn(browser, 'Mia Member', phone)]
    const to = async (page: Page, target: Locator): Promise<void> => {
      await expect(target).toBeVisible()
      for (let i = 0; i < 80; i++) {
        if (await target.evaluate((element) => element === document.activeElement)) return
        await page.keyboard.press('Tab')
      }
      throw new Error(`Tab does not reach ${target}`)
    }
    const press = async (page: Page, target: Locator, key = 'Enter'): Promise<void> => {
      await to(page, target)
      await page.keyboard.press(key)
    }
    const fits = async (page: Page) => expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0)
    {
      const { page } = adamThere
      await page.goto(`${world.address}${FINANCE}/starts`)
      await press(page, main(page).getByRole('link', { name: /^„.*“ starten/ }).first())
      await to(page, main(page).getByLabel('Number of the delivery'))
      await page.keyboard.type('4713')
      const chooser = page.waitForEvent('filechooser')
      await press(page, main(page).getByRole('button', { name: /^Dateien auswählen/ }))
      await (await chooser).setFiles([NOTE, ORDER])
      await expect(main(page).getByRole('button', { name: 'Lauf starten' })).toBeEnabled()
      await expectAccessible(page)
      await fits(page)
      await page.waitForTimeout(NOT_BY_ACCIDENT_MS)
      await press(page, main(page).getByRole('button', { name: 'Lauf starten' }))
      await page.waitForURL(/\/runs\/[0-9a-f-]{36}$/, { timeout: 15_000 })
      runs.set('4713', page.url().split('/').at(-1)!)
    }
    const { page } = miaThere
    await expect.poll(async () => { await page.goto(`${world.address}${FINANCE}/inbox`); await settled(page); return main(page).getByRole('listitem').filter({ hasText: 'Are the numbers right?' }).count() }, { timeout: 60_000 }).toBeGreaterThan(0)
    await press(page, main(page).getByRole('listitem').filter({ hasText: 'Are the numbers right?' }).getByRole('link').first())
    await press(page, main(page).getByRole('button', { name: `Seiten ansehen: ${NOTE.name}` }))
    await expect(page.getByRole('img', { name: /^Seite 1 von/ })).toBeVisible()
    await press(page, main(page).getByRole('button', { name: '3', exact: true }))
    await fits(page)
    await expectAccessible(page)
    const word = main(page).getByRole('region', { name: 'Das Wort, das Sie ansehen' })
    await to(page, word.getByLabel('Was steht dort?'))
    await page.keyboard.press('Control+a')
    await page.keyboard.type('10')
    await page.waitForTimeout(NOT_BY_ACCIDENT_MS)
    await press(page, word.getByRole('button', { name: 'Speichern' }))
    await expect(main(page)).toContainText('Jedes Wort dieser Seite ist sicher oder wurde geprüft.')
    await press(page, main(page).getByRole('radio', { name: 'Yes' }), 'ArrowDown')
    await expect(main(page).getByRole('radio', { name: /^No, read them again/ })).toBeChecked()
    await press(page, main(page).getByRole('button', { name: 'Antwort senden' }))
    await expect(main(page).getByRole('button', { name: 'Antwort senden' })).toHaveCount(0)
    await fits(page)
  })
}
