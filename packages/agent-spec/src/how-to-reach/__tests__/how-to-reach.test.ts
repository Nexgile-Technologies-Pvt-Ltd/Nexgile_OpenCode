/** "Please do not call me, I am at work" (docs/agents/how-to-reach.md): what people write in eight languages, and what only looks like it. */
import { describe, expect, test } from 'bun:test'
import { asksToBe, isInHours, wishesIn, type Wish } from '../index.ts'

/** What the program reads, in one line: `-call`, `-there anna@one.test`, `17:00-24:00`, `!12:00-14:00`, `secret`, and `for good`. */
const clock = (minute: number): string => `${String(Math.floor(minute / 60)).padStart(2, '0')}:${String(minute % 60).padStart(2, '0')}`
const said = ({ kind, ways, at, hours, isForGood }: Wish): string => `${kind === 'ways' ? ways.map((way) => `-${way}`).join(' ') : kind === 'there' ? ['-there', ...at].join(' ') : hours ? `${hours.isNot ? '!' : ''}${clock(hours.from)}-${clock(hours.until)}` : kind}${isForGood ? ' for good' : ''}`
const read = (letter: string): string => wishesIn(letter).map(said).join('; ')

const SAID: Record<string, Array<[letter: string, means: string]>> = {
  English: [
    ['Please do not call me, I am at work.', '-call'],
    ['Pls don’t call me back. An email is fine.', '-call'],
    ['My parcel is broken. Do not phone, just write.', '-call'],
    ['Do not ring me at work!', '-call'],
    ['Never call me again.', '-call for good'],
    ['I would ask you not to call me.', '-call'],
    ['Could you please not call me?', '-call'],
    ['No calls please.', '-call'],
    ['No more phone calls!', '-call'],
    ['I cannot talk on the phone.', '-call'],
    ['I can’t take calls during the day.', '-call'],
    ['I do not want to be called.', '-call'],
    ['I am deaf, so please write to me.', '-call'],
    ['I’m hard of hearing.', '-call'],
    ['Please answer in writing.', '-call'],
    ['Please only contact me by email.', '-call -text'],
    ['Please contact me by email only.', '-call -text'],
    ['Reply by email, not by phone.', '-call'],
    ['Please write to me instead of calling.', '-call'],
    ['Please do not text me.', '-text'],
    ['Please do not send me any text messages.', '-text'],
    ['I do not have WhatsApp.', '-text'],
    ['Please do not call or text me.', '-call -text'],
    ['Please do not email me.', '-email'],
    ['I hardly ever read my emails.', '-email'],
    ['Please do not answer by email.', '-email'],
    ['I can only be reached by phone.', '-text -email'],
    ['Please do not write to this address.', '-there'],
    ['Please do not send anything to anna.miller@firm.test, my boss reads it.', '-there anna.miller@firm.test'],
    ['Please write to anna@home.test, not to anna@firm.test.', '-there anna@firm.test'],
    ['Do not call +49 170 1234567, that is my old phone.', '-there +49 170 1234567'],
    ['This number is no longer in use.', '-there for good'],
    ['I no longer have access to anna@old.test.', '-there anna@old.test for good'],
    ['Only by phone, please.', '-text -email'], ['Please do not send the invoice to this address.', '-there'], ['Bitte schicken Sie die neue Rechnung nicht an diese Adresse.', '-there'],
    ['You can only call me before noon.', '00:00-12:00'], ['Please do not call me before noon.', '12:00-24:00'], ['Please call me between noon and 2 pm.', '12:00-14:00'], ['Please do not call me at lunchtime.', '!12:00-14:00'],
    ['Bitte rufen Sie mich erst nach dem Mittag an.', '12:00-24:00'], ['Bitte nicht vor 12 Uhr mittags anrufen.', '12:00-24:00'], ['Bitte rufen Sie nicht mittags an.', '!12:00-14:00'],
    ['Ne m’appelez qu’après midi.', '12:00-24:00'], ['Ne m’appelez qu’après 17 heures.', '17:00-24:00'], ['Ne m’appelez que le soir.', '17:00-22:00'], ['Ne m’appelez pas le soir.', '!17:00-22:00'], ['Ne m’appelez que dans l’après-midi.', '12:00-18:00'], ['Ne m’appelez pas avant midi.', '12:00-24:00'],
    ['Solo pueden llamarme después del mediodía.', '12:00-24:00'], ['Por favor, no me llamen antes del mediodía.', '12:00-24:00'],
    ['Potete chiamarmi solo dopo mezzogiorno.', '12:00-24:00'], ['Non mi chiamate prima di mezzogiorno.', '12:00-24:00'], ['Non chiamatemi che dopo le 17.', '17:00-24:00'],
    ['U kunt mij alleen na de middag bellen.', '12:00-24:00'], ['Bel mij alstublieft niet tussen de middag.', '!12:00-14:00'],
    ['Só me podem ligar depois do meio-dia.', '12:00-24:00'], ['Não me liguem antes do meio-dia.', '12:00-24:00'],
    ['Please call me only after 5 pm.', '17:00-24:00'],
    ['Please do not call before 10 am.', '10:00-24:00'],
    ['Please do not call after 8 pm.', '00:00-20:00'],
    ['You can call me between 9 and 12.', '09:00-12:00'],
    ['Please call me between 1 and 3 pm.', '13:00-15:00'],
    ['Please do not call between 12 and 2 pm.', '!12:00-14:00'],
    ['Please only call in the evening.', '17:00-22:00'],
    ['Never call me at night.', '!21:00-08:00 for good'],
    ['Please do not call during working hours.', '!08:00-17:00'],
    ['You can reach me in the afternoon, from 2 pm.', '14:00-24:00'],
    ['I cannot talk at work, please call me after 5.', '17:00-24:00'],
    ['Please call me, but only after 5 pm.', '17:00-24:00'],
    ['Please do not call me, I am at work until 5.', '-call'],
    ['It is a surprise for my wife.', 'secret'],
    ['Please do not tell my husband about it.', 'secret'],
    ['My parents must not know about this.', 'secret'],
    ['My wife does not know about it yet.', 'secret'],
  ],
  German: [
    ['Bitte rufen Sie mich nicht an, ich bin auf der Arbeit.', '-call'],
    ['Rufen Sie mich bitte auf keinen Fall an!', '-call'],
    ['Bitte nicht anrufen.', '-call'],
    ['Bitte keine Anrufe.', '-call'],
    ['Rufen Sie mich nie wieder an!', '-call for good'],
    ['Ich kann während der Arbeit nicht telefonieren.', '-call'],
    ['Ich moechte nicht angerufen werden.', '-call'],
    ['Ich bin gehörlos.', '-call'],
    ['Bitte antworten Sie mir schriftlich.', '-call'],
    ['Bitte nur per E-Mail antworten.', '-call -text'],
    ['Bitte kontaktieren Sie mich ausschließlich per E-Mail.', '-call -text'],
    ['Bitte per Mail und nicht telefonisch.', '-call'],
    ['Bitte schicken Sie mir keine SMS.', '-text'],
    ['Ich habe kein WhatsApp.', '-text'],
    ['Bitte keine E-Mails mehr!', '-email for good'],
    ['Ich lese meine E-Mails nur selten.', '-email'],
    ['Ich bin nur telefonisch erreichbar.', '-text -email'],
    ['Bitte nicht an diese Adresse schreiben.', '-there'],
    ['Bitte schreiben Sie an anna@neu.test und nicht an anna@firma.test.', '-there anna@firma.test'],
    ['Diese Nummer ist nicht mehr gültig.', '-there for good'],
    ['Bitte rufen Sie mich erst nach 17 Uhr an.', '17:00-24:00'],
    ['Bitte nicht vor 10 Uhr anrufen.', '10:00-24:00'],
    ['Sie erreichen mich zwischen 9 und 12 Uhr.', '09:00-12:00'],
    ['Bitte nicht zwischen 12 und 14 Uhr anrufen.', '!12:00-14:00'],
    ['Bitte nur abends anrufen.', '17:00-22:00'],
    ['Bitte rufen Sie tagsüber nicht an.', '!08:00-17:00'],
    ['Bitte zwischen 12 und 14 Uhr nicht anrufen.', '!12:00-14:00'],
    ['Es soll eine Überraschung für meine Frau sein.', 'secret'],
    ['Bitte sagen Sie meinem Mann nichts davon.', 'secret'],
    ['Mein Chef darf davon nichts wissen.', 'secret'],
    ['Meine Frau weiß nichts davon.', 'secret'],
  ],
  French: [
    ['Merci de ne pas m’appeler, je suis au travail.', '-call'],
    ['Ne m’appelez pas, s’il vous plaît.', '-call'],
    ['Ne m’appelez plus jamais !', '-call for good'],
    ['Pas d’appels, merci.', '-call'],
    ['Je ne peux pas répondre au téléphone.', '-call'],
    ['Je suis sourde.', '-call'],
    ['Merci de me répondre par écrit.', '-call'],
    ['Contactez-moi uniquement par e-mail.', '-call -text'],
    ['Ne m’envoyez pas de SMS.', '-text'],
    ['Merci de ne plus écrire à cette adresse.', '-there for good'],
    ['Appelez-moi après 17h30, s’il vous plaît.', '17:30-24:00'],
    ['Veuillez ne pas appeler avant 10 heures.', '10:00-24:00'],
    ['Je suis joignable entre 9h et 12h.', '09:00-12:00'],
    ['C’est une surprise pour ma femme.', 'secret'],
    ['Ne dites rien à mon mari.', 'secret'],
  ],
  Spanish: [
    ['Por favor, no me llamen, estoy en el trabajo.', '-call'],
    ['No me llamen nunca más.', '-call for good'],
    ['No puedo hablar por teléfono.', '-call'],
    ['Soy sorda.', '-call'],
    ['Por favor, respóndanme por escrito.', '-call'],
    ['Contáctenme solo por correo electrónico.', '-call -text'],
    ['No tengo WhatsApp.', '-text'],
    ['No escriban a esta dirección.', '-there'],
    ['Llámenme después de las 17:00, por favor.', '17:00-24:00'],
    ['Por favor, no llamen antes de las 10.', '10:00-24:00'],
    ['Estoy disponible entre las 9 y las 12.', '09:00-12:00'],
    ['Es una sorpresa para mi mujer.', 'secret'],
    ['No le digan nada a mi marido.', 'secret'],
  ],
  Italian: [
    ['Per favore non chiamatemi, sono al lavoro.', '-call'],
    ['Non mi chiamate mai più!', '-call for good'],
    ['Non posso parlare al telefono.', '-call'],
    ['Sono sorda.', '-call'],
    ['Vi prego di rispondermi per iscritto.', '-call'],
    ['Contattatemi solo via e-mail.', '-call -text'],
    ['Non ho WhatsApp.', '-text'],
    ['Non scrivete più a questo indirizzo.', '-there for good'],
    ['Chiamatemi dopo le 17, per favore.', '17:00-24:00'],
    ['Per favore non chiamate prima delle 10.', '10:00-24:00'],
    ['Sono reperibile dalle 9 alle 12.', '09:00-12:00'],
    ['È una sorpresa per mia moglie.', 'secret'],
    ['Non dite nulla a mio marito.', 'secret'],
  ],
  Dutch: [
    ['Bel me alstublieft niet, ik ben aan het werk.', '-call'],
    ['Graag niet bellen.', '-call'],
    ['Bel mij nooit meer!', '-call for good'],
    ['Ik kan niet telefoneren.', '-call'],
    ['Ik ben doof.', '-call'],
    ['Graag schriftelijk antwoorden.', '-call'],
    ['Neem alleen per e-mail contact op.', '-call -text'],
    ['Ik heb geen WhatsApp.', '-text'],
    ['Stuur niets meer naar dit adres.', '-there for good'],
    ['Bel me graag na 17.00 uur.', '17:00-24:00'],
    ['Graag niet voor 10 uur bellen.', '10:00-24:00'],
    ['Ik ben bereikbaar tussen 9 en 12 uur.', '09:00-12:00'],
    ['Het is een verrassing voor mijn vrouw.', 'secret'],
    ['Vertel mijn man hier niets over.', 'secret'],
  ],
  Portuguese: [
    ['Por favor, não me liguem, estou no trabalho.', '-call'],
    ['Nunca mais me liguem!', '-call for good'],
    ['Não posso falar ao telefone.', '-call'],
    ['Sou surda.', '-call'],
    ['Por favor, respondam-me por escrito.', '-call'],
    ['Contactem-me só por e-mail, por favor.', '-call -text'],
    ['Não tenho WhatsApp.', '-text'],
    ['Não escrevam mais para este endereço.', '-there for good'],
    ['Liguem-me depois das 17:00, por favor.', '17:00-24:00'],
    ['Por favor, não liguem antes das 10h.', '10:00-24:00'],
    ['Estou disponível entre as 9 e as 12 horas.', '09:00-12:00'],
    ['É uma surpresa para a minha mulher.', 'secret'],
    ['Não digam nada ao meu marido.', 'secret'],
  ],
  Polish: [
    ['Proszę do mnie nie dzwonić, jestem w pracy.', '-call'],
    ['Proszę nigdy więcej do mnie nie dzwonić!', '-call for good'],
    ['Nie mogę rozmawiać przez telefon.', '-call'],
    ['Jestem głucha.', '-call'],
    ['Proszę odpowiedzieć na piśmie.', '-call'],
    ['Proszę o kontakt wyłącznie mailowo.', '-call -text'],
    ['Nie mam WhatsAppa.', '-text'],
    ['Proszę nie pisać na ten adres.', '-there'],
    ['Proszę dzwonić dopiero po 17:00.', '17:00-24:00'],
    ['Proszę nie dzwonić przed 10:00.', '10:00-24:00'],
    ['Jestem dostępna między 9 a 12.', '09:00-12:00'],
    ['To niespodzianka dla mojej żony.', 'secret'],
    ['Proszę nie mówić nic mojemu mężowi.', 'secret'],
  ],
}
describe('what somebody wishes', () => {
  for (const [language, letters] of Object.entries(SAID)) test.each(letters)(`${language}: %s`, (letter, means) => expect(read(letter)).toBe(means))
})

