import { describe, expect, test } from 'bun:test'
import { goesOn, notYetCome, speaksOfThat, takesSome, timeDropped, timeOfCard, timeOfNobody, timesBeside, withoutAnswered, yearOfNobody } from '../time-before.ts'

describe('the time of the last answer, for a question that goes by it', () => {
  test('a month, with the one before it, the one after it and the same one of the year before', () => {
    expect(timesBeside('"2026-11" is 2026-11-01 to 2026-11-30.')).toBe(
      'Its time was during(\'2026-11\'). "The month before" it is during(\'2026-10\'). "The month after" it is during(\'2026-12\'). "The year before", "a year before" and "a year earlier" mean the same month of the other year, during(\'2025-11\'), and not the whole year.',
    )
  })
  const during = (days: string): string[] => [...(timesBeside(days) ?? '').matchAll(/during\('([^']*)'\)/g)].map(([, one]) => one!)
  test('by the calendar, for each unit that somebody names', () => {
    for (const [words, from, to, ...wanted] of [
      // last month, asked in January: the words moved on, and the days did not
      ['last month', '2026-12-01', '2026-12-31', '2026-12', '2026-11', '2027-01', '2025-12'], ['2027-01', '2027-01-01', '2027-01-31', '2027-01', '2026-12', '2027-02', '2026-01'],
      ['2028-02', '2028-02-01', '2028-02-29', '2028-02', '2028-01', '2028-03', '2027-02'], ['2027-03', '2027-03-01', '2027-03-31', '2027-03', '2027-02', '2027-04', '2026-03'],
      ['2027-Q1', '2027-01-01', '2027-03-31', '2027-Q1', '2026-Q4', '2027-Q2', '2026-Q1'], ['2026', '2026-01-01', '2026-12-31', '2026', '2025', '2027'],
      ['last week', '2026-12-28', '2027-01-03', '2026-W53', '2026-W52', '2027-W01'],
      // no unit of a calendar: only the year before is clear
      ['last 30 days', '2026-12-01', '2026-12-30', '2026-12-01 to 2026-12-30', '2025-12-01 to 2025-12-30'], ['2028-01 to 2028-02', '2028-01-01', '2028-02-29', '2028-01-01 to 2028-02-29', '2027-01-01 to 2027-02-28'],
    ] as const) expect([words, ...during(`"${words}" is ${from} to ${to}.`)]).toEqual([words, ...wanted])
    expect(during('"today" is 2028-02-29.')).toEqual(['2028-02-29', '2028-02-28', '2028-03-01', '2027-02-28'])
  })
  test('once, when two words stand for the same days, and beside other facts', () => {
    expect(during('"2026-11" is 2026-11-01 to 2026-11-30. Channel: 10 is web. "last month" is 2026-11-01 to 2026-11-30.')).toEqual(['2026-11', '2026-10', '2026-12', '2025-11'])
  })
  test('nothing for an answer about now, for one about two times, and for one of a source alone', () => {
    for (const days of ['', undefined, 'Channel: 10 is web.', '"2026-11" is 2026-11-01 to 2026-11-30. "2025-11" is 2025-11-01 to 2025-11-30.']) expect([days, timesBeside(days)]).toEqual([days, null])
  })
  test('where a calendar ends, it says what there is', () => {
    expect(during('"0001" is 0001-01-01 to 0001-12-31.')).toEqual(['0001', '0002'])
    expect(during('"9999-12" is 9999-12-01 to 9999-12-31.').length).toBeGreaterThan(0)
  })
})

describe('a question that goes on and names no time keeps the last one', () => {
  const [december, yearBefore] = ['"2026-12" is 2026-12-01 to 2026-12-31.', '"2025-12" is 2025-12-01 to 2025-12-31.']
  test.each(['And what were those worth?', 'How many of them came over the web?', 'Only Germany', 'And for the phone?', 'now by region please', 'then only Germany', 'jetzt nach Region', 'maintenant par région', 'Und was waren die wert?', 'nur Österreich', 'Et pour le téléphone ?', '¿Y solo Alemania?', 'E solo la Germania?', 'E quanto valiam?', 'En alleen Duitsland?', 'ドイツだけ', '只看德国', '독일만', 'केवल जर्मनी', 'ألمانيا فقط'])(
    '%s', (question) => { expect(timeOfNobody(question, yearBefore, december)).toBe("during('2026-12')") })
  test.each([
    'And in the year before?', 'a year earlier', 'the previous one', 'and then?', 'by month', 'and today?', 'and now?', 'und jetzt?', 'et maintenant ?', 'in total since the beginning?', 'And in 2025?', 'And in November?', 'im Vorjahr?', 'und davor?', 'nach Monaten', "et l'année d'avant ?", 'el año anterior',
    "l'anno prima?", 'e no mês seguinte?', 'en daarvoor?', '前年は？', 'その前は？', '去年呢？', '그 전에는?', 'और उससे पहले?', 'والسنة التي قبلها؟',
  ])('another time may be meant: %s', (question) => { expect(timeOfNobody(question, yearBefore, december)).toBeNull() })
  test('and hears of it also when the time is left out', () => {
    for (const question of ['only repairs', 'by team please', 'nur Österreich', 'ドイツだけ']) expect([question, timeDropped(question, '', december)]).toEqual([question, "during('2026-12')"])
    // it could not be read, chooses a time, the one before had none or two, or another time is meant
    for (const [days, before] of [[undefined, december], [december, december], ['', ''], ['', undefined], ['', `${december} ${yearBefore}`]]) expect([days, before, timeDropped('only repairs', days, before)]).toEqual([days, before, null])
    for (const question of ['in total since the beginning?', 'And in November?', 'over all years', 'und insgesamt?']) expect([question, timeDropped(question, '', december)]).toEqual([question, null])
  })
  test('nothing where the same time is counted, beside another one too, and where one of them has none or the last one had two', () => {
    for (const [days, before] of [[december, december], [`${december} ${yearBefore}`, december], ['', december], [undefined, december], [yearBefore, ''], [yearBefore, undefined], ['"2024" is 2024-01-01 to 2024-12-31.', `${december} ${yearBefore}`]]) expect([days, before, timeOfNobody('Only Germany', days, before)]).toEqual([days, before, null])
  })
})

test('days that have not come: every time of the answer begins after today', () => {
  const [quarter, month] = ['"2027-Q1" is 2027-01-01 to 2027-03-31.', '"2026-12" is 2026-12-01 to 2026-12-31.']
  for (const [days, today, is] of [
    [quarter, '2026-12-31', "during('2027-Q1')"], [quarter, '2027-01-01', null], [`${quarter} ${month}`, '2026-12-31', null], [`${quarter} ${month}`, '2026-11-30', "during('2027-Q1'), during('2026-12')"], ['', '2026-12-31', null], [undefined, '2026-12-31', null],
  ] as const) expect([days, today, notYetCome(days, today)]).toEqual([days, today, is])
})

test('the time for a card whose model named none, in the language of the question', () => {
  const [english, german] = ['Is that more than the target?', 'Ist das mehr als das Ziel?']
  for (const [from, to, question, is] of [
    ['2026-11-01', '2026-11-30', english, 'November 2026'], ['2026-12-01', '2026-12-31', german, 'Dezember 2026'], ['2026-11-01', '2026-11-30', 'それは目標より多いですか？', '2026年11月'], ['2026-10-01', '2026-12-31', german, 'Q4 2026'], ['2026-01-01', '2026-12-31', english, '2026'],
    ['2026-12-28', '2027-01-03', english, '28 December 2026 – 3 January 2027'], ['2026-10-01', '2026-12-15', german, '1. Oktober – 15. Dezember 2026'],
  ] as const) expect([question, timeOfCard(`"this" is ${from} to ${to}.`, question)?.replace(/[\u2009\u202F]/g, ' ')]).toEqual([question, is])
  expect(timeOfCard('"yesterday" is 2026-12-30.', german)).toBe('30. Dezember 2026')
  for (const days of ['', undefined, '"2026" is 2026-01-01 to 2026-12-31. "2025" is 2025-01-01 to 2025-12-31.']) expect(timeOfCard(days, english)).toBeNull()
})

test('a question that goes on from the one before it, in every language: a whole one in Japanese or Chinese has no blank and is no single word', () => {
  for (const question of [
    '11月は？', 'それは目標より多いですか', '¿Y cuánto vendimos en noviembre del año pasado?', '那十一月呢？', '그럼 11월은?', 'और नवंबर में कितना बेचा हमने?', 'وفي نوفمبر؟', 'لكن كم كان ذلك في نوفمبر من العام الماضي؟', '¿Y en 2025?',
    'Et en novembre ?', 'And in November?', 'E a novembre?', 'From how many different customers?', 'Von wie vielen verschiedenen Kunden?', 'De combien de clients différents ?',
  ]) expect([question, goesOn(question)]).toEqual([question, true])
  for (const question of [
    '先月の注文は何件ですか？', '2026年の売上高はいくらですか？', '我们去年十一月卖了多少灯具？', 'How many orders did we get in November?', '지난달에 얼마나 많은 주문이 들어왔나요?', 'كم طلبًا وصلنا في نوفمبر من العام الماضي؟', 'पिछले महीने हमें कितने ऑर्डर मिले थे?',
    'Entre quelles dates avons-nous vendu le plus ?', 'Orders in November by region and country', 'In which month was turnover highest?', 'In welchem Monat war der Umsatz am höchsten?',
  ]) expect([question, goesOn(question)]).toEqual([question, false])
})

describe('a month without a year', () => {
  const at = (month: string): string => `"${month}" is ${month}-01 to ${month}-${new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5)), 0)).getUTCDate()}.`
  test('is the last one that there was, when another one was counted', () => {
    for (const [question, counted, today, meant] of [
      ['the same for November', '2025-11', '2026-12-31', '2026-11'], ['What was our turnover in November?', '2024-11', '2026-12-31', '2026-11'], ['und im Oktober?', '2025-10', '2026-12-31', '2026-10'], ['And in December?', '2025-12', '2026-12-31', '2026-12'],
      // it has not come yet
      ['And in December?', '2024-12', '2026-11-30', '2025-12'], ['Et en novembre ?', '2025-11', '2026-12-31', '2026-11'], ['11月は？', '2025-11', '2026-12-31', '2026-11'], ['und im Oktober?', '2027-10', '2026-12-31', '2026-10'],
    ] as const) expect([question, yearOfNobody(question, at(counted), at('2026-12'), today)?.meant]).toEqual([question, `during('${meant}')`])
  })
  test('in the first week of a month either the one that has just begun or the whole one of last year', () => {
    expect(yearOfNobody('in January?', at('2026-01'), undefined, '2027-01-02')).toBeNull()
    expect(yearOfNobody('in January?', at('2025-01'), undefined, '2027-01-02')?.meant).toBe("during('2027-01')")
    expect(yearOfNobody('in January?', at('2026-01'), undefined, '2027-01-20')?.meant).toBe("during('2027-01')")
  })
  test('or the one of the year that was spoken of', () => {
    expect(yearOfNobody('and in November?', at('2025-11'), at('2025-12'), '2026-12-31')).toBeNull()
    expect(yearOfNobody('and in November?', at('2025-11'), '"2025" is 2025-01-01 to 2025-12-31.', '2026-12-31')).toBeNull()
    expect(yearOfNobody('and in November?', at('2026-11'), at('2025-12'), '2026-12-31')).toBeNull()
  })
  test.each(['And in November 2025?', "and in November '25?", 'November of the year before', 'last November', 'im letzten November', 'im November des Vorjahres', 'en novembre dernier', 'el noviembre pasado', '去年11月呢？', 'October and November', 'and in Berlin?'])('says for itself which one, or is none: %s', (question) => {
    expect(yearOfNobody(question, at('2025-11'), at('2026-12'), '2026-12-31')).toBeNull()
  })
  test('nothing where no month alone was counted', () => {
    for (const days of ['', undefined, '"2025" is 2025-01-01 to 2025-12-31.', `${at('2025-11')} ${at('2026-11')}`, at('2025-10')]) expect([days, yearOfNobody('and in November?', days, at('2026-12'), '2026-12-31')]).toEqual([days, null])
  })
})

test('"only repairs" is the number before it, of these rows alone', () => {
  for (const question of ['only repairs', 'only companies', 'Repairs only', 'just Germany please', 'and only the late ones', 'nur Gas', 'Und nur Firmen?', 'seulement les entreprises', 'les entreprises uniquement', 'solo empresas', 'solo le aziende', 'só empresas', 'alleen bedrijven', '只看德国', '法人のみ', 'ガスだけ', '기업만', 'केवल कंपनियां', 'فقط الشركات'])
    expect([question, takesSome(question)]).toEqual([question, true])
  for (const question of ['And in November?', 'How many customers bought only once in 2026?', 'What did we only sell in the last three months of the year?', 'by region', 'nuremberg', 'solothurn', 'justice', 'And of companies?']) expect([question, takesSome(question)]).toEqual([question, false])
})

test('what speaks of the answer before', () => {
  for (const question of ['How many customers is that?', 'and how much of it is from companies?', 'How many of them are for gas?', 'Wie viele Kunden sind das?', 'und wie viele davon?', 'Combien de clients cela fait ?', 'And what were those worth?']) expect([question, speaksOfThat(question)]).toEqual([question, true])
  for (const question of ['How many customers do we have?', 'and in November?', 'What was the turnover with the customers that complained in December 2026, by region?', 'Which of these products did we sell to how many customers in the year before?']) expect([question, speaksOfThat(question)]).toEqual([question, false])
})

test('a whole question holds nothing that had its answer', () => {
  const before = ['How much money is overdue today?']
  for (const [whole, question, is] of [
    ['How much money is overdue today, and how many customers is that?', 'How many customers is that?', 'How many customers is that? (How much money is overdue today?)'],
    ['How much money is overdue today and how many customers is that?', 'and how many customers is that?', 'and how many customers is that? (How much money is overdue today?)'],
    // the two together are what is asked now
    ['How much money is overdue today by region?', 'by region', 'How much money is overdue today by region?'], ['How many customers have an overdue bill today?', 'How many customers is that?', 'How many customers have an overdue bill today?'],
    ['How much money is overdue today, and how many customers is that, by region?', 'by region', 'How much money is overdue today, and how many customers is that, by region?'],
  ] as const) expect(withoutAnswered(whole, question, before)).toBe(is)
  expect(withoutAnswered('Wie viel ist überfällig, und wie viele Kunden sind das?', 'Wie viele Kunden sind das?', ['Wie viel ist überfällig?'])).toBe('Wie viele Kunden sind das? (Wie viel ist überfällig?)')
})
