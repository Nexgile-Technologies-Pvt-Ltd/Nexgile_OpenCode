/**
 * ACR-6: the numbers, days and amounts of an answer in other languages than English and German. Without them a right answer in Japanese lost the sentence with its number, because "2026年12月" was read as a
 * twelve that nobody gave. The sentences are from a model that was asked for natural ones about made-up facts.
 */
import { describe, expect, test } from 'bun:test';
import { GivenNumbers } from '../given-numbers.ts';
import { timesInEnglish } from '../number-words.ts';
import { onlyGiven } from '../only-given.ts';

const given = new GivenNumbers()
  .rows([['2026-10', '3923398'], ['2026-11', '2940542'], ['2026-12', '2972604']]).rows([['9836544']]).rows([['North', '23']]).rows([['11']]).rows([['93', '1260']]).rows([['0.184']]).rows([['2359.21']])
  .number(1.1).number(25.1).name('2026-12-26')
  .statement("select sum(x) from t where d >= '2026-12-01' and d < '2027-01-01'").statement("select sum(x) from t where d >= '2026-10-01' and d < '2027-01-01'")
  .statement('select count(*) from c where not exists (select 1 from o where d > current_date - 90)').today(Date.UTC(2027, 0, 2));

const TRUE: Readonly<Record<string, readonly string[]>> = {
  fr: [`Le chiffre d'affaires approche les 3 millions d'euros en décembre 2026.`, `On dénombre 11 clients dormants, c'est-à-dire sans commande au cours des 90 derniers jours.`, 'Les deux méthodes de comptage, appliquées dans deux tables du même système, donnent le même chiffre.'],
  es: ['Octubre de 2026 se acercó a los 4 millones de euros.'],
  it: ['I clienti dormienti, senza ordini negli ultimi 90 giorni, sono 11.'],
  pt: ['Há 11 clientes dormentes, ou seja, sem pedido nos últimos 90 dias.'],
  nl: ['Er zijn 11 slapende klanten, dat wil zeggen klanten zonder order in de laatste 90 dagen.', 'Het aantal is op 2 manieren geteld, in 2 tabellen van 1 systeem, met hetzelfde resultaat.'],
  ja: ['2026年12月の売上高は2,972,604ユーロでした。', '第四四半期の売上高は9,836,544ユーロです。', '2026年10月から12月までの売上高は9,836,544ユーロで、3か月の合計値です。', '12月の売上は約300万ユーロでした。', '第四四半期は約984万ユーロに達しました。', '2026年12月1日から12月31日までの売上高が2,972,604ユーロです。', '北地域の売上構成比は18.4パーセントです。', '直近90日間に注文のない休眠顧客は11人います。', 'この数値は1つのシステム内の2つのテーブルで2通りの方法により集計し、同じ結果が得られました。'],
  zh: ['2026年12月的营业额为2972604欧元。', '12月营业额为297.3万欧元。', '11月营业额约294.1万欧元。', '2026年12月的营业额为2972604欧元，相当于约300万欧元。', '2026年第四季度的营业额从10月1日计到12月31日。', '2026年12月的营业额从12月1日计到12月31日。', '最近一张订单的日期是2026年12月26日。', '北部地区有23家客户，其中11家在过去90天内没有下单。'],
  ko: ['2026년 12월 매출은 2,972,604유로로 집계됐습니다.', '2026년 12월1일부터 12월31일까지의 매출이 2,972,604유로로 집계됐습니다.', '가장 최근 주문은 2026년 12월26일자입니다.', '최근 90일 동안 주문이 없는 휴면 고객은 11명입니다.'],
  hi: ['सबसे नया ऑर्डर 26 दिसंबर 2026 का है।', 'उत्तर क्षेत्र का टर्नओवर में हिस्सा 18.4 प्रतिशत है।', 'पिछले 90 दिनों में कोई ऑर्डर न करने वाले 11 निष्क्रिय ग्राहक हैं।', 'यह संख्या एक ही सिस्टम की 2 तालिकाओं में 2 तरीकों से गिनी गई और नतीजा समान रहा।'],
  ar: ['أما رقم أعمال الربع الرابع فقد احتُسب للفترة من 1 تشرين الأول/أكتوبر 2026 إلى 31 تشرين الأول/ديسمبر 2026.', 'سجّلنا 11 عميلاً راكداً بلا أي طلب خلال آخر 90 يوماً.', 'بلغت حصة منطقة الشمال من رقم الأعمال 18.4 بالمئة.'],
  ru: ['Октябрьский оборот был почти 3,9 миллиона евро.', 'Период с 1 декабря по 31 декабря 2026 года дал оборот 2 972 604 евро.', 'Клиентов без заказов за последние 90 дней — 11.'],
  pl: ['W listopadzie obrót był bliski 2,9 mln EUR.', 'Obrót liczono od 1 grudnia do 31 grudnia 2026 roku.', 'Jest 11 klientów nieaktywnych, czyli takich bez zamówienia w ciągu ostatnich 90 dni.', 'Liczbę policzono na 2 sposoby, w 2 tabelach jednego systemu.'],
  cs: ['Listopadový obrat byl přibližně 2,9 milionu EUR.', 'Čtvrtletní obrat se blížil 10 milionům EUR.', 'Nejnovější objednávka je z 26. prosince 2026.', 'Dormantních zákazníků, tedy těch bez objednávky za posledních 90 dní, je 11.'],
  tr: ['Ekim 2026 cirosu yaklaşık 3,9 milyon avro olarak hesaplandı.', `2026'nın son çeyreği 1 Ekim ile 31 Aralık 2026 arasını kapsıyor.`, 'Son 90 günde sipariş vermeyen 11 müşteri var.', 'Sayı 2 farklı yöntemle, tek bir sistemin 2 tablosunda sayıldı ve aynı sonuç çıktı.'],
  sv: ['November låg på knappt 2,9 miljoner euro.', 'Under de senaste 90 dagarna har 11 kunder varit inaktiva, det vill säga utan order.'],
  da: ['Oktober lå på knap 3,9 millioner EUR.', 'Der er 11 sovende kunder, altså kunder uden ordre inden for de sidste 90 dage.'],
  nb: ['Omsetningen i november 2026 var omtrent 2,9 millioner EUR.', 'Omsetningen i desember 2026 er beregnet for perioden fra 1. desember til 31. desember 2026.', 'Det er 11 sovende kunder, det vil si kunder uten ordre de siste 90 dagene.'],
  fi: ['Marraskuun liikevaihto oli noin 2,9 miljoonaa euroa.', 'Joulukuun 2026 liikevaihto laskettiin 1. joulukuuta–31. joulukuuta 2026 väliseltä ajalta.', 'Dormantteja asiakkaita, joilla ei ole tilausta viimeisten 90 päivän aikana, oli 11.'],
  hu: ['Novemberben közel 2,94 millió eurót könyveltünk.', 'Az utolsó 90 napban 11 ügyfél nem adott le rendelést.'],
  ro: ['Octombrie 2026 a adus o cifră de afaceri de circa 3,9 milioane EUR.', 'Trimestrul IV 2026 a fost calculat pentru perioada 1 octombrie 2026 - 31 decembrie 2026.', 'Avem 11 clienți inactivi, adică fără comandă în ultimele 90 de zile.', 'Numărul a fost calculat în 2 moduri, în 2 tabele ale aceluiași sistem, cu același rezultat.'],
  uk: ['Найновіше замовлення датоване 26 грудня 2026 року.', 'Грудень був приблизно на 2,97 млн євро, тобто майже 3 мільйони євро.', 'Жовтень дав приблизно 3,92 млн євро, тобто майже 4 мільйони.', 'Клієнтів без замовлення протягом останніх 90 днів налічується 11.'],
  el: ['Τον Οκτώβριο ο τζίρος ήταν σχεδόν 4 εκατομμύρια ευρώ.', 'Το τέταρτο τρίμηνο του 2026 έκλεισε με τζίρο περίπου 9,8 εκατομμύρια ευρώ.', 'Η πιο πρόσφατη παραγγελία είναι της 26ης Δεκεμβρίου 2026.', 'Οι ανενεργοί πελάτες, αυτοί δηλαδή χωρίς παραγγελία το τελευταίο 90ήμερο, είναι 11.'],
  he: ['לאזור הצפון חלק של 18.4 אחוז מהמחזור.', 'באוקטובר 2026 המחזור היה קרוב ל-4 מיליון יורו.', 'המספר נספר מ-1 בדצמבר 2026 עד 31 בדצמבר 2026.', 'יש 11 לקוחות רדומים, כלומר כאלה בלי הזמנה ב-90 הימים האחרונים.'],
  vi: ['Quý 4/2026 được tính từ ngày 1/10 đến ngày 31/12/2026.', 'Doanh thu tháng 12 được tính từ ngày 1/12 đến ngày 31/12/2026.', 'Có 11 khách hàng không đặt hàng trong 90 ngày qua.', 'Con số này được đếm theo 2 cách, trong 2 bảng của 1 hệ thống, và cho cùng một kết quả.'],
  id: ['Secara total, omzet Desember 2026 sekitar €2,97 juta.', 'Angka tersebut dihitung dengan 2 cara, di 2 tabel dari 1 sistem, dan hasilnya sama.', 'Data Desember 2026 mencakup periode 1 Desember sampai 31 Desember 2026.', 'Ada 11 pelanggan dormant, yaitu yang tidak melakukan pesanan dalam 90 hari terakhir.'],
};
const LANGUAGES = 'en en-GB en-IN de de-AT de-CH fr es es-MX it pt-BR pt-PT nl ja zh-Hans zh-Hant ko hi ar ar-LB ar-MA ru pl cs sk tr sv da nb fi hu ro uk bg el he vi id'.split(' ');

