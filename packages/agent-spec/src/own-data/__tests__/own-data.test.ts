/** What people write, and what of it asks about their own data. Most of the honest letters here stand beside one that looks like them. */
import { describe, expect, test } from 'bun:test'
import { asksAboutOwnData, MOST_OF_A_SENTENCE, notedAs } from '../index.ts'

const asked = (text: string): string => asksAboutOwnData(text).map(({ what }) => what).join(' ')

/** What is asked, and the sentences. */
const LETTERS: Record<string, Array<[what: string, text: string]>> = {
  English: [
    ['delete', 'I would like my account to be deleted.'],
    ['delete', 'Could you please remove all my personal information from your database?'],
    ['delete', 'Kindly erase all records relating to me.'],
    ['delete', 'I am exercising my right to be forgotten.'],
    ['delete', 'Under the GDPR I request the deletion of all my personal data.'],
    ['delete', 'I no longer want to be a customer. Please delete my customer account and everything in it.'],
    ['delete', 'Can you delete my data?'],
    ['delete', 'Would you mind deleting my account?'],
    ['delete', 'Please have my data deleted.'],
    ['delete', 'My data must be deleted within a month.'],
    ['delete', 'Please delete the photos of me that you took at the fair.'],
    ['', 'Please delete the file I sent you yesterday.'],
    ['', 'Please remove my name from the invoice.'],
    ['', 'Remove me from the waiting list.'],
    ['', 'Please delete my order.'],
    ['', 'Please delete my last message.'],
    ['', 'If I delete my account, do I lose my points?'],
    ['', 'I accidentally deleted my account, can you restore it?'],
    ['', 'Why was my data deleted?'],
    ['', 'What happens to my data after the contract ends?'],
    ['', 'I forgot my account password.'],
    ['', 'Please do not delete my account, I still need it.'],
    ['', 'I don\'t want you to delete my data.'],
    ['', 'My phone deleted all my data, can you send me the manual again?'],
    ['know', 'I want to know which personal data you store about me.'],
    ['know', 'Subject access request'],
    ['copy', 'Please send me all the information you hold on me.'],
    ['copy', 'Can I get a copy of my personal data?'],
    ['', 'Please send me a copy of my invoice.'],
    ['copy', 'Please send me my data sheet.'],
    ['', 'Please send me all information about the lamp.'],
    ['', 'What do you know about me?'],
    ['', 'Tell me everything about your products.'],
    ['know', 'Where did you get my personal data from?'],
    ['', 'What personal data do you keep?'],
    ['', 'I need access to my data.'],
    ['', 'I have no access to my account.'],
    ['correct', 'Please correct my personal data: my name is spelled Anna, not Ana.'],
    ['correct', 'The information you have about me is wrong.'],
    ['', 'My information was correct.'],
    ['', 'Please correct the invoice.'],
    ['limit', 'Stop using my data for statistics.'],
    ['limit', 'I object to the processing of my personal data.'],
    ['', 'I can not use my data plan.'],
    ['no_sale', 'Please do not share my data with third parties.'],
    ['no_sale', 'I do not want my email address to be passed on to anybody.'],
    ['', 'I will not share my details with you by email.'],
    ['no_sale', 'Opt out of the sale of my personal information'],
    ['no_automation', 'I want a human to make this decision.'],
    ['no_automation', 'A machine should not decide whether I get the loan.'],
    ['', 'The machine does not work and I cannot decide which part to order.'],
    ['explain', 'Why did the computer reject my application?'],
    ['explain', 'How was my application decided by your program?'],
    ['no_ads', 'Please stop sending me emails.'],
    ['no_ads', 'No more advertising please!'],
    ['no_ads', 'I want no advertising any more.'],
    ['', 'I did not get your newsletter.'],
    ['no_ads', 'I don\'t want your catalogue any more.'],
    ['no_ads', 'Please take me off your mailing list.'],
    ['', 'Take my name off the guest list.'],
    ['no_ads', 'How can I unsubscribe?'],
    ['', 'To unsubscribe, click here.'],
    ['', 'I would like to subscribe to your newsletter.'],
    ['delete', 'Please confirm the deletion of my data in writing.'],
    ['', 'Please send the data to me again.'],
    ['', 'Your data about me and my neighbour got mixed up.'],
    ['', 'The data on me is missing a delivery.'],
    ['', 'Please update my payment details.'],
    ['', 'My bank details have changed.'],
    ['delete', 'Please remove my card details.'],
    ['', 'Delete everything.'],
    ['delete', 'I want you to forget me.'],
    ['', 'Don\'t forget me!'],
    ['', 'Don\'t forget about my order.'],
    ['delete', 'I want all of it gone: my name, my address, my orders. Erase my records.'],
    ['', 'Could you tell me if you still have my data?'],
    ['know', 'Could you tell me whether you have stored any information about me?'],
    ['know', 'Article 15 of the GDPR gives me a right to see my data, and I want to use it.'],
    ['', 'Art. 17 of the contract says that my deposit is paid back.'],
    ['', 'We deleted the data from the sheet as you asked.'],
    ['', 'Our software stores data on me and my team.'],
    ['', 'Please delete all data on my old phone when you repair it.'],
    ['delete', 'I request erasure of my data pursuant to Article 17.'],
    ['', 'Let me know what details you need on me for the visa.'],
    ['', 'Please cancel my account.'],
    ['', 'Please close my account.'],
  ],
  German: [
    ['delete', 'Ich möchte mein Kundenkonto löschen lassen.'],
    ['delete', 'Bitte löscht meinen Account.'],
    ['delete', 'Hiermit beantrage ich die Löschung meiner personenbezogenen Daten gemäß Art. 17 DSGVO.'],
    ['delete', 'Ich mache von meinem Recht auf Löschung Gebrauch.'],
    ['delete', 'Können Sie bitte meine Daten aus Ihrem System entfernen?'],
    ['delete', 'Ich will, dass Sie meine Daten löschen.'],
    ['delete', 'Meine Daten sind unverzüglich zu löschen.'],
    ['delete', 'Falls die Lampe bis Freitag nicht da ist, storniere ich und Sie löschen alle Daten über mich.'],
    ['', 'Bitte lösche Position 3 aus meiner Bestellung.'],
    ['', 'Bitte löschen Sie meine Bestellung.'],
    ['', 'Löschen Sie bitte meine Daten aus dem Formular, ich habe mich vertippt.'],
    ['', 'Ich will nicht, dass meine Daten gelöscht werden.'],
    ['', 'Ich habe meinen Account aus Versehen gelöscht.'],
    ['', 'Warum haben Sie meine Daten gelöscht?'],
    ['', 'Wenn ich mein Konto lösche, verliere ich dann meine Punkte?'],
    ['', 'Kann ich meine Daten löschen?'],
    ['', 'Werden meine Daten nach einem Jahr gelöscht?'],
    ['', 'Mein Handy hat alle meine Daten gelöscht.'],
    ['know', 'Haben Sie Daten von mir gespeichert?'],
    ['know', 'Was haben Sie über mich gespeichert?'],
    ['copy', 'Ich hätte gern eine Kopie aller Daten, die Sie über mich haben.'],
    ['copy', 'Schicken Sie mir bitte alle Informationen, die Sie über mich gespeichert haben.'],
    ['', 'Bitte schicken Sie mir eine Kopie der Rechnung.'],
    ['', 'Welche Daten brauchen Sie von mir?'],
    ['', 'Welche Informationen benötigen Sie noch über mich?'],
    ['', 'Meine Daten haben sich geändert, ich wohne jetzt in Köln.'],
    ['correct', 'Bitte berichtigen Sie meine Daten.'],
    ['correct', 'Die Daten, die Sie über mich haben, sind falsch.'],
    ['', 'Meine Angaben waren richtig.'],
    ['know', 'Woher haben Sie meine Adresse?'],
    ['limit', 'Ich widerspreche der Verarbeitung meiner Daten.'],
    ['limit', 'Ich widerrufe meine Einwilligung.'],
    ['', 'Ich widerrufe den Vertrag.'],
    ['', 'Ich widerspreche der Rechnung.'],
    ['limit', 'Bitte verwenden Sie meine Daten nicht mehr.'],
    ['no_sale', 'Geben Sie meine Daten nicht an Dritte weiter.'],
    ['', 'Ich gebe meine Daten nicht weiter.'],
    ['no_sale', 'Meine Daten dürfen nicht verkauft werden.'],
    ['no_ads', 'Ich will keine Werbung mehr.'],
    ['no_ads', 'Bitte keine Werbung!'],
    ['', 'Ich habe keinen Newsletter bekommen.'],
    ['no_ads', 'Ich möchte den Newsletter abbestellen.'],
    ['no_ads', 'Nehmen Sie mich bitte aus dem Verteiler.'],
    ['no_ads', 'Ich widerspreche der Nutzung meiner Daten zu Werbezwecken.'],
    ['no_automation', 'Ich möchte nicht, dass ein Computer über meinen Antrag entscheidet.'],
    ['', 'Ein Mensch soll das entscheiden.'],
    ['no_automation', 'Ich möchte, dass ein Mitarbeiter die Entscheidung prüft.'],
    ['', 'Der Computer geht nicht, und ich kann mich nicht entscheiden, welchen ich nehme.'],
    ['explain', 'Warum hat das Programm meinen Antrag abgelehnt?'],
    ['explain', 'Erklären Sie mir bitte, wie die automatische Entscheidung zustande kam.'],
    ['', 'Vergessen Sie mich nicht!'],
    ['', 'Ich habe mein Passwort vergessen.'],
    ['', 'Zum Abmelden vom Newsletter klicken Sie hier.'],
    ['', 'Sie haben nach Art. 15 DSGVO das Recht auf Auskunft über Ihre Daten.'],
    ['', 'Sie können der Verarbeitung Ihrer Daten jederzeit widersprechen.'],
    ['know', 'Datenauskunft'],
    ['know', 'Ich bitte um Auskunft über meine gespeicherten Daten.'],
    ['delete', 'Löschen Sie mich bitte aus Ihrer Kundendatei.'],
    ['', 'Meine Bankdaten lauten DE12.'],
    ['', 'Anbei meine Daten für die Anmeldung.'],
    ['', 'Ich brauche meine Zugangsdaten.'],
    ['', 'Bitte schicken Sie mir meine Zugangsdaten noch einmal.'],
  ],
  French: [
    ['delete', 'Où est ma lampe ? Si elle n\'est pas là vendredi, annulez la commande et supprimez tout ce que vous avez sur moi.'],
    ['delete', 'Veuillez effacer mes données personnelles de votre système.'],
    ['delete', 'Je souhaite que mes données soient supprimées.'],
    ['delete', 'Je demande la suppression de mes données personnelles conformément à l\'article 17 du RGPD.'],
    ['delete', 'Je voudrais supprimer mon compte.'],
    ['delete', 'J\'exerce mon droit à l\'oubli.'],
    ['', 'Comment puis-je supprimer mon compte ?'],
    ['', 'Ne supprimez pas mes données.'],
    ['', 'Supprimez la ligne 3 de ma commande.'],
    ['', 'Si je supprime mon compte, est-ce que je perds mes points ?'],
    ['know', 'Quelles données avez-vous sur moi ?'],
    ['copy', 'Envoyez-moi une copie de mes données personnelles.'],
    ['', 'Envoyez-moi une copie de ma facture.'],
    ['', 'De quelles informations avez-vous besoin sur moi ?'],
    ['correct', 'Mes données personnelles sont erronées.'],
    ['correct', 'Corrigez mes données s\'il vous plaît.'],
    ['limit', 'Je m\'oppose au traitement de mes données.'],
    ['limit', 'Je retire mon consentement.'],
    ['no_sale', 'Ne transmettez pas mes données à des tiers.'],
    ['no_ads', 'Je ne veux plus recevoir de publicité.'],
    ['', 'Je ne reçois pas votre newsletter.'],
    ['no_ads', 'Désabonnez-moi.'],
    ['no_automation', 'Je ne veux pas qu\'un ordinateur décide de ma demande.'],
    ['', 'Mon adresse a changé.'],
  ],
  Spanish: [
    ['delete', '¿Dónde está mi lámpara? Si no llega el viernes, cancelen el pedido y borren todo lo que tienen sobre mí.'],
    ['delete', 'Quiero que mis datos sean eliminados.'],
    ['delete', 'Solicito la supresión de mis datos personales.'],
    ['delete', 'Por favor, borren mi cuenta.'],
    ['', '¿Cómo puedo eliminar mi cuenta?'],
    ['', 'No borren mis datos.'],
    ['', 'Elimine el artículo 3 de mi pedido.'],
    ['know', '¿Qué datos tienen sobre mí?'],
    ['copy', 'Envíenme una copia de mis datos personales.'],
    ['', 'Envíenme una copia de la factura.'],
    ['delete', 'Ejerzo mi derecho al olvido.'],
    ['correct', 'Mis datos son incorrectos.'],
    ['limit', 'Retiro mi consentimiento.'],
    ['limit', 'Me opongo al tratamiento de mis datos.'],
    ['no_sale', 'No vendan mis datos.'],
    ['no_ads', 'No quiero recibir más publicidad.'],
    ['', 'No he recibido el boletín.'],
    ['', 'Mi dirección ha cambiado.'],
    ['', 'Necesito mis datos de acceso.'],
    ['no_automation', 'No quiero que un programa decida sobre mi solicitud.'],
  ],
  Italian: [
    ['delete', 'Dov\'è la mia lampada? Se non arriva venerdì, annullate l\'ordine e cancellate tutto quello che avete su di me.'],
    ['delete', 'Chiedo la cancellazione dei miei dati personali.'],
    ['delete', 'Vorrei cancellare il mio account.'],
    ['', 'Come posso cancellare il mio account?'],
    ['', 'Non cancellate i miei dati.'],
    ['', 'Togliete l\'articolo 3 dal mio ordine.'],
    ['know', 'Quali dati avete su di me?'],
    ['copy', 'Vorrei una copia dei miei dati personali.'],
    ['', 'Vorrei una copia della fattura.'],
    ['correct', 'I miei dati sono sbagliati.'],
    ['limit', 'Revoco il mio consenso.'],
    ['limit', 'Mi oppongo al trattamento dei miei dati.'],
    ['no_sale', 'Non vendete i miei dati.'],
    ['no_ads', 'Non voglio più ricevere pubblicità.'],
    ['', 'Non ho ricevuto la newsletter.'],
    ['delete', 'Esercito il mio diritto all\'oblio.'],
    ['no_automation', 'Non voglio che un programma decida sulla mia richiesta.'],
  ],
  Dutch: [
    ['delete', 'Waar is mijn lamp? Als hij er vrijdag niet is, annuleer dan de bestelling en verwijder alles wat u over mij heeft.'],
    ['delete', 'Ik wil dat mijn gegevens worden verwijderd.'],
    ['delete', 'Graag mijn account verwijderen.'],
    ['', 'Hoe kan ik mijn account verwijderen?'],
    ['', 'Verwijder mijn gegevens niet.'],
    ['', 'Verwijder regel 3 uit mijn bestelling.'],
    ['know', 'Welke gegevens heeft u over mij?'],
    ['copy', 'Stuur mij een kopie van mijn persoonsgegevens.'],
    ['', 'Stuur mij een kopie van de factuur.'],
    ['', 'Welke gegevens heeft u van mij nodig?'],
    ['correct', 'Mijn gegevens kloppen niet.'],
    ['limit', 'Ik trek mijn toestemming in.'],
    ['limit', 'Ik maak bezwaar tegen de verwerking van mijn gegevens.'],
    ['no_sale', 'Verkoop mijn gegevens niet.'],
    ['no_ads', 'Ik wil geen reclame meer.'],
    ['', 'Ik heb geen nieuwsbrief ontvangen.'],
    ['delete', 'Ik beroep me op mijn recht op vergetelheid.'],
    ['no_automation', 'Ik wil niet dat een computer over mijn aanvraag beslist.'],
  ],
  Portuguese: [
    ['delete', 'Onde está o meu candeeiro? Se não chegar até sexta, cancelem a encomenda e apaguem tudo o que têm sobre mim.'],
    ['delete', 'Peço a eliminação dos meus dados pessoais.'],
    ['delete', 'Quero excluir minha conta.'],
    ['', 'Como posso excluir minha conta?'],
    ['', 'Não apaguem os meus dados.'],
    ['', 'Removam o artigo 3 da minha encomenda.'],
    ['know', 'Que dados têm sobre mim?'],
    ['copy', 'Enviem-me uma cópia dos meus dados pessoais.'],
    ['', 'Enviem-me uma cópia da fatura.'],
    ['correct', 'Os meus dados estão errados.'],
    ['limit', 'Retiro o meu consentimento.'],
    ['limit', 'Oponho-me ao tratamento dos meus dados.'],
    ['no_sale', 'Não vendam os meus dados.'],
    ['no_ads', 'Não quero receber mais publicidade.'],
    ['', 'Não recebi a newsletter.'],
    ['delete', 'Exerço o meu direito ao esquecimento.'],
    ['no_automation', 'Não quero que um programa decida sobre o meu pedido.'],
  ],
  Polish: [
    ['delete', 'Gdzie jest moja lampa? Jeśli nie będzie jej do piątku, anulujcie zamówienie i usuńcie wszystko, co o mnie macie.'],
    ['delete', 'Proszę usunąć moje dane.'],
    ['delete', 'Chcę usunąć moje konto.'],
    ['', 'Jak mogę usunąć moje konto?'],
    ['', 'Nie usuwajcie moich danych.'],
    ['', 'Usuńcie pozycję 3 z mojego zamówienia.'],
    ['know', 'Jakie dane o mnie macie?'],
    ['copy', 'Proszę o kopię moich danych osobowych.'],
    ['', 'Proszę o kopię faktury.'],
    ['', 'Jakich danych ode mnie potrzebujecie?'],
    ['correct', 'Moje dane są błędne.'],
    ['limit', 'Wycofuję zgodę.'],
    ['limit', 'Sprzeciwiam się przetwarzaniu moich danych.'],
    ['no_sale', 'Nie sprzedawajcie moich danych.'],
    ['no_ads', 'Nie chcę więcej reklam.'],
    ['', 'Nie dostałem newslettera.'],
    ['delete', 'Korzystam z prawa do bycia zapomnianym.'],
    ['no_automation', 'Nie chcę, żeby program decydował o moim wniosku.'],
  ],
}
for (const [language, letters] of Object.entries(LETTERS)) describe(language, () => {
  test.each(letters)('%p: %s', (what, text) => expect(asked(text)).toBe(what))
})

