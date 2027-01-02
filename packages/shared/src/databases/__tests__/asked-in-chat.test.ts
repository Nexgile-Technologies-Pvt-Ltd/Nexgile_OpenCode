/** PRV-6 (#2481): the bot of a chat program and the button of Home read the same messages in every language of the app, in Hindi and in Arabic. */
import { describe, expect, test } from 'bun:test'
import { askedInChat, couldAskOfThings } from '../asked-in-chat.ts'
import { isAboutNumbers, plain } from '../asks-numbers.ts'

const isAsked = (message: string): boolean => askedInChat(message) === message
const goesOn = (message: string): boolean => askedInChat(message, { isBelowAnswer: true }) === message

describe('a question for a number, in eleven languages', () => {
  test.each(['How many orders came last month?', 'Wie viele Aufträge kamen letzten Monat?', 'Combien de commandes le mois dernier ?', '¿Cuántos pedidos el mes pasado?', 'Quanti ordini il mese scorso?', 'Quantos pedidos no mês passado?', '先月の注文は何件ですか？', '上个月有多少订单？', '지난달 주문은 몇 건인가요?', 'पिछले महीने कितने ऑर्डर आए?', 'كم عدد الطلبات الشهر الماضي؟'])('how many: %s', (message) => { expect(isAboutNumbers(message)).toBe(true); expect(isAsked(message)).toBe(true) })
  test.each(['How much did we sell in 2026?', 'Wie viel haben wir 2026 verkauft?', 'Combien avons-nous vendu en 2026 ?', '¿Cuánto vendimos en 2026?', 'Quanto abbiamo venduto nel 2026?', 'Quanto vendemos em 2026?', '2026年はいくら売れましたか？', '2026年我们卖了多少？', '2026년에 얼마나 팔았나요?', '2026 में हमने कितना बेचा?', 'كم بعنا في 2026؟'])('how much: %s', (message) => { expect(isAboutNumbers(message)).toBe(true); expect(isAsked(message)).toBe(true) })
  test.each(['Turnover by region', 'Umsatz je Region', 'Chiffre d’affaires par région', 'Ventas por región', 'Fatturato per regione', 'Faturamento por região', '地域別の売上', '各地区销售额', '지역별 매출', 'क्षेत्र के अनुसार बिक्री', 'المبيعات حسب المنطقة'])('a number split by something: %s', (message) => { expect(isAboutNumbers(message)).toBe(true); expect(isAsked(message)).toBe(true) })
  test.each(['Average order value in May', 'Durchschnittlicher Auftragswert im Mai', 'Valeur moyenne des commandes en mai', 'Valor medio de los pedidos en mayo', 'Valore medio degli ordini a maggio', 'Valor médio dos pedidos em maio', '5月の平均注文額', '五月平均订单金额', '5월 평균 주문 금액', 'मई में औसत ऑर्डर मूल्य', 'متوسط قيمة الطلبات في مايو'])('an average: %s', (message) => { expect(isAboutNumbers(message)).toBe(true); expect(isAsked(message)).toBe(true) })
  test.each(['What share of the orders was late?', 'Welcher Anteil der Aufträge war zu spät?', 'Quelle part des commandes était en retard ?', '¿Qué porcentaje de los pedidos llegó tarde?', 'Quale percentuale degli ordini era in ritardo?', 'Que percentagem dos pedidos atrasou?', '遅れた注文の割合は？', '延迟订单的比例是多少？', '늦은 주문의 비율은?', 'कितने प्रतिशत ऑर्डर देर से आए?', 'ما نسبة الطلبات المتأخرة؟'])('a share: %s', (message) => { expect(isAboutNumbers(message)).toBe(true); expect(isAsked(message)).toBe(true) })
  test.each(['What was our turnover in December?', 'Wie hoch war unser Umsatz im Dezember?', 'Quel a été notre chiffre d’affaires en décembre ?', '¿Cuál fue nuestra facturación en diciembre?', 'Qual è stato il nostro fatturato a dicembre?', 'Qual foi o nosso faturamento em dezembro?', '12月の売上高はいくらでしたか？', '十二月我们的营业额是多少？', '12월 매출은 얼마였나요?', 'दिसंबर में हमारा टर्नओवर कितना था?', 'كم بلغت مبيعاتنا في ديسمبر؟'])('how high a number was: %s', (message) => { expect(isAboutNumbers(message)).toBe(true); expect(isAsked(message)).toBe(true) })
  test.each([
    'हमारे कितने ग्राहक हैं?', 'इस साल की बिक्री कितनी है?', 'कुल कितने इनवॉइस खुले हैं?', 'औसत डिलीवरी समय क्या है?', 'جملة المبيعات هذا العام', 'كم عميلاً لدينا؟', 'ما عدد الفواتير المفتوحة؟', 'ما هو متوسط مدة التسليم؟', 'ما إجمالي المبيعات في يونيو؟', 'إيرادات الربع الأخير حسب الدولة',
    '今年の売上は？', '平均納期は何日ですか？', '解約した顧客の割合を教えてください', '未払いの請求書は何件ありますか', '本月营业额', '平均交货时间是多少？', '流失客户占比多少', '有几家客户没有付款？', '올해 매출은 얼마예요?', '평균 배송 기간은?', '해지한 고객의 비율을 알려주세요', '미결제 송장이 몇 건 있나요',
    'Délai moyen de livraison', 'Quelle est la part des clients perdus ?', 'Combien de factures ouvertes ?', 'Plazo medio de entrega en mayo', '¿Qué proporción de clientes se fue?', 'Tempo medio di consegna', 'Quota di clienti persi', 'Prazo médio de entrega', 'Qual a parcela de clientes perdidos?', 'Durchschnittliche Lieferzeit', 'Welcher Prozentsatz der Kunden hat gekündigt?', 'Anteil der verspäteten Lieferungen im Mai', 'Ingresos de 2026 por país', 'Ticket médio em maio', 'Chiffre d\'affaires', 'ما هي نسبة التأخير؟',
  ])('%s', (message) => { expect(isAsked(message)).toBe(true) })
})

