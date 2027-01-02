import { describe, expect, test } from 'bun:test'
import { isInOtherLanguage, judgedIn, languageOf, monthsIn, quarterIn, saidAsToday, thisOneIn, timeAsAsked, timeIn } from '../asked-in.ts'
import { asksForPartOf, asksForShare, asksHowMany, asksWhichIsMore, inventedIn, Known, shown, yearOverIn } from '../model-words.ts'

describe('the language of a question', () => {
  test.each([
    ['Wie viele Bestellungen haben wir im Dezember 2026 bekommen?', 'de'], ['How many orders did we get in December 2026?', 'en'], ['Combien de commandes avons-nous reçues en décembre 2026 ?', 'fr'],
    ['2026年12月に受けた注文は何件ですか？', 'ja'], ['दिसंबर 2026 में हमें कितने ऑर्डर मिले?', 'hi'], ['कितने key accounts ने L-20 खरीदा?', 'hi'], ['كم طلبًا وصلنا في ديسمبر ٢٠٢٦؟', 'ar'],
    ['در دسامبر ۲۰۲۶ چند سفارش گرفتیم؟', null], ['Orders', null], ['', null], ['2026', null],
  ])('%s', (question, language) => { expect(languageOf(question)).toBe(language) })
})

test('a text in another language than the question: no word of it can stand there', () => {
  for (const [text, question] of [['The most that a customer may owe us.', 'Wie viele Kunden schulden uns mehr, als ihr Kreditlimit erlaubt?'], ['Credit limit', '与信限度額を超えている顧客は？'], ['売上', 'Turnover']] as const) expect(isInOtherLanguage(text, question)).toBe(true)
  for (const [text, question] of [['The most that a customer may owe us.', 'How many customers owe us more than their limit?'], ['Credit limit', 'Kreditlimit'], ['', '顧客は？'], ['42', '顧客は？'], ['売上', '売上高は？']] as const) expect(isInOtherLanguage(text, question)).toBe(false)
})

describe('the time of an answer is in the language of the question', () => {
  const [ja, hi, ar, arDigits, de, fr, en] = ['2026年12月に受けた注文は何件ですか？', 'दिसंबर 2026 में हमें कितने ऑर्डर मिले?', 'كم طلبًا وصلنا في ديسمبر 2026؟', 'كم طلبًا وصلنا في ديسمبر ٢٠٢٦؟', 'Wie viele Bestellungen haben wir im Dezember 2026 bekommen?', 'Combien de commandes avons-nous reçues en décembre 2026 ?', 'How many orders did we get in December 2026?'] as const
  test.each([
    ['Dezember 2026', ja, '2026年12月'], ['December 2026', hi, 'दिसंबर 2026'], ['December 2026', ar, 'ديسمبر 2026'], ['December 2026', arDigits, 'ديسمبر ٢٠٢٦'], ['December 2026', de, 'Dezember 2026'],
    ['2026-12-31', ja, '2026年12月31日'], ['2026-09-30', de, '30. September 2026'], ['31 December 2026', hi, '31 दिसंबर 2026'], ['December 31, 2026', fr, '31 décembre 2026'], ['2026-12', en, 'December 2026'],
    ['Oktober bis November 2026', ja, '2026年10月～2026年11月'], ['October 2026 to November 2026', fr, 'Octobre – novembre 2026'], ['2026-10-01 – 2026-12-31', de, '1. Oktober – 31. Dezember 2026'],
    // some of them, in the order in which they stand there, and the day behind "as of"
    ['October 2026 and November 2026', hi, 'अक्टूबर 2026 और नवंबर 2026'], ['November 2026 gegenüber Oktober 2026', ja, '2026年11月、2026年10月'], ['October and November 2026', arDigits, 'أكتوبر ٢٠٢٦ ونوفمبر ٢٠٢٦'],
    ['2026-12-31 und 2025-12-31', en, '31 December 2026 and 31 December 2025'], ['as of 2026-12-31', ja, '2026年12月31日'], ['November 2026 compared to October 2026', de, 'November 2026 und Oktober 2026'],
    // A Mac writes October in Hindi with another letter in it
  ])('%s, asked as %s', (period, question, said) => { expect(timeAsAsked(period, question)?.replace(/[\s\u2009]+/gu, ' ').replaceAll('अक्तूबर', 'अक्टूबर')).toBe(said) })
  test.each([
    // it is in the language already, it is no day, or something else stands beside it
    ['Dezember 2026', de], ['31 December 2026', en], ['December 31, 2026', en], ['April 2026', de], ['2026年12月', ja], ['2026', ja], ['Q4 2026', hi], ['2026年', ja], ['last week', ja], ['Q3 und Q4 2026', ja], ['November 2026 ohne Oktober 2026', ja],
    ['Smarch 2026', ja], ['2026-13-01', ja], ['November 2026 to October 2026', ja], ['31.12.2026 und 31.12.2025', de], ['Dezember 2026', 'Umsatz?'],
  ])('%s stays as it is', (period, question) => { expect(timeAsAsked(period, question)).toBe(period) })
  test.each(['now', 'Today', 'jetzt', 'aujourd’hui', '現在', 'आज', 'اليوم'])('“%s” is no time: the card says when it was asked', (period) => { expect(timeAsAsked(period, ja)).toBeNull() })
  test('the days that stand in it have to be known, in the digits of any alphabet', () => {
    const time = new Known().add('كم طلبًا وصلنا في ديسمبر ٢٠٢٦؟')
    expect(shown('December 2026', 120, 'time', time, arDigits)).toBe('ديسمبر ٢٠٢٦')
    expect(shown('ديسمبر ٢٠٢٥', 120, 'time', time, arDigits)).toBeNull()
  })
})

