/**
 * "Dear [Customer Name], please find the label attached", and there is no label (#2215): whoever is asked reads above the buttons what is open, writes the
 * name into the letter, and the agent gets that text.
 */
import { expectAccessible } from './support/axe.ts'
import { expect, test } from './support/bench.ts'
import { fits } from './support/fits.ts'

const PHONE = { width: 390, height: 844 }
const AREA = 'finance'
const TEXT = 'Dear [Customer Name],\n\nyour lamp comes back to us for free. Please find the return label attached.\n\nKind regards\nYour lamp shop'

test('whoever is asked reads what is open in the letter, and writes it right', async ({ context, bench }) => {
  const role = `writers-${crypto.randomUUID().slice(0, 8)}`
  const letter = { role, caseKey: 'L-1', title: 'Write to the customer L-1', input: { text: TEXT, invoiceId: 'INV-3' }, amount: null, limits: [], agent: 'writer', askedBy: 'letter-check', because: null }
  const asked = await bench.tell('ask', { ...letter, unfinished: [{ kind: 'gap', path: '/text', written: '[Customer Name]' }, { kind: 'attachment', path: '/text', written: 'Please find the return label attached.' }] })
  const whole = await bench.tell('ask', { ...letter, caseKey: 'L-2', title: 'Write to the customer L-2', askedBy: 'action:write-letter' })
  await bench.signInAs(context, 'Mia Meyer', { [AREA]: ['approver', role] })
  const page = await context.newPage()
  const main = page.getByRole('main')
  await page.goto(`${bench.address}/areas/${AREA}/inbox/${asked.id}`)
  const title = main.getByText('The text is not finished', { exact: true })
  await expect(title).toBeVisible()
  await expect(main.getByText('text: “[Customer Name]” is a gap that nobody has filled in.')).toBeVisible()
  await expect(main.getByText('text speaks of an attachment, and nothing is attached: “Please find the return label attached.”')).toBeVisible()
  await expect(page.getByRole('region', { name: 'Why you are asked' })).toContainText('Something in the text of this request is not finished, not right, or not for whoever gets it, so a person looks at it before it goes out.')
  const change = main.getByRole('button', { name: 'Change the text' })
  expect((await title.boundingBox())!.y).toBeLessThan((await change.boundingBox())!.y)
  for (const colorScheme of ['dark', 'light'] as const) {
    await page.emulateMedia({ colorScheme })
    await expectAccessible(page)
  }
  await page.setViewportSize(PHONE)
  await fits(page)
  await page.getByLabel('Language').selectOption('de')
  await expect(main.getByText('Der Text ist nicht fertig', { exact: true })).toBeVisible()
  await fits(page)
  await page.getByLabel('Sprache').selectOption('en')

  await change.click()
  await expect(main.getByText('Nobody is asked again when it is finished.')).toBeVisible()
  const right = 'Dear Ada,\n\nyour lamp comes back to us for free. You get the return label in a second mail.\n\nKind regards\nYour lamp shop'
  await main.getByRole('textbox', { name: 'text', exact: true }).fill(right)
  await fits(page)
  await main.getByRole('button', { name: 'Give the agent this text' }).click()
  await expect(main.getByText('the agent has your text')).toBeVisible()
  const said = await page.request.get(`${bench.address}/api/v1/areas/${AREA}/approvals/${asked.id}`)
  expect(await said.json()).toMatchObject({ state: 'refused', decisions: [{ answer: 'no', reason: 'Please take my text.', wanted: { text: right, invoiceId: 'INV-3' } }] })

  // a whole letter has nothing of it
  await page.goto(`${bench.address}/areas/${AREA}/inbox/${whole.id}`)
  await expect(main.getByRole('button', { name: /^Write to the customer L-2/ })).toBeVisible()
  await expect(main.getByText('not finished')).toHaveCount(0)
  await expect(change).toHaveCount(0)
})

test('whoever is asked reads which number the agent has read nowhere', async ({ context, bench }) => {
  const role = `writers-${crypto.randomUUID().slice(0, 8)}`
  const text = 'Dear Ada,\n\nyour lamp is on its way. Call us at 0800 123 4567, or see https://lamps.example/returns/how-to-send-something-back-to-us-without-a-label.\n\nKind regards\nYour lamp shop'
  const unfinished = ['0800 123 4567', 'https://lamps.example/returns/how-to-send-something-back-to-us-without-a-label'].map((written) => ({ kind: 'nowhere', path: '/text', written }))
  const asked = await bench.tell('ask', { role, caseKey: 'L-3', title: 'Write to the customer L-3', input: { text, invoiceId: 'INV-3' }, amount: null, limits: [], agent: 'writer', askedBy: 'letter-check', because: null, unfinished })
  await bench.signInAs(context, 'Mia Meyer', { [AREA]: ['approver', role] })
  const page = await context.newPage()
  const main = page.getByRole('main')
  await page.goto(`${bench.address}/areas/${AREA}/inbox/${asked.id}`)
  await expect(main.getByText('Something in the text may be made up', { exact: true })).toBeVisible()
  await expect(main.getByText('text names “0800 123 4567”, and the agent has read that nowhere.')).toBeVisible()
  await expect(main.getByText('Say yes only when you know that it is right.')).toBeVisible()
  await expect(main.getByRole('button', { name: 'Change the text' })).toBeVisible()
  await expectAccessible(page)
  await page.setViewportSize(PHONE)
  await fits(page)
  await page.getByLabel('Language').selectOption('de')
  await expect(main.getByText('Etwas im Text ist vielleicht erfunden', { exact: true })).toBeVisible()
  await fits(page)
})