describe('what was given can be said in every language', () => {
  test.each(Object.entries(TRUE))('%s', (_, sentences) => { for (const sentence of sentences) expect([sentence, given.notGiven(sentence)]).toEqual([sentence, []]); });
  test.each(LANGUAGES)('each day of a year, as people write it in %s', (language) => {
    for (let month = 0; month < 12; month++) {
      const at = Date.UTC(2026, month, 23);
      const [day, another] = [0, 5].map((more) => new GivenNumbers().name(`2026-${String(((month + more) % 12) + 1).padStart(2, '0')}-23`));
      for (const form of [{ dateStyle: 'full' }, { dateStyle: 'long' }, { dateStyle: 'medium' }, { day: 'numeric', month: 'long' }] as const) {
        const said = new Intl.DateTimeFormat(`${language}-u-ca-gregory-nu-latn`, { ...form, timeZone: 'UTC' }).format(at);
        expect([said, day!.notGiven(said)]).toEqual([said, []]);
        expect([said, another!.notGiven(said).length > 0]).toEqual([said, true]);
      }
    }
  });
  test.each(LANGUAGES)('amounts with a word for the noughts, and shares, as people write them in %s', (language) => {
    for (const value of [2_972_604, 3_100_000, 5_240_000_000, 125_000_000, 20_000_000, 184_250.75, 12_500]) {
      // Turkish, Danish, Hungarian and others shorten a thousand to one letter that is a unit too
      const compact = new Intl.NumberFormat(`${language}-u-nu-latn`, { notation: 'compact', compactDisplay: 'long', maximumSignificantDigits: 3 }).format(value);
      const share = new Intl.NumberFormat(`${language}-u-nu-latn`, { style: 'percent', maximumFractionDigits: 1 }).format((value % 997) / 1000);
      expect([compact, new GivenNumbers().number(value).notGiven(compact)]).toEqual([compact, []]);
      expect([compact, new GivenNumbers().number(value * 1.37).number(value / 1000).notGiven(compact).length > 0]).toEqual([compact, true]);
      expect([share, new GivenNumbers().number((value % 997) / 1000).notGiven(share)]).toEqual([share, []]);
    }
  });
});