describe('a time in a question is seen in every language of the app', () => {
  test.each([
    ['كم بلغ حجم مبيعاتنا في ديسمبر ٢٠٢٦؟', '2026'], ['२०२६ में कितने ऑर्डर मिले?', '2026'], ['Chiffre d’affaires du mois dernier', 'mois dernier'], ['Les 3 derniers mois ?', 'derniers mois'], ['Ventas de la semana pasada', 'semana pasada'], ['¿Cuántos pedidos ayer?', 'ayer'],
    ['Fatturato dello scorso mese', 'scorso mese'], ["Ordini di quest'anno", "quest'anno"], ['Pedidos do mês passado', 'mês passado'], ['Omzet van vorige maand', 'vorige maand'], ['先月の売上高は？', '先月'], ['過去30日の注文は？', '過去30日'], ['去年有多少订单？', '去年'],
    ['지난달 매출은?', '지난달'], ['पिछले महीने कितने ऑर्डर मिले?', 'पिछले महीने'], ['كم طلبًا وصلنا الشهر الماضي؟', 'الشهر الماضي'], ['آخر 30 يوم', 'آخر 30 يوم'], ['Umsatz im letzten Quartal', 'letzten Quartal'], ['Orders of the last 7 days', 'last 7 days'],
    ['How many customers do we have?', null], ['Combien de clients avons-nous ?', null], ['顧客は何社ありますか？', null], ['हमारे कितने ग्राहक हैं?', null], ['كم عدد عملائنا؟', null], ['¿Cuántos clientes tenemos?', null], ['Product 20261', null],
  ])('%s', (question, time) => { expect(timeIn(question)).toBe(time) })
  test.each([
    ['How much did we sell this year?', 'this year', '2027'], ['Umsatz dieses Jahres', 'dieses Jahres', '2027'], ['Ventes de cette année', 'cette année', '2027'], ['今年の売上高は？', '今年', '2027'], ['इस साल का टर्नओवर?', 'इस साल', '2027'], ['مبيعات هذا العام', 'هذا العام', '2027'],
    ['Orders this month', 'this month', '2027-01'], ['Commandes de ce mois', 'ce mois', '2027-01'], ['今月の注文は？', '今月', '2027-01'], ['طلبات هذا الشهر', 'هذا الشهر', '2027-01'],
  ])('%s', (question, said, is) => { expect(thisOneIn(question, '2027-01-01')).toEqual({ said, is }) })
  test('no time of today in what only has a word of it', () => { for (const question of ['Which monthly report is this?', 'Combien de clients ?', '昨日までではない']) expect(thisOneIn(question, '2027-01-01')).toBeNull() })
  test('so many of a hundred, and no amount and no larger number', () => {
    for (const question of ['How many out of 100 orders were late?', 'Claims per hundred orders', 'How many of every 100 parcels got lost?', 'Reklamationen pro 100 Bestellungen', 'Wie viele von je 100 Paketen?', 'Retours sur 100 commandes', 'Van 100 orders, hoeveel te laat?', '100件の請求書のうち、1月に届いたのは何件ですか？', '注文100件中、何件が遅れましたか？']) expect([question, asksForShare(question), asksHowMany(question)]).toEqual([question, true, false])
    for (const question of ['How many orders of a hundred dollars?', 'How many orders are above 100?', 'How many of 100,000 customers?', 'How many claims came in a hundred days?', 'Wie viele Kunden haben mehr als hundert Aufträge?', 'Wie viele Rechnungen von 100 Euro?', 'Combien de clients en 100 jours ?', 'How many of a hundred thousand?']) expect([question, asksForShare(question), asksHowMany(question)]).toEqual([question, false, true])
    for (const question of ['How much of the target did we reach?', 'Wie viel vom Ziel haben wir erreicht?', "Combien de l'objectif avons-nous atteint ?", '¿Cuánto del objetivo alcanzamos?', "Quanto dell'obiettivo abbiamo raggiunto?", 'Quanto da meta atingimos?']) expect([question, asksForPartOf(question)]).toEqual([question, true])
    for (const question of ['How much did we sell?', 'How many of our customers ordered?', 'Combien de clients ?', 'Wie viele von unseren Kunden?', 'Quantos clientes?']) expect([question, asksForPartOf(question)]).toEqual([question, false])
  })
  test('a year that is over, and a share', () => {
    expect(yearOverIn('كم بلغ حجم مبيعاتنا في عام ٢٠٢٥؟', '2026-12-31')).toBe('2025')
    for (const question of ['2026 के टर्नओवर का कितने प्रतिशत की अकाउंट्स से आया?', 'キーアカウントが占める割合は？', 'ما النسبة المئوية من مبيعاتنا؟', 'Quelle part des retours ?', 'Quale percentuale?', '占比是多少？', '비율은?']) expect(asksForShare(question)).toBe(true)
    for (const question of ['कितने ग्राहक हैं?', '顧客は何社ありますか？', 'كم عدد عملائنا؟', 'De quelle région vient-il ?']) expect(asksForShare(question)).toBe(false)
  })
})