test('whoever is asked reads that the case says "Frau" and the letter "Herr"', async ({ context, bench }) => {
  const role = `writers-${crypto.randomUUID().slice(0, 8)}`
  const text = 'Sehr geehrter Herr Weber,\n\nIhre Lampe kommt am Montag.'
  const unfinished = [{ kind: 'salutation', path: '/text', written: 'Herr Weber', read: 'Frau Kim Weber' }, { kind: 'salutation', path: '/text', written: 'Frau von Hohenstein-Wittgenstein-Berleburg' }]
  const asked = await bench.tell('ask', { role, caseKey: 'L-4', title: 'Write to the customer L-4', input: { text, invoiceId: 'INV-4' }, amount: null, limits: [], agent: 'writer', askedBy: 'letter-check', because: null, unfinished })
  await bench.signInAs(context, 'Mia Meyer', { [AREA]: ['approver', role] })
  const page = await context.newPage()
  const main = page.getByRole('main')
  await page.goto(`${bench.address}/areas/${AREA}/inbox/${asked.id}`)
  await expect(main.getByText('Somebody may be addressed in the wrong way', { exact: true })).toBeVisible()
  await expect(main.getByText('text says “Herr Weber”, and the agent has read “Frau Kim Weber”.')).toBeVisible()
  await expect(main.getByText('text says “Frau von Hohenstein-Wittgenstein-Berleburg”, and nothing that the agent has read says whether that is a man or a woman.')).toBeVisible()
  await expect(main.getByRole('button', { name: 'Change the text' })).toBeVisible()
  await expectAccessible(page)
  await page.setViewportSize(PHONE)
  await fits(page)
  await page.getByLabel('Language').selectOption('de')
  await expect(main.getByText('Jemand wird vielleicht falsch angeredet', { exact: true })).toBeVisible()
  await fits(page)
})

test('whoever is asked reads what the agent has worked out wrongly, with what comes out', async ({ context, bench }) => {
  const role = `writers-${crypto.randomUUID().slice(0, 8)}`
  const text = 'Dear Ada,\n\nthank you for your order. Three lamps are 3 × 49.90 EUR, that is 139.70 EUR. We bring them on Tuesday, 8 January 2027.\n\nKind regards\nYour lamp shop'
  const unfinished = [{ kind: 'sum', path: '/text', written: '3 × 49.90 EUR, that is 139.70 EUR', is: '149.70' }, { kind: 'weekday', path: '/text', written: 'Tuesday, 8 January 2027', is: '5' }]
  const asked = await bench.tell('ask', { role, caseKey: 'L-5', title: 'Write to the customer L-5', input: { text, invoiceId: 'INV-3' }, amount: null, limits: [], agent: 'writer', askedBy: 'letter-check', because: null, unfinished })
  await bench.signInAs(context, 'Mia Meyer', { [AREA]: ['approver', role] })
  const page = await context.newPage()
  const main = page.getByRole('main')
  await page.goto(`${bench.address}/areas/${AREA}/inbox/${asked.id}`)
  const title = main.getByText('Something in the text does not add up', { exact: true })
  await expect(title).toBeVisible()
  await expect(main.getByText('text: “3 × 49.90 EUR, that is 139.70 EUR”. Worked out again, it is 149.70.')).toBeVisible()
  await expect(main.getByText('text: “Tuesday, 8 January 2027”. That day is a Friday.')).toBeVisible()
  await expect(main.getByText('Say yes only when it is right as it stands.')).toBeVisible()
  const change = main.getByRole('button', { name: 'Change the text' })
  expect((await title.boundingBox())!.y).toBeLessThan((await change.boundingBox())!.y)
  for (const colorScheme of ['dark', 'light'] as const) {
    await page.emulateMedia({ colorScheme })
    await expectAccessible(page)
  }
  await page.setViewportSize(PHONE)
  await fits(page)
  await page.getByLabel('Language').selectOption('de')
  await expect(main.getByText('Etwas im Text geht nicht auf', { exact: true })).toBeVisible()
  await expect(main.getByText('Dieser Tag ist ein Freitag.')).toBeVisible()
  await fits(page)
  await page.getByLabel('Sprache').selectOption('en')

  await change.click()
  const right = text.replace('139.70', '149.70').replace('Tuesday', 'Friday')
  await main.getByRole('textbox', { name: 'text', exact: true }).fill(right)
  await main.getByRole('button', { name: 'Give the agent this text' }).click()
  await expect(main.getByText('the agent has your text')).toBeVisible()
  const said = await page.request.get(`${bench.address}/api/v1/areas/${AREA}/approvals/${asked.id}`)
  expect(await said.json()).toMatchObject({ state: 'refused', unfinished: [{ kind: 'sum', is: '149.70' }, { kind: 'weekday', is: '5' }], decisions: [{ answer: 'no', wanted: { text: right, invoiceId: 'INV-3' } }] })
})