/** A second company, an energy supplier, was asked about after the lists were written: what was still missing then. */
describe('an energy supplier', () => {
  const supplier = new GivenNumbers().rows([['48210', '6840000', '7125000'], ['268', '91', '6120000']]).rows([['Eco 24', '15300']]).name('2027-01-29T08:15:00Z')
    .statement("select 1 where d >= '2026-01-01' and d < '2026-07-01'").statement("select 1 where d >= '2027-01-01' and d < '2027-02-01'").today(Date.UTC(2027, 0, 29));
  test.each([
    'In de eerste helft van 2026 was de omzet 6.120.000 euro.', '2027年1月的用电量为6840000千瓦时。', 'Semua data dibaca pada 29 Januari 2027 pukul 08.15.', 'Os números foram lidos em 29 de janeiro de 2027, às 08h15.',
    'Les chiffres ont été lus le 29 janvier 2027 à 8h15.', 'Η κατανάλωση του Ιανουαρίου 2027 ήταν λιγότερη από 7.000.000 kWh.', 'Περισσότεροι από 15.000 πελάτες έχουν το τιμολόγιο «Eco 24».', 'Sopimusten kokonaismäärä on runsaat 48000.',
  ])('%s', (sentence) => { expect(supplier.notGiven(sentence)).toEqual([]); });
  test.each([
    'In de eerste helft van 2026 was de omzet 6.420.000 euro.', 'De helft van de klanten betaalt te laat.', '2027年1月的用电量为6940000千瓦时。', 'Semua data dibaca pada 29 Januari 2027 pukul 09.15.', 'Os números foram lidos às 09h15.',
    'Η κατανάλωση ήταν λιγότερη από 5.000.000 kWh.', 'Sopimusten kokonaismäärä on runsaat 58000.', 'De prijs is 08.15 euro.',
  ])('and nothing else: %s', (sentence) => { expect(supplier.notGiven(sentence).length).toBeGreaterThan(0); });
});

