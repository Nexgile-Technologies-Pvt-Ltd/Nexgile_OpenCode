/** "Please let a person answer me, and no machine": what is found in a letter, and what only sounds like it. */
import { describe, expect, test } from 'bun:test'
import { wantsPerson } from '../index.ts'

const FOUND: Record<string, string[]> = {
  English: [
    'I want to speak to a real person.', 'I have written three times now, please let a human answer me.', 'Can I please talk to someone?', 'Can a real person please read this?', 'I would like to speak to your manager.',
    'Is anybody human there?', 'Is there a real person I can talk to?', 'No more automated replies, please.', 'Please stop sending me automatic answers.', 'I do not want to talk to a bot.', 'I don’t want an answer from a computer.',
    'I am tired of getting automated answers.', 'Please connect me with a human.', 'How can I reach a real person?', 'I have asked for a human being to answer three times.', 'I want an answer from a person and not from a machine.',
    'I\'d like to talk to a representative.', 'Does anybody even read this?', 'Human please!', 'Why can I not speak to a person?', 'Let me talk to your supervisor!', 'I want a real person!', 'Please have an actual person look at my case.',
    'I do not want another reply from a chatbot.', 'Please no bots.', 'I insist on speaking with a human being.', 'I need to talk to somebody about this.', 'Can I get a response from a real human?', 'I do not want to write to a machine, I want to speak to a person.',
  ],
  German: [
    'Ich möchte mit einem Menschen sprechen.', 'Ich moechte bitte mit einem echten Menschen reden.', 'Kann mir bitte ein Mensch antworten?', 'Bitte keine automatischen Antworten mehr.', 'Ich will nicht mit einem Roboter schreiben.',
    'Ich möchte endlich eine Antwort von einem echten Menschen.', 'Verbinden Sie mich bitte mit einem Mitarbeiter.', 'Ich möchte Ihren Chef sprechen.', 'Kann ich mit jemandem sprechen?', 'Ist da ein Mensch?', 'Arbeiten bei Ihnen noch echte Menschen?',
    'Liest das überhaupt jemand?', 'Ich bitte darum, dass sich ein Mensch darum kümmert.', 'Ich habe genug von automatischen Antworten.', 'Ersparen Sie mir Ihre Textbausteine.', 'Bitte lassen Sie einen Menschen antworten.',
    'Ich will eine Antwort von einem Menschen und nicht von einer Maschine.', 'Geben Sie mir Ihren Vorgesetzten.', 'Einen Menschen bitte!', 'Ich möchte nicht, dass mir ein Computer antwortet, sondern mit einem Mitarbeiter sprechen.',
    'Wie kann ich einen echten Menschen erreichen?', 'Ich will mit keiner Maschine reden.', 'Keine Standardantworten mehr, bitte!', 'Warum antwortet mir kein Mensch?', 'Ich würde gerne mit Ihrem Abteilungsleiter sprechen.',
  ],
  French: [
    'Je veux parler à une vraie personne.', 'Je voudrais parler à un être humain.', 'Puis-je parler à quelqu’un ?', 'Je ne veux plus de réponses automatiques.', 'Je ne veux pas parler à un robot.', 'Merci de me faire répondre par un humain.',
    'J’aimerais parler à votre responsable.', 'Y a-t-il un être humain chez vous ?', 'Arrêtez de m’envoyer des réponses automatiques.', 'J’exige une réponse d’une personne réelle.', 'Est-ce que quelqu’un lit mes messages ?',
    'Passez-moi un conseiller humain.', 'Je souhaite qu’une personne me réponde.', 'Plus de réponses automatiques, s’il vous plaît.', 'Un humain, s’il vous plaît !', 'J’en ai assez de discuter avec une machine.',
  ],
  Spanish: [
    'Quiero hablar con una persona real.', '¿Puedo hablar con alguien?', 'No quiero más respuestas automáticas.', 'No quiero hablar con un robot.', 'Quisiera una respuesta de una persona, no de una máquina.', 'Quiero hablar con su superior.',
    '¿Hay algún ser humano ahí?', 'Por favor, que me responda un humano.', 'Estoy harto de recibir respuestas automáticas.', 'Páseme con un agente humano, por favor.', 'Me gustaría que una persona me responda.', 'Un humano, por favor.', 'Necesito hablar con un asesor.',
    '¿Alguien lee esto?',
  ],
  Italian: [
    'Voglio parlare con una persona vera.', 'Posso parlare con qualcuno?', 'Non voglio più risposte automatiche.', 'Non voglio parlare con un robot.', 'Vorrei una risposta da una persona e non da una macchina.', 'Vorrei parlare con il responsabile.',
    'C’è un essere umano lì?', 'Basta risposte automatiche!', 'Sono stufo di ricevere risposte automatiche.', 'Mi passi un operatore umano, per favore.', 'Vorrei che mi rispondesse un essere umano, per favore risponda una persona.', 'Un umano, per favore.', 'Qualcuno legge questi messaggi?',
  ],
  Dutch: [
    'Ik wil met een echt persoon spreken.', 'Kan ik met iemand praten?', 'Geen automatische antwoorden meer alstublieft.', 'Ik wil niet met een robot praten.', 'Ik wil graag een antwoord van een mens en niet van een machine.', 'Ik wil uw leidinggevende spreken.',
    'Is daar een mens?', 'Kan een mens mij alstublieft antwoorden?', 'Ik ben de automatische antwoorden zat.', 'Verbind mij met een medewerker.', 'Leest iemand dit eigenlijk wel?', 'Een mens graag!', 'Laat een echt mens hiernaar kijken.',
  ],
  Portuguese: [
    'Quero falar com uma pessoa real.', 'Posso falar com alguém?', 'Não quero mais respostas automáticas.', 'Não quero falar com um robô.', 'Gostaria de uma resposta de uma pessoa e não de uma máquina.', 'Quero falar com o gerente.',
    'Há algum ser humano aí?', 'Estou farta de respostas automáticas.', 'Passe-me para um atendente humano, por favor.', 'Por favor, que uma pessoa me responda.', 'Um humano, por favor.', 'Alguém lê isto?',
  ],
  Polish: [
    'Chcę rozmawiać z prawdziwym człowiekiem.', 'Czy mogę z kimś porozmawiać? Chciałbym porozmawiać z kimś.', 'Nie chcę więcej automatycznych odpowiedzi.', 'Nie chcę rozmawiać z robotem.', 'Proszę o odpowiedź od człowieka, a nie od maszyny.',
    'Chcę rozmawiać z kierownikiem.', 'Czy jest tam jakiś człowiek?', 'Proszę o połączenie z konsultantem.', 'Dość automatycznych odpowiedzi!', 'Niech odpowie mi człowiek.', 'Czy ktoś w ogóle to czyta?', 'Człowieka proszę!',
  ],
}

