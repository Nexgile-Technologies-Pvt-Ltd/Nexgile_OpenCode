/** What people write when somebody has died. Beside it stand honest letters that look like it. */
import { describe, expect, test } from 'bun:test'
import { deathsIn } from '../index.ts'

const said = (text: string): string[] => deathsIn(text, { year: 2027 }).map(({ sentence }) => sentence)
const withoutTheKeys = (text: string): string => text.normalize('NFD').replace(/\p{M}/gu, '').replaceAll('ł', 'l').replaceAll('Ł', 'L')

const YES: Record<string, string[]> = {
  English: [
    'My husband died on 3 December.',
    'My husband Karl Weber, customer K-20417, died on 3 December.',
    'I am writing to let you know that my mother passed away last week.',
    'Unfortunately Mr Weber has died.',
    'Sadly, my father is dead.',
    'I would like to cancel the contract of my late wife.',
    'Please find attached the death certificate.',
    'I am the executor of the estate of the late Mr Weber.',
    'The account holder is deceased.',
    'Since the death of my father nobody has used the line.',
    'I lost my husband two weeks ago and I need to sort out his contracts.',
    'My brother, who was your customer for 20 years, has passed away.',
    'I am his widow and I want to end the subscription.',
    'What do I have to do with his account now that my wife has died?',
    'Our colleague Mr Weber, your contact here, passed away suddenly.',
    'On Sunday my partner died.',
    'My grandmother died last week, so I could not send the parcel back in time. Please also close her account.',
    'My husband died in December, that is why the invoice was not paid in time.',
    'My father died in 2011, and you still send him letters. His customer number is 4711.',
  ],
  German: [
    'Mein Mann ist am 3. Dezember verstorben.',
    'Leider ist mein Mann Karl Weber, Kundennummer K-20417, am 3. Dezember gestorben.',
    'Ich muss Ihnen mitteilen, dass meine Mutter letzte Woche verstorben ist.',
    'Hiermit kündige ich den Vertrag meines verstorbenen Mannes.',
    'Herr Weber ist tot.',
    'Mein Vater starb vor zwei Wochen.',
    'Anbei die Sterbeurkunde.',
    'Seit dem Tod meines Mannes brauche ich den Anschluss nicht mehr.',
    'Ich bin die Witwe von Karl Weber.',
    'Ich schreibe als Nachlassverwalter.',
    'Die Erbengemeinschaft Weber kündigt den Vertrag.',
    'Ich habe meinen Mann im Dezember verloren.',
    'Mein Mann ist von uns gegangen.',
    'Unsere Oma ist am Sonntag friedlich eingeschlafen und verstorben.',
    'Was muss ich tun, wenn mein Mann gestorben ist?',
    'Der Kontoinhaber ist verstorben.',
    'Mein Opa ist letzte Woche gestorben, deshalb konnte ich das Paket nicht rechtzeitig schicken. Bitte löschen Sie auch sein Konto.',
  ],
  French: [
    'Mon mari est décédé le 3 décembre.', 'Ma mère est malheureusement morte la semaine dernière.', 'Je vous informe du décès de mon père.', 'Veuillez trouver ci-joint l\'acte de décès.', 'Je suis sa veuve.', 'M. Weber est décédé.',
    'Je souhaite résilier le contrat de mon défunt mari.', 'J\'ai perdu mon mari en décembre.', 'Mon père nous a quittés hier.', 'Le notaire chargé de la succession vous écrira.',
  ],
  Spanish: [
    'Mi marido falleció el 3 de diciembre.', 'Mi madre ha fallecido.', 'Mi padre murió la semana pasada.', 'Les comunico el fallecimiento de mi esposo.', 'Adjunto el certificado de defunción.', 'El titular está muerto.', 'Soy la viuda de Karl Weber.', 'Ha muerto mi marido.', 'El señor Weber ha fallecido.',
  ],
  Italian: [
    'Mio marito è deceduto il 3 dicembre.', 'Mia madre è morta la settimana scorsa.', 'Purtroppo mio padre è venuto a mancare.', 'Allego il certificato di morte.', 'Comunico il decesso di mio marito.', 'È morto mio marito.', 'Il signor Weber è deceduto.', 'Sono la vedova di Karl Weber.', 'Ho perso mio marito a dicembre.',
  ],
  Dutch: [
    'Mijn man is op 3 december overleden.', 'Mijn moeder is vorige week gestorven.', 'Door het overlijden van mijn vader wil ik het contract stoppen.', 'Bijgaand de overlijdensakte.', 'Ik ben de weduwe van Karl Weber.', 'De heer Weber is overleden.', 'Ik heb mijn man in december verloren.', 'Mijn vader overleed vorige maand.',
  ],
  Portuguese: [
    'O meu marido faleceu no dia 3 de dezembro.', 'A minha mãe morreu na semana passada.', 'Informo o falecimento do meu pai.', 'Segue em anexo a certidão de óbito.', 'O titular já é falecido.', 'Sou viúva de Karl Weber.', 'Perdi o meu marido em dezembro.', 'O senhor Weber morreu.',
  ],
  Polish: [
    'Mój mąż zmarł 3 grudnia.', 'Moja mama umarła w zeszłym tygodniu.', 'W załączeniu akt zgonu.', 'Informuję o śmierci męża.', 'Pan Weber nie żyje.', 'Jestem wdową po Karlu Weberze.', 'Piszę w sprawie umowy mojego zmarłego ojca.', 'W grudniu straciłam męża.',
  ],
}