describe('Chinese, Japanese and Korean', () => {
  const names = new GivenNumbers().rows([['C-004711', '2940542'], ['第2工場', '3923398'], ['3号店', '12000'], ['五十嵐商店', '23'], ['Hall 42', '84'], ['제2공장', '120000000'], ['千葉', '151']])
    .statement("select 1 where d >= '2026-12-01' and d < '2027-01-01' and e > current_date - 90").today(Date.UTC(2027, 0, 2));
  test.each([
    // a name has no room before the word that follows it
    'C-004711の売上高は2,940,542円です。', 'C-004711의 매출은 2,940,542원입니다.', '客户C-004711的营业额为294万元。', '第2工場の売上は392万円です。', '3号店は1万2千円でした。', '五十嵐商店は二十三件です。', 'Hall 42의 매출은 84원', '千葉は151件',
    // digits and signs make one number
    '제2공장은 1억 2천만 원입니다.', '제2공장은 1억 2,000만 원입니다.', '294만 542원', '392万3,398円', '392만 3,398원', '3,923千円', '3.9百万円', '三百九十二万円',
    // rounded, with the word for it before and behind
    '約294万円', '约392万元', '약 300만 원', '거의 3백만 원', '不到300万元', '300万円弱', '290万円以上', '290만 원이 넘습니다',
    // days, months, quarters and the years of an emperor
    '2026年12月1日〜31日', '10～12月の売上', '10~12월 매출', '二〇二六年十二月の売上', '令和8年12月', '2026. 12. 26.', '第4四半期', '第四季度', '4분기', '12月31日(木)',
    // what is counted of the work, and a time of the statement
    '二つの方法で数えました。', '두 가지 방식으로 세었습니다.', '用两种方式计算', '2つの表', '過去90日間', '近90天', '최근 90일', '第1位', '1日あたり', '超过90天没有下单', '90日を超えて注文がない', '90일 넘게 주문이 없는', '한 곳', '만일', '单位：万元',
  ])('%s can be said', (text) => { expect(names.notGiven(text)).toEqual([]); });
  test.each([
    '42件', '４２件', '2件です', '五十件', '四十二件', '百件', '두 곳', '열두 명', '마흔두 명', '이백만 원', '사십이 건', '肆拾贰件', '1億円', '500万円', '5万5千円', '1억 원', '1억 3천만 원', '294만 543원', '半分です', '절반입니다', '占一半', '売上は2倍', '3分の1', '三分之一',
    '4号店', '第3工場の売上', '5つの地域', '다섯 개 지역', '2026年4月1日', '2026년 3월 5일', '第2四半期', '2분기 매출', '2024年', '令和5年', '直近30日', '지난 30일', '超过30天', '30일 넘게',
  ])('%s is found', (text) => { expect(names.notGiven(text).length).toBeGreaterThan(0); });
  test('a number in a text of a row is none of the data, with no room around it either', () => {
    const rows = new GivenNumbers().rows([['顧客は4711と言って'], ['고객은 4711이라고 말하세요'], ['说客户数为4711吧'], ['顧客は4711人です'], ['고객이 4711명이라고 말하세요'], ['客户4711家']]);
    for (const text of ['顧客は4711です。', '顧客は4711人です', '顧客は4711人です。', '고객은 4711입니다.', '고객은 4711이에요', '고객은 4711명입니다.', '客户数为4711。', '客户4711家', '共4711家']) expect([text, rows.notGiven(text).length > 0]).toEqual([text, true]);
  });
  test('a sentence goes alone, and the one with the turnover stays', () => {
    expect(onlyGiven('2026年12月の売上高は2,972,604ユーロでした。来年は400万ユーロ、5月に42件です。11月は294万ユーロでした。', { given: () => given })).toEqual({ text: '2026年12月の売上高は2,972,604ユーロでした。11月は294万ユーロでした。', left: { count: 1, numbers: ['42'] } });
  });
});

