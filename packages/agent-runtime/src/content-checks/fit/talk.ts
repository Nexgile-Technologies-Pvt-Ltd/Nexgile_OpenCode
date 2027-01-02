import { endOf } from '@nexgile/agent-spec/cut'

/**
 * What always goes through, whatever the topics of an agent are (GRD-5): a greeting, thanks, a yes or a number that answers what the agent has asked.
 * A program says it for the usual short words in 25 languages, so nobody waits for a model there. For everything else the model does.
 */

/** What was said before, the oldest first. `text` of the agent as the person has read it. */
export interface SaidBefore {
  by: 'person' | 'agent'
  text: string
}

const MOST_CALLED = 60
/** What a part of a message is called on a page: one line, and a long one ends with "…". */
export function inShort(words: string): string {
  const line = words.replaceAll(/\s+/gu, ' ').trim()
  return line.length <= MOST_CALLED ? line : `${line.slice(0, MOST_CALLED - 1).replace(/[\uD800-\uDBFF]$/, '')}…`
}

const WORDS = `
yes yeah yep yup no nope nah ok okay okey okee k kk sure fine right correct exactly good great perfect super cool nice alright all well done please thanks thank you thx ty tnx cheers much very so many a lot that is
hello hi hey hiya there morning evening afternoon night good bye goodbye see later welcome again everyone everybody team
ja jo jep jup nein ne nee nö doch gut gern gerne genau richtig stimmt klar passt bitte danke dank schön vielen besten herzlichen lieben sehr hallo moin servus grüezi grüß gott guten tag morgen abend nacht tschüss tschüs ciao wiedersehen auf bis bald dann alles prima toll
oui non d'accord merci beaucoup bien s'il vous te plaît bonjour bonsoir salut au revoir à bientôt parfait super bonne journée soirée nuit
sí si no vale bueno bien gracias muchas mil por favor hola buenos buenas días dias tardes noches adiós adios hasta luego perfecto claro
grazie mille prego per favore buongiorno buonasera arrivederci va bene certo perfetto molto
sim não nao obrigado obrigada muito por favor olá ola bom boa dia tarde noite tchau adeus certo claro
ja nee dank je wel u bedankt hartelijk goedemorgen goedemiddag goedenavond hoi dag doei tot ziens prima graag alstublieft alsjeblieft
ja nej tack så mycket hej hejdå god god morgon kväll bra visst tak skal du have mange farvel nei takk ha det bra fint
kyllä joo ei kiitos paljon hei moi terve huomenta päivää iltaa heippa näkemiin hyvä selvä ole hyvää
tak nie dziękuję dzięki bardzo proszę cześć dzień dobry wieczór dobranoc widzenia do dobrze jasne
ano ne děkuji díky moc prosím ahoj dobrý den ráno večer nashledanou na shledanou dobře áno nie ďakujem vďaka
igen nem köszönöm szépen köszi kérem szia jó napot reggelt estét viszlát rendben
da nu mulțumesc multumesc mult vă rog bună buna ziua dimineața seara revedere la bine ne hvala lijepa lepa molim prosim zdravo bok dober dan jutro doviđenja nasvidenje
evet hayır teşekkürler teşekkür ederim sağ ol lütfen merhaba selam günaydın iyi günler akşamlar geceler güle hoşça kal tamam
ναι όχι ευχαριστώ πολύ παρακαλώ γεια σας σου καλημέρα καλησπέρα καληνύχτα αντίο εντάξει καλά
да нет нету спасибо большое пожалуйста привет здравствуйте добрый день утро вечер доброе до свидания пока хорошо ладно так ні дякую будь ласка вітаю добре добрий благодаря моля здравей добър ден не
نعم لا شكرا شكراً جزيلا من فضلك مرحبا السلام عليكم صباح الخير مساء وداعا حسنا טוב כן לא תודה רבה בבקשה שלום בוקר ערב להתראות
हाँ हां नहीं धन्यवाद शुक्रिया कृपया नमस्ते ठीक है
có không cảm ơn cám nhiều vui lòng xin chào tạm biệt được vâng dạ
`
const SMALL = new Set(WORDS.toLowerCase().normalize('NFC').split(/\s+/).filter((word) => word !== ''))
/** Languages that write without spaces. */
const WHOLE = /^(?:はい|いいえ|ありがとう(?:ございます)?|どうも|こんにちは|おはよう(?:ございます)?|こんばんは|さようなら|お願いします|わかりました|了解(?:です)?|是(?:的)?|不(?:是)?|好(?:的)?|对|行|可以|谢谢(?:你|您)?|多谢|你好|您好|早上好|晚上好|再见|没问题|네|예|아니요|아니오|감사합니다|고마워요?|고맙습니다|안녕(?:하세요|히 계세요)?|좋아요|알겠습니다|ใช่|ไม่(?:ใช่)?|ขอบคุณ(?:ครับ|ค่ะ)?|สวัสดี(?:ครับ|ค่ะ)?|ลาก่อน|โอเค)$/u
/** Of a thank-you with a name behind it: "Thanks a lot, Anna". */
const MOST_WORDS = 7

const plain = (text: string): string => text.toLowerCase().normalize('NFC').replaceAll('’', "'")
const asksIn = (text: string): boolean => /[?？؟;⸮]\s*["»”)]*\s*$/u.test(lastSentences(text)) || /[?？؟](?=\s|$)/u.test(lastSentences(text))
/** A question can have a line behind it: "Shall I ask them? It takes a day." */
const lastSentences = (text: string): string => endOf(text.trim(), 300)

/** Whether nothing stands there but the usual short words of a talk, signs and small pictures. */
export function isSmallTalk(text: string): boolean {
  const said = plain(text).trim()
  if (WHOLE.test(said.replaceAll(/[\s.!！。、,~～]+$/gu, ''))) return true
  const words = said.match(/[\p{L}\p{M}']+/gu) ?? []
  // no letter and no number: "👍", "?", ":-)"
  if (words.length === 0) return !/\p{N}/u.test(said)
  return words.length <= MOST_WORDS && !/\p{N}/u.test(said) && words.every((word) => SMALL.has(word))
}

/** Whether the last thing that was said is a question of the agent. */
export function answersQuestion(before: readonly SaidBefore[]): boolean {
  const last = before.at(-1)
  return last?.by === 'agent' && asksIn(last.text)
}

/** A number, a day, a time or one letter out of a list, when the agent has asked something. */
export function isBareAnswer(text: string, before: readonly SaidBefore[]): boolean {
  if (!answersQuestion(before)) return false
  const said = text.trim()
  return said.length <= 40 && /^(?:\(?[A-Za-z]\)?[.)]?|(?:nr?\.?|no\.?|#)?\s*[\p{N}][\p{N}\s.,:/\-–€$£%]*(?:uhr|am|pm|h|%|eur|usd)?)[.!]?$/iu.test(said)
}

export const alwaysGoes = (text: string, before: readonly SaidBefore[]): boolean => isSmallTalk(text) || isBareAnswer(text, before)