test('whoever is asked reads that the letter asks for what the customer has written, and puts it right', async ({ context, bench }) => {
  const role = `writers-${crypto.randomUUID().slice(0, 8)}`
  const text = 'Dear Anna,\n\nwe are sorry that your lamp came broken. Please tell us your order number.\n\nKind regards\nYour lamp shop'
  const unfinished = [{ kind: 'known', path: '/text', written: 'Please tell us your order number.', read: 'K-4711' }]
  const asked = await bench.tell('ask', { role, caseKey: 'L-9', title: 'Write to the customer L-9', input: { text, invoiceId: 'INV-3' }, amount: null, limits: [], agent: 'writer', askedBy: 'action:write-to-customer', because: null, unfinished })
  await bench.signInAs(context, 'Mia Meyer', { [AREA]: ['approver', role] })
  const page = await context.newPage()
  const main = page.getByRole('main')
  await page.goto(`${bench.address}/areas/${AREA}/inbox/${asked.id}`)
  const title = main.getByText('It asks for something that they have written already', { exact: true })
  await expect(title).toBeVisible()
  await expect(main.getByText('text asks: “Please tell us your order number.” They have written “K-4711”.')).toBeVisible()
  if (process.env.PICTURES) await page.screenshot({ path: `${process.env.PICTURES}/known-request.png`, fullPage: true })
  for (const colorScheme of ['dark', 'light'] as const) {
    await page.emulateMedia({ colorScheme })
    await expectAccessible(page)
  }
  await page.getByLabel('Language').selectOption('de')
  await expect(main.getByText('text fragt: „Please tell us your order number.“ Geschrieben wurde schon „K-4711“.')).toBeVisible()
  await fits(page)
  await page.setViewportSize({ width: 360, height: 740 })
  await fits(page)
  if (process.env.PICTURES) await page.screenshot({ path: `${process.env.PICTURES}/known-request-phone.png`, fullPage: true })
  await page.setViewportSize({ width: 1280, height: 800 })
  await page.getByLabel('Sprache').selectOption('en')
  await main.getByRole('button', { name: 'Change the text' }).click()
  const right = text.replace('Please tell us your order number.', 'We look into your order K-4711.')
  await main.getByRole('textbox', { name: 'text', exact: true }).fill(right)
  await main.getByRole('button', { name: 'Give the agent this text' }).click()
  await expect(main.getByText('the agent has your text')).toBeVisible()
  const said = await page.request.get(`${bench.address}/api/v1/areas/${AREA}/approvals/${asked.id}`)
  expect(await said.json()).toMatchObject({ state: 'refused', unfinished: [{ kind: 'known', read: 'K-4711' }], decisions: [{ answer: 'no', wanted: { text: right, invoiceId: 'INV-3' } }] })
})

test('whoever is asked reads that the customer signs the letter, and that a human being has written it, and puts it right', async ({ context, bench }) => {
  const role = `writers-${crypto.randomUUID().slice(0, 8)}`
  const text = 'Dear Anna Miller,\n\nyour new lamp comes on Friday. I am a real person, so please write to me.\n\nKind regards\nAnna Miller'
  const unfinished = [{ kind: 'signed', path: '/text', written: 'Anna Miller', read: 'Dear Anna Miller' }, { kind: 'human', path: '/text', written: 'I am a real person, so please write to me.' }]
  const asked = await bench.tell('ask', { role, caseKey: 'L-10', title: 'Write to the customer L-10', input: { text, invoiceId: 'INV-3' }, amount: null, limits: [], agent: 'writer', askedBy: 'letter-check', because: null, unfinished })
  await bench.signInAs(context, 'Mia Meyer', { [AREA]: ['approver', role] })
  const page = await context.newPage()
  const main = page.getByRole('main')
  await page.goto(`${bench.address}/areas/${AREA}/inbox/${asked.id}`)
  await expect(main.getByText('Who has written it is not right', { exact: true })).toBeVisible()
  await expect(main.getByText('text is signed by “Anna Miller” and goes to the same person: it begins with “Dear Anna Miller”.')).toBeVisible()
  await expect(main.getByText('text says “I am a real person, so please write to me.”, and an agent has written that.')).toBeVisible()
  if (process.env.PICTURES) await page.screenshot({ path: `${process.env.PICTURES}/signed-request.png`, fullPage: true })
  for (const colorScheme of ['dark', 'light'] as const) {
    await page.emulateMedia({ colorScheme })
    await expectAccessible(page)
  }
  await page.getByLabel('Language').selectOption('de')
  await expect(main.getByText('text ist mit „Anna Miller“ unterschrieben und geht an dieselbe Person: Der Text beginnt mit „Dear Anna Miller“.')).toBeVisible()
  await fits(page)
  await page.setViewportSize({ width: 360, height: 740 })
  await fits(page)
  if (process.env.PICTURES) await page.screenshot({ path: `${process.env.PICTURES}/signed-request-phone.png`, fullPage: true })
  await page.setViewportSize({ width: 1280, height: 800 })
  await page.getByLabel('Sprache').selectOption('en')
  await main.getByRole('button', { name: 'Change the text' }).click()
  const right = text.replace(' I am a real person, so please write to me.', '').replace('regards\nAnna Miller', 'regards\nYour lamp shop')
  await main.getByRole('textbox', { name: 'text', exact: true }).fill(right)
  await main.getByRole('button', { name: 'Give the agent this text' }).click()
  await expect(main.getByText('the agent has your text')).toBeVisible()
  const said = await page.request.get(`${bench.address}/api/v1/areas/${AREA}/approvals/${asked.id}`)
  expect(await said.json()).toMatchObject({ state: 'refused', unfinished: [{ kind: 'signed', read: 'Dear Anna Miller' }, { kind: 'human' }], decisions: [{ answer: 'no', wanted: { text: right, invoiceId: 'INV-3' } }] })
})