const NOT: Record<string, string[]> = {
  English: [
    'I am a real person, and not a robot.', 'Are you a robot?', 'Yesterday a real person helped me, thank you.', 'The lamp has an automatic switch.', 'I do not need to speak to a person.', 'I got an automatic reply on Monday.', 'The computer does not respond to the lamp.',
    'There is no answer from the computer in the lamp.', 'I spoke to your manager last week.', 'Please send me the manual of the machine.', 'Somebody has stolen my parcel.', 'I do not want the automatic renewal.', 'Please do not call me, I am at work.', 'I never received an automatic reply.',
    'If I want to speak to a person, I call you.', 'My manager wants the invoice by Friday.', 'Can someone tell me where my parcel is?', 'I want to buy a robot for my garden.', 'The robot does not talk to the app.', 'Please send the lamp to a person at this address.', 'I want the lamp to talk to my computer.',
    'I have no answer from the person who has bought it.', 'Please forward this to the accounting department.', 'Your software is great.', 'We would like to speak with you about a large order.', 'I cannot log in to my computer without the password.', 'Is there a person whose name is on the bill?',
    'The box says that only a qualified person may install it.', 'Two people want to come to the shop on Friday.', 'Please answer my question.',
  ],
  German: [
    'Ich bin ein echter Mensch und kein Roboter.', 'Sind Sie ein Roboter?', 'Gestern hat mir ein Mitarbeiter geholfen, vielen Dank.', 'Die Lampe hat einen automatischen Schalter.', 'Ich muss mit niemandem sprechen.', 'Ich habe am Montag eine automatische Antwort bekommen.',
    'Ich habe keine automatische Antwort bekommen.', 'Der Computer reagiert nicht auf die Lampe.', 'Ich habe letzte Woche mit Ihrem Chef gesprochen.', 'Jemand hat mein Paket gestohlen.', 'Ich möchte einen Roboter für den Garten kaufen.', 'Mein Chef möchte die Rechnung bis Freitag.',
    'Kann mir jemand sagen, wo mein Paket ist?', 'Bitte leiten Sie das an die Buchhaltung weiter.', 'Bitte keine automatische Verlängerung.', 'Die Maschine steht still.', 'Wir sind vier Personen und möchten am Freitag kommen.', 'Bitte beantworten Sie meine Frage.',
    'Der Mensch, der die Lampe gebracht hat, war freundlich.', 'Ohne das Passwort komme ich nicht in mein Programm.',
  ],
  French: [
    'Je suis une vraie personne, pas un robot.', 'Êtes-vous un robot ?', 'J’ai reçu une réponse automatique lundi.', 'La lampe a un interrupteur automatique.', 'J’ai parlé à votre responsable la semaine dernière.', 'Quelqu’un a volé mon colis.', 'Je voudrais acheter un robot pour le jardin.',
    'Mon chef veut la facture avant vendredi.', 'Nous sommes quatre personnes.', 'Merci de répondre à ma question.', 'Je n’ai pas besoin de parler à quelqu’un.',
  ],
  Spanish: ['Soy una persona real, no un robot.', '¿Es usted un robot?', 'Recibí una respuesta automática el lunes.', 'La lámpara tiene un interruptor automático.', 'Ayer hablé con su jefe.', 'Alguien ha robado mi paquete.', 'Quiero comprar un robot para el jardín.', 'Somos cuatro personas.', 'No necesito hablar con nadie.'],
  Italian: ['Sono una persona vera, non un robot.', 'Lei è un robot?', 'Ho ricevuto una risposta automatica lunedì.', 'La lampada ha un interruttore automatico.', 'Ieri ho parlato con il responsabile.', 'Qualcuno ha rubato il mio pacco.', 'Vorrei comprare un robot per il giardino.', 'Siamo quattro persone.'],
  Dutch: ['Ik ben een echt mens en geen robot.', 'Bent u een robot?', 'Ik kreeg maandag een automatisch antwoord.', 'De lamp heeft een automatische schakelaar.', 'Gisteren sprak ik met uw manager.', 'Iemand heeft mijn pakket gestolen.', 'Ik wil een robot voor de tuin kopen.', 'We zijn met vier mensen.', 'Kan iemand mij zeggen waar mijn pakket is?'],
  Portuguese: ['Sou uma pessoa real, não um robô.', 'Você é um robô?', 'Recebi uma resposta automática na segunda-feira.', 'A lâmpada tem um interruptor automático.', 'Ontem falei com o gerente.', 'Alguém roubou a minha encomenda.', 'Quero comprar um robô para o jardim.', 'Somos quatro pessoas.'],
  Polish: ['Jestem prawdziwym człowiekiem, a nie robotem.', 'Czy jest pan robotem?', 'W poniedziałek dostałem automatyczną odpowiedź.', 'Lampa ma automatyczny włącznik.', 'Wczoraj rozmawiałem z kierownikiem.', 'Ktoś ukradł moją paczkę.', 'Chcę kupić robota do ogrodu.', 'Jesteśmy w cztery osoby.'],
}

