/**
 * What programs read in a question by themselves, without a model: whether it names a time and which, whether it wants a share, an average or one number for each. A word that one of them does not know is a
 * number over all days without a sentence about it, so each question stands here in eleven languages (#2481).
 */
import { describe, expect, test } from 'bun:test'
import { halfIn, judgedIn, monthsIn, quarterIn, saidAsToday, thisOneIn, timeIn, timesIn } from '../asked-in.ts'
import { asksForAverage, asksForOne, asksForShare, asksHowMany, asksMoreThanAt, asksWhichIsMore, asksWhichOnes, notWorkedOut, splitNotIn, turnedAround } from '../model-words.ts'

const LANGUAGES = ['en', 'de', 'fr', 'es', 'it', 'pt', 'ja', 'zh', 'ko', 'hi', 'ar']
const time = (question: string): boolean => timeIn(question) !== null
const months = (question: string): string => monthsIn(question).map(({ month }) => month).join()

const READ: ReadonlyArray<readonly [string, (question: string) => unknown, unknown, readonly string[]]> = [
  ['last month', time, true, ['How much did we sell last month?', 'Wie viel haben wir letzten Monat verkauft?', 'Combien avons-nous vendu le mois dernier ?', '¿Cuánto vendimos el mes pasado?', 'Quanto abbiamo venduto il mese scorso?', 'Quanto vendemos no mês passado?', '先月はいくら売れましたか？', '上个月我们卖了多少？', '지난달에 얼마나 팔았나요?', 'पिछले महीने हमने कितना बेचा?', 'كم بعنا في الشهر الماضي؟']],
  ['last week', time, true, ['How many orders came last week?', 'Wie viele Aufträge kamen letzte Woche?', 'Combien de commandes la semaine dernière ?', '¿Cuántos pedidos llegaron la semana pasada?', 'Quanti ordini la settimana scorsa?', 'Quantos pedidos na semana passada?', '先週の注文は何件？', '上周有多少订单？', '지난주 주문은 몇 건인가요?', 'पिछले हफ्ते कितने ऑर्डर आए?', 'كم عدد الطلبات الأسبوع الماضي؟']],
  ['this week', time, true, ['How many orders this week?', 'Wie viele Aufträge diese Woche?', 'Combien de commandes cette semaine ?', '¿Cuántos pedidos esta semana?', 'Quanti ordini questa settimana?', 'Quantos pedidos esta semana?', '今週の注文は何件？', '本周有多少订单？', '이번 주 주문은 몇 건인가요?', 'इस हफ्ते कितने ऑर्डर आए?', 'كم عدد الطلبات هذا الأسبوع؟']],
  ['yesterday', time, true, ['What did we sell yesterday?', 'Was haben wir gestern verkauft?', 'Qu’avons-nous vendu hier ?', '¿Qué vendimos ayer?', 'Cosa abbiamo venduto ieri?', 'O que vendemos ontem?', '昨日は何を売りましたか？', '昨天我们卖了什么？', '어제 무엇을 팔았나요?', 'कल हमने क्या बेचा?', 'ماذا بعنا أمس؟']],
  ['last year', time, true, ['Turnover last year?', 'Umsatz letztes Jahr?', 'Chiffre d’affaires l’année dernière ?', '¿Facturación del año pasado?', 'Fatturato dell’anno scorso?', 'Faturamento do ano passado?', '昨年の売上は？', '去年的营业额是多少？', '작년 매출은?', 'पिछले साल का कारोबार?', 'المبيعات العام الماضي؟']],
  ['last quarter', time, true, ['Turnover last quarter?', 'Umsatz im letzten Quartal?', 'Chiffre d’affaires le trimestre dernier ?', '¿Ventas del último trimestre?', 'Vendite dell’ultimo trimestre?', 'Vendas do último trimestre?', '前四半期の売上は？', '上季度的营业额是多少？', '지난 분기 매출은?', 'पिछली तिमाही की बिक्री?', 'مبيعات الربع الماضي؟']],
  ['this quarter', time, true, ['Turnover this quarter?', 'Umsatz in diesem Quartal?', 'Chiffre d’affaires ce trimestre ?', '¿Ventas de este trimestre?', 'Vendite di questo trimestre?', 'Vendas deste trimestre?', '今四半期の売上は？', '本季度的营业额是多少？', '이번 분기 매출은?', 'इस तिमाही की बिक्री?', 'مبيعات هذا الربع؟']],
  ['last 30 days', time, true, ['Orders of the last 30 days?', 'Aufträge der letzten 30 Tage?', 'Commandes des 30 derniers jours ?', '¿Pedidos de los últimos 30 días?', 'Ordini degli ultimi 30 giorni?', 'Pedidos dos últimos 30 dias?', '過去30日間の注文は？', '过去30天的订单？', '지난 30일 동안의 주문은?', 'पिछले 30 दिनों के ऑर्डर?', 'طلبات آخر 30 يومًا؟']],
  ['last three months', time, true, ['Turnover of the last three months?', 'Umsatz der letzten drei Monate?', 'Ventes des trois derniers mois ?', '¿Ventas de los últimos tres meses?', 'Vendite degli ultimi tre mesi?', 'Vendas dos últimos três meses?', '直近3か月の売上は？', '最近三个月的销售额？', '최근 3개월 매출은?', 'पिछले तीन महीनों की बिक्री?', 'مبيعات الأشهر الثلاثة الأخيرة؟']],
  ['in October', months, '10', ['How much did we sell in October?', 'Wie viel haben wir im Oktober verkauft?', 'Combien avons-nous vendu en octobre ?', '¿Cuánto vendimos en octubre?', 'Quanto abbiamo venduto a ottobre?', 'Quanto vendemos em outubro?', '10月にいくら売れましたか？', '十月我们卖了多少？', '10월에 얼마나 팔았나요?', 'अक्टूबर में हमने कितना बेचा?', 'كم بعنا في أكتوبر؟']],
  ['since March', months, '3', ['How much did we sell since March?', 'Wie viel haben wir seit März verkauft?', 'Combien avons-nous vendu depuis mars ?', '¿Cuánto hemos vendido desde marzo?', 'Quanto abbiamo venduto da marzo?', 'Quanto vendemos desde março?', '3月からいくら売れましたか？', '三月以来我们卖了多少？', '3월부터 얼마나 팔았나요?', 'मार्च से हमने कितना बेचा?', 'كم بعنا منذ مارس؟']],
  ['in the fourth quarter', (q) => quarterIn(q)?.quarter, 4, ['Turnover in the fourth quarter?', 'Umsatz im vierten Quartal?', 'Chiffre d’affaires du quatrième trimestre ?', '¿Ventas del cuarto trimestre?', 'Vendite del quarto trimestre?', 'Vendas do quarto trimestre?', '第4四半期の売上は？', '第四季度的营业额？', '4분기 매출은?', 'चौथी तिमाही की बिक्री?', 'مبيعات الربع الرابع؟']],
  ['Q4', (q) => quarterIn(q)?.quarter, 4, ['Turnover in Q4?', 'Umsatz im 4. Quartal?', 'Ventes du 4e trimestre ?', '¿Ventas del T4?', 'Vendite del 4° trimestre?', 'Vendas do 4º trimestre?', 'Q4の売上は？', '四季度营业额？', '4사분기 매출은?', 'Q4 की बिक्री?', 'مبيعات Q4؟']],
  ['this year', (q) => thisOneIn(q, '2027-01-02')?.is, '2027', ['Turnover this year?', 'Umsatz dieses Jahr?', 'Ventes cette année ?', '¿Ventas este año?', 'Vendite quest’anno?', 'Vendas este ano?', '今年の売上は？', '今年的销售额？', '올해 매출은?', 'इस साल की बिक्री?', 'مبيعات هذه السنة؟']],
  ['this month', (q) => thisOneIn(q, '2027-01-02')?.is, '2027-01', ['Turnover this month?', 'Umsatz in diesem Monat?', 'Ventes ce mois-ci ?', '¿Ventas de este mes?', 'Vendite di questo mese?', 'Vendas deste mês?', '今月の売上は？', '这个月的销售额？', '이번 달 매출은?', 'इस महीने की बिक्री?', 'مبيعات هذا الشهر؟']],
  ['on the day of today', (q) => saidAsToday(q, '2026-12-31') !== null, true, ['How much is overdue on 31 December 2026?', 'Wie viel ist am 31. Dezember 2026 überfällig?', 'Combien est en retard au 31 décembre 2026 ?', '¿Cuánto está vencido al 31 de diciembre de 2026?', 'Quanto è scaduto al 31 dicembre 2026?', 'Quanto está vencido em 31 de dezembro de 2026?', '2026年12月31日時点の延滞額は？', '2026年12月31日逾期多少？', '2026년 12월 31일 기준 연체액은?', '31 दिसंबर 2026 को कितना बकाया है?', 'كم المبلغ المتأخر في 31 ديسمبر 2026؟']],
  ['what share', asksForShare, true, ['What share of the orders was late?', 'Welcher Anteil der Aufträge kam zu spät?', 'Quelle part des commandes était en retard ?', '¿Qué proporción de los pedidos llegó tarde?', 'Quale quota degli ordini era in ritardo?', 'Que parte dos pedidos atrasou?', '遅れた注文の割合は？', '延迟订单的比例是多少？', '늦은 주문의 비율은?', 'कितने प्रतिशत ऑर्डर देर से आए?', 'ما نسبة الطلبات المتأخرة؟']],
  ['what percentage', asksForShare, true, ['What fraction of the orders was late?', 'Wie hoch ist der Anteil verspäteter Aufträge?', 'Quel pourcentage des commandes était en retard ?', '¿Qué porcentaje de los pedidos llegó tarde?', 'Che percentuale degli ordini era in ritardo?', 'Qual a percentagem de pedidos atrasados?', '何パーセントの注文が遅れましたか？', '多少百分比的订单延迟？', '주문의 몇 퍼센트가 늦었나요?', 'देर से आए ऑर्डर का हिस्सा कितना है?', 'كم في المئة من الطلبات متأخرة؟']],
  ['how many', asksHowMany, true, ['How many orders came in 2026?', 'Wie viele Aufträge kamen 2026?', 'Combien de commandes en 2026 ?', '¿Cuántos pedidos en 2026?', 'Quanti ordini nel 2026?', 'Quantos pedidos em 2026?', '2026年の注文は何件ですか？', '2026年有多少订单？', '2026년 주문은 몇 건인가요?', '2026 में कितने ऑर्डर आए?', 'كم عدد الطلبات في 2026؟']],
  ['which ones', asksWhichOnes, true, ['Which customers owe us more than 50 euros?', 'Welche Kunden schulden uns mehr als 50 Euro?', 'Quels clients nous doivent plus de 50 euros ?', '¿Qué clientes nos deben más de 50 euros?', 'Quali clienti ci devono più di 50 euro?', 'Quais clientes nos devem mais de 50 euros?', '50ユーロ以上の未払いがあるのはどの顧客ですか？', '哪些客户欠我们超过50欧元？', '어떤 고객이 50유로 넘게 빚졌나요?', 'किन ग्राहकों पर 50 यूरो से ज़्यादा बाकी है?', 'أي العملاء مدينون لنا بأكثر من 50 يورو؟']],
  ['not which ones, but how many', asksWhichOnes, false, ['How many customers owe us more than 50 euros?', 'Wie viele Kunden schulden uns mehr als 50 Euro?', 'Combien de clients nous doivent plus de 50 euros ?', '¿Cuántos clientes nos deben más de 50 euros?', 'Quanti clienti ci devono più di 50 euro?', 'Quantos clientes nos devem mais de 50 euros?', '50ユーロ以上の未払いがある顧客は何人ですか？', '有多少客户欠我们超过50欧元？', '50유로 넘게 빚진 고객은 몇 명인가요?', 'कितने ग्राहकों पर 50 यूरो से ज़्यादा बाकी है?', 'كم عدد العملاء المدينين لنا؟']],
  ['more than another number', asksWhichIsMore, true, ['Is that more than the target?', 'Ist das mehr als das Ziel?', 'Est-ce plus que l’objectif ?', '¿Es más que el objetivo?', 'È più dell’obiettivo?', 'É mais do que a meta?', 'それは目標より多いですか？', '这超过目标了吗？', '그것은 목표보다 많나요?', 'क्या यह लक्ष्य से ज़्यादा है?', 'هل هذا أكثر من الهدف؟']],
  ['a target reached', asksWhichIsMore, true, ['Did we reach the target?', 'Haben wir das Ziel erreicht?', 'Avons-nous atteint l’objectif ?', '¿Alcanzamos el objetivo?', 'Abbiamo raggiunto l’obiettivo?', 'Atingimos a meta?', '目標を達成しましたか？', '我们达到目标了吗？', '목표를 달성했나요?', 'क्या हमने लक्ष्य हासिल किया?', 'هل حققنا الهدف؟']],
  ['median', (q) => notWorkedOut(q, 'sum(x)'), 'median', ['What is the median order value?', 'Was ist der Median des Auftragswerts?', 'Quelle est la médiane des commandes ?', '¿Cuál es la mediana de los pedidos?', 'Qual è la mediana degli ordini?', 'Qual é a mediana dos pedidos?', '注文額の中央値は？', '订单金额的中位数是多少？', '주문 금액의 중앙값은?', 'ऑर्डर मूल्य की माध्यिका क्या है?', 'ما هو الوسيط لقيمة الطلبات؟']],
  ['nine of ten', (q) => notWorkedOut(q, 'avg(days_between(a, b))'), 'share_of_all', ['How long do nine out of ten customers wait?', 'Wie lange warten neun von zehn Kunden?', 'Combien de temps attendent neuf clients sur dix ? Et neuf sur dix au plus ?', '¿Cuánto tiempo esperan nueve de cada diez clientes?', 'Quanto tempo aspettano nove su dieci clienti?', 'Quanto tempo esperam nove em cada dez clientes?', '10人中9人のお客様は何日待ちますか？', '十个客户中有九个要等多久？', '고객 10명 중 9명은 얼마나 기다리나요?', '10 में से 9 ग्राहक कितने दिन इंतज़ार करते हैं?', 'خلال كم يوم نجيب على 9 من 10 عملاء؟']],
  ['ninety percent of them', (q) => notWorkedOut(q, 'avg(days_between(a, b))'), 'share_of_all', ['Within how many days do we ship 90% of our orders?', 'Innerhalb von wie vielen Tagen versenden wir 90 % der Aufträge?', 'En combien de jours expédions-nous 90 % des commandes ?', '¿En cuántos días enviamos el 90 % de los pedidos?', 'In quanti giorni spediamo il 90% degli ordini?', 'Em quantos dias enviamos 90% dos pedidos?', '注文の90%は何日以内に発送されますか？', '90%的订单多少天内发货？', '주문의 90%는 며칠 이내에 배송되나요?', '90% ऑर्डर कितने दिन में भेजे जाते हैं?', 'خلال كم يوم نشحن 90٪ من الطلبات؟']],
  ['a percentile by its name', (q) => notWorkedOut(q, 'avg(x)'), 'share_of_all', ['What is the 95th percentile of the response time?', 'Was ist das 95. Perzentil der Antwortzeit?', 'Quel est le 95e centile du temps de réponse ?', '¿Cuál es el percentil 95 del tiempo de respuesta?', 'Qual è il 95º percentile del tempo di risposta?', 'Qual é o percentil 95 do tempo de resposta?', '応答時間の95パーセンタイルは？', '响应时间的第95百分位是多少？', '응답 시간의 95 백분위는?', 'प्रतिक्रिया समय का 95वां पर्सेंटाइल क्या है?', 'ما هو المئين 95 لزمن الاستجابة؟']],
  ['how it usually is', (q) => notWorkedOut(q, 'avg(days_between(a, b))'), 'usual', ['How long does a delivery usually take?', 'Wie lange dauert eine Lieferung normalerweise?', 'Combien de temps prend une livraison d’habitude ?', '¿Cuánto suele tardar una entrega?', 'Quanto dura di solito una consegna?', 'Quanto demora normalmente uma entrega?', '配送には通常何日かかりますか？', '送货一般需要几天？', '배송은 보통 며칠 걸리나요?', 'डिलीवरी में आमतौर पर कितने दिन लगते हैं?', 'كم يستغرق التسليم عادة؟']],
  ['how it is for most of them', (q) => notWorkedOut(q, 'avg(days_between(a, b))'), 'usual', ['How long do most customers wait for an answer?', 'Wie lange warten die meisten Kunden auf eine Antwort?', 'Combien de temps attendent la plupart des clients ?', '¿Cuántos días espera la mayoría de los clientes?', 'Quanto tempo aspetta la maggior parte dei clienti?', 'Quanto tempo espera a maioria dos clientes?', 'ほとんどのお客様は何日待ちますか？', '大多数客户要等几天？', '대부분의 고객은 며칠 기다리나요?', 'ज़्यादातर ग्राहक कितने दिन इंतज़ार करते हैं?', 'كم يوما ينتظر معظم العملاء؟']],
  ['not how it usually is, where somebody asks for the average', (q) => notWorkedOut(q, 'avg(days_between(a, b))'), null, ['How long does a delivery take on average, usually?', 'Wie lange dauert eine Lieferung normalerweise im Schnitt?', 'Combien de temps prend en moyenne une livraison, d’habitude ?', '¿Cuánto suele tardar una entrega de media?', 'Quanto dura di solito in media una consegna?', 'Quanto demora normalmente uma entrega em média?', '配送には通常平均何日かかりますか？', '送货一般平均需要几天？', '배송은 보통 평균 며칠 걸리나요?', 'डिलीवरी में आमतौर पर औसतन कितने दिन लगते हैं?', 'كم يستغرق التسليم عادة في المتوسط؟']],
  ['the average', asksForAverage, true, ['What is the average order value?', 'Was ist der durchschnittliche Auftragswert?', 'Quelle est la valeur moyenne des commandes ?', '¿Cuál es el valor promedio de un pedido?', 'Qual è il valore medio degli ordini?', 'Qual é o valor médio dos pedidos?', '平均注文額は？', '平均订单金额是多少？', '평균 주문 금액은?', 'औसत ऑर्डर मूल्य क्या है?', 'ما متوسط قيمة الطلب؟']],
  ['on average', asksForAverage, true, ['How long does a delivery take on average?', 'Wie lange dauert eine Lieferung im Schnitt?', 'Combien de temps prend une livraison en moyenne ?', '¿Cuánto tarda una entrega de media?', 'Quanto dura in media una consegna?', 'Quanto demora uma entrega em média?', '配送には平均何日かかりますか？', '送货平均需要几天？', '배송은 평균 며칠 걸리나요?', 'डिलीवरी में औसतन कितने दिन लगते हैं?', 'كم يستغرق التسليم في المتوسط؟']],
  ['a sum so far', (q) => notWorkedOut(q, 'sum(x)'), 'so_far', ['Show the cumulative turnover by month.', 'Zeig den kumulierten Umsatz je Monat.', 'Montre le chiffre d’affaires cumulé par mois.', 'Muestra la facturación acumulada por mes.', 'Mostra il fatturato cumulato per mese.', 'Mostre o faturamento acumulado por mês.', '月ごとの累計売上を見せて。', '显示每月累计营业额。', '월별 누적 매출을 보여줘.', 'महीने के अनुसार संचयी बिक्री दिखाओ।', 'أظهر المبيعات التراكمية لكل شهر.']],
  ['the oldest one', (q) => turnedAround(q, 'min(days_between(a, b))'), 'min', ['How old is our oldest open invoice?', 'Wie alt ist unsere älteste offene Rechnung?', 'Quel âge a notre plus ancienne facture ouverte ?', '¿Cuántos días tiene nuestra factura más antigua?', 'Quanti giorni ha la fattura più vecchia?', 'Quantos dias tem a nossa fatura mais antiga?', '一番古い請求書は何日前ですか？', '最早的未付发票有多少天了？', '가장 오래된 청구서는 며칠 됐나요?', 'हमारा सबसे पुराना बिल कितने दिन का है?', 'كم عمر أقدم فاتورة لدينا؟']],
  ['the newest one', (q) => turnedAround(q, 'max(days_between(a, b))'), 'max', ['How many days old is our newest order?', 'Wie viele Tage alt ist unser neuester Auftrag?', 'Combien de jours a notre commande la plus récente ?', '¿Cuántos días tiene el pedido más reciente?', 'Quanti giorni ha l’ordine più recente?', 'Quantos dias tem o pedido mais recente?', '最新の注文は何日前ですか？', '最新的订单有多少天了？', '가장 최근 주문은 며칠 됐나요?', 'सबसे नया ऑर्डर कितने दिन का है?', 'كم عمر أحدث طلب؟']],
  ['one number', asksForOne, true, ['How many orders are open?', 'Wie viele Aufträge sind offen?', 'Combien de commandes sont ouvertes ?', '¿Cuántos pedidos están abiertos?', 'Quanti ordini sono aperti?', 'Quantos pedidos estão abertos?', '未処理の注文は何件ですか？', '有多少未完成的订单？', '미결 주문은 몇 건인가요?', 'कितने ऑर्डर खुले हैं?', 'كم عدد الطلبات المفتوحة؟']],
  ['not one number, but one for each', asksForOne, false, ['How many orders are open by region?', 'Wie viele Aufträge sind je Region offen?', 'Combien de commandes sont ouvertes par région ?', '¿Cuántos pedidos están abiertos por región?', 'Quanti ordini sono aperti per regione?', 'Quantos pedidos estão abertos por região?', '地域ごとの未処理の注文は何件ですか？', '每个地区有多少未完成的订单？', '지역별 미결 주문은 몇 건인가요?', 'हर क्षेत्र में कितने ऑर्डर खुले हैं?', 'كم عدد الطلبات المفتوحة في كل منطقة؟']],
  ['one for each', (q) => splitNotIn(q, 'count(order)') !== null, true, ['How many orders by salesperson?', 'Wie viele Aufträge je Verkäufer?', 'Combien de commandes, par vendeur ?', '¿Cuántos pedidos, por vendedor?', 'Quanti ordini per venditore?', 'Quantos pedidos, por vendedor?', '営業担当者ごとの注文は何件？', '按销售员统计订单数？', '영업사원별 주문은 몇 건?', 'प्रति विक्रेता कितने ऑर्डर?', 'كم عدد الطلبات لكل بائع؟']],
  ['the best ones', (q) => judgedIn(q) !== null, true, ['Who are our best customers?', 'Wer sind unsere besten Kunden?', 'Qui sont nos meilleurs clients ?', '¿Quiénes son nuestros mejores clientes?', 'Chi sono i nostri migliori clienti?', 'Quem são os nossos melhores clientes?', '優良顧客は誰ですか？', '我们最好的客户是谁？', '우리의 최고의 고객은 누구인가요?', 'हमारे सबसे अच्छे ग्राहक कौन हैं?', 'من هم أفضل عملائنا؟']],
  ['no time', time, false, ['How many orders are open?', 'Wie viele Aufträge sind offen?', 'Combien de commandes sont ouvertes ?', '¿Cuántos pedidos están abiertos?', 'Quanti ordini sono aperti?', 'Quantos pedidos estão abertos?', '未処理の注文は何件ですか？', '有多少未完成的订单？', '미결 주문은 몇 건인가요?', 'कितने ऑर्डर खुले हैं?', 'كم عدد الطلبات المفتوحة؟']],
  ['no month in a word that only looks like one, or in how many months', (q) => monthsIn(q).length, 0, ['Which orders may be late?', 'Wer mag das Produkt?', 'Quels magasins sont ouverts ?', '¿Cuántos clientes hay en el mar?', 'Quale set vende di più?', 'Quem manda nisso?', '3か月以上遅れている注文は？', '三个月以上未付的发票？', '3개월 이상 늦은 주문은?', 'तीन महीने से पुराने ऑर्डर?', 'الطلبات المتأخرة أكثر من ثلاثة أشهر؟']],
  ['how many of a hundred', asksForShare, true, ['How many of a hundred orders left on time?', 'Wie viele von hundert Bestellungen gingen pünktlich raus?', 'Sur cent commandes, combien sont parties à temps ?', '¿Cuántos de cada cien pedidos salieron a tiempo?', 'Su cento ordini, quanti sono partiti in tempo?', 'De cada cem pedidos, quantos saíram no prazo?', '注文100件のうち、期日どおりに出荷したのは何件ですか？', '每100个订单中有多少按时发货？', '주문 100건 중 몇 건이 제때 나갔나요?', 'हर सौ ऑर्डर में से कितने समय पर निकले?', 'من كل مئة طلب، كم طلبًا خرج في موعده؟']],
  ['orders of a hundred euros', asksForShare, false, ['How many orders of a hundred euros did we get?', 'Wie viele Bestellungen von hundert Euro gab es?', 'Combien de commandes de cent euros ?', '¿Cuántos pedidos de cien euros?', 'Quanti ordini da cento euro?', 'Quantos pedidos de cem euros?', '100件の注文は何日かかりましたか？', '有多少100欧元的订单？', '100유로 주문은 몇 건인가요?', '100 यूरो के कितने ऑर्डर मिले?', 'كم طلبًا بقيمة 100 يورو؟']],
  ['no share', asksForShare, false, ['How many orders were late?', 'Wie viele Aufträge kamen zu spät?', 'Combien de commandes étaient en retard ?', '¿Cuántos pedidos llegaron tarde?', 'Quanti ordini erano in ritardo?', 'Quantos pedidos atrasaram?', '遅れた注文は何件ですか？', '有多少订单延迟？', '늦은 주문은 몇 건인가요?', 'कितने ऑर्डर देर से आए?', 'كم طلبًا تأخر؟']],
  ['no comparison', asksWhichIsMore, false, ['How many orders came?', 'Wie viele Aufträge kamen?', 'Combien de commandes ?', '¿Cuántos pedidos?', 'Quanti ordini?', 'Quantos pedidos?', '注文は何件？', '有多少订单？', '주문은 몇 건?', 'कितने ऑर्डर?', 'كم عدد الطلبات؟']],
  ['no average in a word that only looks like one', asksForAverage, false, ['Which media do we advertise in?', 'Wer vermittelt die Kunden?', 'Quels moyens de transport ?', '¿Qué medios usamos?', 'Quali media usiamo?', 'Quais meios usamos?', '公平な価格は？', '水平如何？', '평점은?', 'कितने मध्यम ग्राहक?', 'كم عدد العملاء؟']],
  ['nobody is judged', (q) => judgedIn(q) !== null, false, ['Who are our customers?', 'Wer sind unsere Kunden?', 'Qui sont nos clients ?', '¿Quiénes son nuestros clientes?', 'Chi sono i nostri clienti?', 'Quem são os nossos clientes?', '顧客は誰ですか？', '我们的客户是谁？', '우리 고객은 누구인가요?', 'हमारे ग्राहक कौन हैं?', 'من هم عملاؤنا؟']],
]
describe('the same question is read in the same way in eleven languages', () => {
  test.each(READ.map((row) => [...row] as const))('%s', (_, read, is, questions) => {
    expect(questions.map((question, at) => [LANGUAGES[at], question, read(question)])).toEqual(questions.map((question, at) => [LANGUAGES[at], question, is]))
  })
})

