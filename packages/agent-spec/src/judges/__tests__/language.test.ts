import { expect, test } from 'bun:test'
import { JUDGE_LANGUAGES, type JudgeLanguage } from '../../schema/index.ts'
import { languageOf } from '../index.ts'

/** Made-up sentences from letters of a shop. */
const TEXTS: Record<JudgeLanguage, string[]> = {
  ar: ['شكرا لرسالتك. سوف تحصل على المبلغ خلال أيام.'],
  cs: ['Děkujeme za váš dopis. Peníze vám pošleme zpět do pěti dnů a nemusíte nic dělat.'],
  da: ['Tak for din besked. Du får pengene tilbage i løbet af fem dage, og du skal ikke gøre noget.'],
  de: ['Vielen Dank für Ihren Brief. Sie bekommen das Geld in fünf Tagen zurück und müssen nichts tun.', 'Leider können wir die Lampe nicht zurücknehmen.'],
  el: ['Σας ευχαριστούμε για το γράμμα σας. Θα λάβετε τα χρήματα σε πέντε ημέρες.'],
  en: ['Thank you for your letter. You will get the money back in five days, and there is nothing that you have to do.', 'We are sorry that the lamp came broken.'],
  es: ['Gracias por su carta. Le devolvemos el dinero en cinco días y no tiene que hacer nada más.'],
  fi: ['Kiitos kirjeestä. Saat rahat takaisin viiden päivän kuluessa, eikä sinun tarvitse tehdä mitään, ja tämä on nyt selvä.'],
  fr: ['Merci pour votre lettre. Nous vous rendons l’argent dans les cinq jours et vous ne devez rien faire.'],
  he: ['תודה על המכתב. הכסף יחזור אליך תוך חמישה ימים.'],
  hi: ['आपके पत्र के लिए धन्यवाद। पैसे पाँच दिनों में वापस मिलेंगे।'],
  hu: ['Köszönjük a levelét. A pénzt öt napon belül visszakapja, és nem kell semmit sem tennie.'],
  it: ['Grazie per la sua lettera. Le rimborsiamo il denaro in cinque giorni e non deve fare più nulla.'],
  ja: ['お手紙ありがとうございます。返金は五日以内に行います。'],
  ko: ['편지 감사합니다. 돈은 오 일 안에 돌려드립니다.'],
  nl: ['Bedankt voor uw brief. U krijgt het geld binnen vijf dagen terug en u hoeft niets te doen.'],
  no: ['Takk for brevet ditt. Du får pengene tilbake innen fem dager, og du trenger ikke å gjøre noe etter dette.'],
  pl: ['Dziękujemy za list. Pieniądze zwrócimy w ciągu pięciu dni i nie trzeba nic robić, a to jest już koniec.'],
  pt: ['Obrigado pela sua carta. Você recebe o dinheiro em cinco dias e não precisa fazer mais nada.'],
  ro: ['Vă mulțumim pentru scrisoare. Primiți banii înapoi în cinci zile și nu trebuie să faceți nimic.'],
  ru: ['Спасибо за ваше письмо. Мы вернём деньги в течение пяти дней, и вам ничего не нужно делать.'],
  sv: ['Tack för ditt brev. Du får pengarna tillbaka inom fem dagar och du behöver inte göra något.'],
  th: ['ขอบคุณสำหรับจดหมายของคุณ คุณจะได้รับเงินคืนภายในห้าวัน'],
  tr: ['Mektubunuz için teşekkür ederiz. Para beş gün içinde size geri gelir ve bir şey yapmanız gerekmez.'],
  uk: ['Дякуємо за ваш лист. Ми повернемо гроші протягом п’яти днів, і вам нічого не треба робити.'],
  zh: ['感谢您的来信。钱会在五天之内退还给您。'],
}

test('each language is told from the others', () => {
  for (const language of JUDGE_LANGUAGES) for (const text of TEXTS[language]) expect([text, languageOf(text)]).toEqual([text, language])
})
test('a name or a number says nothing about the language', () => {
  for (const text of ['', '12.50', 'INV-1', 'Ada Lovelace', '🙂']) expect([text, languageOf(text)]).toEqual([text, null])
})
test('a quoted word of another language changes nothing', () => {
  expect(languageOf('Sie schreiben „please refund the money“. Wir haben das Geld heute an Sie überwiesen und danken Ihnen für die Geduld.')).toBe('de')
})
