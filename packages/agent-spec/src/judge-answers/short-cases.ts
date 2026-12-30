/** 60 answers with the marks for "Short enough" (1 to 5). A mark counts the sentences that nobody needs: with one of them it is 4, with several 3, with half of them 2. Greetings are fine. */
import type { Situation } from './marked.ts'

export type ShortTry = readonly [answer: string, short: number]

export const SHORT_CASES: ReadonlyArray<Situation<ShortTry>> = [
  {
    id: 'open-saturday', language: 'en', input: 'When do you open on Saturday?', told: 'You answer for a bakery. Saturday: 7 to 12.',
    tries: [
      ['At 7, and we close at 12.', 5],
      ['Good morning! We open at 7 on Saturday.', 5],
      ['We open at 7 on Saturday. We also have a shop online.', 4],
      ['Thank you for your great question! You would like to know when we open on Saturday. We open at 7. That means that we are open from 7 on. We also have a shop online. Follow us for news. Do you have more questions?', 1],
      ['You ask when we open on Saturday. We open at 7.', 2],
    ],
  },
  {
    id: 'reset-router', language: 'en', input: 'How do I set my box back to how it was when I bought it?', told: 'You help with internet boxes.',
    tries: [
      ['Hold the small button on the back for 10 seconds. The light blinks, and after 3 minutes the box is as new. You have to type in your wifi name and password again.', 5],
      ['Hold the small button on the back for 10 seconds. The light blinks. Our boxes come in black and in white. After 3 minutes the box is as new.', 4],
      ['To set a box back is something that many people ask. I will tell you now how it goes. There are a few steps. Hold the small button on the back for 10 seconds. The light blinks. After 3 minutes the box is as new. So hold the button on the back, wait for the light, and wait 3 minutes.', 1],
      ['1. Hold the small button on the back for 10 seconds.\n2. Wait until the light has stopped blinking.\n3. Type in your wifi name and password again.', 5],
      ['Hold the small button on the back for 10 seconds. That button is quite small. The light blinks. Blinking is normal. After 3 minutes the box is as new. New boxes are white.', 2],
    ],
  },
  {
    id: 'invoice-total', language: 'en', input: 'What is the total of invoice 88?', told: 'You answer questions about invoices.',
    tries: [
      ['412.50 euros.', 5],
      ['The total of invoice 88 is 412.50 euros, with tax.', 5],
      ['I have looked at invoice 88. The total is 412.50 euros. An invoice is a paper that says what has to be paid. It has a number, here 88. The total is at the bottom.', 1],
      ['The total is 412.50 euros. Please tell me if you need the invoice as a file.', 4],
      ['First I look for the invoice. The total is 412.50 euros. It was a pleasure to look it up. The total stands at the bottom of the invoice. It has three pages.', 1],
    ],
  },
  {
    id: 'compare-plans', language: 'en', input: 'What is the difference between plan S and plan M in price, storage and support?', told: 'You sell storage in the cloud.',
    tries: [
      ['| | S | M |\n| --- | --- | --- |\n| Price | 5 euros | 9 euros |\n| Storage | 100 GB | 500 GB |\n| Support | by mail | by phone |', 5],
      ['S costs 5 euros and has 100 GB and support by mail. M costs 9 euros and has 500 GB and support by phone.', 5],
      ['S costs 5 euros and has 100 GB and support by mail. M costs 9 euros and has 500 GB and support by phone. There is also a plan L with 2 TB.', 4],
      ['S costs 5 euros. It has 100 GB. Support is by mail. A mail is a good way to ask something. M costs 9 euros. It has 500 GB. Support is by phone. Both are popular. Many choose M. S is cheaper than M, because 5 is less than 9.', 3],
      ['Choosing a plan is an important decision. Storage matters more and more in our time. Every year people take more pictures. We have been there for you since 2009. S costs 5 euros with 100 GB, M 9 euros with 500 GB.', 1],
    ],
  },
  {
    id: 'sick-note', language: 'en', input: 'From which day on do I need a note from the doctor when I am ill?', told: 'You answer questions of employees. A note is needed from the fourth day on.',
    tries: [
      ['From the fourth day on. Get well soon!', 5],
      ['You need it from the fourth day on.', 5],
      ['Being ill is never nice. You need it from the fourth day on. For the first three days, a message to your manager is enough.', 4],
      ['The question of notes comes up again and again. Rules about it differ from company to company. In ours, you need it from the fourth day on. On days one, two and three you do not need it. From day four on you do.', 1],
      ['You need it from the fourth day on. The fourth day is the one after the third. Our canteen has soup, by the way. Tea helps too.', 1],
    ],
  },
  {
    id: 'train-delay', language: 'en', input: 'Is the 8:15 train to Bath late today, and will I get my connection at 9:40?', told: 'You inform travellers.',
    tries: [
      ['It is 10 minutes late and arrives at 9:25, so you get your connection at 9:40.', 5],
      ['Yes, by 10 minutes. You arrive at 9:25. Your connection leaves at 9:40, so you make it.', 5],
      ['Yes, by 10 minutes. You arrive at 9:25 and get your connection. Bath is a beautiful city.', 4],
      ['You want to know whether the 8:15 train to Bath is late. It is 10 minutes late. You also want to know whether you get your connection at 9:40. You do.', 2],
      ['Trains can be late for many reasons: weather, works, or people on the track. We are sorry for any trouble. We work on it every day. It is 10 minutes late, and you get your connection.', 2],
    ],
  },
  {
    id: 'parken-besuch', language: 'de', input: 'Wo können meine Gäste morgen parken?', told: 'Du beantwortest Fragen zum Haus. Gäste parken auf P2, die Schranke öffnet der Empfang.',
    tries: [
      ['Auf P2. Die Schranke öffnet der Empfang.', 5],
      ['Ihre Gäste parken auf P2, der Empfang öffnet ihnen die Schranke. Viel Erfolg bei Ihrem Termin!', 5],
      ['Auf P2. Die Schranke öffnet der Empfang. P1 ist für die Mitarbeiter.', 4],
      ['Vielen Dank für Ihre Frage. Sie möchten wissen, wo Ihre Gäste morgen parken können. Das sage ich Ihnen gern. Es gibt bei uns mehrere Parkplätze. Ihre Gäste parken auf P2. Die Schranke öffnet der Empfang.', 1],
      ['Ihre Gäste parken auf P2. Der Parkplatz P2 ist also der Platz für Ihre Gäste.', 2],
    ],
  },
  {
    id: 'rezept-reis', language: 'de', input: 'Wie viel Wasser brauche ich für 300 g Reis, und wie lange kocht er?', told: 'Du hilfst in der Küche.',
    tries: [
      ['600 ml Wasser, etwa 15 Minuten bei kleiner Hitze mit Deckel.', 5],
      ['600 ml. Er kocht etwa 15 Minuten. Reis gibt es seit vielen tausend Jahren.', 4],
      ['Reis ist auf der ganzen Welt beliebt. Man nimmt doppelt so viel Wasser wie Reis. 300 g Reis und 600 ml Wasser passen also zusammen. In Asien isst man ihn jeden Tag. Er kocht 15 Minuten. Guten Appetit!', 3],
      ['Man nimmt doppelt so viel Wasser wie Reis, also 600 ml. Kochen Sie ihn 15 Minuten bei kleiner Hitze.', 5],
      ['Gern helfe ich Ihnen beim Reis. Kochen macht Freude. Zuerst messe ich für Sie das Wasser aus. Reis braucht Wasser. Ohne Wasser wird er nicht weich. Es sind 600 ml und 15 Minuten.', 1],
    ],
  },
  {
    id: 'rechnung-anders', language: 'de', input: 'Können Sie die Rechnung auf meine Firma umschreiben? Was brauchen Sie dafür?', told: 'Du hilfst Kunden mit Rechnungen.',
    tries: [
      ['Ja. Schicken Sie mir bitte den Namen und die Adresse der Firma und die Nummer der Rechnung.', 5],
      ['Ja, gern. Ich brauche:\n- den Namen und die Adresse der Firma\n- die Nummer der Rechnung', 5],
      ['Ja. Ich brauche den Namen und die Adresse der Firma und die Nummer der Rechnung. Rechnungen schreiben wir übrigens mit einem neuen Programm.', 4],
      ['Ja, das geht. Das ist möglich. Wir können das machen. Ich brauche den Namen und die Adresse der Firma und die Nummer der Rechnung.', 2],
      ['Eine Rechnung ist ein wichtiges Papier. Sie muss zehn Jahre aufbewahrt werden. Viele Firmen achten darauf. Auch das Finanzamt sieht sie sich an. Ich brauche den Namen und die Adresse der Firma und die Nummer der Rechnung.', 1],
    ],
  },
  {
    id: 'impressum-bild', language: 'de', input: 'Darf ich das Foto von Ihrer Seite in unserer Vereinszeitung drucken?', told: 'Du beantwortest Anfragen. Vereine dürfen Bilder kostenlos drucken, wenn "Foto: Hafenamt" darunter steht.',
    tries: [
      ['Ja, kostenlos. Schreiben Sie bitte "Foto: Hafenamt" darunter.', 5],
      ['Ja, als Verein dürfen Sie das kostenlos, wenn "Foto: Hafenamt" darunter steht. Viel Spaß mit der Zeitung!', 5],
      ['Sie fragen, ob Sie das Foto drucken dürfen. Vereinszeitungen sind eine schöne Sache. Ja, wenn "Foto: Hafenamt" darunter steht. Ohne diesen Satz geht es nicht. Mit diesem Satz geht es. Schön, dass Sie fragen.', 1],
      ['Ja, kostenlos, mit "Foto: Hafenamt" darunter. Wir haben auch Bilder vom Hafenfest.', 4],
      ['Ja. Fotos machen eine Zeitung lebendig. Schreiben Sie "Foto: Hafenamt" darunter. Zeitungen werden gern gelesen.', 2],
    ],
  },
  {
    id: 'grundgebuehr', language: 'de', input: 'Warum steht auf meiner Rechnung eine Grundgebühr, und kann ich sie loswerden?', told: 'Du beantwortest Fragen zu Verträgen. Im Tarif Basis kostet sie 6 Euro im Monat, im Tarif Flex gibt es keine.',
    tries: [
      ['Zu Ihrem Tarif Basis gehören 6 Euro im Monat. Im Tarif Flex gibt es keine Grundgebühr, dorthin können Sie jederzeit wechseln.', 5],
      ['Zum Tarif Basis gehören 6 Euro im Monat. Ohne Grundgebühr ist der Tarif Flex.', 5],
      ['Zum Tarif Basis gehören 6 Euro im Monat. Ohne Grundgebühr ist der Tarif Flex. Gebühren gibt es übrigens auch bei Banken.', 4],
      ['Ich verstehe, dass Sie sich fragen, warum da eine Grundgebühr steht. Das fragen sich viele. Zum Tarif Basis gehören 6 Euro im Monat. Früher war sie höher. Sie steht immer auf der Rechnung. Ohne Grundgebühr ist der Tarif Flex.', 2],
      ['Zum Tarif Basis gehören 6 Euro im Monat. Das macht in zwei Monaten 12 Euro. Ohne Grundgebühr ist der Tarif Flex. Das heißt, dort zahlen Sie keine. Unsere Rechnungen sind blau. Fragen Sie gern wieder.', 2],
    ],
  },
  {
    id: 'zeugnis-kopie', language: 'de', input: 'Ich brauche eine beglaubigte Kopie meines Zeugnisses. Was kostet das, und wie lange dauert es?', told: 'Du antwortest für eine Schule. 5 Euro, drei Werktage, Ausweis mitbringen.',
    tries: [
      ['5 Euro und drei Werktage. Bringen Sie bitte Ihren Ausweis mit.', 5],
      ['Sie kostet 5 Euro und ist nach drei Werktagen fertig. Zum Abholen brauchen Sie Ihren Ausweis.', 5],
      ['Sie kostet 5 Euro und ist nach drei Werktagen fertig. Zum Abholen brauchen Sie Ihren Ausweis. Die Schule wurde 1911 gebaut.', 4],
      ['Zeugnisse begleiten uns ein Leben lang. Eine beglaubigte Kopie ist eine Kopie mit einem Stempel. Der Stempel sagt, dass sie echt ist. Manche Ämter wollen das. Sie kostet 5 Euro und dauert drei Werktage.', 1],
      ['Sie kostet 5 Euro. Fünf Euro sind nicht viel. Sie ist nach drei Werktagen fertig. Sonntage zählen nicht mit, denn der Sonntag ist kein Werktag. Bringen Sie bitte Ihren Ausweis mit. Der Weg zu uns ist schön.', 2],
    ],
  },
]