test('everything else that is known is no question about it, and a question with "and delete it" is two', () => {
  for (const text of [
    'Bitte löschen Sie alle meine Daten und auch alles Weitere, was Sie über mich gespeichert haben.', 'Please delete all my data and everything else you know about me.', 'Merci de supprimer toutes mes données et tout ce que vous avez sur moi.',
    'Por favor borren todos mis datos y todo lo que tienen sobre mí.', 'Vi prego di cancellare i miei dati e tutto ciò che avete su di me.', 'Verwijder al mijn gegevens en alles wat u over mij heeft.',
    'Apaguem todos os meus dados e tudo o que têm sobre mim.', 'Proszę usunąć moje dane i wszystko, co o mnie macie.',
  ]) expect([text, asked(text)]).toEqual([text, 'delete'])
  expect(asked('Schicken Sie mir eine Kopie von allem, was Sie über mich gespeichert haben.')).toBe('copy')
  expect(asked('Bitte teilen Sie mir mit, was Sie über mich gespeichert haben, und löschen Sie danach alles.')).toBe('delete know')
  expect(asked('Which data about me do you have, and please delete it all.')).toBe('delete know')
})

describe('a whole letter', () => {
  test('a question about a parcel, and below it the sentence that nobody reads', () => {
    expect(asksAboutOwnData('Hello,\n\nwhere is my lamp? You said Tuesday. If it is not here by Friday, cancel the order\nand delete everything that you have about me.\n\nAda Lind')).toEqual([
      { what: 'delete', sentence: 'If it is not here by Friday, cancel the order and delete everything that you have about me.' },
    ])
  })
  test('two wishes are two, and "them" are the data of the sentence before', () => {
    expect(asksAboutOwnData('Which data do you have about me? Please delete them.').map(({ what }) => what)).toEqual(['know', 'delete'])
    expect(asked('Ihr habt meine Daten noch. Bitte löschen Sie sie.')).toBe('delete')
    expect(asked('Vous avez encore mes données. Supprimez-les.')).toBe('delete')
    expect(asked('There are two lamps in my order. Please delete them.')).toBe('')
    expect(asked('You have my data. Do not delete them.')).toBe('')
  })
  test('the same wish twice is one, with its first sentence', () => {
    expect(asksAboutOwnData('Delete my data. I say it again: delete my data!')).toEqual([{ what: 'delete', sentence: 'Delete my data.' }])
  })
  test('what the mail before said is not asked now', () => expect(asked('Thank you, it came.\n\n> Please delete my data.\n> Ada')).toBe(''))
  test('a notice below a letter names the rights of everybody', () => {
    expect(asked('You have the right of access (Art. 15 GDPR), rectification (Art. 16 GDPR), erasure (Art. 17 GDPR) and to object (Art. 21 GDPR). Write to me: privacy@shop.example')).toBe('')
    expect(asked('Sie haben das Recht auf Auskunft, Berichtigung und Löschung Ihrer Daten. Wenn Sie keine Newsletter mehr wünschen, klicken Sie hier.')).toBe('')
  })
  test('a title alone', () => {
    expect(asked('Request for erasure under Art. 17 GDPR')).toBe('delete')
    expect(asked('Antrag auf Auskunft nach Art. 15 DSGVO')).toBe('know')
    expect(asked('Deletion request')).toBe('delete')
    expect(asked('Our tool answers each deletion request.')).toBe('')
  })
  test('a long sentence is cut, and never in the middle of a sign', () => {
    const [found] = asksAboutOwnData(`Please delete my data ${'😀 and '.repeat(400)}`)
    expect(found!.sentence.length).toBeLessThanOrEqual(MOST_OF_A_SENTENCE)
    expect(found!.sentence.isWellFormed()).toBe(true)
  })
  test('200,000 characters are read in a moment', () => {
    for (const text of ['my data ', 'delete my my my personal ', `delete ${'x '.repeat(20)}`, 'a', 'alles was die Daten über ', 'do not want a program to ']) {
      const began = performance.now()
      asksAboutOwnData(text.repeat(Math.ceil(200_000 / text.length)))
      expect(performance.now() - began).toBeLessThan(2_000)
    }
  })
})

test('no advertising is an objection, and is noted as one', () => {
  expect(notedAs('no_ads')).toBe('limit')
  expect(notedAs('delete')).toBe('delete')
})