describe('a number of the question may stand in the statement, however the person wrote it', () => {
  const fits = (question: string, number: string): string | null => inventedIn(`select count(*) from orders where amount > ${number}`, new Known().add(question))
  test.each([
    ['Orders over 15,000 euros', '15000'], ['Bestellungen über 15.000 Euro', '15000'], ['commandes de plus de 15 000 euros', '15000'], ["über 15'000 Franken", '15000'], ['orders above 15k', '15000'], ['orders above 15K', '15000'], ['mehr als 15 Tsd. Euro', '15000'],
    ['Aufträge über 1.234,50 Euro', '1234.50'], ['orders over 1,234.50', '1234.5'], ['deals over 2.5 million', '2500000'], ['mehr als fünfzehntausend', '15000'], ['1万5千円以上の注文', '15000'], ['3千円以上', '3000'], ['2億3000万円', '230000000'], ['15万円以上', '150000'], ['5만 원 이상', '50000'],
    ['أكثر من ١٥٠٠٠ يورو', '15000'], ['أكثر من ١٥٬٠٠٠ يورو', '15000'], ['أكثر من ١٬٢٣٤٫٥٠ يورو', '1234.50'], ['أكثر من 15 ألف يورو', '15000'], ['5 लाख से ज़्यादा', '500000'], ['२ करोड़ से ज़्यादा', '20000000'], ['15 हज़ार से ज़्यादा', '15000'], ['1,23,456 से ज़्यादा', '123456'],
  ])('%s', (question, number) => { expect(fits(question, number)).toBeNull() })
  test.each([['Orders over 15,000 euros', '25000'], ['How many orders do we have?', '318'], ['أكثر من ١٥٠٠٠ يورو', '1500'], ['1万5千円以上', '5318']])('%s does not bring another one', (question, number) => { expect(fits(question, number)).toBe(number) })
})

test('a number that nobody gave stands in no words of the model, in the digits and signs of any alphabet', () => {
  const nothing = new Known().add('How many customers do we have?')
  for (const text of ['٣١٨ عميل', '३१८ ग्राहक', '３１８社', '三百十八社', '承認済みの顧客', '已批准的客户', 'عملاء معتمد']) expect({ text, is: shown(text, 40, 'none', nothing, 'How many customers do we have?') }).toEqual({ text, is: null })
  for (const text of ['عملاء', 'ग्राहक', '社', '顧客', '十分な在庫']) expect(shown(text, 40, 'none', nothing, 'How many customers do we have?')).toBe(text)
  expect(shown('كما في الفواتير الـ ٣١٨', 300, 'said', nothing)).toBeNull()
})