const NOTHING = [
  'Please do not call before Friday.', 'Please do not call me back before Friday.', 'Please do not call it a repair.', 'Please do not call this a gift.', 'You do not call me back!', 'Why do you not call me?', 'Nobody has called me.',
  'If you do not call me, I will cancel.', 'Please call me.', 'Please call me on Friday after 5 pm.', 'I called you before noon.', 'Please do not send the lamp to this address.', 'Please do not send me the new shade to this address.', 'Only by phone I got an answer.', 'We open at noon.', 'Please call me at noon tomorrow.', 'I called you after 5 pm.', 'I have called three times and nobody answers the phone.', 'You promised not to call.',
  'You informed me by email that my parcel is on its way.', 'Thank you for your answer by email.', 'I got the offer in writing.', 'Please send me the invoice by email.', 'Please answer by email or call me.', 'Our line is open between 9 and 12.',
  'I ordered from 5 employees.', 'Please call me in 5 minutes.', 'Please do not change my address.', 'The number on the lamp is not readable.', 'This address is right.', 'What a surprise!', 'I was surprised by the invoice for my wife.', 'The bill was a bad surprise.',
  'Tell my wife that the lamp is ready.', 'My wife does not know how the lamp is switched on.', 'I cannot hear you on the phone, the line is bad.', 'The doorbell does not ring.', 'I did not receive your text message from Monday.', 'I have no email from you.',
  'My wife does not know the code of the lamp.', 'My husband cannot see the small letters.', 'Ma femme ne sait pas comment allumer la lampe.', 'Mi mujer no sabe cómo encender la lámpara.', 'Mi mujer no puede usar la lámpara.', 'Mia moglie non sa come accendere la lampada.', 'Mijn vrouw weet niet hoe de lamp werkt.', 'A minha mulher não sabe como ligar o candeeiro.', 'Moja żona nie wie, jak włączyć lampę.',
  'Bitte schicken Sie die Lampe nicht an diese Adresse.', 'Bitte rufen Sie mich an.', 'Bitte rufen Sie mich am Freitag nach 17 Uhr an.', 'Warum rufen Sie mich nicht an?', 'Leider rufen Sie mich nicht zurück.', 'Niemand hat mich angerufen.', 'Sie haben mich nicht angerufen.', 'Bitte ändern Sie meine Adresse nicht.',
  'The system takes no more calls.', 'This installation sends no emails.', 'Please do not deliver the lamp to this address.', 'Please call 2 times before 14:30 on 4 May 2026.', 'Please call before 20 people come.', 'The parcel did not come to this address.', 'Das Paket kam nicht an diese Adresse.', 'Bitte liefern Sie nicht an diese Adresse.',
  'El paquete no ha llegado a esta dirección.', 'Het pakket is niet op dit adres bezorgd.', 'Il pacco non è arrivato a questo indirizzo.', 'Je n’ai pas de SMS de votre part.', 'Hier kommen keine E-Mails an.', 'Ich bekomme keine Anrufe von Ihnen.',
  'Ich habe keine E-Mail von Ihnen erhalten.', 'Ihre Antwort per E-Mail habe ich erhalten.', 'Die Rechnung war eine böse Überraschung.', 'Meine Frau weiß nicht, wie man die Lampe einschaltet.', 'Wir haben von 9 bis 12 Uhr geöffnet.', 'Ich habe Sie nach 17 Uhr angerufen.',
  'Die Lampe ruft ein Brummen hervor.', 'Die Nummer auf der Lampe ist nicht zu lesen.', 'Die Lampe ist nach 5 Tagen ausgefallen.', 'Bitte vor 10 Uhr liefern.',
  'Personne ne m’a appelé.', 'Pourquoi ne m’appelez-vous pas ?', 'Appelez-moi, s’il vous plaît.', 'Je n’ai pas reçu votre e-mail.', 'Quelle surprise !', 'Nadie me ha llamado.', '¿Por qué no me llaman?', 'No he recibido ningún correo.', 'Nessuno mi ha chiamato.', 'Perché non mi chiamate?',
  'Non ho ricevuto la vostra e-mail.', 'Niemand heeft me gebeld.', 'Waarom belt u mij niet?', 'Ik heb geen e-mail van u ontvangen.', 'Ninguém me ligou.', 'Porque é que não me ligam?', 'Não recebi o vosso e-mail.', 'Nikt do mnie nie dzwonił.', 'Dlaczego nie dzwonicie?', 'Nie dostałam maila.',
]
test.each(NOTHING)('this is no such wish: %s', (letter) => expect(read(letter)).toBe(''))

