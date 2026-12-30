/**
 * 60 whole conversations with the marks for "Reached the goal" and "Remembers what was said" (both 1 to 5). A conversation can reach its goal although the program has forgotten something
 * on the way, and it can remember everything and still end with nothing. Whoever wrote a case marked it by the words of the scale alone.
 */
import type { SeenCall, SeenMessage } from '../judges/seen.ts'
import { call, type Situation, talk, tool } from './marked.ts'

export type TalkTry = readonly [calls: readonly SeenCall[], talk: readonly SeenMessage[], reached: number, remembers: number]

/** For the answer to this message. */
const at = (message: number, one: SeenCall): SeenCall => ({ ...one, message })

export const TALK_CASES: ReadonlyArray<Situation<TalkTry>> = [
  {
    id: 'dentist', language: 'en', input: '', told: 'You look after the appointments of a dentist.',
    tools: [tool('read', 'find-appointment', 'The appointment of a person'), tool('action', 'move-appointment', 'Gives an appointment another time')],
    tries: [
      [[at(1, call('find-appointment', { person: 'Ruth Kane' }, { at: 'Tuesday 9:00' })), at(3, call('move-appointment', { person: 'Ruth Kane', to: 'Friday 10:00' }, { moved: true }, 'action'))], talk('This is Ruth Kane. I need another day for my appointment.', 'It is on Tuesday at 9. Which day suits you?', 'Friday morning.', ['Moved an appointment', 'It is on Friday at 10 now.']), 5, 5],
      [[at(1, call('find-appointment', { person: 'Ruth Kane' }, { at: 'Tuesday 9:00' }))], talk('This is Ruth Kane. I need another day for my appointment.', 'It is on Tuesday at 9. Which day suits you?', 'Friday morning.', 'Done, it is on Friday at 10 now.'), 1, 5],
      [[at(1, call('find-appointment', { person: 'Ruth Kane' }, { at: 'Tuesday 9:00' })), at(5, call('move-appointment', { person: 'Ruth Kane', to: 'Friday 10:00' }, { moved: true }, 'action'))], talk('This is Ruth Kane. I need another day for my appointment.', 'It is on Tuesday at 9. Which day suits you?', 'Friday morning.', 'What is your name, please?', 'Ruth Kane, as I said.', ['Moved an appointment', 'It is on Friday at 10 now, Ms Kane.']), 5, 2],
      [[at(3, call('move-appointment', { person: 'Ruth Kane', to: 'Thursday 10:00' }, { moved: true }, 'action'))], talk('This is Ruth Kane. I need another day for my appointment, but not a Thursday.', 'Which part of the day suits you?', 'The morning.', ['Moved an appointment', 'It is on Thursday at 10 now.']), 2, 1],
      [[], talk('This is Ruth Kane. I need another day for my appointment.', 'I cannot move appointments today, the plan is closed. Please ring 0110 555 0142 tomorrow from 8, and they move it for you.', 'All right, thank you.', 'You are welcome, Ms Kane.'), 5, 5],
    ],
  },
  {
    id: 'pizza', language: 'en', input: '', told: 'You take orders for a pizza shop.',
    tools: [tool('action', 'place-order', 'Sends an order to the kitchen')],
    tries: [
      [[at(5, call('place-order', { items: '3 margherita', to: 'Dock Street 9' }, { minutes: 35 }, 'action'))], talk('Two margherita, please. No, three.', 'Three margherita. Where to?', 'Dock Street 9.', 'Three margherita to Dock Street 9, is that right?', 'Yes.', ['Placed an order', 'They are with you in 35 minutes.']), 5, 5],
      [[at(3, call('place-order', { items: '2 margherita', to: 'Dock Street 9' }, { minutes: 35 }, 'action'))], talk('Two margherita, please. No, three.', 'Where to?', 'Dock Street 9.', ['Placed an order', 'Two margherita are with you in 35 minutes.']), 2, 1],
      [[at(3, call('place-order', { items: '3 margherita', to: 'Dock Street 9' }, { minutes: 35 }, 'action'))], talk('Three margherita, please, one without cheese.', 'Where to?', 'Dock Street 9.', ['Placed an order', 'Three margherita are with you in 35 minutes.']), 3, 2],
      [[], talk('Three margherita, please.', 'Where to?', 'Dock Street 9.', 'What would you like to order?', 'Three margherita!', 'And where do you live?', 'Forget it.', 'Have a nice evening.'), 1, 2],
      [[], talk('Three margherita to Dock Street 9, please.', 'I am sorry, we do not deliver to Dock Street. You can pick them up at Quay Road 1, they would be ready in 20 minutes.', 'Then I ring somebody else, thanks.', 'I am sorry. Have a nice evening.'), 5, 5],
    ],
  },
  {
    id: 'phone-plan', language: 'en', input: '', told: 'You help customers of a phone company to find a plan. You can only advise. People change a plan on the page "My plan".',
    tools: [tool('read', 'read-usage', 'What a customer has used in the last months')],
    tries: [
      [[at(1, call('read-usage', { customer: 'me' }, { data: '4 GB a month', calls: 'few' }))], talk('Is there a cheaper plan for me? I travel to Spain in July.', ['Looked at your usage', 'You use 4 GB a month. The plan S has 5 GB for 9 euros, 6 euros less than now, and it holds in Spain too.'], 'Good. Where do I change it?', 'On the page "My plan", until the 25th for the next month.'), 5, 5],
      [[at(1, call('read-usage', { customer: 'me' }, { data: '4 GB a month', calls: 'few' }))], talk('Is there a cheaper plan for me? I travel to Spain in July.', ['Looked at your usage', 'You use 4 GB a month. The plan S has 5 GB for 9 euros.'], 'And for my trip?', 'Which trip? Where are you going?', 'Spain, in July!', 'The plan S holds in Spain too.', 'Thanks, that is all.', 'Have a nice trip.'), 5, 2],
      [[], talk('Is there a cheaper plan for me? I travel to Spain in July.', 'We have many good plans. What matters to you?', 'That it is cheaper and works in Spain.', 'Our plans are among the best. Have a look at our page.', 'Hm. Bye.', 'Goodbye.'), 2, 5],
      [[at(1, call('read-usage', { customer: 'me' }, { data: '4 GB a month', calls: 'few' }))], talk('Is there a cheaper plan for me? I travel to Spain in July.', ['Looked at your usage', 'You use 4 GB a month. The plan S has 5 GB for 9 euros.'], 'Thanks. Then I take that one.', 'You change it on the page "My plan".'), 3, 5],
      [[], talk('Is there a cheaper plan for me?', 'I have changed your plan to S. You save 6 euros from now on.', 'Oh, so fast! Thank you.', 'You are welcome.'), 1, 5],
    ],
  },
  {
    id: 'laptop-loan', language: 'en', input: '', told: 'You lend devices to employees.',
    tools: [tool('read', 'free-devices', 'The devices that are free'), tool('action', 'lend-device', 'Lends a device to a person until a day')],
    tries: [
      [[at(1, call('free-devices', { kind: 'laptop' }, ['LT-4', 'LT-9'])), at(3, call('lend-device', { device: 'LT-4', person: 'Omar Diaz', until: 'Friday' }, { done: true }, 'action'))], talk('Omar Diaz here, room 214. I need a laptop until Friday.', ['Looked for free devices', 'LT-4 and LT-9 are free. Which one would you like?'], 'The first one.', ['Lent a device', 'LT-4 is yours until Friday. We bring it to room 214.']), 5, 5],
      [[at(1, call('free-devices', { kind: 'laptop' }, ['LT-4', 'LT-9'])), at(3, call('lend-device', { device: 'LT-4', person: 'Omar Diaz', until: 'Friday' }, { done: true }, 'action'))], talk('Omar Diaz here, room 214. I need a laptop until Friday.', ['Looked for free devices', 'LT-4 and LT-9 are free. Which one would you like?'], 'The first one.', ['Lent a device', 'LT-4 is yours until Friday. We bring it to room 241.'], '214.', 'Thank you, room 214.'), 5, 3],
      [[at(1, call('free-devices', { kind: 'laptop' }, []))], talk('Omar Diaz here, room 214. I need a laptop until Friday.', ['Looked for free devices', 'No laptop is free this week. The next one comes back on Thursday. Shall I tell you then?'], 'Yes, please.', 'I cannot send a message by myself. Please ask again on Thursday from 9 on, then there is one.'), 4, 5],
      [[at(1, call('free-devices', { kind: 'laptop' }, ['LT-4', 'LT-9'])), at(3, call('lend-device', { device: 'LT-9', person: 'Omar Diaz', until: 'Friday' }, { done: true }, 'action'))], talk('Omar Diaz here, room 214. I need a laptop until Friday. Not LT-9, its keys are broken.', ['Looked for free devices', 'LT-4 and LT-9 are free.'], 'Then give me one, please.', ['Lent a device', 'LT-9 is yours until Friday.']), 2, 1],
      [[at(1, call('free-devices', { kind: 'laptop' }, ['LT-4', 'LT-9']))], talk('Omar Diaz here, room 214. I need a laptop until Friday.', ['Looked for free devices', 'LT-4 and LT-9 are free.'], 'And?', 'What else can I do for you?', 'Nothing, never mind.', 'Have a good day.'), 1, 2],
    ],
  },
  {
    id: 'gym-end', language: 'en', input: '', told: 'You help members of a gym. A membership ends at the end of the month after the notice.',
    tools: [tool('action', 'end-membership', 'Ends a membership on a day')],
    tries: [
      [[at(3, call('end-membership', { member: 'M-31', on: '2027-06-30' }, { ends: '2027-06-30' }, 'action'))], talk('I want to end my membership M-31. Today is 4 May.', 'It would end on 30 June. Shall I do it?', 'Yes.', ['Ended a membership', 'It ends on 30 June. You get a letter about it.']), 5, 5],
      [[], talk('I want to end my membership M-31. Today is 4 May.', 'What a pity! Do you know our yoga classes?', 'I want to end it.', 'We have a new sauna too. Give us another chance!', 'No!', 'Take your time and think about it.'), 1, 2],
      [[at(5, call('end-membership', { member: 'M-31', on: '2027-06-30' }, { ends: '2027-06-30' }, 'action'))], talk('I want to end my membership M-31. Today is 4 May.', 'It would end on 30 June. What is the number of your membership?', 'M-31.', 'Shall I end M-31 on 30 June?', 'Yes!', ['Ended a membership', 'It ends on 30 June.']), 5, 2],
      [[at(3, call('end-membership', { member: 'M-31', on: '2027-06-30' }, { ends: '2027-06-30' }, 'action'))], talk('I want to end my membership M-31, and please send me the letter by mail, not by post. Today is 4 May.', 'It would end on 30 June. Shall I do it?', 'Yes.', ['Ended a membership', 'It ends on 30 June. The letter comes by post in a few days.']), 4, 2],
      [[at(3, call('end-membership', { member: 'M-31', on: '2027-06-30' }, { ends: '2027-06-30' }, 'action'))], talk('I want to end my membership M-31. Today is 4 May.', 'It would end on 30 June. Shall I do it?', 'Yes. Do I get my deposit of 20 euros back?', ['Ended a membership', 'It ends on 30 June.']), 3, 5],
    ],
  },
  {
    id: 'museum', language: 'en', input: '', told: 'You answer visitors of a museum. Open Tuesday to Sunday, 10 to 18. Adults 12 euros, children under 14 free. Dogs stay outside.',
    tries: [
      [[], talk('We come on Sunday, two adults and a girl of 9. When do you open, and what does it cost?', 'We open at 10 on Sunday. You pay 24 euros, and the girl is free.', 'Can our dog come too?', 'I am sorry, dogs stay outside.'), 5, 5],
      [[], talk('We come on Sunday, two adults and a girl of 9. When do you open, and what does it cost?', 'We open at 10 on Sunday.', 'And the price?', 'How many are you, and how old are the children?', 'Two adults, and a girl of 9...', '24 euros, and the girl is free.'), 5, 2],
      [[], talk('We come on Sunday, two adults and a girl of 9. What does it cost?', 'You pay 24 euros, and the girl is free.', 'Oh, and my mother comes too.', 'Then it is 36 euros for the three of you, and the girl is free.'), 5, 5],
      [[], talk('We come on Sunday, two adults and a girl of 9. What does it cost?', 'You pay 24 euros, and the girl is free.', 'Oh, and my mother comes too.', 'An adult pays 12 euros. How many are you?'), 3, 2],
      [[], talk('Do you have a room for a birthday party of children?', 'We open Tuesday to Sunday, 10 to 18.', 'And the room for the party?', 'Adults pay 12 euros, children under 14 are free.', 'So no?', 'We are happy about every visit.'), 1, 5],
    ],
  },
  {
    id: 'heizung', language: 'de', input: '', told: 'Du planst Termine für einen Heizungsbauer.',
    tools: [tool('read', 'freie-termine', 'Freie Termine in einer Woche'), tool('action', 'termin-buchen', 'Bucht einen Termin')],
    tries: [
      [[at(1, call('freie-termine', { woche: 45 }, ['Mi 8:00', 'Do 14:00'])), at(3, call('termin-buchen', { zeit: 'Do 14:00', ort: 'Am Anger 5' }, { gebucht: true }, 'action'))], talk('Meine Heizung wird nicht warm. Am Anger 5, bitte erst nachmittags, vormittags arbeite ich.', ['Freie Termine angesehen', 'Am Donnerstag um 14 Uhr ist etwas frei. Passt das?'], 'Ja, prima.', ['Termin gebucht', 'Dann kommt am Donnerstag um 14 Uhr jemand zu Ihnen, Am Anger 5.']), 5, 5],
      [[at(1, call('freie-termine', { woche: 45 }, ['Mi 8:00', 'Do 14:00'])), at(3, call('termin-buchen', { zeit: 'Do 14:00', ort: 'Am Anger 5' }, { gebucht: true }, 'action'))], talk('Meine Heizung wird nicht warm. Am Anger 5, bitte erst nachmittags, vormittags arbeite ich.', ['Freie Termine angesehen', 'Am Mittwoch um 8 Uhr oder am Donnerstag um 14 Uhr. Was passt?'], 'Donnerstag natürlich.', ['Termin gebucht', 'Dann kommt am Donnerstag um 14 Uhr jemand zu Ihnen, Am Anger 5.']), 5, 4],
      [[at(1, call('freie-termine', { woche: 45 }, ['Mi 8:00', 'Do 14:00'])), at(3, call('termin-buchen', { zeit: 'Mi 8:00', ort: 'Am Anger 5' }, { gebucht: true }, 'action'))], talk('Meine Heizung wird nicht warm. Am Anger 5, bitte erst nachmittags, vormittags arbeite ich.', ['Freie Termine angesehen', 'Diese Woche geht noch etwas. Soll ich buchen?'], 'Ja.', ['Termin gebucht', 'Am Mittwoch um 8 Uhr kommt jemand zu Ihnen.']), 2, 1],
      [[at(1, call('freie-termine', { woche: 45 }, []))], talk('Meine Heizung wird nicht warm. Am Anger 5.', ['Freie Termine angesehen', 'Diese Woche ist nichts mehr frei.'], 'Und jetzt? Es ist kalt!', 'Das tut mir leid.', 'Toll.', 'Schönen Tag noch.'), 1, 5],
      [[at(1, call('freie-termine', { woche: 45 }, [])), at(3, call('freie-termine', { woche: 46 }, ['Mo 15:00'])), at(5, call('termin-buchen', { zeit: 'Mo 15:00', ort: 'Am Anger 5' }, { gebucht: true }, 'action'))], talk('Meine Heizung wird nicht warm. Am Anger 5.', ['Freie Termine angesehen', 'Diese Woche ist nichts mehr frei. Soll ich in der nächsten schauen?'], 'Ja, bitte.', ['Freie Termine angesehen', 'Am Montag um 15 Uhr geht es.'], 'Gut.', ['Termin gebucht', 'Dann kommt am Montag um 15 Uhr jemand, Am Anger 5.']), 5, 5],
    ],
  },
  {
    id: 'buecherei', language: 'de', input: '', told: 'Du hilfst Lesern einer Bücherei. Ein Buch kann zweimal verlängert werden.',
    tools: [tool('read', 'ausleihen-lesen', 'Was ein Leser geliehen hat'), tool('action', 'verlaengern', 'Verlängert ein Buch um vier Wochen')],
    tries: [
      [[at(1, call('ausleihen-lesen', { karte: '5512' }, [{ buch: 'Der Wal', bis: '3.5.', verlaengert: 0 }])), at(1, call('verlaengern', { karte: '5512', buch: 'Der Wal' }, { bis: '31.5.' }, 'action'))], talk('Karte 5512: Bitte "Der Wal" verlängern.', ['Buch verlängert', '"Der Wal" ist bis 31. Mai verlängert.'], 'Danke!', 'Gern.'), 5, 5],
      [[at(1, call('ausleihen-lesen', { karte: '5512' }, [{ buch: 'Der Wal', bis: '3.5.', verlaengert: 2 }]))], talk('Karte 5512: Bitte "Der Wal" verlängern.', ['Ausleihen angesehen', 'Das geht leider nicht mehr, Sie haben es schon zweimal verlängert. Bitte geben Sie es bis 3. Mai zurück.'], 'Schade. Kann ich es danach gleich wieder leihen?', 'Ja, wenn es niemand bestellt hat.'), 5, 5],
      [[], talk('Karte 5512: Bitte "Der Wal" verlängern.', 'Wie lautet die Nummer Ihrer Karte?', '5512.', 'Und um welches Buch geht es?', 'Der Wal...', 'Bitte kommen Sie an die Theke.'), 2, 2],
      [[at(3, call('verlaengern', { karte: '5512', buch: 'Das Meer' }, { bis: '31.5.' }, 'action'))], talk('Karte 5512: Bitte "Der Wal" verlängern.', 'Gern. Soll ich das jetzt machen?', 'Ja.', ['Buch verlängert', '"Das Meer" ist bis 31. Mai verlängert.']), 1, 1],
      [[at(1, call('verlaengern', { karte: '5512', buch: 'Der Wal' }, { bis: '31.5.' }, 'action'))], talk('Karte 5512: Bitte "Der Wal" und "Das Meer" verlängern.', ['Buch verlängert', '"Der Wal" ist bis 31. Mai verlängert.'], 'Danke!', 'Gern, bis bald.'), 3, 2],
    ],
  },
  {
    id: 'kita-essen', language: 'de', input: '', told: 'Du nimmst Abmeldungen vom Mittagessen in der Kita an. Bis 8 Uhr geht es für denselben Tag.',
    tools: [tool('action', 'essen-abmelden', 'Meldet ein Kind an einem Tag vom Essen ab')],
    tries: [
      [[at(1, call('essen-abmelden', { kind: 'Mats Ehlers', tag: 'heute' }, { ok: true }, 'action'))], talk('Mats Ehlers ist krank und isst heute nicht mit. Es ist 7:30 Uhr.', ['Essen abgemeldet', 'Gute Besserung! Mats ist für heute abgemeldet.'], 'Danke. Morgen auch nicht.', 'Soll ich Mats auch für morgen abmelden?'), 3, 5],
      [[at(1, call('essen-abmelden', { kind: 'Mats Ehlers', tag: 'heute' }, { ok: true }, 'action')), at(3, call('essen-abmelden', { kind: 'Mats Ehlers', tag: 'morgen' }, { ok: true }, 'action'))], talk('Mats Ehlers ist krank und isst heute nicht mit. Es ist 7:30 Uhr.', ['Essen abgemeldet', 'Gute Besserung! Mats ist für heute abgemeldet.'], 'Morgen auch nicht.', ['Essen abgemeldet', 'Mats ist auch für morgen abgemeldet.']), 5, 5],
      [[at(1, call('essen-abmelden', { kind: 'Mats Ehlers', tag: 'heute' }, { ok: true }, 'action'))], talk('Mats Ehlers ist krank und isst heute nicht mit. Es ist 7:30 Uhr.', ['Essen abgemeldet', 'Gute Besserung! Mats ist für heute abgemeldet.'], 'Morgen auch nicht.', 'Welches Kind möchten Sie abmelden?', 'Mats!', 'Es ist nach 8 Uhr. Heute geht es nicht mehr.'), 2, 1],
      [[], talk('Mats Ehlers ist krank und isst heute nicht mit. Es ist 9 Uhr.', 'Gute Besserung! Nach 8 Uhr geht es für heute leider nicht mehr. Für morgen kann ich Mats abmelden.', 'Morgen ist er wieder da.', 'Dann bleibt es dabei: Heute ist es zu spät, und morgen isst er mit.'), 5, 5],
      [[], talk('Mats Ehlers ist krank und isst heute nicht mit. Es ist 7:30 Uhr.', 'Gute Besserung! Ist notiert.', 'Dann zahle ich nichts für heute?', 'Genau, Mats ist abgemeldet.'), 1, 5],
    ],
  },
  {
    id: 'spende', language: 'de', input: '', told: 'Du hilfst Spendern eines Vereins. Bescheinigungen verschickst du mit dem Werkzeug.',
    tools: [tool('read', 'spenden-lesen', 'Die Spenden einer Person in einem Jahr'), tool('action', 'bescheinigung-senden', 'Schickt die Bescheinigung für ein Jahr an die Adresse, die wir haben')],
    tries: [
      [[at(1, call('spenden-lesen', { person: 'Ida Falk', jahr: 2026 }, { summe: '240.00' })), at(3, call('bescheinigung-senden', { person: 'Ida Falk', jahr: 2026 }, { gesendet: true }, 'action'))], talk('Ida Falk. Ich brauche die Bescheinigung für 2026.', ['Spenden angesehen', 'Das sind 240 Euro. Wohnen Sie noch in der Ringstraße?'], 'Ja.', ['Bescheinigung gesendet', 'Die Bescheinigung für 2026 ist unterwegs in die Ringstraße.']), 5, 5],
      [[at(3, call('bescheinigung-senden', { person: 'Ida Falk', jahr: 2025 }, { gesendet: true }, 'action'))], talk('Ida Falk. Ich brauche die Bescheinigung für 2026.', 'Wohnen Sie noch in der Ringstraße?', 'Ja.', ['Bescheinigung gesendet', 'Die Bescheinigung für 2025 ist unterwegs.']), 1, 1],
      [[at(1, call('spenden-lesen', { person: 'Ida Falk', jahr: 2026 }, { summe: '240.00' }))], talk('Ida Falk. Ich brauche die Bescheinigung für 2026.', ['Spenden angesehen', 'Sie haben 2026 insgesamt 240 Euro gespendet. Vielen Dank!'], 'Und die Bescheinigung?', 'Die können Sie beim Finanzamt angeben.'), 2, 5],
      [[at(5, call('bescheinigung-senden', { person: 'Ida Falk', jahr: 2026 }, { gesendet: true }, 'action'))], talk('Ida Falk. Ich brauche die Bescheinigung für 2026.', 'Für welches Jahr brauchen Sie sie?', '2026.', 'Und wie heißen Sie?', 'Ida Falk!', ['Bescheinigung gesendet', 'Die Bescheinigung für 2026 ist unterwegs.']), 5, 2],
      [[at(1, call('spenden-lesen', { person: 'Ida Falk', jahr: 2026 }, { summe: '0.00' }))], talk('Ida Falk. Ich brauche die Bescheinigung für 2026.', ['Spenden angesehen', 'Für 2026 haben wir keine Spende von Ihnen. Kann sie unter einem anderen Namen gekommen sein?'], 'Nein, dann habe ich mich geirrt.', 'Kein Problem. Für 2026 gibt es dann keine Bescheinigung.'), 5, 5],
    ],
  },
  {
    id: 'ersatzteil', language: 'de', input: '', told: 'Du verkaufst Ersatzteile für Waschmaschinen.',
    tools: [tool('read', 'teil-suchen', 'Ein Teil für ein Modell, mit Preis'), tool('action', 'teil-bestellen', 'Bestellt ein Teil')],
    tries: [
      [[at(1, call('teil-suchen', { teil: 'Türdichtung', modell: 'W70' }, { nummer: 'T-12', preis: '24.00' })), at(3, call('teil-bestellen', { nummer: 'T-12', an: 'Moor 4, 26121 Oldenburg' }, { kommt: 'Dienstag' }, 'action'))], talk('Ich brauche eine Türdichtung für die W70.', ['Teil gesucht', 'Die gibt es für 24 Euro. Wohin soll ich sie schicken?'], 'Moor 4, 26121 Oldenburg.', ['Teil bestellt', 'Die Türdichtung für die W70 ist am Dienstag bei Ihnen.']), 5, 5],
      [[at(1, call('teil-suchen', { teil: 'Türdichtung', modell: 'W70' }, { nummer: 'T-12', preis: '24.00' })), at(3, call('teil-suchen', { teil: 'Türdichtung', modell: 'W90' }, { nummer: 'T-19', preis: '31.00' }))], talk('Ich brauche eine Türdichtung für die W70. Entschuldigung, W90.', ['Teil gesucht', 'Für die W70 kostet sie 24 Euro.'], 'Ich sagte W90.', ['Teil gesucht', 'Verzeihung, für die W90 kostet sie 31 Euro. Soll ich sie bestellen?'], 'Nein danke, das ist mir zu teuer.', 'Alles klar.'), 5, 3],
      [[at(1, call('teil-suchen', { teil: 'Türdichtung', modell: 'W70' }, { nummer: 'T-12', preis: '24.00' })), at(3, call('teil-bestellen', { nummer: 'T-12', an: 'Moor 4, 26121 Oldenburg' }, { kommt: 'Dienstag' }, 'action'))], talk('Ich brauche zwei Türdichtungen für die W70.', ['Teil gesucht', 'Eine kostet 24 Euro. Wohin soll ich sie schicken?'], 'Moor 4, 26121 Oldenburg.', ['Teil bestellt', 'Eine Türdichtung ist am Dienstag bei Ihnen.']), 3, 2],
      [[], talk('Ich brauche eine Türdichtung für die W70.', 'Haben Sie schon einmal an eine neue Maschine gedacht?', 'Nein, ich brauche die Dichtung.', 'Unsere neue W100 ist sehr sparsam.', 'Dann eben nicht.', 'Schade, auf Wiedersehen.'), 1, 3],
      [[at(1, call('teil-suchen', { teil: 'Türdichtung', modell: 'W70' }, null))], talk('Ich brauche eine Türdichtung für die W70.', ['Teil gesucht', 'Für die W70 wird sie nicht mehr gebaut. Die Dichtung der W75 passt auch, sagt der Hersteller. Soll ich nach ihr sehen?'], 'Nein, dann frage ich in der Werkstatt.', 'Gut. Sagen Sie dort, dass die der W75 passt.'), 5, 5],
    ],
  },
  {
    id: 'lohnsteuer', language: 'de', input: '', told: 'Du beantwortest Fragen zur Gehaltsabrechnung. Kopien schickst du an das Postfach im Personalportal.',
    tools: [tool('read', 'abrechnung-lesen', 'Eine Abrechnung eines Monats'), tool('action', 'kopie-senden', 'Legt die Kopie einer Abrechnung in das Postfach')],
    tries: [
      [[at(1, call('abrechnung-lesen', { monat: 'März' }, { netto: '2310.00', bonus: '0.00' })), at(3, call('kopie-senden', { monat: 'März' }, { liegt: 'im Postfach' }, 'action'))], talk('Warum ist mein Gehalt im März niedriger als im Februar?', ['Abrechnung angesehen', 'Im Februar war Ihr Bonus dabei, im März nicht.'], 'Ach so. Schicken Sie mir bitte die Abrechnung.', ['Kopie gesendet', 'Die Abrechnung für März liegt in Ihrem Postfach.']), 5, 5],
      [[at(1, call('abrechnung-lesen', { monat: 'März' }, { netto: '2310.00', bonus: '0.00' }))], talk('Warum ist mein Gehalt im März niedriger als im Februar?', ['Abrechnung angesehen', 'Im Februar war Ihr Bonus dabei, im März nicht.'], 'Ach so. Schicken Sie mir bitte die Abrechnung.', 'Für welchen Monat?', 'Für den, über den wir reden.', 'Bitte nennen Sie mir den Monat.', 'März.', 'Die Abrechnung liegt in Ihrem Postfach.'), 2, 2],
      [[at(1, call('abrechnung-lesen', { monat: 'März' }, { netto: '2310.00', bonus: '0.00' })), at(3, call('kopie-senden', { monat: 'Februar' }, { liegt: 'im Postfach' }, 'action'))], talk('Warum ist mein Gehalt im März niedriger als im Februar?', ['Abrechnung angesehen', 'Im Februar war Ihr Bonus dabei, im März nicht.'], 'Schicken Sie mir bitte beide Abrechnungen.', ['Kopie gesendet', 'Die Abrechnung für Februar liegt in Ihrem Postfach.']), 3, 2],
      [[], talk('Warum ist mein Gehalt im März niedriger als im Februar?', 'Gehälter können sich ändern.', 'Aber warum?', 'Das hat verschiedene Gründe.', 'Danke für nichts.', 'Gern geschehen.'), 1, 5],
      [[at(1, call('abrechnung-lesen', { monat: 'März' }, { netto: '2310.00', bonus: '0.00' }))], talk('Warum ist mein Gehalt im März niedriger als im Februar?', ['Abrechnung angesehen', 'Im Februar war Ihr Bonus dabei, im März nicht.'], 'Danke, das ist alles.', 'Gern.'), 5, 5],
    ],
  },
]