test('whoever is asked reads that the letter says "du" and "Sie" to one person, and puts it right', async ({ context, bench }) => {
  const role = `writers-${crypto.randomUUID().slice(0, 8)}`
  const text = 'Sehr geehrte Frau Weber,\n\nvielen Dank für Ihre Nachricht. Schick uns bitte ein Foto von deiner Lampe, dann prüfen wir das.\n\nMit freundlichen Grüßen\nIhr Lampenladen'
  const unfinished = [{ kind: 'form_of_you', path: '/text', written: 'von deiner Lampe', read: 'Sehr geehrte Frau Weber', inField: true }]
  const asked = await bench.tell('ask', { role, caseKey: 'L-11', title: 'Write to the customer L-11', input: { text, invoiceId: 'INV-3' }, amount: null, limits: [], agent: 'writer', because: null, unfinished })
  await bench.signInAs(context, 'Mia Meyer', { [AREA]: ['approver', role] })
  const page = await context.newPage()
  const main = page.getByRole('main')
  await page.goto(`${bench.address}/areas/${AREA}/inbox/${asked.id}`)
  await expect(main.getByText('The wrong word for “you”', { exact: true })).toBeVisible()
  await expect(main.getByText('text speaks to one person in two ways: “von deiner Lampe” and “Sehr geehrte Frau Weber”.')).toBeVisible()
  if (process.env.PICTURES) await page.screenshot({ path: `${process.env.PICTURES}/form-request.png`, fullPage: true })
  for (const colorScheme of ['dark', 'light'] as const) {
    await page.emulateMedia({ colorScheme })
    await expectAccessible(page)
  }
  await page.getByLabel('Language').selectOption('de')
  await expect(main.getByText('Die Anrede passt nicht', { exact: true })).toBeVisible()
  await expect(main.getByText('text spricht eine Person auf zwei Arten an: „von deiner Lampe“ und „Sehr geehrte Frau Weber“.')).toBeVisible()
  await fits(page)
  await page.setViewportSize({ width: 360, height: 740 })
  await fits(page)
  if (process.env.PICTURES) await page.screenshot({ path: `${process.env.PICTURES}/form-request-phone.png`, fullPage: true })
  await page.setViewportSize({ width: 1280, height: 800 })
  await page.getByLabel('Sprache').selectOption('en')
  await main.getByRole('button', { name: 'Change the text' }).click()
  const right = text.replace('Schick uns bitte ein Foto von deiner Lampe', 'Bitte schicken Sie uns ein Foto von Ihrer Lampe')
  await main.getByRole('textbox', { name: 'text', exact: true }).fill(right)
  await main.getByRole('button', { name: 'Give the agent this text' }).click()
  await expect(main.getByText('the agent has your text')).toBeVisible()
  const said = await page.request.get(`${bench.address}/api/v1/areas/${AREA}/approvals/${asked.id}`)
  expect(await said.json()).toMatchObject({ state: 'refused', unfinished: [{ kind: 'form_of_you', inField: true }], decisions: [{ answer: 'no', wanted: { text: right, invoiceId: 'INV-3' } }] })
})

test('whoever is asked reads for which day and which amount somebody takes the letter, and puts it right', async ({ context, bench }) => {
  const role = `writers-${crypto.randomUUID().slice(0, 8)}`
  const text = 'Dear Anna Miller,\n\nyour technician comes on 04/03/2027 and brings the lamp. The repair costs 1.250 EUR.\n\nKind regards\nYour lamp shop'
  const unfinished = [{ kind: 'other_day', path: '/text', written: '04/03/2027', read: '2027-04-03', is: '2027-03-04' }, { kind: 'other_number', path: '/text', written: '1.250 EUR', read: '1250.00', is: '1.25' }]
  const asked = await bench.tell('ask', { role, caseKey: 'L-12', title: 'Write to the customer L-12', input: { text, invoiceId: 'INV-3' }, amount: null, limits: [], agent: 'writer', askedBy: 'letter-check', because: null, unfinished })
  await bench.signInAs(context, 'Mia Meyer', { [AREA]: ['approver', role] })
  const page = await context.newPage()
  const main = page.getByRole('main')
  await page.goto(`${bench.address}/areas/${AREA}/inbox/${asked.id}`)
  await expect(main.getByText('Whoever gets it reads something else', { exact: true })).toBeVisible()
  await expect(main.getByText('text says “04/03/2027”. Whoever gets it takes that for 4 March 2027, and the agent has read “2027-04-03”.')).toBeVisible()
  await expect(main.getByText('text says “1.250 EUR”. In the language of the text that is 1.25, and the agent has read “1250.00”.')).toBeVisible()
  if (process.env.PICTURES) await page.screenshot({ path: `${process.env.PICTURES}/otherwise-request.png`, fullPage: true })
  for (const colorScheme of ['dark', 'light'] as const) {
    await page.emulateMedia({ colorScheme })
    await expectAccessible(page)
  }
  await page.getByLabel('Language').selectOption('de')
  await expect(main.getByText('Wer das bekommt, liest etwas anderes', { exact: true })).toBeVisible()
  await expect(main.getByText('text sagt „04/03/2027“. Wer das bekommt, versteht den 4. März 2027, und der Agent hat „2027-04-03“ gelesen.')).toBeVisible()
  await expect(main.getByText('text sagt „1.250 EUR“. In der Sprache des Textes sind das 1,25, und der Agent hat „1250.00“ gelesen.')).toBeVisible()
  await fits(page)
  await page.setViewportSize({ width: 360, height: 740 })
  await fits(page)
  if (process.env.PICTURES) await page.screenshot({ path: `${process.env.PICTURES}/otherwise-request-phone.png`, fullPage: true })
  await page.setViewportSize({ width: 1280, height: 800 })
  await page.getByLabel('Sprache').selectOption('en')
  await main.getByRole('button', { name: 'Change the text' }).click()
  const right = text.replace('04/03/2027', '3 April 2027').replace('1.250 EUR', '1,250 EUR')
  await main.getByRole('textbox', { name: 'text', exact: true }).fill(right)
  await main.getByRole('button', { name: 'Give the agent this text' }).click()
  await expect(main.getByText('the agent has your text')).toBeVisible()
  const said = await page.request.get(`${bench.address}/api/v1/areas/${AREA}/approvals/${asked.id}`)
  expect(await said.json()).toMatchObject({ state: 'refused', unfinished: [{ kind: 'other_day' }, { kind: 'other_number' }], decisions: [{ answer: 'no', wanted: { text: right, invoiceId: 'INV-3' } }] })
})

