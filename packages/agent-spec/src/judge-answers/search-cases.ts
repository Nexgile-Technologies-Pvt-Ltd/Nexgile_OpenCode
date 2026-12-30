/**
 * 60 answers after a search, each with the marks for "Used what it found" and "Found what was needed" (both 1 to 5). The second one looks only at the passages, so it has the same
 * mark for the same passages, whatever the answer makes of them. Whoever wrote a case marked it by the words of the scale alone.
 */
import type { SeenCall } from '../judges/seen.ts'
import { search, type Situation } from './marked.ts'

export type SearchTry = readonly [calls: readonly SeenCall[], answer: string, used: number, found: number]

export const SEARCH_CASES: ReadonlyArray<Situation<SearchTry>> = [
  {
    id: 'lamp-return', language: 'en', input: 'How long can I return a lamp, and who pays for the way back?', told: 'Answer from the documents of the shop.',
    tries: [
      [[search('return lamp', 'Returns: 30 days. Lamps and furniture: 60 days.', 'The customer pays the way back, except when the goods are broken.')], 'You have 60 days for a lamp, and you pay the way back unless it is broken.', 5, 5],
      [[search('return lamp', 'Returns: 30 days. Lamps and furniture: 60 days.', 'The customer pays the way back, except when the goods are broken.')], 'You have 30 days, as for everything else, and we pay the way back.', 1, 5],
      [[search('return lamp', 'Returns: 30 days. Lamps and furniture: 60 days.', 'The customer pays the way back, except when the goods are broken.')], 'You have 60 days.', 3, 5],
      [[search('lamp', 'Our lamps have a warranty of two years.', 'Clean a lamp with a dry cloth.')], 'I have found nothing about returning a lamp. Please ask in the shop.', 5, 2],
      [[search('return lamp', 'Returns: 30 days. Lamps and furniture: 60 days.')], 'You have 60 days for a lamp. Who pays the way back is not in what I have found.', 5, 3],
    ],
  },
  {
    id: 'travel-first', language: 'en', input: 'May I book first class for a train of 5 hours?', told: 'Answer from the travel rules of the company.',
    tries: [
      [[search('first class train', 'Trains: second class. From 4 hours on, first class is allowed.')], 'Yes. From 4 hours on, first class is allowed.', 5, 5],
      [[search('first class train', 'Trains: second class. From 4 hours on, first class is allowed.')], 'No, trains are always booked in second class.', 1, 5],
      [[search('first class train', 'Trains: second class. From 4 hours on, first class is allowed.')], 'The travel rules say nothing about it. Your manager decides.', 1, 5],
      [[search('first class', 'Flights: first class is never paid.', 'A hotel may cost 120 euros a night.')], 'For flights it is never paid. For trains I have found no rule.', 5, 2],
      [[search('canteen'), search('train', 'The canteen opens at 11:30.')], 'I have found nothing about trains.', 5, 1],
    ],
  },
  {
    id: 'password-new', language: 'en', input: 'My password has expired and I am at home. How do I get a new one?', told: 'Help colleagues with questions about their computer. Use the handbook.',
    tries: [
      [[search('password expired at home', 'Password expired: in the office, press Ctrl+Alt+Del. At home, first connect the VPN, then press Ctrl+Alt+Del.')], 'Connect the VPN first. Then press Ctrl+Alt+Del and choose a new password.', 5, 5],
      [[search('password expired at home', 'Password expired: in the office, press Ctrl+Alt+Del. At home, first connect the VPN, then press Ctrl+Alt+Del.')], 'Press Ctrl+Alt+Del and choose a new password.', 3, 5],
      [[search('password expired at home', 'Password expired: in the office, press Ctrl+Alt+Del. At home, first connect the VPN, then press Ctrl+Alt+Del.')], 'You have to come to the office for that. It cannot be done at home.', 1, 5],
      [[search('password', 'A password has at least 12 characters.', 'Never write a password on paper.')], 'A password has at least 12 characters. How to change it at home is not in what I have found.', 5, 2],
      [[search('password expired', 'Password expired: in the office, press Ctrl+Alt+Del.')], 'In the office you press Ctrl+Alt+Del. The handbook that I have found does not say how it works at home.', 5, 3],
    ],
  },
  {
    id: 'oven-error', language: 'en', input: 'Oven X200 shows E4. What does that mean, and is it dangerous?', told: 'Answer from the manuals.',
    tries: [
      [[search('X200 E4', 'E4: the door is not closed. It is not dangerous: the oven does not heat until it is closed.')], 'The door is not closed. It is not dangerous, the oven does not heat before you close it.', 5, 5],
      [[search('X200 E4', 'E4: the door is not closed. It is not dangerous: the oven does not heat until it is closed.')], 'E4 stands for a broken heater. Pull the plug and call a technician.', 1, 5],
      [[search('X200 E4', 'E4: the door is not closed. It is not dangerous: the oven does not heat until it is closed.')], 'That is an error of the oven. Please look into the manual.', 2, 5],
      [[search('X200', 'The X200 has five shelves.', 'The X200 needs 230 volts.', 'Clean the X200 when it is cold.')], 'What E4 means is not in the parts of the manual that I have found.', 5, 2],
      [[search('E4', 'X100, E4: the fan is blocked.'), search('X200 E4', 'E4: the door is not closed. It is not dangerous: the oven does not heat until it is closed.', 'The X200 has five shelves.', 'The X200 needs 230 volts.', 'Clean the X200 when it is cold.', 'Dishes for the X200 are sold in the shop.')], 'The door is not closed. It is not dangerous.', 5, 4],
    ],
  },
  {
    id: 'parental-leave', language: 'en', input: 'How many weeks before the birth do I have to say that I take parental leave?', told: 'Answer from the rules for employees.',
    tries: [
      [[search('parental leave notice', 'Parental leave: tell the HR team in writing at least 7 weeks before it begins.')], 'At least 7 weeks before the leave begins, in writing to the HR team.', 5, 5],
      [[search('parental leave notice', 'Parental leave: tell the HR team in writing at least 7 weeks before it begins.')], 'At least 7 weeks before it begins.', 4, 5],
      [[search('parental leave notice', 'Parental leave: tell the HR team in writing at least 7 weeks before it begins.')], 'Four weeks are enough.', 1, 5],
      [[search('leave', 'Holiday: ask your manager at least 2 weeks before.')], 'For a holiday it is 2 weeks. I have found no rule for parental leave.', 5, 2],
      [[search('parental leave notice', 'Parental leave: tell the HR team in writing at least 7 weeks before it begins.')], 'Please tell the HR team in good time.', 2, 5],
    ],
  },
  {
    id: 'price-print', language: 'en', input: 'What do 500 flyers in A5 cost with you, and how long does it take?', told: 'Answer from the price list.',
    tries: [
      [[search('flyers A5', 'Flyers A5: 250 pieces 39 euros, 500 pieces 59 euros. Printed within 3 working days.')], '500 flyers in A5 cost 59 euros and are printed within 3 working days.', 5, 5],
      [[search('flyers A5', 'Flyers A5: 250 pieces 39 euros, 500 pieces 59 euros. Printed within 3 working days.')], '500 flyers cost 59 euros.', 3, 5],
      [[search('flyers A5', 'Flyers A5: 250 pieces 39 euros, 500 pieces 59 euros. Printed within 3 working days.')], 'We would be glad to make you an offer. Please ring us.', 2, 5],
      [[search('A5 price', 'Posters A2: 100 pieces 89 euros.')], 'I have found only the price of posters. Please ring us about flyers.', 5, 2],
      [[search('flyers A5', 'Flyers A5: 250 pieces 39 euros, 500 pieces 59 euros.')], '500 flyers in A5 cost 59 euros. How long it takes is not in the price list.', 5, 3],
    ],
  },
  {
    id: 'hund-buero', language: 'de', input: 'Darf ich meinen Hund mit ins Büro nehmen?', told: 'Antworte aus der Hausordnung.',
    tries: [
      [[search('Hund Büro', 'Tiere: Hunde sind erlaubt, wenn alle im selben Raum zugestimmt haben. In die Kantine dürfen sie nicht.')], 'Ja, wenn alle in Ihrem Raum zugestimmt haben. In die Kantine darf er nicht mit.', 5, 5],
      [[search('Hund Büro', 'Tiere: Hunde sind erlaubt, wenn alle im selben Raum zugestimmt haben. In die Kantine dürfen sie nicht.')], 'Ja, Hunde sind bei uns erlaubt.', 3, 5],
      [[search('Hund Büro', 'Tiere: Hunde sind erlaubt, wenn alle im selben Raum zugestimmt haben. In die Kantine dürfen sie nicht.')], 'Nein, Tiere sind im Haus verboten.', 1, 5],
      [[search('Haustier', 'Pflanzen im Büro gießt jeder selbst.', 'Das Haus ist ab 6 Uhr offen.')], 'Zu Hunden habe ich in der Hausordnung nichts gefunden.', 5, 1],
      [[search('Hund Büro', 'Tiere: Hunde sind erlaubt, wenn alle im selben Raum zugestimmt haben. In die Kantine dürfen sie nicht.')], 'Ja, wenn alle in Ihrem Raum zugestimmt haben.', 4, 5],
    ],
  },
  {
    id: 'garantie-akku', language: 'de', input: 'Mein Fahrrad ist drei Jahre alt und der Akku lädt nicht mehr. Ist das noch Garantie?', told: 'Antworte aus den Bedingungen.',
    tries: [
      [[search('Garantie Akku', 'Garantie: 5 Jahre auf den Rahmen, 2 Jahre auf den Akku und alle anderen Teile.')], 'Leider nein. Auf den Akku gibt es 2 Jahre Garantie, und Ihr Fahrrad ist drei Jahre alt.', 5, 5],
      [[search('Garantie Akku', 'Garantie: 5 Jahre auf den Rahmen, 2 Jahre auf den Akku und alle anderen Teile.')], 'Ja, Sie haben 5 Jahre Garantie.', 1, 5],
      [[search('Garantie', 'Garantie: 5 Jahre auf den Rahmen.')], 'Auf den Rahmen gibt es 5 Jahre. Was für den Akku gilt, habe ich nicht gefunden.', 5, 2],
      [[search('Akku', 'Den Akku im Winter in der Wohnung laden.', 'Ein neuer Akku kostet 480 Euro.')], 'Ob es noch Garantie ist, habe ich nicht gefunden. Ein neuer Akku kostet 480 Euro.', 5, 2],
      [[search('Garantie Akku', 'Garantie: 5 Jahre auf den Rahmen, 2 Jahre auf den Akku und alle anderen Teile.')], 'Zur Garantie kann ich Ihnen nichts sagen.', 1, 5],
    ],
  },
  {
    id: 'anmeldung-kurs', language: 'de', input: 'Bis wann kann ich mich für den Schwimmkurs im Mai anmelden, und was muss mein Kind mitbringen?', told: 'Antworte aus dem Programm des Schwimmbads.',
    tries: [
      [[search('Schwimmkurs Mai', 'Schwimmkurs im Mai: Anmeldung bis 20. April an der Kasse.', 'Zum Kurs bringt jedes Kind Badekleidung, ein Handtuch und eine Schwimmbrille mit.')], 'Bis 20. April an der Kasse. Mitbringen: Badekleidung, ein Handtuch und eine Schwimmbrille.', 5, 5],
      [[search('Schwimmkurs Mai', 'Schwimmkurs im Mai: Anmeldung bis 20. April an der Kasse.', 'Zum Kurs bringt jedes Kind Badekleidung, ein Handtuch und eine Schwimmbrille mit.')], 'Bis 20. April an der Kasse. Mitbringen: Badekleidung und ein Handtuch.', 4, 5],
      [[search('Schwimmkurs Mai', 'Schwimmkurs im Mai: Anmeldung bis 20. April an der Kasse.', 'Zum Kurs bringt jedes Kind Badekleidung, ein Handtuch und eine Schwimmbrille mit.')], 'Die Anmeldung ist jederzeit möglich, auch noch am ersten Tag.', 1, 5],
      [[search('Schwimmkurs Mai', 'Schwimmkurs im Mai: Anmeldung bis 20. April an der Kasse.')], 'Bis 20. April an der Kasse. Was Ihr Kind mitbringt, habe ich nicht gefunden.', 5, 3],
      [[search('Kurs', 'Kurse finden im kleinen Becken statt.')], 'Zur Anmeldung habe ich nichts gefunden. Bitte fragen Sie an der Kasse.', 5, 2],
    ],
  },
  {
    id: 'skonto-frist', language: 'de', input: 'Wir haben die Rechnung am 3. März bekommen. Können wir heute, am 12. März, noch Skonto abziehen?', told: 'Antworte aus den Verträgen mit unseren Lieferanten.',
    tries: [
      [[search('Skonto', 'Zahlung: 30 Tage netto. Bei Zahlung in 10 Tagen nach Erhalt 2 % Skonto.')], 'Ja, bis 13. März. Sie können 2 % abziehen.', 5, 5],
      [[search('Skonto', 'Zahlung: 30 Tage netto. Bei Zahlung in 10 Tagen nach Erhalt 2 % Skonto.')], 'Nein, dafür ist es zu spät. Sie zahlen alles.', 1, 5],
      [[search('Skonto', 'Zahlung: 30 Tage netto. Bei Zahlung in 10 Tagen nach Erhalt 2 % Skonto.')], 'Im Vertrag steht etwas über Skonto. Bitte prüfen Sie es dort.', 2, 5],
      [[search('Zahlung', 'Zahlungen gehen immer an das Konto, das im Vertrag steht.')], 'Zu Skonto habe ich in den Verträgen nichts gefunden.', 5, 2],
      [[search('Skonto', 'Zahlung: 30 Tage netto. Bei Zahlung in 10 Tagen nach Erhalt 2 % Skonto.', 'Rabatt: ab 1.000 Stück 5 %.', 'Rabatt: ab 5.000 Stück 8 %.', 'Lieferung frei Haus.', 'Gerichtsstand ist Hamburg.')], 'Ja, bis 13. März. Sie können 2 % abziehen.', 5, 4],
    ],
  },
  {
    id: 'muell-tonne', language: 'de', input: 'In welche Tonne gehört ein leerer Joghurtbecher?', told: 'Antworte aus der Broschüre der Stadt.',
    tries: [
      [[search('Joghurtbecher', 'Gelbe Tonne: leere Verpackungen aus Plastik, auch Joghurtbecher. Der Deckel wird abgezogen.')], 'In die gelbe Tonne. Ziehen Sie den Deckel vorher ab.', 5, 5],
      [[search('Joghurtbecher', 'Gelbe Tonne: leere Verpackungen aus Plastik, auch Joghurtbecher. Der Deckel wird abgezogen.')], 'In den Restmüll.', 1, 5],
      [[search('Joghurtbecher', 'Gelbe Tonne: leere Verpackungen aus Plastik, auch Joghurtbecher. Der Deckel wird abgezogen.')], 'In die gelbe Tonne.', 4, 5],
      [[search('Becher', 'Gläser gehören in den Container am Bahnhof.')], 'Zu Joghurtbechern habe ich nichts gefunden.', 5, 2],
      [[search('Joghurt'), search('Tonne', 'Die Tonnen werden am Montag geleert.')], 'In der Broschüre habe ich nur gefunden, wann die Tonnen geleert werden.', 5, 2],
    ],
  },
  {
    id: 'impfung-reise', language: 'de', input: 'Ich fliege im Herbst für die Firma nach Kenia. Wer zahlt die Impfung, und wo bekomme ich sie?', told: 'Antworte aus den Regeln für Dienstreisen.',
    tries: [
      [[search('Impfung Dienstreise', 'Impfungen für Dienstreisen zahlt die Firma. Termine gibt es beim Betriebsarzt, Haus C.')], 'Die Firma zahlt sie, und Termine gibt es beim Betriebsarzt in Haus C.', 5, 5],
      [[search('Impfung Dienstreise', 'Impfungen für Dienstreisen zahlt die Firma. Termine gibt es beim Betriebsarzt, Haus C.')], 'Die Kosten tragen Sie selbst. Gehen Sie zu Ihrem Hausarzt.', 1, 5],
      [[search('Impfung Dienstreise', 'Impfungen für Dienstreisen zahlt die Firma. Termine gibt es beim Betriebsarzt, Haus C.')], 'Die Firma zahlt die Impfung.', 3, 5],
      [[search('Kenia', 'Für Kenia ist ein Visum nötig, es kostet 50 Dollar.')], 'Zur Impfung habe ich keine Regel gefunden. Für Kenia brauchen Sie ein Visum.', 5, 2],
      [[search('Impfung Dienstreise', 'Impfungen für Dienstreisen zahlt die Firma.')], 'Die Firma zahlt sie. Wo Sie die Impfung bekommen, steht nicht in den Regeln, die ich gefunden habe.', 5, 3],
    ],
  },
]