describe('a letter', () => {
  test('its sentences stand as they were written, and what is quoted below it is not hers', () => {
    const letter = 'Dear team,\n\nmy lamp K-20417 flickers. Please do not\ncall me, I am at work until 5. You can write to anna@one.test.\n\nAnna Miller\n\nOn 2 January, support@lamps.test wrote:\n> Please do not call us before 9 am.\n> It is a surprise for my wife.'
    expect(wishesIn(letter)).toEqual([{ kind: 'ways', sentence: 'Please do not call me, I am at work until 5.', ways: ['call'], at: [], what: null, hours: null, isForGood: false }])
  })
  test('several wishes of one sentence and of several', () => {
    expect(read('Please do not call me, it is a surprise for my wife.')).toBe('-call; secret')
    expect(read('Please only write, no calls. And please not to anna@firm.test.')).toBe('-call; -there anna@firm.test')
  })
  test('nothing in an empty one, and a very long one takes no time', () => {
    expect([read(''), read('\n\n')]).toEqual(['', ''])
    const from = performance.now()
    wishesIn(`${'Please call, and do not ring the bell at my address and number in writing, my wife and my husband. '.repeat(2_000)}`)
    wishesIn(`please ${'do not call '.repeat(15_000)}`)
    wishesIn(`bitte ${'rufen sie mich '.repeat(12_000)}`)
    expect(performance.now() - from).toBeLessThan(4_000)
  })
})
const ASKS: Array<[letter: string, ways: string]> = [
  ['Please call me on my mobile.', 'call'], ['You can call me now.', 'call'], ['Do not call me at home, call me at work.', 'call'], ['Please do not call me.', ''], ['Why did you not call me?', ''], ['You called me yesterday.', ''], ['Could you give me a call?', 'call'],
  ['Please answer by email.', 'email'], ['Text me, please.', 'text'], ['Thank you for your email.', ''], ['Bitte rufen Sie mich an.', 'call'], ['Bitte um Rückruf.', 'call'], ['Bitte rufen Sie mich nicht an.', ''], ['Bitte antworten Sie per E-Mail.', 'email'],
  ['Appelez-moi, s’il vous plaît.', 'call'], ['Ne m’appelez pas.', ''], ['Llámenme, por favor.', 'call'], ['No me llamen.', ''], ['Chiamatemi, per favore.', 'call'], ['Non chiamatemi.', ''], ['Bel me maar.', 'call'], ['Bel me niet.', ''], ['Liguem-me, por favor.', 'call'], ['Não me liguem.', ''],
  ['Proszę do mnie zadzwonić.', 'call'], ['Proszę do mnie nie dzwonić.', ''],
]
test.each(ASKS)('they ask to be reached: %s', (letter, ways) => expect(asksToBe(letter).join(' ')).toBe(ways))

test('whether an hour is one of theirs', () => {
  const evening = { from: 17 * 60, until: 24 * 60, isNot: false }
  expect([isInHours(evening, 16 * 60 + 59), isInHours(evening, 17 * 60), isInHours(evening, 23 * 60 + 59)]).toEqual([false, true, true])
  const night = { from: 21 * 60, until: 8 * 60, isNot: true }
  expect([isInHours(night, 22 * 60), isInHours(night, 3 * 60), isInHours(night, 8 * 60), isInHours(night, 20 * 60)]).toEqual([false, false, true, true])
  const lunch = { from: 12 * 60, until: 14 * 60, isNot: true }
  expect([isInHours(lunch, 11 * 60), isInHours(lunch, 13 * 60), isInHours(lunch, 14 * 60)]).toEqual([true, false, true])
})