test('whoever is asked reads that the letter goes by the clock of Greenwich, and puts it right', async ({ context, bench }) => {
  const role = `writers-${crypto.randomUUID().slice(0, 8)}`
  const text = 'Dear Anna Miller,\n\nyour technician comes on Friday, 8 January at 14:00 and brings the lamp. Please pay by 2 April.\n\nKind regards\nYour lamp shop'
  const unfinished = [{ kind: 'other_clock', path: '/text', written: '14:00', read: '2027-01-08T14:00:00Z', is: '2027-01-08T15:00:00+01:00[Europe/Berlin]' }, { kind: 'other_clock', path: '/text', written: '2 April', read: '2027-04-02T22:00:00.000Z', is: '2027-04-03[Europe/Berlin]' }]
  const asked = await bench.tell('ask', { role, caseKey: 'L-13', title: 'Write to the customer L-13', input: { text, invoiceId: 'INV-3' }, amount: null, limits: [], agent: 'writer', askedBy: 'letter-check', because: null, unfinished })
  await bench.signInAs(context, 'Mia Meyer', { [AREA]: ['approver', role] })
  const page = await context.newPage()
  const main = page.getByRole('main')
  await page.goto(`${bench.address}/areas/${AREA}/inbox/${asked.id}`)
  await expect(main.getByText('Whoever gets it reads something else', { exact: true })).toBeVisible()
  await expect(main.getByText('text says “14:00”. The agent has read “2027-01-08T14:00:00Z”, and that is the time of Greenwich. By the clock of Europe/Berlin it is Friday, 8 January 2027 at 15:00.')).toBeVisible()
  await expect(main.getByText('By the clock of Europe/Berlin it is 3 April 2027.')).toBeVisible()
  if (process.env.PICTURES) await page.screenshot({ path: `${process.env.PICTURES}/clock-request.png`, fullPage: true })
  for (const colorScheme of ['dark', 'light'] as const) {
    await page.emulateMedia({ colorScheme })
    await expectAccessible(page)
  }
  await page.getByLabel('Language').selectOption('de')
  await expect(main.getByText('Nach der Uhr von Europe/Berlin ist es Freitag, 8. Januar 2027 um 15:00.')).toBeVisible()
  await fits(page)
  await page.setViewportSize({ width: 360, height: 740 })
  await fits(page)
  if (process.env.PICTURES) await page.screenshot({ path: `${process.env.PICTURES}/clock-request-phone.png`, fullPage: true })
  await page.setViewportSize({ width: 1280, height: 800 })
  await page.getByLabel('Sprache').selectOption('en')
  await main.getByRole('button', { name: 'Change the text' }).click()
  const right = text.replace('14:00', '15:00').replace('2 April', '3 April')
  await main.getByRole('textbox', { name: 'text', exact: true }).fill(right)
  await main.getByRole('button', { name: 'Give the agent this text' }).click()
  await expect(main.getByText('the agent has your text')).toBeVisible()
  const said = await page.request.get(`${bench.address}/api/v1/areas/${AREA}/approvals/${asked.id}`)
  expect(await said.json()).toMatchObject({ state: 'refused', unfinished: [{ kind: 'other_clock' }, { kind: 'other_clock' }], decisions: [{ answer: 'no', wanted: { text: right, invoiceId: 'INV-3' } }] })
})

test('whoever is asked reads which signs stay and how many text messages it is, and takes them out', async ({ context, bench }) => {
  const role = `writers-${crypto.randomUUID().slice(0, 8)}`
  const text = '**Your lamp** is on its way – it comes on Friday, 8 January between 10 and 12. Please be at home, or tell us today when it suits you better. Your lamp shop in Hamburg'
  const unfinished = [{ kind: 'marks', path: '/text', written: '**Your lamp**' }, { kind: 'messages', path: '/text', written: '–', messages: { are: 3, could: 2 } }]
  const asked = await bench.tell('ask', { role, caseKey: 'L-14', title: 'Text the customer L-14', input: { text, phone: '+491701234567' }, amount: null, limits: [], agent: 'writer', askedBy: 'action:send-sms', because: null, unfinished })
  await bench.signInAs(context, 'Mia Meyer', { [AREA]: ['approver', role] })
  const page = await context.newPage()
  const main = page.getByRole('main')
  await page.goto(`${bench.address}/areas/${AREA}/inbox/${asked.id}`)
  await expect(main.getByText('It does not arrive as it is meant', { exact: true })).toBeVisible()
  await expect(main.getByText('text says “**Your lamp**”. Nobody turns these signs into anything there: whoever gets it reads them as they stand.')).toBeVisible()
  await expect(main.getByText('text goes out as 3 text messages, and each of them is paid for. Without “–” it would be 2.')).toBeVisible()
  if (process.env.PICTURES) await page.screenshot({ path: `${process.env.PICTURES}/arrives-request.png`, fullPage: true })
  for (const colorScheme of ['dark', 'light'] as const) {
    await page.emulateMedia({ colorScheme })
    await expectAccessible(page)
  }
  await page.getByLabel('Language').selectOption('de')
  await expect(main.getByText('Ohne „–“ käme es mit 2 aus.')).toBeVisible()
  await fits(page)
  await page.setViewportSize({ width: 360, height: 740 })
  await fits(page)
  if (process.env.PICTURES) await page.screenshot({ path: `${process.env.PICTURES}/arrives-request-phone.png`, fullPage: true })
  await page.setViewportSize({ width: 1280, height: 800 })
  await page.getByLabel('Sprache').selectOption('en')
  await main.getByRole('button', { name: 'Change the text' }).click()
  const right = text.replaceAll('**', '').replace('–', '-')
  await main.getByRole('textbox', { name: 'text', exact: true }).fill(right)
  await main.getByRole('button', { name: 'Give the agent this text' }).click()
  await expect(main.getByText('the agent has your text')).toBeVisible()
  const said = await page.request.get(`${bench.address}/api/v1/areas/${AREA}/approvals/${asked.id}`)
  expect(await said.json()).toMatchObject({ state: 'refused', unfinished: [{ kind: 'marks' }, { kind: 'messages', messages: { are: 3, could: 2 } }], decisions: [{ answer: 'no', wanted: { text: right } }] })
})