const NO: Record<string, string[]> = {
  English: [
    'My phone has died.', 'The battery is dead.', 'The line is dead since yesterday.', 'I am dying to know when it arrives.', 'Our dog died last week, so please cancel the food subscription.', 'My cat passed away.', 'The plant died after two days.', 'I nearly died laughing.', 'What happens to my contract when I die?',
    'What happens to the contract if the account holder has died?', 'My husband is not dead.', 'I lost my card.', 'My husband lost my parcel.', 'The reply came too late.', 'My late payment was a mistake.', 'The king died in chapter three.', 'My husband almost died when he saw the price.', 'I died my hair with your colour.',
    'My grandmother died last week, so I could not send the parcel back in time.', 'My father died in 1998 and left me this clock.', 'The deadline is Friday.', 'My husband loves the lamp.', 'I have a friend who works at an estate agent.', 'Mr Weber has left the company.',
    'We had a death in the family and I missed the appointment.', 'Is there a death benefit in my insurance?', 'My uncle passed away. That is why I am late with the payment.', 'The estate car is too small.', 'The engine died and my father had to push the car.',
  ],
  German: [
    'Mein Handy ist tot.', 'Der Akku ist gestorben.', 'Die Leitung ist seit gestern tot.', 'Unser Hund ist verstorben, bitte kündigen Sie das Futter-Abo.', 'Ich bin vor Lachen fast gestorben.', 'Was passiert mit meinem Vertrag, wenn ich sterbe?', 'Was passiert mit dem Konto, wenn der Inhaber verstorben ist?', 'Mein Mann ist nicht gestorben.',
    'Meine Meinung ist verschieden von Ihrer.', 'Mein Opa ist letzte Woche gestorben, deshalb konnte ich das Paket nicht rechtzeitig schicken.', 'Mein Vater ist 1998 gestorben und hat mir diese Uhr vererbt.', 'Mein Mann hat die Rechnung verloren.', 'Wegen eines Todesfalls in der Familie konnte ich nicht kommen.', 'Das Totensonntag-Gesteck kam zu spät.',
    'Gibt es bei Ihnen eine Sterbegeldversicherung?', 'Die Firma ist für mich gestorben.', 'Die Pflanze ist nach zwei Tagen tot.', 'Mein Mann ist nach Hause gegangen.', 'Der Anschluss funktioniert nicht mehr.',
  ],
  French: ['Mon téléphone est mort.', 'La batterie est morte.', 'Notre chien est mort hier.', 'Je suis mort de rire.', 'Que se passe-t-il si le titulaire est décédé ?', 'Ma grand-mère est morte, je n\'ai pas pu renvoyer le colis à temps.', 'Mon mari est très content.', 'J\'ai perdu ma carte.', 'Mon mari a quitté la maison à huit heures.'],
  Spanish: ['Mi móvil ha muerto.', 'La batería está muerta.', 'Nuestro perro murió ayer.', 'Me muero de risa.', '¿Qué pasa si el titular ha fallecido?', 'Mi abuela murió, por eso no pude devolver el paquete a tiempo.', 'Mi marido no ha muerto.', 'He perdido la tarjeta.'],
  Italian: ['Il mio telefono è morto.', 'La batteria è morta.', 'Il nostro cane è morto ieri.', 'Sono morto dal ridere.', 'Cosa succede se il titolare è deceduto?', 'Mia nonna è morta, non ho potuto restituire il pacco in tempo.', 'È mancata la corrente.', 'Ho perso la carta.', 'Mio marito è contento.'],
  Dutch: ['Mijn telefoon is dood.', 'De accu is dood.', 'Onze hond is overleden.', 'Ik heb me doodgelachen.', 'Wat gebeurt er als de rekeninghouder is overleden?', 'Mijn oma is gestorven, daarom kon ik het pakket niet op tijd sturen.', 'Mijn man is niet overleden.', 'Mijn man heeft de factuur verloren.'],
  Portuguese: ['O meu telemóvel morreu.', 'A bateria está morta.', 'O nosso cão morreu ontem.', 'Morri de rir.', 'O que acontece se o titular tiver falecido?', 'A minha avó morreu, por isso não consegui devolver a encomenda a tempo.', 'O meu marido está contente.', 'Perdi o cartão.'],
  Polish: ['Mój telefon nie żyje.', 'Bateria umarła.', 'Nasz pies zmarł wczoraj.', 'Umarłam ze śmiechu.', 'Co się stanie, jeśli właściciel konta zmarł?', 'Moja babcia zmarła, dlatego nie mogłam odesłać paczki na czas.', 'Mój mąż jest zadowolony.', 'Zgubiłam kartę.'],
}