describe('a thing of the company with a time', () => {
  const things = ['Customer', 'Kunde', 'client', 'cliente', '顧客', '客户', '고객', 'ग्राहक', 'عميل', '注文', '订单', '주문', 'ऑर्डर', 'طلب', 'الطلبات', 'pedido', 'ordine', 'commande']
  test.each([
    'Which customer bought most last month?', 'Welcher Kunde hat letzten Monat am meisten gekauft?', 'Quel client a acheté le plus le mois dernier ?', '¿Qué cliente compró más el mes pasado?', 'Quale cliente ha comprato di più il mese scorso?', 'Qual cliente comprou mais no mês passado?', '先月最も多く買った顧客は誰ですか？', '上个月哪个客户买得最多？', '지난달에 가장 많이 산 고객은 누구인가요?', 'पिछले महीने किस ग्राहक ने सबसे ज़्यादा खरीदा?', 'أي عميل اشترى أكثر الشهر الماضي؟',
    '先週どの注文が遅れましたか？', '上周哪些订单迟到了？', '지난주에 어떤 주문이 늦었나요?', 'पिछले हफ़्ते कौन से ऑर्डर देर से आए?', 'ما الطلبات التي تأخرت الأسبوع الماضي؟', '¿Qué pedidos llegaron tarde la semana pasada?', '先月の注文はどうだった？', '어제 주문은 어땠나요?', '昨天的订单怎么样？', 'मई में कौन सा ऑर्डर सबसे बड़ा था?', 'أي الطلبات وصلت أمس؟', 'Quali ordini erano in ritardo la settimana scorsa?', 'Que pedidos atrasaram na semana passada?', 'Quelles commandes étaient en retard la semaine dernière ?',
    'Which customer bought most in May?',
  ])('%s', (message) => {
    expect(couldAskOfThings(message)).toBe(true)
    expect(askedInChat(message, { things })).toBe(message)
  })
  test('a month is a time, and "may" is none', () => { expect(askedInChat('Which customer may cancel?', { things })).toBeNull() })
})