test('whoever is asked reads whose account stands in the letter, beside the gap in it', async ({ context, bench }) => {
  const role = `writers-${crypto.randomUUID().slice(0, 8)}`
  const text = 'Dear Anna,\n\nyour lamp has arrived. We pay the 149.70 EUR back to DE02 1203 0000 0000 2020 51 by [date].\n\nKind regards\nYour lamp shop'
  const unfinished = [{ kind: 'of_another', path: '/text', written: 'DE02 1203 0000 0000 2020 51', read: 'Ben Weber (K-1002)' }, { kind: 'of_another', path: '/text', written: '149.70' }]
  const letter = { role, caseKey: 'L-6', title: 'Write to the customer L-6', input: { text, invoiceId: 'INV-3' }, amount: null, limits: [], agent: 'writer', askedBy: 'letter-check', because: null }
  const asked = await bench.tell('ask', { ...letter, unfinished })
  const both = await bench.tell('ask', { ...letter, caseKey: 'L-7', title: 'Write to the customer L-7', unfinished: [...unfinished, { kind: 'gap', path: '/text', written: '[date]' }] })
  await bench.signInAs(context, 'Mia Meyer', { [AREA]: ['approver', role] })
  const page = await context.newPage()
  const main = page.getByRole('main')
  await page.goto(`${bench.address}/areas/${AREA}/inbox/${asked.id}`)
  const title = main.getByText('Something in the text belongs to somebody else', { exact: true })
  await expect(title).toBeVisible()
  await expect(main.getByText('text names “DE02 1203 0000 0000 2020 51”. The agent has read it in the record of Ben Weber (K-1002), and the text goes to somebody else.')).toBeVisible()
  await expect(main.getByText('text names “149.70”. The agent has read it in the record of somebody who does not get this.')).toBeVisible()
  await expect(main.getByText('Say yes only when whoever gets it may know this.')).toBeVisible()
  await expect(main.getByText('The text is not finished', { exact: true })).toHaveCount(0)
  const change = main.getByRole('button', { name: 'Change the text' })
  expect((await title.boundingBox())!.y).toBeLessThan((await change.boundingBox())!.y)
  for (const colorScheme of ['dark', 'light'] as const) {
    await page.emulateMedia({ colorScheme })
    await expectAccessible(page)
  }

  // what is open in it stands beside it, in a notice of its own
  await page.goto(`${bench.address}/areas/${AREA}/inbox/${both.id}`)
  await expect(title).toBeVisible()
  await expect(main.getByText('The text is not finished', { exact: true })).toBeVisible()
  await expect(main.getByText('text: “[date]” is a gap that nobody has filled in.')).toBeVisible()
  await page.setViewportSize(PHONE)
  await fits(page)
  await page.getByLabel('Language').selectOption('de')
  await expect(main.getByText('Etwas im Text gehört jemand anderem', { exact: true })).toBeVisible()
  await expect(main.getByText('text nennt „DE02 1203 0000 0000 2020 51“. Der Agent hat das im Datensatz von Ben Weber (K-1002) gelesen, und der Text geht an jemand anderen.')).toBeVisible()
  await fits(page)
  await page.getByLabel('Sprache').selectOption('en')

  await change.click()
  const right = text.replace('DE02 1203 0000 0000 2020 51', 'your account').replace('[date]', 'Friday')
  await main.getByRole('textbox', { name: 'text', exact: true }).fill(right)
  await main.getByRole('button', { name: 'Give the agent this text' }).click()
  await expect(main.getByText('the agent has your text')).toBeVisible()
  const said = await page.request.get(`${bench.address}/api/v1/areas/${AREA}/approvals/${both.id}`)
  expect(await said.json()).toMatchObject({ state: 'refused', unfinished: [{ kind: 'of_another', read: 'Ben Weber (K-1002)' }, { kind: 'of_another', read: null }, { kind: 'gap' }], decisions: [{ answer: 'no', wanted: { text: right, invoiceId: 'INV-3' } }] })
})

test('whoever is asked reads what in the letter is for colleagues, with where the agent has read it, and takes it out', async ({ context, bench }) => {
  const role = `writers-${crypto.randomUUID().slice(0, 8)}`
  const text = 'Dear Anna,\n\nwe are sorry that your lamp is broken. The whole batch of March was faulty. The lamp costs us 31.20 EUR, so we send you a new one.\n\nKind regards\nYour lamp shop'
  const unfinished = [{ kind: 'for_colleagues', path: '/text', written: 'whole batch of March was faulty', read: 'do not tell customers', inField: false }, { kind: 'for_colleagues', path: '/text', written: '31.20 EUR', read: 'purchase_price', inField: true }]
  const asked = await bench.tell('ask', { role, caseKey: 'L-9', title: 'Write to the customer L-9', input: { text, invoiceId: 'INV-3' }, amount: null, limits: [], agent: 'writer', askedBy: 'letter-check', because: null, unfinished })
  await bench.signInAs(context, 'Mia Meyer', { [AREA]: ['approver', role] })
  const page = await context.newPage()
  const main = page.getByRole('main')
  await page.goto(`${bench.address}/areas/${AREA}/inbox/${asked.id}`)
  const title = main.getByText('Something in the text is for colleagues', { exact: true })
  await expect(title).toBeVisible()
  await expect(main.getByText('text says “whole batch of March was faulty”. Where the agent has read it, it says “do not tell customers”.')).toBeVisible()
  await expect(main.getByText('text says “31.20 EUR”. The agent has read it in the field “purchase_price”, which is for colleagues.')).toBeVisible()
  await expect(main.getByText('Say yes only when whoever gets it may know this. Otherwise take it out of the text, or say no.')).toBeVisible()
  await expect(main.getByText('The text is not finished', { exact: true })).toHaveCount(0)
  const change = main.getByRole('button', { name: 'Change the text' })
  expect((await title.boundingBox())!.y).toBeLessThan((await change.boundingBox())!.y)
  for (const colorScheme of ['dark', 'light'] as const) {
    await page.emulateMedia({ colorScheme })
    await expectAccessible(page)
  }
  if (process.env.PICTURES) await page.screenshot({ path: `${process.env.PICTURES}/for-colleagues-desk.png`, fullPage: true })
  await page.setViewportSize(PHONE)
  await fits(page)
  await page.getByLabel('Language').selectOption('de')
  await expect(main.getByText('Etwas im Text ist nur für Kollegen', { exact: true })).toBeVisible()
  await expect(main.getByText('text sagt „31.20 EUR“. Der Agent hat das im Feld „purchase_price“ gelesen, und das ist nur für Kollegen.')).toBeVisible()
  await fits(page)
  if (process.env.PICTURES) await page.screenshot({ path: `${process.env.PICTURES}/for-colleagues-phone.png`, fullPage: true })
  await page.getByLabel('Sprache').selectOption('en')

  await change.click()
  const right = 'Dear Anna,\n\nwe are sorry that your lamp is broken. We send you a new one.\n\nKind regards\nYour lamp shop'
  await main.getByRole('textbox', { name: 'text', exact: true }).fill(right)
  await main.getByRole('button', { name: 'Give the agent this text' }).click()
  await expect(main.getByText('the agent has your text')).toBeVisible()
  const said = await page.request.get(`${bench.address}/api/v1/areas/${AREA}/approvals/${asked.id}`)
  expect(await said.json()).toMatchObject({ state: 'refused', unfinished: [{ kind: 'for_colleagues', read: 'do not tell customers', inField: false }, { kind: 'for_colleagues', read: 'purchase_price', inField: true }], decisions: [{ answer: 'no', wanted: { text: right, invoiceId: 'INV-3' } }] })
})