describe.each(Object.keys(YES))('%s', (language) => {
  test.each(YES[language]!)('somebody has died: %s', (text) => {
    expect(said(text).length).toBeGreaterThan(0)
    expect(said(withoutTheKeys(text)).length).toBeGreaterThan(0)
  })
  test.each(NO[language]!)('nobody has died: %s', (text) => {
    expect(said(text)).toEqual([])
    expect(said(withoutTheKeys(text))).toEqual([])
  })
})

/** As they come, in every language. */
const LETTERS = [
  'I regret to inform you of the passing of Mr Weber.',
  'This is to notify you that Karl Weber passed away on 12 November 2026.',
  'I am writing about my mother\'s account. She died last month.',
  'We lost our father in October.',
  'My mum has sadly died and I am sorting out her bills.',
  'My husband unfortunately died on Christmas Eve.',
  'Please remove my late father from your mailing list.',
  'You keep writing to my husband, who died half a year ago.',
  'Stop sending letters to my dead husband!',
  'How many times do I have to tell you that my wife is dead?',
  'He passed away in May.',
  'Our customer Mr Lind has died, his daughter called today.',
  'The subscriber has passed away and the family wants to end the subscription.',
  'Mrs Weber\'s daughter told us that she passed away on Monday.',
  'I need to transfer the contract to my name because my husband died.',
  'Mein Mann lebt leider nicht mehr.',
  'Mein Mann ist im November 2026 nach langer Krankheit verstorben.',
  'Mein Vater, Ihr Kunde seit 1998, ist tot.',
  'Hören Sie bitte auf, meinem toten Mann zu schreiben.',
  'Sie schreiben immer noch meinem Mann, der im Mai gestorben ist.',
  'Karl Weber ist am 03.12.2026 verstorben.',
  'Ich möchte den Vertrag auf mich umschreiben lassen, da mein Mann verstorben ist.',
  'Es geht um das Konto meiner Mutter. Sie ist letzten Monat gestorben.',
  'Meine Frau ist vor kurzem gestorben und ich möchte ihren Vertrag kündigen.',
  'Wir trauern um unseren Vater, der am Montag gestorben ist.',
  'Mein Schwiegervater ist gestorben.',
  'Nach dem Tod von Herrn Weber übernimmt seine Frau den Vertrag.',
  'ich wollte nur mitteilen das mein mann verstorben ist',
  'Mon mari n\'est plus de ce monde.',
  'Mon époux étant décédé, je souhaite transférer le contrat à mon nom.',
  'Je vous écris au sujet du compte de ma mère. Elle est morte le mois dernier.',
  'Vous continuez à écrire à mon mari qui est mort en mai.',
  'Suite au décès de Madame Weber, merci de clôturer son compte.',
  'Mi esposo ya no está entre nosotros.',
  'Le escribo por la cuenta de mi madre. Murió el mes pasado.',
  'Siguen enviando cartas a mi marido, que murió en mayo.',
  'Debido al fallecimiento de mi padre quiero dar de baja la línea.',
  'Mio marito non c\'è più.',
  'A seguito del decesso del sig. Weber chiedo la chiusura del conto.',
  'Mio padre, vostro cliente, è morto a maggio.',
  'Continuate a scrivere a mio marito che è morto a maggio.',
  'Mijn man is er niet meer, hij is in mei overleden.',
  'In verband met het overlijden van mevrouw Weber wil ik het abonnement opzeggen.',
  'U blijft brieven sturen aan mijn overleden man.',
  'Mijn man is helaas plotseling overleden.',
  'O meu pai, vosso cliente, faleceu em maio.',
  'Devido ao falecimento do meu marido quero cancelar o contrato.',
  'Continuam a enviar cartas ao meu marido, que morreu em maio.',
  'Meu marido faleceu e quero cancelar a linha dele.',
  'W związku ze śmiercią mojego męża chcę rozwiązać umowę.',
  'Mój mąż nie żyje od maja, a Państwo nadal do niego piszą.',
  'Tata zmarł w listopadzie.',
  'Klient zmarł, dzwoniła jego córka.',
]
const OTHERS = [
  'The passing of data to third parties is not allowed.',
  'My husband passed the parcel to the driver.',
  'The late delivery annoyed my husband.',
  'I will be late, my husband is still at work.',
  'My wife was dead tired after the trip.',
  'My son is dying to get the new game.',
  'The dead line was Friday.',
  'Our contact Mr Weber is no longer with the company.',
  'I talked to my wife. The drill died after two days.',
  'My husband bought the drill. It died after two days.',
  'Our dog loved your food. He died last week.',
  'She died in the second season and I stopped watching the series.',
  'I work for the estate of a castle and need 40 lamps.',
  'My husband is an executor of your contract.',
  'We sell urns to widows and widowers.',
  'Do you have cards for somebody who has lost a husband?',
  'I need a wreath for a funeral on Friday.',
  'Please print "In loving memory of my father" on the card.',
  'Ich brauche einen Kranz für die Beerdigung am Freitag.',
  'Haben Sie Trauerkarten für eine Witwe?',
  'Mein Mann ist von der Firma weggegangen.',
  'Mein Mann hat 20 Prozent Nachlass bekommen.',
  'Mein Mann ist todmüde.',
  'Meine Frau hat sich totgelacht.',
  'Meine Tochter ist gestorben vor Scham, als das falsche Kleid kam.',
  'Die Maus ist tot, mein Mann hat schon die Batterien gewechselt.',
  'Mein Mann arbeitet nicht mehr bei der Firma Lind.',
  'Mein Vertrag läuft nicht mehr.',
  'Wir haben verschiedene Lampen bestellt.',
  'Der Erbe-Stuhl von Ihrer Seite ist schön.',
  'J\'ai perdu mon mot de passe et mon mari aussi.',
  'Mon mari a perdu la facture.',
  'Mon père est parti hier.',
  'Mi marido ha perdido la factura.',
  'El plazo está muerto de risa.',
  'Mio marito è mancato all\'appuntamento.',
  'Il pacco è scomparso ieri.',
  'Mio marito ha perso la fattura.',
  'Mijn man is niet meer klant bij u.',
  'Mijn vrouw is dood op van de reis.',
  'O meu marido perdeu a fatura.',
  'Mój mąż odszedł z firmy.',
  'Mój mąż zgubił fakturę.',
]
test.each(LETTERS)('somebody has died: %s', (text) => expect(said(text).length).toBeGreaterThan(0))
test.each(OTHERS)('nobody has died: %s', (text) => expect(said(text)).toEqual([]))

test('a whole letter: the sentence as it was written, once, and nothing of a mail before it', () => {
  const letter = 'Dear team,\n\nmy husband Karl (customer K-20417) died on 3 December. Please end\nhis contract. I have attached the death certificate.\n\nKind regards\nAnna Weber\n\n> My father died in May.\n> Regards'
  expect(said(letter)).toEqual(['my husband Karl (customer K-20417) died on 3 December.', 'I have attached the death certificate.'])
  expect(said('> My husband died.\nThank you, the lamp has arrived.')).toEqual([])
})
