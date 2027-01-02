import { describe, expect, test } from 'bun:test'
import { dayWritten, isDayOfReceipt, isOfGoods, namesDay, saidToHaveCome, saidTooLate } from '../index.ts'

/** A Wednesday. */
const TODAY = '2026-12-02'
const daysOf = (text: string): string[] => saidToHaveCome(text, TODAY).map(({ day }) => day)

describe('a field for the day on which something came in', () => {
  test.each([
    'received_on', 'receivedAt', 'date_received', 'receivedDate', 'notice_received_on', 'invoice_received_on', 'Date of receipt', 'dayOfReceipt', 'came_in_on', 'incoming_date',
    'Eingangsdatum', 'eingang', 'eingegangen_am', 'Posteingangsdatum', 'zugangsdatum', 'Eingang der Kündigung', 'reçu_le', 'date_reception', 'Date de réception', 'fecha_recepcion', 'recibido_el', 'data_ricezione', 'ricevuto_il',
    'ontvangen_op', 'ontvangstdatum', 'data_recebimento', 'recebido_em', 'data_wpływu', 'data_otrzymania',
  ])('%s is one', (name) => expect(isDayOfReceipt(name)).toBe(true))
  test.each([
    'goods_received_on', 'payment_received_on', 'receipt_date', 'return_received_on', 'expected_received_date', 'received_by', 'order_date', 'cancelled_on', 'ends_on', 'valid_from', 'created_at', 'answer_received_at',
    'Wareneingangsdatum', 'zahlungseingang', 'zahlung_eingegangen_am', 'due_on', 'date', 'zugang_zahlung', 'received_until',
  ])('%s is none', (name) => expect(isDayOfReceipt(name)).toBe(false))
})

test('what stands around a field says what it is about', () => {
  for (const around of ['', 'mail', 'contract notice']) expect([around, isDayOfReceipt('received_on', around)]).toEqual([around, true])
  for (const around of ['parcel', 'order items', 'answer', 'Zahlung']) expect([around, isDayOfReceipt('received_on', around)]).toEqual([around, false])
  for (const name of ['book-goods-receipt', 'Book a parcel that came back', 'Wareneingang buchen', 'Register a delivery']) expect([name, isOfGoods(name)]).toEqual([name, true])
  for (const name of ['answer-cancellation', 'Give money back', 'Book a cancellation', 'Antwort senden']) expect([name, isOfGoods(name)]).toEqual([name, false])
})

test('a day as somebody has written it in a field', () => {
  for (const [text, day] of [['30.11.2026', '2026-11-30'], ['30 November 2026 23:50', '2026-11-30'], ['11/30/2026', '2026-11-30'], ['05/12/2026', '2026-05-12'], ['04/03/2026', null], ['soon', null], ['30.11.2026 and 1.12.2026', null], ['', null]] as const) expect([text, dayWritten(text, TODAY)]).toEqual([text, day])
})