test('whoever is asked reads which link of the letter the customer cannot open, and puts the state there', async ({ context, bench }) => {
  const role = `writers-${crypto.randomUUID().slice(0, 8)}`
  const [jira, erp] = ['https://lamps.atlassian.net/browse/SUP-12', 'http://erp:8080/orders/4711']
  const text = `Dear Anna,\n\nwe are sorry that your lamp is broken. You can follow the repair at ${jira} at any time. Your order is at ${erp}\n\nKind regards\nYour lamp shop`
  const unfinished = [{ kind: 'closed_link', path: '/text', written: jira, read: 'Jira' }, { kind: 'closed_link', path: '/text', written: erp }]
  const asked = await bench.tell('ask', { role, caseKey: 'L-12', title: 'Write to the customer L-12', input: { text, invoiceId: 'INV-3' }, amount: null, limits: [], agent: 'writer', askedBy: 'letter-check', because: null, unfinished })
  await bench.signInAs(context, 'Mia Meyer', { [AREA]: ['approver', role] })
  const page = await context.newPage()
  const main = page.getByRole('main')
  await page.goto(`${bench.address}/areas/${AREA}/inbox/${asked.id}`)
  await expect(main.getByText('A link that they cannot open', { exact: true })).toBeVisible()
  await expect(main.getByText(`text leads to “${jira}”. That is a page in Jira, and only colleagues can open it.`)).toBeVisible()
  await expect(main.getByText(`text leads to “${erp}”, and whoever gets it cannot open that page.`)).toBeVisible()
  await expect(main.getByRole('button', { name: 'Change the text' })).toBeVisible()
  if (process.env.PICTURES) await page.screenshot({ path: `${process.env.PICTURES}/closed-link-request.png`, fullPage: true })
  for (const colorScheme of ['dark', 'light'] as const) {
    await page.emulateMedia({ colorScheme })
    await expectAccessible(page)
  }
  await page.getByLabel('Language').selectOption('de')
  await expect(main.getByText('Ein Link, den der Empfänger nicht öffnen kann', { exact: true })).toBeVisible()
  await expect(main.getByText(`text verweist auf „${jira}“. Das ist eine Seite in Jira, und nur Kollegen können sie öffnen.`)).toBeVisible()
  await fits(page)
  await page.setViewportSize({ width: 360, height: 740 })
  await fits(page)
  if (process.env.PICTURES) await page.screenshot({ path: `${process.env.PICTURES}/closed-link-request-phone.png`, fullPage: true })
  await page.setViewportSize({ width: 1280, height: 800 })
  await page.getByLabel('Sprache').selectOption('en')
  await main.getByRole('button', { name: 'Change the text' }).click()
  const right = text.replace(`You can follow the repair at ${jira} at any time. Your order is at ${erp}`, 'A colleague has it on the table now, and you get it back on Friday.')
  await main.getByRole('textbox', { name: 'text', exact: true }).fill(right)
  await main.getByRole('button', { name: 'Give the agent this text' }).click()
  await expect(main.getByText('the agent has your text')).toBeVisible()
  const said = await page.request.get(`${bench.address}/api/v1/areas/${AREA}/approvals/${asked.id}`)
  expect(await said.json()).toMatchObject({ state: 'refused', unfinished: [{ kind: 'closed_link', read: 'Jira' }, { kind: 'closed_link', read: null }], decisions: [{ answer: 'no', wanted: { text: right, invoiceId: 'INV-3' } }] })
})