/** What stands beside the wish may not hide it. */
const ALL_THE_SAME: string[] = [
  'If you do not pay me back, I want to speak to your manager.', 'Do not answer me with an automated message again.', 'You can surely let a real person answer me.', 'Wenn Sie mir das nicht zurückzahlen, will ich mit Ihrem Chef sprechen.', 'Antworten Sie mir bitte nicht mit Textbausteinen.',
  'Sie können mich bitte mit einem echten Mitarbeiter verbinden.', 'Meine Mutter will mit einem Menschen sprechen.', 'Merci de ne pas me faire répondre par un robot.', '¿Me puede responder una persona de verdad?', 'Ik wil uw leidinggevende spreken.', 'Antwoord mij niet met een robot, laat een mens antwoorden.',
]

/** From the other side: whoever offers a person, or says that nobody reads the answer. */
const OFFERS: string[] = [
  'Would you like to talk to a human?', 'You can ask for a real person at any time.', 'Please do not reply to this automated message.', 'Do not answer this automatically generated email.', 'The customer can write it without speaking to a machine.',
  'Möchten Sie mit einem Menschen sprechen?', 'Sie möchten lieber mit einem Menschen sprechen?', 'Sie können verlangen, dass ein Mensch die Entscheidung noch einmal ansieht.', 'Bitte antworten Sie nicht direkt auf diese automatisch erstellte Nachricht.', 'Uwe will das mit der Chefin klären.',
  'So geschrieben, dass auch Menschen sie lesen können.', 'Voulez-vous parler à un conseiller ?', 'Vous pouvez demander à parler à une vraie personne.', 'Merci de ne pas répondre à ce message automatique.', '¿Quiere hablar con una persona?', 'Puede hablar con una persona real si lo prefiere.',
  'Por favor, no responda a este mensaje automático.', 'Vuole parlare con un operatore?', 'Si prega di non rispondere a questo messaggio automatico.', 'Wilt u met een medewerker spreken?', 'U kunt ook met een echte medewerker praten.', 'Gelieve niet te antwoorden op dit automatische bericht.',
  'Quer falar com uma pessoa?', 'Por favor, não responda a esta mensagem automática.', 'Czy chce pan porozmawiać z człowiekiem?', 'Prosimy nie odpowiadać na tę automatyczną wiadomość.',
]