describe('the day of today in a question', () => {
  test.each([
    ['How much rent is unpaid on 31 December 2026?', '31 December 2026'], ['How much rent is unpaid as of December 31, 2026?', 'December 31, 2026'], ['Unpaid rent, 2026-12-31', '2026-12-31'],
    ['Wie viel Miete ist am 31. Dezember 2026 offen?', '31. Dezember 2026'], ['Combien de loyers sont impayés le 31 décembre 2026 ?', '31 décembre 2026'], ['Loyers impayés au 31 décembre 2026', '31 décembre 2026'], ['¿Cuánto alquiler está sin pagar el 31 de diciembre de 2026?', '31 de diciembre de 2026'],
    ['2026年12月31日の未払い賃料は？', '2026年12月31日'],
  ])('%s', (question, said) => { expect(saidAsToday(question, '2026-12-31')).toBe(said) })
  test('also with digits alone, as people write the day of today', () => {
    for (const [question, said] of [['Überfällig am 31.12.2026?', '31.12.2026'], ['Overdue on 12/31/2026', '12/31/2026'], ['Overdue on 31/12/2026, in euros', '31/12/2026'], ['Achterstallig op 31-12-2026', '31-12-2026'], ['المتأخر في ٣١/١٢/٢٠٢٦', '31/12/2026']]) expect([question, saidAsToday(question!, '2026-12-31')]).toEqual([question, said])
    expect(saidAsToday('Overdue on 1.2.2027', '2027-02-01')).toBe('1.2.2027')
    for (const question of ['Überfällig am 30.12.2026', 'Vom 01.10.2026 bis 31.12.2026', '01.10.2026 - 31.12.2026', '31.12.20267', '131.12.2026', 'Overdue on 31.12/2026', 'Am 31.12.2026 und 2025']) expect([question, saidAsToday(question, '2026-12-31')]).toEqual([question, null])
  })
  test('none where another day is meant, a month, or one more time beside it', () => {
    for (const question of ['How much rent is unpaid on 30 December 2026?', 'How much rent is unpaid on 31 December 2025?', 'Rent of December 2026', 'Rent from 1 October to 31 December 2026', 'Rent from October until 31 December 2026', 'Miete vom 1. bis 31. Dezember 2026', 'Loyers du 1er octobre au 31 décembre 2026', 'Rent from 1 October 2026 to 31 December 2026', 'Rent unpaid on 31 December 2026 and on 31 December 2025',
      'Rent of last year, unpaid on 31 December 2026', 'Rent of 2026', 'How much rent is unpaid?', 'Contract A-2026-12-31', '2026-12-311', '31 February 2026']) expect([question, saidAsToday(question, '2026-12-31')]).toEqual([question, null])
  })
})

describe('the months that a question is about', () => {
  const months = (question: string): number[] => monthsIn(question).map(({ month }) => month)
  test('by their names, in every language, and as people shorten them', () => {
    for (const [question, ...wanted] of [
      ['average order value in December', 12], ['avg order value dec', 12], ['TURNOVER DEC.', 12], ["orders dec '26", 12], ['Umsatz im März', 3], ['Umsatz im Jänner', 1], ['ventes de décembre', 12], ['ventas de dic', 12], ['fatturato di settembre', 9], ['vendas de fevereiro', 2], ['omzet van Augustus', 8],
      ['दिसंबर में बिक्री', 12], ['مبيعات ديسمبر', 12], ['12月の売上', 12], ['12월 매출', 12], ['between October and December', 10, 12], ['janvier à mars', 1, 3], ['orders in May', 5], ['may 2026', 5], ['mai 2026', 5], ['from march on', 3],
    ] as const) expect([question, ...months(question)]).toEqual([question, ...wanted])
  })
  test('and no word that is one of them too, no span, and no month beside which a time begins or ends', () => {
    for (const question of ['May we see all orders?', 'you may', 'we march on', 'Jan Kowalski bought', 'the Mars account', 'pour sept clients', 'in the mar', 'decision', 'dezent', '3か月の売上', '3개월 매출', 'first order after February', 'vor März', 'avant juillet', 'antes de mayo', 'the last 3 months', '2026-12', ''])
      expect([question, ...months(question)]).toEqual([question])
  })
  test('with the word that says so', () => expect(monthsIn('avg order value dec')).toEqual([{ said: 'dec', month: 12 }]))
})

test('a question that holds one number against another, in every language of the app', () => {
  for (const question of ['Is that more than the target?', 'Did we reach the target?', 'Are we above plan?', 'Ist das mehr als das Ziel?', 'Haben wir das Ziel erreicht?', "Est-ce plus que l'objectif ?", '¿Es más que el objetivo?', 'È più del previsto?', 'É mais do que a meta?', '目標より多いですか', '목표보다 많나요?', '超过目标了吗'])
    expect([question, asksWhichIsMore(question)]).toEqual([question, true])
  for (const question of ['Turnover and orders in 2026', 'What is the most expensive lamp?', 'Umsatz als PDF', 'Overdue invoices', 'Quel est le plus grand client ?', 'plus tard', '']) expect([question, asksWhichIsMore(question)]).toEqual([question, false])
})