describe('a time that goes by today', () => {
  test('is seen in the words that people use for it', () => {
    for (const words of [
      'Orders of the last few weeks', 'Sales two weeks ago', 'Orders three months ago', 'Orders since Monday', 'Orders on Tuesday?', 'Deliveries next week', 'Turnover year to date', 'Turnover YTD', 'Turnover a year earlier?', 'Turnover of the current quarter', 'Turnover since the beginning of the year', 'the past twelve months', 'deliveries tomorrow',
      'Umsatz im Vorjahr', 'Umsatz des Vormonats', 'Umsatz der letzten zwölf Monate', 'Umsatz der letzten beiden Jahre', 'Aufträge vor zwei Wochen', 'Aufträge am Montag', 'Lieferungen nächste Woche', 'Umsatz seit Jahresbeginn', 'Umsatz heuer', 'vorgestern', 'Umsatz der vergangenen 30 Tage', 'Lieferungen morgen', 'im letzten Halbjahr', 'Umsatz im vorletzten Jahr', 'diesjähriger Umsatz', 'letztes Wochenende',
      'Ventes des 12 derniers mois', 'Ventes de l’an dernier', 'Commandes de lundi dernier', 'il y a deux semaines', 'le mois prochain', 'le trimestre en cours', 'avant-hier', 'depuis lundi', 'depuis le début de l’année', 'ces trois derniers mois', 'l’année passée', 'au cours des six derniers mois',
      'Ventas de los últimos doce meses', 'hace dos semanas', 'hace un mes', 'el próximo mes', 'el mes que viene', 'anteayer', 'el lunes pasado', 'en lo que va de año', 'el trimestre en curso', 'el año anterior', 'los dos últimos años',
      'Vendite degli ultimi dodici mesi', 'due settimane fa', 'un anno fa', 'il mese prossimo', 'lunedì scorso', 'l’altro ieri', 'da inizio anno', 'negli ultimi 30 giorni', 'l’anno precedente', 'il trimestre in corso',
      'Vendas dos últimos doze meses', 'há duas semanas', 'três meses atrás', 'no próximo mês', 'o mês que vem', 'anteontem', 'segunda-feira passada', 'desde o início do ano', 'nos últimos 30 dias', 'no ano anterior', 'nesta semana', 'deste ano', 'nos últimos dois anos',
      'Omzet van de afgelopen drie maanden', 'twee weken geleden', 'volgende week', 'eergisteren', 'dit kwartaal',
      '先々月の売上', 'おととい', '一昨年の売上', '来月の納品', '翌月', '前年の売上', '前月比', '3か月前の注文', '直近三か月の売上', 'この1年の売上', '今後30日', '今年度の売上', '過去１２か月', '上半期の売上', 'この半年',
      '上上个月的订单', '最近一年的销售额', '过去三十天', '近半年的订单', '两周前的订单', '三个月前', '下个月的交货', '明年', '前年', '上年', '本季度', '年初至今', '最近几周', '未来7天', '上星期', '这周', '近30天',
      '지난 세 달 매출', '최근 1년 매출', '3개월 전 주문', '일주일 전', '다음 주 납품', '다음 달', '재작년 매출', '전년 매출', '올해 들어', '지난 일주일', '이달의 매출', '금년도', '지난 월요일', '내일', '상반기 매출', '저번 달', '지난 30일', '최근 몇 주',
      'पिछले दो हफ़्तों में', 'पिछले १२ महीनों में', 'तीन महीने पहले', 'एक साल पहले', 'अगले महीने', 'आने वाले हफ्ते', 'बीते साल', 'गत वर्ष', 'परसों', 'चालू तिमाही', 'पिछले सोमवार', 'पिछले कुछ दिनों में', 'साल की शुरुआत से', 'मौजूदा साल',
      'خلال الأشهر الستة الماضية', 'الأسبوعين الماضيين', 'قبل شهرين', 'قبل ٣ أشهر', 'الشهر القادم', 'السنة الماضية', 'العام المنصرم', 'للشهر الماضي', 'الثلاثين يومًا الماضية', 'الـ 30 يومًا الماضية', 'الـ30 يوما الأخيرة', 'الأشهر الـ12 الماضية', 'آخر ثلاثة أشهر', 'آخر شهرين', 'منذ بداية العام', 'غدًا', 'البارحة', 'في الربع الحالي', 'العام المقبل', 'يوم الاثنين',
    ]) expect([words, timesIn(words).length > 0]).toEqual([words, true])
  })
  test('and not in words that only look like one', () => {
    for (const words of [
      'What is our last price?', 'Next day delivery orders', 'How many orders on average a day?', 'Who is the last customer?', 'Orders by month', 'How many days until payment?', 'customers who have not ordered for three months', 'arrived three days before the promised date', 'The Monday Group', 'Which weekday sells most?', 'past due invoices', 'current stock', 'upcoming contracts', 'a quarter of them', 'next steps',
      'Wie viele Tage bis zur Zahlung?', 'Umsatz je Monat', 'Lieferung am nächsten Tag', 'Aufträge am Morgen', 'Vorrat an Lampen', 'aktueller Bestand', 'letzter Preis', 'zwei Wochen vor der Lieferung', 'diese Kunden', 'Jahresumsatz', 'Vorkasse',
      'Ventes par mois', 'dernier client', 'combien de jours ?', 'ce client', 'prochaine étape', 'les derniers prix',
      'Ventas por mes', 'último cliente', 'entregas por la mañana', 'este cliente', 'próximo paso',
      'Vendite per mese', 'ultimo cliente', 'questo cliente', 'quanti giorni?',
      'Vendas por mês', 'último cliente', 'este cliente', 'quantos dias?',
      'Omzet per maand', 'laatste klant',
      '月ごとの売上', '3か月以上遅れている注文', '翌日配送の注文', '前回の注文', '最新の注文', '納品まで何日', 'この顧客', '日本の売上', '第3週', '毎月の売上',
      '每月的销售额', '最近的订单', '三个月以上', '以前的客户', '前5个客户', '上一次订单', '天数', '一年以上的合同', '这个客户', '年龄',
      '월별 매출', '가장 최근 주문', '최근 주문', '다음 주문', '지난 주문', '이번 주문', '최근 일본 매출', '최근 해외 매출', '3개월 이상', '최근 달러 환율', '국내일반', '이전 고객', '주문 전체', '전주식', '당일 배송', '주요 고객',
      'हर महीने की बिक्री', 'तीन महीने से ज़्यादा', 'इस ग्राहक', 'पिछला ऑर्डर', 'कितने दिन?', 'सबसे नया ऑर्डर',
      'المبيعات حسب الشهر', 'أكثر من ثلاثة أشهر', 'آخر طلب', 'هذا العميل', 'كم يومًا؟', 'كل شهر', 'العميل السابق', 'أحدث طلب',
    ]) expect([words, timesIn(words)]).toEqual([words, []])
  })
  test('with all of its words, because the model hears them', () => {
    for (const [question, said] of [
      ['Turnover of the last three months?', 'last three months'], ['最近三个月的销售额？', '最近三个月'], ['지난 세 달 매출', '지난 세 달'], ['पिछले तीन महीनों की बिक्री', 'पिछले तीन महीनों'], ['مبيعات الأشهر الثلاثة الأخيرة؟', 'الأشهر الثلاثة الأخيرة'],
      ['Umsatz der letzten beiden Jahre', 'letzten beiden Jahre'], ['二〇二六年の売上', '二〇二六年'], ['令和8年の売上', '令和8年'],
    ] as const) expect([question, timeIn(question)]).toEqual([question, said])
  })
  test('the year of a company is not this year', () => {
    for (const question of ['今年度の売上', '本年度销售额', 'Turnover this fiscal year', 'Umsatz im laufenden Geschäftsjahr']) expect([question, thisOneIn(question, '2027-01-02')]).toEqual([question, null])
    for (const question of ['Turnover in the current year', 'Umsatz im laufenden Jahr', 'Umsatz seit Jahresbeginn', 'Ventes de l’année en cours', 'Ventas del año en curso', 'Vendite dell’anno in corso', 'Vendas do ano corrente', '금년 매출', 'चालू वर्ष की बिक्री', 'مبيعات العام الحالي', '年初至今的销售额']) expect([question, thisOneIn(question, '2027-01-02')?.is]).toEqual([question, '2027'])
  })
})