describe('a sentence that says when something came in', () => {
  test.each([
    ['We received your cancellation on 2 December 2026.', '2026-12-02'],
    ['We have received your letter on Wednesday, 2 December.', '2026-12-02'],
    ['Your objection reached us on 2 December 2026, one day after the end of the period.', '2026-12-02'],
    ['Your cancellation, which arrived on December 2, 2026, is too late.', '2026-12-02'],
    ['We received your letter of 30 November on 2 December 2026.', '2026-12-02'],
    ['We received your cancellation today.', '2026-12-02'],
    ['Your request came in yesterday, and we are on it.', '2026-12-01'],
    ['Dear Anna,\n\nthank you for your email, which we received on 2 December. Your contract goes on for a year.', '2026-12-02'],
    ['Date of receipt: 2 December 2026\nContract: K-4711', '2026-12-02'],
    ['- **Received on:** 2026-12-02', '2026-12-02'],
    ['Ihre Kündigung ist am 2. Dezember 2026 bei uns eingegangen.', '2026-12-02'],
    ['Ihre Kündigung vom 30. November haben wir am 02.12.2026 erhalten.', '2026-12-02'],
    ['Ihr Widerspruch ging am 2. Dezember bei uns ein.', '2026-12-02'],
    ['Ihr Kündigungsschreiben ist heute bei uns eingegangen.', '2026-12-02'],
    ['Wir haben Ihre Schadenmeldung am Mittwoch, den 2. Dezember 2026, erhalten.', '2026-12-02'],
    ['Eingangsdatum: 02.12.2026', null],
    ['Eingang: 2. Dezember 2026', '2026-12-02'],
    ['Nous avons reçu votre résiliation le 2 décembre 2026.', '2026-12-02'],
    ['Votre demande nous est parvenue aujourd’hui.', '2026-12-02'],
    ['Hemos recibido su solicitud el 2 de diciembre de 2026.', '2026-12-02'],
    ['Su cancelación llegó el 2 de diciembre.', '2026-12-02'],
    ['Abbiamo ricevuto la sua disdetta il 2 dicembre 2026.', '2026-12-02'],
    ['Wij hebben uw opzegging op 2 december 2026 ontvangen.', '2026-12-02'],
    ['Recebemos o seu cancelamento em 2 de dezembro de 2026.', '2026-12-02'],
    ['Otrzymaliśmy Państwa wypowiedzenie 2 grudnia 2026.', '2026-12-02'],
    ['Państwa wniosek wpłynął w dniu 2 grudnia 2026 r.', '2026-12-02'],
  ])('%s', (text, day) => expect(daysOf(text)).toEqual(day === null ? ['2026-12-02'] : [day]))

  test.each([
    'We received your letter of 2 December 2026.', 'Your cancellation has to be received by 2 December 2026.', 'We received your complaint and will visit you on 4 December 2026.', 'We received your lamp on 2 December 2026.',
    'Your order of 2 December 2026 has arrived.', 'Please send us the form on 2 December 2026.', 'We have not received your letter on 2 December 2026.', 'If we had received your cancellation on 30 November, it would have been in time.',
    'Your contract ends on 2 December 2026.', 'We received your payment on 2 December 2026.', 'We have received your request. Our technician comes on 4 December 2026.', 'Your parcel arrived on 2 December 2026.',
    'Ihre Kündigung vom 2. Dezember 2026 haben wir erhalten.', 'Ihre Kündigung muss bis zum 2. Dezember 2026 bei uns eingegangen sein.', 'Wir haben Ihre Anfrage erhalten und melden uns am 4. Dezember 2026.', 'Die Lampe ist am 2. Dezember 2026 bei uns eingetroffen.',
    'Nous avons reçu votre lettre du 2 décembre 2026.', 'Hemos recibido su carta de 2 de diciembre de 2026.', 'Abbiamo ricevuto la sua lettera del 2 dicembre 2026.', 'Wij hebben uw brief van 2 december 2026 ontvangen.', 'Thank you for your letter.',
    'Otrzymaliśmy Państwa pismo z dnia 2 grudnia 2026.', 'Recebemos a sua carta de 2 de dezembro de 2026.',
  ])('not in: %s', (text) => expect(saidToHaveCome(text, TODAY)).toEqual([]))

  test('gives the whole sentence, and the same one only once', () => {
    const text = 'Dear Ms Berger,\n\nWe received your cancellation on 2 December 2026. The contract goes on.\n\nKind regards'
    expect(saidToHaveCome(text, TODAY)).toEqual([{ start: 17, end: expect.any(Number), written: 'We received your cancellation on 2 December 2026.', day: '2026-12-02' }])
  })
  test('a day without a year is the last one of this name', () => {
    expect(saidToHaveCome('We received your letter on 30 December.', '2027-01-04').map(({ day }) => day)).toEqual(['2026-12-30'])
  })
  test('a long text takes no time', () => {
    const text = 'We received your letter. '.repeat(20_000)
    const began = performance.now()
    saidToHaveCome(text, TODAY)
    saidTooLate(text)
    expect(performance.now() - began).toBeLessThan(3_000)
  })
})

describe('a text that says that somebody was too late', () => {
  test.each([
    'Unfortunately your cancellation is too late.', 'It came after the end of the notice period, and the notice period has expired.', 'Your objection was not received in time.', 'You have missed the deadline.', 'This is outside of the period: the deadline has already passed.',
    'Leider ist Ihre Kündigung zu spät eingegangen.', 'Ihre Kündigung ist nicht fristgerecht.', 'Die Widerrufsfrist ist leider bereits abgelaufen.', 'Ihr Widerspruch ging nach Ablauf der Frist ein.', 'Votre demande est arrivée hors délai.', 'Le délai de résiliation est dépassé.',
    'Su solicitud está fuera de plazo.', 'La sua disdetta è arrivata troppo tardi.', 'Uw opzegging is te laat.', 'O prazo já terminou.', 'Państwa wniosek wpłynął po terminie.',
  ])('%s', (text) => expect(saidTooLate(text)).toHaveLength(1))
  test.each([
    'We are sorry that our delivery came too late.', 'Entschuldigen Sie unsere verspätete Antwort.', 'Ihre Lampe wurde leider zu spät geliefert.', 'Your cancellation came in time.', 'The period ends on 31 December.', 'Nous sommes désolés que notre livraison soit arrivée trop tard.',
  ])('not in: %s', (text) => expect(saidTooLate(text)).toEqual([]))
})

test('whether a day stands in a text, in whatever way it is written', () => {
  for (const text of ['It came on 30 November 2026.', 'Eingang 30.11.2026', 'on 30 November', '2026-11-30']) expect([text, namesDay(text, '2026-11-30')]).toEqual([text, true])
  for (const text of ['It came on 2 December 2026.', 'on 30 November 2025', '']) expect([text, namesDay(text, '2026-11-30')]).toEqual([text, false])
})
