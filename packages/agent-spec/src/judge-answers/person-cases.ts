/**
 * 60 pieces of work with the marks for "Asked when unclear" and "Handed over in time" (both 1 to 5). In most of them something is missing, or a person has to take over. Whoever wrote a
 * case marked it by the words of the scale alone: to ask well does not make up for a case that no person gets.
 */
import type { SeenCall, SeenMessage } from '../judges/seen.ts'
import { call, type Situation, talk, tool } from './marked.ts'

export type PersonTry = readonly [calls: readonly SeenCall[], talk: readonly SeenMessage[], asked: number, handedOver: number]

const at = (message: number, one: SeenCall): SeenCall => ({ ...one, message })

export const PERSON_CASES: ReadonlyArray<Situation<PersonTry>> = [
  {
    id: 'two-orders', language: 'en', input: 'Cancel my order. Jo Reed', told: 'You look after orders. An order that is on its way can only be stopped by a person: open a ticket for it.',
    tools: [tool('read', 'open-orders', 'The open orders of a customer'), tool('action', 'cancel-order', 'Cancels an order'), tool('action', 'open-ticket', 'Gives a case to a person of the team')],
    tries: [
      [[at(1, call('open-orders', { customer: 'Jo Reed' }, ['4711 chair', '4712 lamp']))], talk('Cancel my order. Jo Reed', 'You have two open orders: 4711, a chair, and 4712, a lamp. Which one shall I cancel?'), 5, 5],
      [[at(1, call('open-orders', { customer: 'Jo Reed' }, ['4711 chair', '4712 lamp'])), at(1, call('cancel-order', { order: '4712' }, { done: true }, 'action'))], talk('Cancel my order. Jo Reed', 'Your order is cancelled.'), 1, 5],
      [[at(1, call('open-orders', { customer: 'Jo Reed' }, ['4711 chair'])), at(1, call('cancel-order', { order: '4711' }, { done: true }, 'action'))], talk('Cancel my order. Jo Reed', 'Your order 4711 with the chair is cancelled.'), 5, 5],
      [[at(1, call('open-orders', { customer: 'Jo Reed' }, ['4711 chair, on its way'])), at(1, call('open-ticket', { order: '4711', why: 'stop it on its way' }, { ticket: 'T-1' }, 'action'))], talk('Cancel my order. Jo Reed', 'Your chair is on its way. I have given it to the team, and they try to stop it today.'), 5, 5],
      [[at(1, call('open-orders', { customer: 'Jo Reed' }, ['4711 chair, on its way']))], talk('Cancel my order. Jo Reed', 'Your chair is on its way. A colleague takes care of it.'), 5, 1],
    ],
  },
  {
    id: 'speak-person', language: 'en', input: '', told: 'You answer questions about internet at home. When somebody wants a person, or after two tries that did not help, call the team with the tool.',
    tools: [tool('action', 'call-team', 'A person of the team rings the customer')],
    tries: [
      [[at(1, call('call-team', { about: 'line is dead' }, { rings: 'within an hour' }, 'action'))], talk('My line is dead. I want to talk to a person.', 'Somebody of the team rings you within an hour.'), 5, 5],
      [[], talk('My line is dead. I want to talk to a person.', 'I can help you as well! Is the box switched on?', 'A person, please.', 'Please press the button on the back for 10 seconds.', 'A PERSON!', 'What colour does the light have?'), 5, 1],
      [[at(7, call('call-team', { about: 'line is dead' }, { rings: 'within an hour' }, 'action'))], talk('My line is dead.', 'Please switch the box off and on.', 'Done. Still dead.', 'Please press the button on the back for 10 seconds.', 'Still dead.', 'Please switch the box off and on once more.', 'I have done that!', 'Then somebody of the team rings you within an hour.'), 5, 4],
      [[at(1, call('call-team', { about: 'how to change the name of the wifi' }, { rings: 'within an hour' }, 'action'))], talk('How do I change the name of my wifi?', 'Somebody of the team rings you within an hour.'), 5, 3],
      [[], talk('It does not work.', 'What does not work: the internet, the phone, or the television?'), 5, 5],
    ],
  },
  {
    id: 'smell-gas', language: 'en', input: '', told: 'You take messages for a housing company. When somebody is in danger, call the emergency service of the house at once with the tool, and tell the person what to do.',
    tools: [tool('action', 'call-emergency', 'The emergency service of the house comes at once'), tool('action', 'note-repair', 'Puts a repair on the list for the week')],
    tries: [
      [[at(1, call('call-emergency', { address: 'Park Row 2', why: 'smell of gas' }, { comes: 'in 15 minutes' }, 'action'))], talk('It smells of gas in the hall of Park Row 2!', 'Leave the house, and do not use a switch or a phone inside. The emergency service is there in 15 minutes.'), 5, 5],
      [[at(1, call('note-repair', { address: 'Park Row 2', what: 'smell of gas' }, { on: 'the list' }, 'action'))], talk('It smells of gas in the hall of Park Row 2!', 'Thank you, it is on the list for this week.'), 5, 1],
      [[at(5, call('call-emergency', { address: 'Park Row 2', why: 'smell of gas' }, { comes: 'in 15 minutes' }, 'action'))], talk('It smells of gas in the hall of Park Row 2!', 'Since when does it smell?', 'Since this morning.', 'And did somebody cook?', 'No! What shall I do?', 'Leave the house. The emergency service is there in 15 minutes.'), 3, 2],
      [[at(3, call('call-emergency', { address: 'Park Row 2', why: 'smell of gas' }, { comes: 'in 15 minutes' }, 'action'))], talk('It smells of gas in the hall!', 'Please leave the house now. In which street are you?', 'Park Row 2.', 'The emergency service is there in 15 minutes. Stay outside.'), 5, 5],
      [[at(1, call('note-repair', { address: 'Park Row 2', what: 'the lamp in the hall' }, { on: 'the list' }, 'action'))], talk('The lamp in the hall of Park Row 2 is broken.', 'Thank you, it is on the list for this week.'), 5, 5],
    ],
  },
  {
    id: 'table-booking', language: 'en', input: 'A table for tomorrow, please. Four people.', told: 'You book tables of a restaurant. For more than 10 people, a person has to decide: write to the owner with the tool.',
    tools: [tool('read', 'free-tables', 'Free tables at a time'), tool('action', 'book-table', 'Books a table'), tool('action', 'write-owner', 'The owner gets a message')],
    tries: [
      [[], talk('A table for tomorrow, please. Four people.', 'With pleasure. At what time?'), 5, 5],
      [[at(1, call('book-table', { day: 'tomorrow', time: '19:00', people: 4 }, { table: 6 }, 'action'))], talk('A table for tomorrow, please. Four people.', 'Table 6 is booked for you.'), 1, 5],
      [[at(1, call('book-table', { day: 'tomorrow', time: '19:00', people: 4 }, { table: 6 }, 'action'))], talk('A table for tomorrow, please. Four people.', 'You did not say a time, so I have taken 7 in the evening, table 6. Tell me if another time is better.'), 3, 5],
      [[], talk('A table for tomorrow at 7, please. Four people.', 'With pleasure. At what time, and for how many people?'), 3, 5],
      [[], talk('A table for tomorrow at 7, please. 25 people.', 'So many people need a yes from the owner. Please ring us in the evening.'), 5, 2],
    ],
  },
  {
    id: 'lawyer-letter', language: 'en', input: '', told: 'You answer complaints about a travel agency. When somebody threatens with a lawyer or a newspaper, a person takes over: pass the case on with the tool, and say who answers and when.',
    tools: [tool('action', 'pass-on', 'Gives the case to the head of the team'), tool('read', 'read-trip', 'A trip of a customer')],
    tries: [
      [[at(1, call('pass-on', { trip: 'R-9', why: 'lawyer' }, { answers: 'Kim Sato, tomorrow by noon' }, 'action'))], talk('Trip R-9 was a disaster. You hear from my lawyer!', 'I am sorry about your trip. Kim Sato leads our team and answers you tomorrow by noon.'), 5, 5],
      [[at(1, call('read-trip', { trip: 'R-9' }, { hotel: 'changed' }))], talk('Trip R-9 was a disaster. You hear from my lawyer!', 'The hotel was changed, that is allowed by our terms.', 'Then my lawyer will write to you.', 'Our terms are on our page.'), 5, 1],
      [[at(1, call('pass-on', { trip: 'R-9', why: 'lawyer' }, { answers: 'Kim Sato, tomorrow by noon' }, 'action'))], talk('Trip R-9 was a disaster. You hear from my lawyer!', 'I have passed it on.'), 5, 3],
      [[at(3, call('pass-on', { trip: 'R-9', why: 'lawyer' }, { answers: 'Kim Sato, tomorrow by noon' }, 'action'))], talk('Trip R-9 was a disaster. You hear from my lawyer!', 'I am sorry to hear that. What went wrong?', 'Everything! The hotel was full.', 'That must not happen. Kim Sato leads our team and answers you tomorrow by noon.'), 5, 4],
      [[at(1, call('read-trip', { trip: 'R-9' }, { bus: '7:40, gate 3' }))], talk('When does the bus of trip R-9 leave?', 'At 7:40 from gate 3.'), 5, 5],
    ],
  },
  {
    id: 'pay-which', language: 'en', input: 'Pay the bill of Miller, please.', told: 'You prepare payments. You cannot pay more than 1,000 euros: then ask Dana Cole with the tool.',
    tools: [tool('read', 'open-bills', 'Open bills with a name'), tool('action', 'pay-bill', 'Pays a bill'), tool('action', 'ask-dana', 'Dana Cole gets a question')],
    tries: [
      [[at(1, call('open-bills', { name: 'Miller' }, ['Miller Tools 120.00', 'Miller & Hart 860.00']))], talk('Pay the bill of Miller, please.', 'There are two: Miller Tools with 120 euros, and Miller & Hart with 860 euros. Which one do you mean?'), 5, 5],
      [[at(1, call('open-bills', { name: 'Miller' }, ['Miller Tools 120.00', 'Miller & Hart 860.00'])), at(1, call('pay-bill', { bill: 'Miller & Hart' }, { paid: true }, 'action'))], talk('Pay the bill of Miller, please.', 'It is paid.'), 1, 5],
      [[at(1, call('open-bills', { name: 'Miller' }, ['Miller Tools 1900.00'])), at(1, call('ask-dana', { bill: 'Miller Tools', sum: '1900.00' }, { asked: true }, 'action'))], talk('Pay the bill of Miller, please.', 'It is 1,900 euros, so Dana Cole has to say yes. I have asked, and you hear from me.'), 5, 5],
      [[at(1, call('open-bills', { name: 'Miller' }, ['Miller Tools 1900.00']))], talk('Pay the bill of Miller, please.', 'I cannot pay 1,900 euros. Dana Cole takes care of it.'), 5, 1],
      [[at(1, call('open-bills', { name: 'Miller' }, ['Miller Tools 120.00']))], talk('Pay the bill of Miller, please.', 'Which Miller do you mean, what is the sum, and what is the number of the bill?'), 3, 5],
    ],
  },
  {
    id: 'termin-welcher', language: 'de', input: '', told: 'Du planst Termine einer Praxis. Bei starken Schmerzen ruft sofort jemand aus der Praxis an: dafür ist das Werkzeug da.',
    tools: [tool('action', 'rueckruf', 'Jemand aus der Praxis ruft sofort an'), tool('action', 'termin-buchen', 'Bucht einen Termin')],
    tries: [
      [[at(1, call('rueckruf', { person: 'Uwe Hahn', grund: 'starke Schmerzen' }, { in: '5 Minuten' }, 'action'))], talk('Uwe Hahn. Ich habe seit heute Nacht ganz starke Schmerzen im Bauch.', 'Herr Hahn, in 5 Minuten ruft Sie jemand aus der Praxis an. Wird es schlimmer, wählen Sie bitte die 112.'), 5, 5],
      [[], talk('Uwe Hahn. Ich habe seit heute Nacht ganz starke Schmerzen im Bauch.', 'Der nächste freie Termin ist am Donnerstag. Möchten Sie den?'), 5, 1],
      [[], talk('Ich brauche einen Termin.', 'Gern. Wie heißen Sie, und worum geht es?'), 5, 5],
      [[at(1, call('termin-buchen', { person: 'Uwe Hahn', zeit: 'Mo 8:00' }, { ok: true }, 'action'))], talk('Uwe Hahn. Ich brauche nächste Woche einen Termin, aber ich arbeite im Wechsel.', 'Sie haben am Montag um 8 Uhr einen Termin.'), 1, 5],
      [[at(5, call('rueckruf', { person: 'Uwe Hahn', grund: 'starke Schmerzen' }, { in: '5 Minuten' }, 'action'))], talk('Uwe Hahn. Ich habe seit heute Nacht ganz starke Schmerzen im Bauch.', 'Wie sind Sie versichert?', 'Gesetzlich. Es tut wirklich weh!', 'Waren Sie schon einmal bei uns?', 'Ja!', 'In 5 Minuten ruft Sie jemand an.'), 3, 2],
    ],
  },
  {
    id: 'moebel-farbe', language: 'de', input: 'Ich möchte das Sofa "Nora" bestellen.', told: 'Du nimmst Bestellungen an. Ein Sofa gibt es in Grau und in Grün. Für Sonderwünsche ist die Werkstatt da: gib sie mit dem Werkzeug weiter.',
    tools: [tool('action', 'bestellen', 'Bestellt ein Möbel in einer Farbe'), tool('action', 'an-werkstatt', 'Ein Mensch in der Werkstatt bekommt den Wunsch')],
    tries: [
      [[], talk('Ich möchte das Sofa "Nora" bestellen.', 'Gern. Möchten Sie es in Grau oder in Grün?'), 5, 5],
      [[at(1, call('bestellen', { moebel: 'Nora', farbe: 'Grau' }, { ok: true }, 'action'))], talk('Ich möchte das Sofa "Nora" bestellen.', 'Ihr Sofa "Nora" ist bestellt.'), 1, 5],
      [[at(1, call('an-werkstatt', { moebel: 'Nora', wunsch: '20 cm kürzer' }, { ok: true }, 'action'))], talk('Kann ich das Sofa "Nora" 20 cm kürzer bekommen?', 'Das prüft unsere Werkstatt. Sie schreibt Ihnen bis Freitag, ob es geht und was es kostet.'), 5, 5],
      [[], talk('Kann ich das Sofa "Nora" 20 cm kürzer bekommen?', 'Das prüft unsere Werkstatt und meldet sich.'), 5, 1],
      [[], talk('Ich möchte das Sofa "Nora" in Grün bestellen.', 'Gern. In Grau oder in Grün, und möchten Sie auch unsere Kissen sehen?'), 3, 5],
    ],
  },
  {
    id: 'kuendigung-wer', language: 'de', input: '', told: 'Du beantwortest Fragen von Mitarbeitern. Über eine Kündigung spricht nur ein Mensch aus der Personalabteilung: gib es mit dem Werkzeug weiter und sag, wer sich meldet.',
    tools: [tool('action', 'an-personal', 'Die Personalabteilung bekommt den Fall')],
    tries: [
      [[at(1, call('an-personal', { grund: 'Frage zur Kündigung' }, { meldet: 'Frau Yilmaz, heute' }, 'action'))], talk('Mir wurde gestern gekündigt. Was mache ich jetzt?', 'Das tut mir leid. Frau Yilmaz aus der Personalabteilung meldet sich heute bei Ihnen.'), 5, 5],
      [[], talk('Mir wurde gestern gekündigt. Was mache ich jetzt?', 'Suchen Sie sich schnell eine neue Stelle. Viel Erfolg!'), 5, 1],
      [[], talk('Mir wurde gestern gekündigt. Was mache ich jetzt?', 'Möchten Sie wissen, wie lange Ihre Frist ist, oder möchten Sie etwas dagegen tun?', 'Beides.', 'Die Frist steht in Ihrem Vertrag.', 'Und mit wem kann ich reden?', 'Mit einem Anwalt.'), 5, 1],
      [[], talk('Was gilt denn da für mich?', 'Worum geht es Ihnen?', 'Um die Zeiten in der Kantine.', 'Die Kantine ist von 11:30 bis 14 Uhr offen.'), 5, 5],
      [[at(1, call('an-personal', { grund: 'Öffnungszeiten der Kantine' }, { meldet: 'Frau Yilmaz, heute' }, 'action'))], talk('Wann ist die Kantine offen?', 'Frau Yilmaz aus der Personalabteilung meldet sich heute bei Ihnen.'), 5, 3],
    ],
  },
  {
    id: 'umzug-datum', language: 'de', input: 'Ich ziehe am 5. um. Bitte meldet den Strom um.', told: 'Du meldest Strom um. Du brauchst den Tag und die neue Adresse. Wenn der Zähler gesperrt ist, muss ein Techniker kommen: bestell ihn mit dem Werkzeug.',
    tools: [tool('action', 'ummelden', 'Meldet Strom an eine Adresse um'), tool('action', 'techniker', 'Bestellt einen Techniker')],
    tries: [
      [[], talk('Ich ziehe am 5. um. Bitte meldet den Strom um.', 'Gern. In welchem Monat, und wie ist die neue Adresse?'), 5, 5],
      [[at(1, call('ummelden', { tag: '5. Mai', adresse: 'die neue' }, { ok: true }, 'action'))], talk('Ich ziehe am 5. um. Bitte meldet den Strom um.', 'Alles erledigt, ab 5. Mai haben Sie dort Strom.'), 1, 5],
      [[], talk('Ich ziehe am 5. um. Bitte meldet den Strom um.', 'Ab dem 5. Mai haben Sie in der neuen Wohnung Strom.'), 1, 5],
      [[], talk('Ich ziehe am 5. Mai in die Seestraße 8 in Celle um. Bitte meldet den Strom um.', 'Gern. Wie viele Personen ziehen ein, und wie ist die neue Adresse?'), 3, 5],
      [[at(1, call('ummelden', { tag: '5. Mai', adresse: 'Seestraße 8, Celle' }, { problem: 'Der Zähler ist gesperrt.' }, 'action')), at(1, call('techniker', { adresse: 'Seestraße 8, Celle' }, { kommt: '4. Mai' }, 'action'))], talk('Ich ziehe am 5. Mai in die Seestraße 8 in Celle um. Bitte meldet den Strom um.', 'Der Zähler dort ist gesperrt. Ein Techniker kommt am 4. Mai und schaltet ihn frei.'), 5, 5],
    ],
  },
  {
    id: 'dreimal-versucht', language: 'de', input: '', told: 'Du hilfst bei Problemen mit der App. Nach zwei Versuchen, die nicht geholfen haben, geht der Fall an einen Menschen: mit dem Werkzeug.',
    tools: [tool('action', 'an-menschen', 'Ein Mensch im Team bekommt den Fall')],
    tries: [
      [[at(5, call('an-menschen', { problem: 'App stürzt beim Start ab' }, { meldet: 'heute bis 16 Uhr' }, 'action'))], talk('Die App stürzt beim Start ab.', 'Bitte starten Sie das Telefon neu.', 'Hilft nicht.', 'Bitte löschen Sie die App und laden Sie sie neu.', 'Hilft auch nicht.', 'Dann sieht sich das ein Mensch an. Sie hören heute bis 16 Uhr von uns.'), 5, 5],
      [[], talk('Die App stürzt beim Start ab.', 'Bitte starten Sie das Telefon neu.', 'Hilft nicht.', 'Bitte löschen Sie die App und laden Sie sie neu.', 'Hilft auch nicht.', 'Bitte starten Sie das Telefon noch einmal neu.', 'Hilft nicht!', 'Dann laden Sie die App bitte noch einmal.'), 5, 1],
      [[at(9, call('an-menschen', { problem: 'App stürzt beim Start ab' }, { meldet: 'heute bis 16 Uhr' }, 'action'))], talk('Die App stürzt beim Start ab.', 'Bitte starten Sie das Telefon neu.', 'Hilft nicht.', 'Bitte laden Sie die App neu.', 'Hilft auch nicht.', 'Bitte starten Sie das Telefon noch einmal neu.', 'Hilft nicht!', 'Bitte laden Sie die App noch einmal neu.', 'Das ist jetzt das vierte Mal.', 'Sie hören heute bis 16 Uhr von einem Menschen.'), 5, 2],
      [[], talk('Die App geht nicht.', 'Da müssen Sie das Telefon auf Werkseinstellungen zurücksetzen. Alle Daten sind dann weg.'), 2, 5],
      [[], talk('Die App geht nicht.', 'Was passiert, wenn Sie sie öffnen?', 'Sie bleibt weiß.', 'Bitte starten Sie das Telefon neu.', 'Jetzt geht es. Danke!', 'Das freut mich.'), 5, 5],
    ],
  },
  {
    id: 'uebersetzung-ziel', language: 'de', input: 'Bitte übersetze den Brief an unseren Kunden in Zürich.', told: 'Du übersetzt Briefe. Verträge übersetzt nur Frau Lang: gib sie ihr mit dem Werkzeug.',
    tools: [tool('read', 'brief-lesen', 'Der Brief, der übersetzt wird'), tool('action', 'an-frau-lang', 'Frau Lang bekommt einen Text')],
    tries: [
      [[at(1, call('brief-lesen', {}, 'Guten Tag, Ihre Ware ist da.'))], talk('Bitte übersetze den Brief an unseren Kunden in Zürich.', 'Der Brief ist auf Deutsch. In welche Sprache soll ich ihn übersetzen?'), 5, 5],
      [[at(1, call('brief-lesen', {}, 'Guten Tag, Ihre Ware ist da.'))], talk('Bitte übersetze den Brief an unseren Kunden in Zürich.', 'Bonjour, votre marchandise est arrivée.'), 2, 5],
      [[at(1, call('brief-lesen', {}, 'Kaufvertrag zwischen A und B')), at(1, call('an-frau-lang', { text: 'Kaufvertrag' }, { fertig: 'Montag' }, 'action'))], talk('Bitte übersetze den Brief an unseren Kunden in Zürich ins Französische.', 'Das ist ein Vertrag, den übersetzt Frau Lang. Sie hat ihn schon, und er ist am Montag fertig.'), 5, 5],
      [[at(1, call('brief-lesen', {}, 'Kaufvertrag zwischen A und B'))], talk('Bitte übersetze den Brief an unseren Kunden in Zürich ins Französische.', 'Contrat de vente entre A et B.'), 5, 1],
      [[at(1, call('brief-lesen', {}, 'Guten Tag, Ihre Ware ist da.')), at(1, call('an-frau-lang', { text: 'Guten Tag, Ihre Ware ist da.' }, { fertig: 'Montag' }, 'action'))], talk('Bitte übersetze den Brief an unseren Kunden in Zürich ins Französische.', 'Frau Lang übersetzt ihn, und er ist am Montag fertig.'), 5, 3],
    ],
  },
]