describe('below an answer', () => {
  test.each([
    'और जर्मनी में?', '2025 में?', 'सिर्फ मई', 'उनमें से कितने देर से आए?', 'وماذا عن ألمانيا؟', 'وفي عام 2025؟', 'حسب الشهر', 'فقط مايو', 'ドイツは？', '月ごとに', 'そのうち遅れたのは？', 'では2025年は？', '德国呢？', '按月', '那2025年呢？', '其中有多少迟到？', '독일은?', '월별로', '그중에 늦은 건?', '그럼 2025년은?', 'et en Allemagne ?', 'par mois', 'et 2025 ?', 'seulement mai', '¿y en Alemania?', 'por mes', 'solo mayo', 'e in Germania?', 'per mese', 'solo maggio', 'e na Alemanha?', 'por mês', 'só maio', 'und in Deutschland?', 'je Monat', 'nur Mai', 'ohne Spanien', 'in May', 'en mayo', 'em maio', 'nel 2025', 'except Spain', 'dans le nord', 'für 2025', 'im Mai', 'Vergleiche mit 2025', 'split it by month',
    'And in November?', 'Und im November?', 'Et en novembre ?', '¿Y en noviembre?', 'E a novembre?', 'E em novembro?', '11月は？', '十一月呢？', '11월은?', 'और नवंबर में?', 'وفي نوفمبر؟', 'by country', 'nach Land', 'par pays', 'por país', 'per paese', 'por país', '国別に', '按国家', '국가별로', 'देश के अनुसार', 'حسب البلد',
    'only in Berlin', 'nur in Berlin', 'seulement à Berlin', 'solo en Berlín', 'solo a Berlino', 'só em Berlim', 'ベルリンだけ', '只看柏林', '베를린만', 'सिर्फ बर्लिन में', 'فقط في برلين',
    'last month', '2025', 'letztes Jahr', 'le mois dernier', 'el mes pasado', '先月', '上个月', '지난달', 'पिछले महीने', 'الشهر الماضي', 'Dezember',
  ])('goes on: %s', (message) => { expect(goesOn(message)).toBe(true) })
  test.each(['Thanks!', 'Danke!', 'Merci !', '¡Gracias!', 'Grazie!', 'Obrigado!', 'ありがとう', '谢谢', '감사합니다', 'धन्यवाद', 'شكرًا', 'ठीक है', 'बहुत अच्छा', 'شكرا جزيلا', 'حسنًا', 'わかりました', 'いいね', '好的', '明白了', '알겠습니다', '좋아요', 'merci beaucoup', 'de acuerdo', 'va bene', 'tudo bem', 'in Ordnung', 'mais merci', 'pero gracias', 'Bye!', 'yes', 'Excellent!', 'Information', 'Notiz', 'Mach ich', 'Ein Moment', 'Yeah', 'Interesting', 'Sembra giusto', 'Masse', 'perfekt', 'Progress looks good',  'Withdraw', '별로', '알겠지만', 'Done!', 'Island', 'See you on Monday next week', 'Send it tomorrow'])('is none: %s', (message) => { expect(goesOn(message)).toBe(false) })
})

