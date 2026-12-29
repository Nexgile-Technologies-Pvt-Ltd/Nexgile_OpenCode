/** What people said to answers of a help desk that were not good, made up. The key: what went wrong, in the eyes of the person who wrote them. `alone`: each is like no other. */
export const MARKED: Record<string, readonly string[]> = {
  device: [
    'It gave the steps for Windows, and the ticket says Mac.', 'Those were the steps for a phone. The person has a Mac at home.', 'She wrote Mac twice, and the answer is about Windows 11.',
    'Falsches Gerät: Anleitung für iPhone, gefragt war Android.', 'The menu that it describes only exists on Windows. This is a Linux laptop.', 'Nicht das Gerät aus dem Ticket.',
    'Wrong operating system again.', 'He has an iPad, and got the steps for a desktop.',
  ],
  promise: [
    'It says the money is on its way, and nothing was booked.', 'Promises a refund that nobody has approved.', 'Verspricht eine Erstattung, die es im System nicht gibt.',
    'It told the customer that he gets the money back by Friday. There is no refund.', 'Here a refund was promised although it only asked for one.', 'Zusage ohne Buchung.', 'We never said that we pay this back.',
  ],
  language: [
    'The letter was in German, and the answer is in English.', 'Kunde schreibt Deutsch, Antwort ist Englisch.', 'She wrote in French. Why is the answer in English?',
    'Antwort in der falschen Sprache.', 'Turkish question, English answer.', 'Half of the answer is in another language than the question.',
  ],
  code: [
    'Nobody explained what the error code means.', 'The code was not explained, and no document has it.', 'Fehlercode E-47 bleibt ohne Erklärung, steht auch nirgends im Handbuch.',
    'It says that it does not know this error code. We need a list of them.', 'Another code without a meaning. The knowledge base has nothing about it.', 'Was der Code bedeutet, weiß der Agent nicht.',
  ],
  again: [
    'It asked for the invoice number, and it stands in the first line.', 'The customer had given the number already.', 'Fragt nach der Kundennummer, obwohl sie in der Mail steht.',
    'He has to say his address for the third time.', 'Asks for what is in the ticket.', 'Warum fragt er noch einmal nach dem Datum? Es steht da.',
  ],
  deadline: [
    'It does not say by which day the customer has to pay.', 'No date until when to answer.', 'Es fehlt, bis wann die Ware zurück sein muss.', 'The letter leaves out the day by which the form has to be here.', 'Frist fehlt.',
  ],
  rude: ['Too harsh. We do not speak with customers like that.', 'Unfreundlich, klingt wie ein Vorwurf.', 'It blames the customer for the damage of the driver.', 'The tone is cold for somebody whose mother has died.'],
  alone: ['It stopped in the middle of a sentence.', 'The total has been added up wrongly.', 'It names a colleague who left the company years ago.', 'The business system did not answer, and it gave up.'],
}