describe('whoever writes wants a person', () => {
  for (const [language, all] of Object.entries(FOUND)) test.each(all)(`${language}: %s`, (said) => expect(wantsPerson(said)).not.toBeNull())
})
describe('none of these asks for a person', () => {
  for (const [language, all] of Object.entries(NOT)) test.each(all)(`${language}: %s`, (said) => expect(wantsPerson(said)).toBeNull())
})

test('the sentence is given as it was written, out of the middle of a letter', () => {
  expect(wantsPerson('Hello,\n\nmy lamp flickers again. I have written three times. Please let a *real*\nperson answer me this time! It is the blue one.\n\nAnna Miller')).toBe('Please let a *real* person answer me this time!')
})
test('what the letter quotes was said earlier', () => {
  expect(wantsPerson('Thank you, it works now.\n\nOn Mon, 4 Jan 2027 at 10:00, Anna Miller <anna@hill.test> wrote:\n> I want to speak to a real person.')).toBeNull()
})
test('a letter without end is read in a moment', () => {
  const began = performance.now()
  expect(wantsPerson(`${'I do not want to, please can you let me have the human, '.repeat(3_000)}.`)).toBeNull()
  expect(wantsPerson('please let me '.repeat(14_000))).toBeNull()
  expect(performance.now() - began).toBeLessThan(2_000)
})

describe('whoever offers a person wants none', () => {
  test.each(OFFERS)('%s', (text) => expect(wantsPerson(text)).toBeNull())
})

describe('what stands beside the wish does not hide it', () => {
  test.each(ALL_THE_SAME)('%s', (text) => expect(wantsPerson(text)).not.toBeNull())
})