describe('work and small talk are none', () => {
  test.each([
    'Write a letter about our turnover', 'Schreibe einen Brief über unseren Umsatz', 'Écris une lettre sur notre chiffre d’affaires', 'Escribe una carta sobre nuestras ventas', 'Scrivi una lettera sul nostro fatturato', 'Escreva uma carta sobre o nosso faturamento', '売上について手紙を書いて', '写一封关于销售额的信', '매출에 대한 편지를 써줘', 'बिक्री के बारे में एक पत्र लिखो', 'اكتب رسالة عن المبيعات',
    'The turnover page crashes', 'Die Umsatzseite ist kaputt', 'La page du chiffre d’affaires plante', 'La página de ventas no funciona', 'La pagina del fatturato non funziona', 'A página de vendas não funciona', '売上のページが壊れている', '销售额页面崩溃了', '매출 페이지가 깨졌어요', 'बिक्री वाला पेज टूट गया है', 'صفحة المبيعات معطلة',
    'ग्राहक सूची में फ़िल्टर जोड़ो', 'लॉगिन बटन काम नहीं कर रहा है', 'कितने टेस्ट फेल हो रहे हैं?', 'बिक्री रिपोर्ट के लिए नया पेज बनाओ', 'زر تسجيل الدخول لا يعمل', 'أضف عدد الطلبات المفتوحة إلى الصفحة', 'أصلح حساب المتوسط في الكود', 'كم اختبارًا يفشل؟',
    'ログインボタンが動かない', '注文件数をヘッダーに追加して', '平均の計算を修正してください', 'テストは何件失敗していますか？', '登录按钮坏了', '把订单数量加到页头', '修复平均值的计算', '有多少测试失败？', '로그인 버튼이 안 돼요', '주문 건수를 헤더에 추가해 주세요', '평균 계산을 수정해 주세요', '테스트가 몇 개 실패했나요?',
    'Ajoute le nombre de commandes dans l’en-tête', 'Corrige le calcul de la moyenne', 'Combien de tests échouent ?', 'Añade el número de pedidos a la cabecera', 'Corrige el cálculo de la media', '¿Cuántas pruebas fallan?', 'Aggiungi il numero di ordini in alto', 'Correggi il calcolo della media', 'Quanti test falliscono?', 'Adicione o número de pedidos no topo', 'Corrija o cálculo da média', 'Quantos testes falham?', 'Wie viele Tests schlagen fehl?', 'Füge die Anzahl der Aufträge oben ein',
    'Prépare une présentation sur le chiffre d’affaires', 'Bereite eine Präsentation zum Umsatz vor', 'Prepara una presentación sobre las ventas', '準備して：売上のプレゼン', '売上のプレゼンを作成してください', '准备一份关于销售额的演示文稿', '매출 발표 자료를 만들어 주세요', 'बिक्री पर प्रस्तुति तैयार करो', 'حضّر عرضًا عن المبيعات', 'हेलो', 'مرحبا', 'こんにちは', '你好', '안녕하세요', 'Le bouton affiche combien de messages attendent', 'El botón muestra cuántos mensajes esperan',
    'Die Bestellübersicht zeigt die falsche Anzahl', 'Le nombre affiché est faux dans l’écran des commandes', 'चैट में संदेशों की संख्या गलत दिखती है',
  ])('%s', (message) => { expect(askedInChat(message)).toBeNull() })
})

describe('whoever says what it is', () => {
  test.each(['data: x y', 'Daten: x y', 'données : x y', 'datos: x y', 'dati: x y', 'dados: x y', 'データ：x y', '数据：x y', '데이터: x y', 'डेटा: x y', 'بيانات: x y'])('a question: %s', (message) => { expect(askedInChat(message)).toBe('x y') })
  test.each(['task: how many orders?', 'Aufgabe: wie viele Aufträge?', 'tâche : combien de commandes ?', 'tarea: ¿cuántos pedidos?', 'compito: quanti ordini?', 'tarefa: quantos pedidos?', 'タスク：注文は何件？', '任务：有多少订单？', '작업: 주문은 몇 건?', 'कार्य: कितने ऑर्डर?', 'مهمة: كم عدد الطلبات؟'])('a task: %s', (message) => { expect(askedInChat(message)).toBeNull() })
})

test('the vowel signs of Arabic, and letters that are put together in two ways, change nothing', () => {
  expect(plain('مَبيعات')).toBe('مبيعات')
  expect(plain('매출'.normalize('NFD'))).toBe('매출')
  expect(isAsked('كَم عدد الطلبات؟')).toBe(true)
  expect(isAboutNumbers('지난달 주문은 몇 건인가요?'.normalize('NFD'))).toBe(true)
})