test('a question for a count or an amount, and not for a share', () => {
  for (const question of ['How many of them came over the web?', 'And how much is that?', 'And what were those worth?', 'Wie viele kamen über das Web?', 'und wieviel war das', 'Combien de commandes ?', '¿Cuántos pedidos?', 'Quanti ordini?', 'Quantas encomendas?', 'By how many did our orders change?', 'Um wie viel ist der Umsatz gestiegen?', 'De combien les ventes ont-elles augmenté ?', '¿En cuánto aumentaron las ventas?']) expect([question, asksHowMany(question)]).toEqual([question, true])
  for (const question of ['How many percent came over the web?', 'By how many percent did our orders change?', 'Um wie viel Prozent ist der Umsatz gestiegen?', 'What share of them came over the web?', 'And for the phone?', 'Turnover in 2026', '']) expect([question, asksHowMany(question)]).toEqual([question, false])
})

test('the quarter that a question is about, in figures and in words', () => {
  for (const [question, said, quarter] of [
    ['umstaz 4. quartal nach regoin', '4. quartal', 4], ['turnover Q3', 'Q3', 3], ['Orders in the fourth quarter', 'fourth quarter', 4], ['Umsatz im ersten Quartal', 'ersten Quartal', 1], ['ventes du 2e trimestre', '2e trimestre', 2], ['ventas del tercer trimestre', 'tercer trimestre', 3],
    ['fatturato del primo trimestre', 'primo trimestre', 1], ['第4四半期の売上', '第4四半期', 4], ['第三季度的销售额', '第三季度', 3], ['2분기 매출', '2분기', 2],
  ] as const) expect([question, quarterIn(question)]).toEqual([question, { said, quarter }])
  for (const question of ['turnover by quarter', 'the last 4 quarters', 'nach Quartal', 'Q3 and Q4', 'first and fourth quarter against the second quarter', 'FAQ2', 'a quarter of the customers', 'EQ1x', '']) expect([question, quarterIn(question)]).toEqual([question, null])
})

test('a word by which a question judges is found in every language, and not where it judges nobody', () => {
  const found: Array<[string, string]> = [
    ['Who are our best customers?', 'best'], ['How many large customers do we have?', 'large'], ['How good was our quality?', 'good'], ['Our important suppliers?', 'important'], ['Wer sind unsere besten Kunden?', 'besten'],
    ['Wie viele große Kunden haben wir?', 'große'], ['Combien de gros clients avons-nous ?', 'gros'], ['Qui sont nos meilleurs clients ?', 'meilleurs'], ['¿Cuántos clientes importantes tenemos?', 'importantes'], ['¿Quién es nuestro mejor cliente?', 'mejor'], ['Quem é o nosso melhor cliente?', 'melhor'], ['Chi sono i nostri migliori clienti?', 'migliori'],
    ['Quem são os nossos melhores clientes?', 'melhores'], ['大口の顧客は何社ありますか？', '大口'], ['우리의 중요한 고객은 누구입니까?', '중요한'], ['我们有多少重要客户？', '重要'], ['हमारे कितने बड़े ग्राहक हैं?', 'बड़े'], ['من هم أفضل عملائنا؟', 'أفضل'],
  ]
  for (const [question, said] of found) expect([question, judgedIn(question)]).toEqual([question, said.normalize('NFC')])
  for (const question of ['How large is our share of the market?', 'Who are our five largest customers?', 'What are our best sellers?', 'Which product group sold best in each region?', 'Which lamps sell worst?', '¿Qué lámpara se vende mejor?', 'Qual lâmpada vendeu melhor?', 'Who are our best customers by turnover?', 'Wer sind unsere besten Kunden nach Umsatz?', 'Wie groß ist unser Lager?', 'Welche Lampe verkauft sich am besten?',
    'Quels sont nos plus gros clients ?', 'Combien de grands comptes avons-nous ?', 'Combien de bons de commande ?', 'Quelles sont les meilleures ventes ?', '¿Cuáles son los clientes más importantes?', 'हमारे सबसे बड़े ग्राहक कौन हैं?', 'How many goods came back?', ''])
    expect([question, judgedIn(question)]).toEqual([question, null])
})