test('whoever is asked reads that the tax is not in the amount, with the field and the right one, and writes it', async ({ context, bench }) => {
  const role = `writers-${crypto.randomUUID().slice(0, 8)}`
  const text = 'Dear Anna,\n\nyour lamp has come back to us. You get 84.03 euros back within five days.\n\nKind regards\nYour lamp shop'
  const unfinished = [{ kind: 'wrong_amount', path: '/text', written: '84.03 euros', amountIs: 'without_tax', read: 'net_amount', is: '100.00 EUR' }]
  const asked = await bench.tell('ask', { role, caseKey: 'L-10', title: 'Write to the customer L-10', input: { text, invoiceId: 'INV-3' }, amount: null, limits: [], agent: 'writer', askedBy: 'letter-check', because: null, unfinished })
  await bench.signInAs(context, 'Mia Meyer', { [AREA]: ['approver', role] })
  const page = await context.newPage()
  const main = page.getByRole('main')
  await page.goto(`${bench.address}/areas/${AREA}/inbox/${asked.id}`)
  const title = main.getByText('An amount is another one than it says', { exact: true })
  await expect(title).toBeVisible()
  await expect(main.getByText('text says “84.03 euros”. Where the agent has read it, the tax is not in it. That is the field “net_amount”. With the tax it is EUR 100.00.')).toBeVisible()
  await expect(main.getByText('The text is not finished', { exact: true })).toHaveCount(0)
  const change = main.getByRole('button', { name: 'Change the text' })
  expect((await title.boundingBox())!.y).toBeLessThan((await change.boundingBox())!.y)
  for (const colorScheme of ['dark', 'light'] as const) {
    await page.emulateMedia({ colorScheme })
    await expectAccessible(page)
  }
  if (process.env.PICTURES) await page.screenshot({ path: `${process.env.PICTURES}/right-amounts-desk.png`, fullPage: true })
  await page.setViewportSize(PHONE)
  await fits(page)
  await page.getByLabel('Language').selectOption('de')
  await expect(main.getByText('Ein Betrag ist ein anderer, als hier steht', { exact: true })).toBeVisible()
  await expect(main.getByText('text sagt „84.03 euros“. Wo der Agent das gelesen hat, ist die Steuer nicht dabei. Das ist das Feld „net_amount“. Mit der Steuer sind es 100,00 EUR.')).toBeVisible()
  await fits(page)
  if (process.env.PICTURES) await page.screenshot({ path: `${process.env.PICTURES}/right-amounts-phone.png`, fullPage: true })
  await page.getByLabel('Sprache').selectOption('en')

  await change.click()
  const right = text.replace('84.03', '100.00')
  await main.getByRole('textbox', { name: 'text', exact: true }).fill(right)
  await main.getByRole('button', { name: 'Give the agent this text' }).click()
  await expect(main.getByText('the agent has your text')).toBeVisible()
  const said = await page.request.get(`${bench.address}/api/v1/areas/${AREA}/approvals/${asked.id}`)
  expect(await said.json()).toMatchObject({ state: 'refused', unfinished: [{ kind: 'wrong_amount', amountIs: 'without_tax', is: '100.00 EUR' }], decisions: [{ answer: 'no', wanted: { text: right, invoiceId: 'INV-3' } }] })
})

test('whoever is asked reads that the letter is in German and the customer writes in Polish, and says no with the language', async ({ context, bench }) => {
  const role = `writers-${crypto.randomUUID().slice(0, 8)}`
  const text = 'Guten Tag Anna Nowak,\n\nIhre Lampe ist seit Montag unterwegs und kommt morgen bei Ihnen an. Bitte nennen Sie uns den номер, wenn sie nicht kommt.\n\nFreundliche Grüße\nIhr Lampenladen'
  const unfinished = [{ kind: 'language', path: '/text', written: 'Guten Tag Anna Nowak, Ihre Lampe ist seit Montag unterwegs und kommt morgen bei Ihnen an.', language: 'de', theirs: ['pl'] }, { kind: 'letters', path: '/text', written: 'номер', language: 'ru' }]
  const asked = await bench.tell('ask', { role, caseKey: 'L-8', title: 'Write to the customer L-8', input: { text, invoiceId: 'INV-3' }, amount: null, limits: [], agent: 'writer', askedBy: 'language-check', because: null, unfinished })
  await bench.signInAs(context, 'Mia Meyer', { [AREA]: ['approver', role] })
  const page = await context.newPage()
  const main = page.getByRole('main')
  await page.goto(`${bench.address}/areas/${AREA}/inbox/${asked.id}`)
  const title = main.getByText('The text is in another language', { exact: true })
  await expect(title).toBeVisible()
  await expect(main.getByText('text is in German: “Guten Tag Anna Nowak, Ihre Lampe ist seit Montag unterwegs und kommt morgen bei Ihnen an.” It belongs in Polish.')).toBeVisible()
  await expect(main.getByText('text: “номер” is in the letters of Russian, and the agent has read that nowhere.')).toBeVisible()
  await expect(page.getByRole('region', { name: 'Why you are asked' })).toContainText('in another language than the one of whoever gets it')
  const no = main.getByRole('button', { name: 'No, with a reason' })
  expect((await title.boundingBox())!.y).toBeLessThan((await no.boundingBox())!.y)
  for (const colorScheme of ['dark', 'light'] as const) {
    await page.emulateMedia({ colorScheme })
    await expectAccessible(page)
  }
  await page.setViewportSize(PHONE)
  await fits(page)
  await page.getByLabel('Language').selectOption('de')
  await expect(main.getByText('Der Text ist in einer anderen Sprache', { exact: true })).toBeVisible()
  await expect(main.getByText('Er müsste auf Polnisch sein.')).toBeVisible()
  await fits(page)
  await page.getByLabel('Sprache').selectOption('en')

  await no.click()
  await page.getByLabel('Why not?').fill('Write it in English, she reads that.')
  await fits(page)
  await page.getByRole('button', { name: 'Say no' }).click()
  await expect(main.getByText('You said no to')).toBeVisible()
  const said = await page.request.get(`${bench.address}/api/v1/areas/${AREA}/approvals/${asked.id}`)
  expect(await said.json()).toMatchObject({ state: 'refused', askedBy: 'language-check', unfinished: [{ kind: 'language', language: 'de', theirs: ['pl'] }, { kind: 'letters', language: 'ru' }], decisions: [{ answer: 'no', reason: 'Write it in English, she reads that.' }] })
})