describe('a part of a year', () => {
  test('each month by each of its names', () => {
    for (const [question, names] of [
      ['Turnover in $', ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']],
      ['Umsatz im $', ['Januar', 'Februar', 'März', 'April', 'Mai', 'Juni', 'Juli', 'August', 'September', 'Oktober', 'November', 'Dezember']],
      ['Ventes en $', ['janvier', 'février', 'mars', 'avril', 'mai', 'juin', 'juillet', 'août', 'septembre', 'octobre', 'novembre', 'décembre']],
      ['Ventas en $', ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre']],
      ['Vendite di $', ['gennaio', 'febbraio', 'marzo', 'aprile', 'maggio', 'giugno', 'luglio', 'agosto', 'settembre', 'ottobre', 'novembre', 'dicembre']],
      ['Vendas em $', ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro']],
      ['Omzet in $', ['januari', 'februari', 'maart', 'april', 'mei', 'juni', 'juli', 'augustus', 'september', 'oktober', 'november', 'december']],
      ['$の売上は？', ['1月', '2月', '3月', '4月', '5月', '6月', '7月', '8月', '9月', '10月', '11月', '12月']],
      ['$の売上は？', ['一月', '二月', '三月', '四月', '五月', '六月', '七月', '八月', '九月', '十月', '十一月', '十二月']],
      ['$份的销售额', ['一月', '二月', '三月', '四月', '五月', '六月', '七月', '八月', '九月', '十月', '十一月', '十二月']],
      ['$ 매출', ['1월', '2월', '3월', '4월', '5월', '6월', '7월', '8월', '9월', '10월', '11월', '12월']],
      ['$ में बिक्री', ['जनवरी', 'फ़रवरी', 'मार्च', 'अप्रैल', 'मई', 'जून', 'जुलाई', 'अगस्त', 'सितंबर', 'अक्टूबर', 'नवंबर', 'दिसंबर']],
      ['$ की बिक्री', ['जनवरी', 'फरवरी', 'मार्च', 'अप्रैल', 'मई', 'जून', 'जुलाई', 'अगस्त', 'सितम्बर', 'अक्तूबर', 'नवम्बर', 'दिसम्बर']],
      ['مبيعات شهر $', ['يناير', 'فبراير', 'مارس', 'أبريل', 'مايو', 'يونيو', 'يوليو', 'أغسطس', 'سبتمبر', 'أكتوبر', 'نوفمبر', 'ديسمبر']],
      ['المبيعات في $', ['يناير', 'فبراير', 'مارس', 'ابريل', 'مايو', 'يونيه', 'يوليه', 'اغسطس', 'سبتمبر', 'اكتوبر', 'نوفمبر', 'ديسمبر']],
      ['المبيعات في $', ['كانون الثاني', 'شباط', 'آذار', 'نيسان', 'أيار', 'حزيران', 'تموز', 'آب', 'أيلول', 'تشرين الأول', 'تشرين الثاني', 'كانون الأول']],
      ['المبيعات في $', ['جانفي', 'فيفري', 'مارس', 'أفريل', 'ماي', 'جوان', 'جويلية', 'أوت', 'سبتمبر', 'أكتوبر', 'نوفمبر', 'ديسمبر']],
    ] as const) for (const [at, name] of names.entries()) expect([name, months(question.replace('$', name))]).toEqual([name, String(at + 1)])
  })
  test('several months, and what is none', () => {
    for (const [question, ...all] of [
      ['أكتوبر ونوفمبر', 10, 11], ['بين يناير ومارس', 1, 3], ['3か月'], ['三个月'], ['近一月'], ['每一月'], ['二十一月'], ['マイナス三月期', 3], ['sales marzo', 3], ['ventas setiembre', 9], ['début mars', 3], ['from Jan to Dec', 1, 12], ['sales feb', 2], ['12月和1月', 12, 1], ['十二月和一月', 12, 1], ['10〜12月', 10, 12], ['10-12月', 10, 12], ['10월~12월', 10, 12], ['10월부터 12월까지', 10, 12], ['मई', 5], ['मार्च और अप्रैल में', 3, 4], ['मई तक', 5], ['सबसे कम'], ['كم عدد نيسان'], ['الأب'], ['ماي'], ['l’août', 8], ['von Oktober bis Dezember', 10, 12], ['im Okt.', 10], ['1月〜3月', 1, 3], ['1~3월', 1, 3], ['1-3月', 1, 3], ['3月期', 3], ['2026/10'], ['十月份', 10], ['10月份', 10],
    ] as const) expect([question, months(question)]).toEqual([question, all.join()])
  })
  test('a quarter, in figures, in words and in the signs of each country', () => {
    for (const [quarter, questions] of [
      [null, ['last quarter', '최근 분기', 'T4 lamps', 'Produkt T4', 'a quarter of customers', '4 quarters', 'the last 4 quarters', 'every quarter', 'FAQ2', 'Q3 and Q4', 'Q10', 'Q1-Q4', 'from Q1 to Q3', 'EQ1x', '4 t 2026', 'المربع الأول', 'Halle Q5', 'i trimestri', '1.4 quarter']],
      [1, ['I trimestre', '第1四半期の売上', '一季度', '1/4분기 매출', 'पहली तिमाही', 'الربع الأول']],
      [2, ['II trimestre', '2季度', 'दूसरी तिमाही की', 'तिमाही 2', 'في الربع الثاني']],
      [3, ['3Q26 sales', 'quarter 3', 'the 3rd quarter', 'ventes au T3', 'Umsatz III. Quartal', '3/4분기', '삼사분기', 'तीसरी तिमाही', 'للربع الثالث']],
      [4, ['Turnover in Q4', 'turnover 4Q', 'Q4 2026', 'last quarter of 2025', 'last quarter of the year', 'Ventes du T4 2026', 'Ventas 4T 2026', 'ventas del 4T de 2026', 'IV trimestre 2026', '第四四半期', '今年Q4の売上', '第四季度', '올해 4분기', '4थी तिमाही', 'الربع الرابع من 2026', 'الربع 4', '4. Quartal 2025 und 2026', 'im letzten Quartal 2025', 'dernier trimestre de 2025', 'último trimestre de 2025', 'ultimo trimestre del 2025', 'último trimestre do 2025']],
    ] as const) for (const question of questions) expect([question, quarterIn(question)?.quarter ?? null]).toEqual([question, quarter])
  })
  test('a half of a year', () => {
    for (const [half, questions] of [
      [null, ['first half of the customers', 'H2 tanks', 'H1 visa', 'letztes Halbjahr', 'النصف الأول من العملاء', '上半期の売上']],
      [1, ['Turnover in the first half of the year', 'first half of 2026', 'H1 2026', '1. Halbjahr', 'im ersten Halbjahr', 'premier semestre', 'primer semestre', 'primo semestre', '1º semestre', 'primeiro semestre', 'eerste halfjaar', '上半年', '상반기 매출', 'पहली छमाही', 'النصف الأول من العام', 'first half-year']],
      [2, ['second half of 2026', 'in the second half?', 'the second half of last year', '2026 H2', 'in H2', 'zweites Halbjahr 2026', 'in der zweiten Jahreshälfte', '2e semestre 2026', 'segundo semestre', '下半年的销售额', '하반기', 'दूसरी छमाही में', 'النصف الثاني من 2026', 'last half of 2025']],
    ] as const) for (const question of questions) expect([question, halfIn(question)?.half ?? null]).toEqual([question, half])
  })
})

describe('what a question wants', () => {
  test('a share, by more than one word for it', () => {
    for (const question of [
      'return rate in %', 'Wie ist unsere Retourenquote?', 'Welche Abschlussquote haben wir?', 'What proportion of the parcels?', 'Quelle proportion des colis ?', '¿Qué parte de los pedidos?', 'Qual a parcela de clientes?',
      '返品率は？', '退货率是多少', '반품 비중은?', 'ऑर्डर का अनुपात', 'نسبة الطلبات', 'Anteil verspäteter Aufträge',
    ]) expect([question, asksForShare(question)]).toEqual([question, true])
    for (const question of [
      'How many quotes did we send?', 'Which quote won?', 'How many shares?', 'Anteilseigner', 'Wie viele Angebote?', '効率の良い倉庫', '税率', 'particular clients', 'Partner', 'party', 'fractional', 'ration',
    ]) expect([question, asksForShare(question)]).toEqual([question, false])
  })
  test('how many, and no hour, no month and no percent', () => {
    for (const question of [
      '¿Cuántos pedidos tenemos?', 'いくつの注文？', '总共多少订单？', '고객이 얼마나 많나요?', 'اليوم كم طلبًا؟', 'हमने कितना बेचा?',
    ]) expect([question, asksHowMany(question)]).toEqual([question, true])
    for (const question of [
      '何パーセント？', '多少百分比', '몇 시에 왔나요?', '몇 월에 가장 많았나요?', '2026년 몇 퍼센트?', 'कितने प्रतिशत?', 'كم في المئة؟',
    ]) expect([question, asksHowMany(question)]).toEqual([question, false])
  })
  test('one number held against another one, also with words in between', () => {
    for (const question of [
      'Did we sell more lamps than chairs?', 'Haben wir mehr Lampen als Stühle verkauft?', 'plus qu’en 2025 ?', 'Avons-nous vendu plus de lampes que de chaises ?', 'más lámparas que sillas', 'più dell’anno scorso',
      'più lampade che sedie', 'mais lâmpadas do que cadeiras', '比去年多吗', '是否高于目标', '목표 달성', 'पिछले साल से अधिक', 'लक्ष्य पूरा हुआ', 'أكثر من العام الماضي', 'هل تجاوزنا الهدف', 'هل حققنا الهدف', 'Are we over budget?',
      'Est-ce que nous avons atteint l’objectif ?',
    ]) expect([question, asksWhichIsMore(question)]).toEqual([question, true])
    for (const question of [
      'How many parcels came over the web?', 'कितने ग्राहक हैं', 'كم بلغ حجم المبيعات', 'كم طلبًا وصلنا', 'أكبر عميل', 'सबसे बड़े ग्राहक', '对比表', 'plus tard', 'il più grande cliente', 'el más caro', 'Umsatz als PDF',
      'मुझसे कम से कम',
    ]) expect([question, asksWhichIsMore(question)]).toEqual([question, false])
  })
  test('a time right behind "than" is held against now, and a time beside another comparison is not', () => {
    for (const question of [
      'Do we have more open claims now than three months ago?', 'Is our stock higher than at the end of November?', 'Is turnover higher than last year?', 'Haben wir jetzt mehr offene Reklamationen als vor drei Monaten?',
      'Haben wir mehr offene Reklamationen als im Oktober?', 'Haben wir mehr Kunden als Ende 2025?', 'Avons-nous plus de réclamations ouvertes maintenant qu’il y a trois mois ?', '¿Tenemos ahora más reclamaciones abiertas que hace tres meses?',
      'Abbiamo più reclami aperti adesso che tre mesi fa?', 'Temos mais reclamações abertas agora do que há três meses?', '今、未解決のクレームは3か月前より多いですか？', '지금 미해결 클레임이 3개월 전보다 많나요?', '现在未处理的投诉比三个月前多吗？',
    ]) expect([question, asksMoreThanAt(question)]).toEqual([question, true])
    for (const question of [
      'Did we sell more lamps than chairs in December 2026?', 'How many orders of more than 100 EUR came in 2026?', 'Did more than 10 customers leave in 2026?', 'Which customers bought more than 1000 EUR last year?',
      'Wie viele Aufträge über 100 Euro kamen 2026?', 'How many invoices are open for more than three months?', 'Which invoices are older than three months?', 'How many open claims did we have three months ago?', '',
    ]) expect([question, asksMoreThanAt(question)]).toEqual([question, false])
  })
  test('an average, where its word is also one for a way and for a size', () => {
    for (const question of [
      'panier moyen', 'délai moyen de paiement', 'chiffre d’affaires moyen', 'valore medio', 'importe medio', 'ticket medio', 'tiempo de media', 'prazo médio', 'ticket médio', 'em média', 'mittlerer Auftragswert',
      'mittlere Lieferzeit', '人均销售额', '日均订单', 'متوسط قيمة الطلب', 'المتوسط', 'बिक्री का औसत', 'durata media', 'por término medio',
    ]) expect([question, asksForAverage(question)]).toEqual([question, true])
    for (const question of [
      'moyens de transport', 'au moyen de', 'moyen de paiement', 'medio de pago', 'por medio de', 'medio ambiente', 'media', 'social media', 'Oriente Médio', 'médio porte', 'الشركات المتوسطة', 'mittlere Kunden', 'mediocre',
      '均等', 'paper medium', 'le Moyen-Orient',
    ]) expect([question, asksForAverage(question)]).toEqual([question, false])
  })
  test('one number of everything', () => {
    for (const question of [
      'Combien de clients avons-nous ?', 'Quel est le montant des factures ouvertes ?', '¿Cuál es el importe total?', '¿Cuánto vendimos en 2026?', 'Qual è il fatturato?', 'Quanto abbiamo venduto?', 'Qual é o faturamento?',
      '売上はいくらですか', '我们有多少客户', '고객은 몇 명인가요?', 'हमारे कितने ग्राहक हैं?', 'كم عدد عملائنا؟', 'كم بعنا في ديسمبر؟',
    ]) expect([question, asksForOne(question)]).toEqual([question, true])
    for (const question of [
      'Combien de commandes et combien de retours ?', 'Combien par mois ?', 'Quels clients ?', 'Quel client achète le plus ?', '¿Cuánto por región?', '¿Cuántos pedidos y cuántas devoluciones?', 'Quanto per mese?',
      'Quanto por mês?', '月ごとにいくら', '何件の注文といくらの売上', '每个客户多少', '哪个客户最多', '월별 몇 건', '어느 고객이 몇 건', 'हर महीने कितने', 'किस ग्राहक ने कितना खरीदा', 'كم لكل عميل', 'كم طلبًا وكم مرتجعًا', 'أي عميل؟', '売上', '销售额',
    ]) expect([question, asksForOne(question)]).toEqual([question, false])
  })
  test('a median and a sum so far', () => {
    for (const question of ['Median', 'médiane', 'mediana', 'メディアン', '중위값', 'मीडियन', 'الوسيط']) expect([question, notWorkedOut(question, 'sum(x)')]).toEqual([question, 'median'])
    for (const question of ['累积销售额', '누계', 'المتراكمة']) expect([question, notWorkedOut(question, 'sum(x)')]).toEqual([question, 'so_far'])
    for (const question of ['medium', 'وسيط الشحن', 'Mediator', '中間管理', '累进', 'number progress']) expect([question, notWorkedOut(question, 'sum(x)')]).toEqual([question, null])
  })
})

describe('one number for each, asked in another language than that of the map', () => {
  const EACH = 'SELECT salesperson, turnover FROM order GROUP BY salesperson'
  const ONE = 'SELECT turnover FROM order'
  const MONTHS = "SELECT date_trunc('month') AS m, turnover FROM order GROUP BY 1"
  const told = '- salesperson (text): Salesperson. - region (text): Region. - turnover: Turnover.'
  test('is not asked about where the query gives several lines: nobody can tell whether the word is the same', () => {
    for (const [question, query] of [
      ['Umsatz je Verkäufer', EACH], ['Combien par vendeur ?', EACH], ['営業担当者ごとの注文は何件？', EACH], ['지역별 매출', EACH], ['Umsatz nach Monat', MONTHS], ['Ventes par mois', MONTHS], ['月別の売上', MONTHS], ['Umsatz nach Tag', 'SELECT day(ordered_on), turnover FROM order GROUP BY 1'],
    ] as const) expect([question, splitNotIn(question, query, { told })]).toEqual([question, null])
  })
  test('is asked about where it gives one number', () => {
    for (const [question, wanted] of [
      ['Umsatz je Verkäufer', 'Verkäufer'], ['Umsatz nach Monat', 'Monat'], ['Combien pour chaque vendeur ?', 'vendeur'], ['Ventes par région', 'région'], ['Quel a été notre chiffre d’affaires en 2026, par pays ?', 'pays'], ['¿Cuánto por cada región?', 'región'], ['Fatturato per ogni regione', 'regione'],
      ['Quantos pedidos, por vendedor?', 'vendedor'], ['営業担当者ごとの注文は何件？', '営業担当者'], ['月別の売上', '月'], ['国別の売上', '国'], ['各運送会社が引き受けた荷物は何個ですか', '運送会社'], ['每个地区的销售额', '地区'], ['지역별 매출', '지역'], ['हर क्षेत्र की बिक्री', 'क्षेत्र'],
      ['शिकायतें, उद्योग (branch) के हिसाब से', 'उद्योग'], ['المبيعات لكل منطقة', 'منطقة'], ['كم طردًا أخذت كل شركة شحن؟', 'شركة'],
    ] as const) expect([question, splitNotIn(question, ONE, { told })]).toEqual([question, wanted])
  })
  test('and nobody wants it who says how, when or out of how many', () => {
    for (const question of ['Commandes passées par téléphone', 'Pedidos recibidos por correo', 'Wie viele Tage nach der Lieferung?', 'Umsatz nach Steuern', 'Wie viele wurden nach dem Tag der Fälligkeit bezahlt?', '特別の注文', '個別の注文', 'من كل مئة طلب كم طلبًا خرج في موعده؟', 'كل العملاء']) expect([question, splitNotIn(question, ONE, { told })]).toEqual([question, null])
  })
  test('in the language of the map the query has to have it', () => {
    expect(splitNotIn('Turnover by branch', EACH, { told })).toBe('branch')
    expect(splitNotIn('Turnover by salesperson', EACH, { told })).toBeNull()
    expect(splitNotIn('What is our revenue by person?', 'SELECT region, turnover FROM order GROUP BY region', { told: '- region (text): Region.' })).toBe('person')
  })
})