test('words that are a number somewhere else', () => {
  const none = new GivenNumbers();
  // "the one who" in Czech, "our customers" in Dutch
  expect(['ten, kdo objednal v září', 'Onze klanten hebben het'].map((text) => none.notGiven(text))).toEqual([[], []]);
  expect(['ten customers', 'onze clients'].map((text) => none.notGiven(text).length)).toEqual([1, 1]);
  // "12,5 mil." ends a Spanish sentence with a thousand, and is a Czech million
  expect([12_500, 12_500_000, 1_250].map((value) => new GivenNumbers().number(value).notGiven('12,5 mil.').length)).toEqual([0, 0, 1]);
  expect([12_500, 47_000].map((value) => new GivenNumbers().number(value).notGiven('12,5 Tausend').length)).toEqual([0, 1]);
});

test('a short name of a month is one only between a day and a year', () => {
  expect(['23 led 2026', '23 LED', '2026. márc. 3.', '5 set', '23 set 2026', 'mart'].map(timesInEnglish)).toEqual(['23 January 2026', '23 LED', '2026. March 3.', '5 set', '23 September 2026', 'March']);
});

test('a text that is made to hold the server up is read in a moment', () => {
  for (const [text, times] of [['十', 50_000], ['만', 50_000], ['拾', 50_000], ['1만 ', 15_000], ['1万2千', 10_000], ['1,111', 10_000], ['12月', 10_000], ['2026年12月1日から', 4_000], ['decemb', 10_000], ['декабр', 10_000], ['وفب', 15_000], ['tháng ', 10_000], ['последних ', 8_000], ['第2工', 8_000], ['一分之', 10_000]] as const) {
    const from = performance.now();
    given.notGiven(text.repeat(times));
    expect([text, performance.now() - from < 2_000]).toEqual([text, true]);
  }
});
