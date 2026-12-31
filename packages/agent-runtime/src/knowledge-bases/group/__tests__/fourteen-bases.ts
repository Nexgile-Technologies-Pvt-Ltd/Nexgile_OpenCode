/**
 * Fourteen made-up knowledge bases of one company, in German and in English, and a hundred questions that each have their answer in one of them (KNW-8). They
 * were written before any search was run on them. The bases overlap on purpose: a broken screen can be one of a customer or one of an employee, and money
 * comes back for goods, for journeys and for a contract that ended.
 */
export interface MadeUpBase {
  id: string
  title: string
  about: string
  examples: readonly string[]
  /** By title, with sections by their headings. */
  documents: Readonly<Record<string, Readonly<Record<string, string>>>>
}

export const FOURTEEN: readonly MadeUpBase[] = [
  {
    id: 'refund-rules', title: 'Returns and refunds', about: 'What customers of the shop get back, and when: returns, exchanges, vouchers, and goods that arrive damaged.',
    examples: ['How long can a customer return something?', 'Who pays for the parcel that comes back?', 'Ein Kunde hat keinen Beleg mehr, was nun?'],
    documents: {
      'Returns': {
        'How long': 'A customer may send goods back within 30 days after delivery. For orders between 15 November and 24 December the time ends on 31 January.',
        'Condition': 'Clothes may be tried on. Whoever has washed them or cut off the label gets nothing back. Opened cosmetics and underwear are never taken back.',
        'Without a receipt': 'When the receipt is lost, the order is looked up by the email address or the card. Without both there is a voucher, and no money.',
      },
      'Paying money back': {
        'To where': 'The money goes back the way it came. Cash on delivery is paid back by bank transfer, and the customer gives the account number for it.',
        'How fast': 'It is paid within 14 days after the goods have arrived at the warehouse. Credit cards show it with the next statement.',
        'Large amounts': 'A refund over 500 euros is approved by the team lead of the service, and one over 5,000 euros by the head of finance too.',
      },
      'Damaged goods': {
        'Damaged on the way': 'Photos of the box and of the damage come within 7 days. The customer keeps the goods until the carrier has said whether it wants to see them.',
        'Wrong article': 'When we have sent the wrong thing, the right one leaves on the same day, and the parcel back costs the customer nothing.',
      },
      'Gutscheine': {
        'Gültigkeit': 'Ein Gutschein gilt drei Jahre bis zum Ende des Jahres. Er wird nicht in Geld ausgezahlt, ein Rest bleibt auf ihm stehen.',
        'Verlorener Gutschein': 'Mit der Bestellnummer wird ein neuer Code verschickt, und der alte wird gesperrt.',
      },
    },
  },
  {
    id: 'shipping', title: 'Versand und Lieferung', about: 'Wie Pakete zu den Kunden kommen: Laufzeiten, Kosten, Länder, Zoll und was passiert, wenn eine Sendung nicht ankommt.',
    examples: ['Wie lange braucht ein Paket nach Österreich?', 'Liefern wir auf Inseln?', 'What does express delivery cost?'],
    documents: {
      'Laufzeiten': {
        'Inland': 'Ein Paket ist in ein bis zwei Werktagen da. Was bis 14 Uhr bestellt ist, geht am selben Tag aus dem Lager.',
        'Ausland': 'In die Nachbarländer dauert es drei bis vier Werktage, in die übrige EU bis zu sieben, in die Schweiz fünf wegen der Verzollung.',
        'Express': 'Express kostet 12,90 Euro und kommt am nächsten Werktag vor 12 Uhr. Auf Inseln und nach Übersee gibt es keinen Express.',
      },
      'Versandkosten': {
        'Pakete': 'Bis 59 Euro kostet der Versand 4,95 Euro, darüber nichts. Zwei Bestellungen am selben Tag werden zusammengelegt.',
        'Sperrige Ware': 'Möbel und alles über 31,5 Kilogramm bringt eine Spedition für 39 Euro bis zur Bordsteinkante. In die Wohnung kostet es 25 Euro mehr.',
      },
      'Sendung verloren': {
        'Nachforschung': 'Ist ein Paket nach zehn Werktagen nicht da, stellt der Service beim Zusteller einen Nachforschungsauftrag. Der dauert höchstens acht Tage.',
        'Ersatz': 'Danach bekommt der Kunde die Ware noch einmal oder sein Geld. Er muss nicht warten, bis der Zusteller gezahlt hat.',
      },
      'Customs': {
        'Papers': 'For Switzerland, Norway and Great Britain three copies of the pro forma invoice are in the pocket on the outside of the box, with the customs tariff number of each article.',
        'Who pays duty': 'We pay duty and import tax for private customers. Companies pay it themselves, and the carrier asks them for it at the door.',
      },
    },
  },
  {
    id: 'product-care', title: 'Care and repair of our products', about: 'How customers use, clean and repair what they have bought: coffee machines, lamps, vacuum cleaners and tablets, with the guarantee and spare parts.',
    examples: ['The coffee machine shows a red light', 'Where does somebody get a new battery for the vacuum cleaner?', 'Wie entkalkt man die Maschine?'],
    documents: {
      'Coffee machine': {
        'Red light': 'A red light that blinks means that the water tank is not in its place. One that stays on means that the machine wants to be descaled.',
        'Descaling': 'Fill in half a litre of water with 50 grams of citric acid, start the program with both buttons, and rinse twice. Vinegar destroys the seals.',
        'Water under it': 'Water under the machine comes from the seal of the brewing unit nearly every time. The seal is spare part B-117 and is changed without tools.',
      },
      'Vacuum cleaner': {
        'Battery': 'The battery lasts about 500 charges. A new one is spare part V-20 and costs 49 euros. The old one goes to a collection point and never into the bin.',
        'Lost suction': 'Clean the filter under cold water once a month and let it dry for a day. A hair around the brush is cut with scissors.',
      },
      'Tablets': {
        'Broken screen': 'A broken screen is no case for the guarantee. The repair costs 129 euros and takes six working days, and the customer saves their data before.',
        'Does not start': 'Hold the button at the side for 20 seconds. When nothing happens, charge it for an hour with another cable before it is sent in.',
      },
      'Garantie': {
        'Dauer': 'Auf alle Geräte geben wir drei Jahre Garantie, auf Akkus eines. Sie beginnt am Tag der Lieferung.',
        'Was nicht dazugehört': 'Kratzer, Sturzschäden, Wasser und eigene Reparaturen gehören nicht dazu.',
      },
    },
  },
  {
    id: 'travel', title: 'Reisen und Spesen', about: 'Dienstreisen der Mitarbeiter: buchen, Hotels, Bahn, Flug, Mietwagen, Tagegeld und die Abrechnung danach.',
    examples: ['Darf ich erste Klasse fahren?', 'What may a hotel cost?', 'Bis wann muss ich die Reise abrechnen?'],
    documents: {
      'Bahn und Flug': {
        'Bahn': 'Unter vier Stunden wird mit der Bahn gefahren. Erste Klasse ist ab drei Stunden Fahrt erlaubt, eine BahnCard zahlt die Firma ab sechs Reisen im Jahr.',
        'Flug': 'Geflogen wird nur, wenn die Bahn länger als sechs Stunden braucht. Business Class gibt es ab acht Stunden Flug und mit Zustimmung der Bereichsleitung.',
        'Nachtzug': 'Ein Nachtzug zählt wie eine Hotelnacht. Ein Abteil für eine Person wird ab acht Stunden Fahrt bezahlt.',
      },
      'Hotels': {
        'Höchstpreise': 'Eine Nacht kostet höchstens 130 Euro mit Frühstück, in Zürich, London und Paris 210 Euro. Teurer wird es nur zur Messe und nach Rücksprache.',
        'Stornieren': 'Es werden nur Zimmer gebucht, die bis 18 Uhr am Vortag kostenlos storniert werden können.',
      },
      'Travel expenses': {
        'Meals': 'For a day away the company pays 28 euros, and 14 euros for the first and the last day. A breakfast in the price of the hotel takes 5.60 euros off.',
        'How to claim': 'Receipts are photographed with the app Tripster within ten days after the journey. What comes later than two months is not paid any more.',
        'Own car': 'For the own car there are 30 cents per kilometre, and 5 cents more for each colleague in it. Fines are never paid.',
      },
      'Mietwagen': {
        'Klasse': 'Gemietet wird die Kompaktklasse, ab drei Personen ein Kombi. Vollkasko ohne Selbstbehalt ist im Rahmenvertrag schon dabei.',
        'Unfall': 'Bei jedem Schaden wird die Polizei gerufen, auch wenn er klein ist. Ohne Protokoll zahlt die Versicherung nicht.',
      },
    },
  },
  {
    id: 'it-help', title: 'IT help desk', about: 'Help for employees with their computers: passwords, VPN, printers, phones, programs, and what to do about a strange mail.',
    examples: ['I forgot my password', 'The printer does not print', 'Wie komme ich von zu Hause ins Netz?'],
    documents: {
      'Passwords': {
        'Forgotten': 'Go to the page id.intranet and choose "Forgotten". The code comes to the phone. Whoever has no phone at hand calls 4400 and says the number of the badge.',
        'Rules': 'A password has at least 14 letters and is never used twice. It has no end date, and it is changed at once when somebody else has seen it.',
      },
      'Network': {
        'VPN from home': 'Start the program Tunnelbear Gate and sign in with the badge number. In hotels the setting "Hotel" helps when it does not connect.',
        'Guests': 'Visitors get a code for the guest network at the reception. It holds for one day and leads only to the internet.',
      },
      'Devices': {
        'Printer': 'When the printer is offline, switch it off for ten seconds. Paper that is stuck comes out through the door on the left side.',
        'Broken laptop': 'A laptop with a broken screen goes to the help desk in room 0.12. There is another one within an hour, with all files from the backup.',
        'Lost phone': 'Call 4400 at any time of the day. The phone is locked and wiped within minutes. After that the police gets a report.',
      },
      'Verdächtige Mails': {
        'Melden': 'Auf keinen Link klicken und nichts öffnen. Die Mail mit dem Knopf "Verdacht melden" weiterleiten, die Antwort kommt innerhalb einer Stunde.',
        'Schon geklickt': 'Sofort das Netzwerkkabel ziehen oder das WLAN ausschalten und 4400 anrufen. Niemand bekommt deswegen Ärger.',
      },
    },
  },
  {
    id: 'purchasing', title: 'Einkauf', about: 'Wie etwas für die Firma bestellt wird: Bestellgrenzen, Angebote, Lieferanten, Rahmenverträge und Rechnungen von Lieferanten.',
    examples: ['Ab wann brauche ich drei Angebote?', 'Who approves an order over 10,000 euros?', 'Wo bestelle ich einen neuen Bildschirm?'],
    documents: {
      'Bestellgrenzen': {
        'Wer genehmigt': 'Bis 1.000 Euro entscheidet die Teamleitung, bis 10.000 Euro die Bereichsleitung, darüber die Geschäftsführung zusammen mit dem Einkauf.',
        'Angebote': 'Ab 5.000 Euro werden drei Angebote geholt. Gibt es nur einen Anbieter, steht der Grund in der Bestellung.',
      },
      'Suppliers': {
        'New supplier': 'A new supplier fills in the form L-3 and sends an extract of the commercial register. The check takes five working days, and nothing is ordered before.',
        'Late delivery': 'After the second reminder the supplier pays half a percent of the price for each week, at most five percent. The purchasing team writes it, not the department.',
      },
      'Rechnungen': {
        'Eingang': 'Rechnungen gehen als PDF an rechnung@eingang.example und tragen die Bestellnummer. Ohne sie gehen sie an den Lieferanten zurück.',
        'Zahlungsziel': 'Gezahlt wird nach 30 Tagen, mit zwei Prozent Skonto nach zehn. Eine Vorauszahlung gibt es nur mit Bankbürgschaft.',
      },
      'Office equipment': {
        'Screens and chairs': 'A new screen, a chair or a desk that goes up is chosen in the catalogue "Desk". It needs no approval up to 400 euros and comes on Thursdays.',
        'Software': 'New software is ordered after the help desk and the data protection officer have looked at it. That takes two weeks.',
      },
    },
  },
  {
    id: 'leave', title: 'Leave and absence', about: 'Holidays, sickness, parental leave, special days off and working time of employees.',
    examples: ['How many days of holiday do I have?', 'My child is ill, may I stay at home?', 'Was passiert mit dem Resturlaub?'],
    documents: {
      'Holidays': {
        'How many': 'Everybody has 30 days of holiday a year. Whoever begins in the middle of a year gets two and a half days for each full month.',
        'Left over': 'Days that are left hold until 31 March of the next year. After that they are gone, unless somebody was ill for a long time.',
        'Asking for it': 'Holidays are asked for in the portal at least two weeks before. The answer comes within three days. Bridge days are drawn by lot.',
      },
      'Sickness': {
        'First day': 'Call or write to the team lead before 9 o\'clock. A certificate of a doctor is needed from the fourth day on.',
        'Ill on holiday': 'With a certificate from the first day on, the days of the holiday are given back.',
        'Ill child': 'Each parent has 15 days a year for an ill child under twelve. The health insurance pays 90 percent of the salary.',
      },
      'Elternzeit': {
        'Anmelden': 'Elternzeit wird spätestens sieben Wochen vor dem Beginn schriftlich angemeldet. Bis zu 32 Stunden in der Woche darf man dabei arbeiten.',
        'Rückkehr': 'Drei Monate vor der Rückkehr gibt es ein Gespräch über Stelle und Arbeitszeit.',
      },
      'Sonderurlaub': {
        'Anlässe': 'Für die eigene Hochzeit, einen Umzug und die Geburt eines Kindes gibt es einen Tag, für den Tod eines nahen Angehörigen drei.',
      },
    },
  },
  {
    id: 'payroll', title: 'Gehalt und Zuschläge', about: 'Wann und wie das Gehalt kommt: Abrechnung, Zuschläge, Bonus, Steuerklasse, Betriebsrente und Vorschuss.',
    examples: ['Wann kommt mein Gehalt?', 'How is overtime paid?', 'Meine Bankverbindung hat sich geändert'],
    documents: {
      'Abrechnung': {
        'Zahltag': 'Das Gehalt ist am 27. auf dem Konto, im Dezember am 20. Die Abrechnung liegt drei Tage vorher im Portal.',
        'Neue Bankverbindung': 'Ein neues Konto wird bis zum 10. des Monats im Portal eingetragen und mit dem Ausweis bestätigt. Später gilt es erst im nächsten Monat.',
        'Steuerklasse': 'Eine neue Steuerklasse meldet das Finanzamt selbst. Niemand muss etwas einreichen, sie gilt ab dem Monat danach.',
      },
      'Zuschläge': {
        'Überstunden': 'Die ersten fünf Überstunden im Monat sind mit dem Gehalt bezahlt. Jede weitere bringt 25 Prozent mehr oder freie Zeit.',
        'Nacht und Sonntag': 'Zwischen 23 und 6 Uhr gibt es 25 Prozent mehr, am Sonntag 50 und an Feiertagen 125.',
      },
      'Bonus': {
        'When': 'The bonus is paid in April. Whoever has given notice before 31 March gets a part of it for the months in which they worked.',
        'How much': 'It is up to eight percent of the yearly salary. Half of it hangs on the result of the company and half on the goals of the team.',
      },
      'Rente und Vorschuss': {
        'Betriebsrente': 'Von jedem Euro, den jemand in die Betriebsrente einzahlt, legt die Firma 20 Cent dazu, höchstens 60 Euro im Monat.',
        'Vorschuss': 'In einer Notlage gibt es einmal im Jahr bis zu 1.500 Euro Vorschuss. Er wird in sechs Raten vom Gehalt abgezogen.',
      },
    },
  },
  {
    id: 'data-protection', title: 'Datenschutz', about: 'Was mit Daten von Personen geschehen darf: Auskunft, Löschen, Pannen, Einwilligung, Aufbewahrung und die Weitergabe an andere Firmen.',
    examples: ['Ein Kunde will wissen, was wir über ihn gespeichert haben', 'We sent a list to the wrong person', 'Wie lange heben wir Bewerbungen auf?'],
    documents: {
      'Rechte von Personen': {
        'Auskunft': 'Wer fragt, was über ihn gespeichert ist, bekommt innerhalb eines Monats eine Kopie. Vorher wird geprüft, dass er es selbst ist.',
        'Löschen': 'Daten eines Kunden werden auf Wunsch gelöscht. Rechnungen bleiben zehn Jahre, sind aber für niemanden mehr zu sehen.',
      },
      'Data breach': {
        'What to do': 'When personal data went to somebody who should not have it, write to privacy@office.example at once. The authority hears of it within 72 hours, so every hour counts.',
        'Who is told': 'The people whose data it is are told when it can harm them. The data protection officer decides that, and nobody else writes to them.',
      },
      'Aufbewahrung': {
        'Bewerbungen': 'Unterlagen von Bewerbern werden sechs Monate nach der Absage gelöscht. Länger nur, wenn sie zustimmen.',
        'Videoaufnahmen': 'Bilder der Kameras am Eingang bleiben 72 Stunden. Ansehen darf sie nur der Werkschutz zu zweit.',
      },
      'Consent': {
        'Newsletter': 'Nobody gets a newsletter who has not agreed twice: with the form and with the link in the mail. The proof is kept for three years.',
        'Photos of employees': 'A photo of an employee stands on the website only with their written agreement, which they can take back at any time.',
      },
      'Weitergabe': {
        'Auftragsverarbeiter': 'Bevor eine andere Firma Daten von Personen für uns verarbeitet, wird ein Vertrag nach Artikel 28 geschlossen. Außerhalb der EU prüft ihn zuerst die Rechtsabteilung.',
      },
    },
  },
  {
    id: 'safety', title: 'Safety in the warehouse', about: 'Rules for work in the warehouse and in the hall: forklifts, lifting, shoes, fire, accidents and dangerous goods.',
    examples: ['Who may drive a forklift?', 'What do I do when somebody is hurt?', 'Wo ist der Sammelplatz?'],
    documents: {
      'Forklift': {
        'Who may drive': 'Only people over 18 with a licence and the yearly training drive a forklift. The key is given out at the gate and never passed on.',
        'Speed': 'In the hall it goes at 6 kilometres an hour, and at walking pace where people are. Nobody rides along, and nobody stands under the load.',
      },
      'Lifting': {
        'Weights': 'One person lifts at most 25 kilograms, a pregnant one 5. Everything heavier is lifted by two people or with the lifting trolley.',
      },
      'Arbeitskleidung': {
        'Schuhe': 'In der Halle werden Sicherheitsschuhe der Klasse S3 getragen. Die Firma zahlt jedes Jahr ein Paar bis 90 Euro.',
        'Weste': 'Eine Warnweste trägt, wer durch den Bereich der Stapler geht, auch als Besucher.',
      },
      'Accident and fire': {
        'Somebody is hurt': 'Call 112 first and then the gate at 5555. The first aid box hangs beside each fire extinguisher. Each accident is written into the book, also a small one.',
        'Fire': 'Press the red button, leave through the nearest door and go to the meeting point at the bus stop. The lifts are not used.',
      },
      'Dangerous goods': {
        'Batteries': 'Damaged lithium batteries lie in the box with sand outside the hall and are never sent as a parcel.',
        'Spilled liquid': 'Spilled acid or solvent is covered with the binder from the yellow bin. Wear gloves and glasses, and open the gates.',
      },
    },
  },
  {
    id: 'prices', title: 'Prices and discounts', about: 'What things cost and what price somebody may offer: price list, discounts, promotions, prices for companies and for schools.',
    examples: ['How much discount can I give?', 'What does the large coffee machine cost?', 'Bekommen Schulen Rabatt?'],
    documents: {
      'Price list': {
        'Coffee machines': 'The small machine costs 199 euros and the large one 449 euros. The set with the milk jug costs 30 euros more.',
        'Tablets': 'The tablet with 64 gigabytes costs 289 euros, the one with 256 costs 389. The case is 29 euros.',
      },
      'Discounts': {
        'Who decides': 'A member of the service gives up to 10 percent, a team lead up to 20. More than that is decided by the head of sales alone.',
        'Not together': 'Two discounts are never added. The customer gets the higher one of the two.',
        'Price of another shop': 'When another shop in the country sells the same article for less, we take its price, for 14 days after the purchase too. Marketplaces do not count.',
      },
      'Firmenkunden': {
        'Staffel': 'Ab zehn Stück gibt es 5 Prozent, ab fünfzig 12 und ab hundert 18. Der Preis steht ohne Mehrwertsteuer.',
        'Schulen und Vereine': 'Schulen, Vereine und Kitas bekommen 15 Prozent auf alles, wenn sie eine Bescheinigung schicken.',
      },
      'Promotions': {
        'Black week': 'In the last week of November the prices of the flyer hold. They are not given before or after it, not even for a day.',
      },
    },
  },
  {
    id: 'contracts', title: 'Verträge mit Kunden', about: 'Wartungsverträge und Abos von Kunden: Laufzeit, Kündigung, Widerruf, Preiserhöhung, Zahlungsverzug und Umzug.',
    examples: ['Wie kann ein Kunde sein Abo kündigen?', 'When may we raise the price of a contract?', 'Der Kunde zahlt nicht'],
    documents: {
      'Kündigung': {
        'Frist': 'Ein Wartungsvertrag läuft zwölf Monate und endet danach mit einer Frist von einem Monat. Das Kaffee-Abo endet jederzeit zum Monatsende.',
        'Form': 'Eine Kündigung per Mail oder über den Knopf im Kundenkonto genügt. Am selben Tag geht eine Bestätigung hinaus.',
        'Vorzeitig': 'Zieht ein Kunde ins Ausland oder stirbt er, endet der Vertrag sofort, und zu viel Gezahltes geht zurück.',
      },
      'Withdrawal': {
        'Fourteen days': 'Whoever signs a contract on the phone or on the internet can withdraw within 14 days without a reason. When the service has begun, the days used are paid.',
      },
      'Zahlung': {
        'Mahnung': 'Zehn Tage nach dem Termin geht eine Erinnerung hinaus, nach weiteren zehn eine Mahnung mit 5 Euro Gebühr. Nach der zweiten Mahnung ruht der Vertrag.',
        'Raten': 'Wer nicht zahlen kann, bekommt bis zu sechs Raten ohne Zinsen. Das vereinbart die Buchhaltung.',
      },
      'Price changes': {
        'Notice': 'A higher price is announced six weeks before. The customer may end the contract until the day on which it begins.',
      },
      'Leistungen': {
        'Wartung': 'Einmal im Jahr kommt ein Techniker, reinigt die Maschine und tauscht Dichtungen. Ersatzteile sind enthalten, die Anfahrt bis 50 Kilometer auch.',
        'Reaktionszeit': 'Bei einem Ausfall ist der Techniker am nächsten Werktag da, mit dem Paket Plus innerhalb von vier Stunden.',
      },
    },
  },
  {
    id: 'onboarding', title: 'New in the company', about: 'The first weeks of new employees: first day, badge, equipment, probation, buddy, training and lunch.',
    examples: ['Where do I go on my first day?', 'When do I get my badge?', 'Wie lange ist die Probezeit?'],
    documents: {
      'First day': {
        'Where and when': 'The first day begins at 9:30 at the reception in the main building. Bring your identity card and the signed papers.',
        'Badge': 'The badge is made at the reception. It opens the doors, pays the lunch, and costs 20 euros when it is lost.',
        'Equipment': 'Laptop, phone and headset lie on your desk. Whoever works from home gets them by parcel two days before.',
      },
      'Probezeit': {
        'Dauer': 'Die Probezeit dauert sechs Monate. In ihr kann jede Seite mit zwei Wochen Frist kündigen.',
        'Gespräche': 'Nach vier Wochen, drei Monaten und fünf Monaten sprechen Führungskraft und neue Kollegin darüber, wie es läuft.',
      },
      'Buddy and training': {
        'Buddy': 'Somebody from another team is your buddy for the first three months. You have lunch with them once a week, and the company pays.',
        'Must be done': 'The trainings on fire, data protection and corruption are done in the first two weeks. Each takes 40 minutes on the computer.',
      },
      'Canteen': {
        'Lunch': 'The canteen is open from 11:30 to 14:00. A meal costs 4.80 euros, and there is always one without meat.',
        'Parken': 'Parkplätze gibt es auf Deck 3. Ein Jobrad oder ein Ticket für den Bus bezuschusst die Firma mit 25 Euro im Monat.',
      },
    },
  },
  {
    id: 'press', title: 'Brand, press and social media', about: 'How the company speaks to the public: logo, colours, journalists, posts of employees, events and sponsoring.',
    examples: ['A journalist called, what do I say?', 'Where is the logo?', 'Darf ich über meine Arbeit posten?'],
    documents: {
      'Journalists': {
        'A call': 'Say friendly that the press team calls back, write down the name and the paper, and tell it to the press team at 7070. Nobody else gives an answer.',
        'Interviews': 'Only the management and people whom the press team has prepared give interviews. The text is read again before it is printed.',
      },
      'Logo und Farben': {
        'Logo': 'Das Logo liegt im Markenportal in allen Formaten. Es wird nie verzerrt, nie gedreht und nie in eine andere Farbe gesetzt.',
        'Schrift': 'Unsere Schrift heißt Mulden Sans. In Briefen und Mails wird Arial genommen, weil sie auf jedem Rechner ist.',
      },
      'Social media': {
        'Posts of employees': 'Everybody may write about their work and says that it is their own opinion. Numbers, customers and new products stay inside until they are public.',
        'Angry comments': 'An angry comment gets an answer within two hours, on weekdays. Nobody deletes one, unless it insults somebody.',
      },
      'Events and sponsoring': {
        'Sponsoring': 'We support sports clubs and schools in the region with up to 1,000 euros. The application comes before the end of September for the year after.',
        'Stand at a fair': 'The stand is booked nine months before. Give-aways come from the list, and nothing with a value over 10 euros is given away.',
      },
    },
  },
]

/** [the question, its base, the document, the section] */
export const HUNDRED: ReadonlyArray<readonly [ask: string, base: string, document: string, section: string]> = [
  ['A customer bought a jacket on 2 December and wants to give it back in January. Is that still possible?', 'refund-rules', 'Returns', 'How long'],
  ['Someone washed the shirt before sending it back. Do they get their money?', 'refund-rules', 'Returns', 'Condition'],
  ['Der Kunde findet seinen Kassenzettel nicht mehr und will die Schuhe zurückgeben', 'refund-rules', 'Returns', 'Without a receipt'],
  ['The customer paid the postman in cash. How do they get the money back?', 'refund-rules', 'Paying money back', 'To where'],
  ['Wie lange dauert es, bis der Kunde nach einer Rücksendung sein Geld hat?', 'refund-rules', 'Paying money back', 'How fast'],
  ['I want to refund 720 euros to a customer. Who has to say yes?', 'refund-rules', 'Paying money back', 'Large amounts'],
  ['The box was crushed and the lamp inside is broken. What does the customer have to send us?', 'refund-rules', 'Damaged goods', 'Damaged on the way'],
  ['Wie lange kann man einen Gutschein einlösen?', 'refund-rules', 'Gutscheine', 'Gültigkeit'],
  ['When does a parcel arrive that was ordered at noon?', 'shipping', 'Laufzeiten', 'Inland'],
  ['Wie viele Tage ist ein Paket nach Zürich unterwegs?', 'shipping', 'Laufzeiten', 'Ausland'],
  ['Can a customer on an island have it tomorrow morning?', 'shipping', 'Laufzeiten', 'Express'],
  ['Ab welchem Betrag ist der Versand kostenlos?', 'shipping', 'Versandkosten', 'Pakete'],
  ['How does a wardrobe get into the flat of the customer?', 'shipping', 'Versandkosten', 'Sperrige Ware'],
  ['Seit zwei Wochen wartet die Kundin auf ihr Päckchen. Was machen wir?', 'shipping', 'Sendung verloren', 'Nachforschung'],
  ['Which papers have to be on a parcel to Norway?', 'shipping', 'Customs', 'Papers'],
  ['Muss ein Unternehmen in London die Einfuhrsteuer selbst zahlen?', 'shipping', 'Customs', 'Who pays duty'],
  ['The coffee machine has a red lamp that does not go off', 'product-care', 'Coffee machine', 'Red light'],
  ['Kann man die Kaffeemaschine mit Essig entkalken?', 'product-care', 'Coffee machine', 'Descaling'],
  ['There is a puddle below the coffee machine every morning', 'product-care', 'Coffee machine', 'Water under it'],
  ['Der Staubsauger geht nach zehn Minuten aus, weil der Akku alt ist', 'product-care', 'Vacuum cleaner', 'Battery'],
  ['The vacuum cleaner does not pull in the dirt as it used to', 'product-care', 'Vacuum cleaner', 'Lost suction'],
  ['A customer dropped the tablet and the glass is cracked. What does it cost to repair?', 'product-care', 'Tablets', 'Broken screen'],
  ['Das Tablet eines Kunden geht nicht mehr an', 'product-care', 'Tablets', 'Does not start'],
  ['How many years do we stand up for a device?', 'product-care', 'Garantie', 'Dauer'],
  ['Ab wann darf ich im Zug in der ersten Klasse sitzen?', 'travel', 'Bahn und Flug', 'Bahn'],
  ['May I fly business to Singapore?', 'travel', 'Bahn und Flug', 'Flug'],
  ['Zahlt die Firma ein Schlafwagenabteil nach Wien?', 'travel', 'Bahn und Flug', 'Nachtzug'],
  ['How expensive may my room in London be?', 'travel', 'Hotels', 'Höchstpreise'],
  ['Which hotel bookings can I cancel for free?', 'travel', 'Hotels', 'Stornieren'],
  ['How much do I get for food when I am away for work for two days?', 'travel', 'Travel expenses', 'Meals'],
  ['Meine Dienstreise ist drei Wochen her. Kann ich die Belege noch einreichen?', 'travel', 'Travel expenses', 'How to claim'],
  ['Was bekomme ich, wenn ich mit meinem eigenen Auto zum Kunden fahre?', 'travel', 'Travel expenses', 'Own car'],
  ['I scratched the rental car in a car park. Do I have to call anybody?', 'travel', 'Mietwagen', 'Unfall'],
  ['Ich komme nicht mehr in mein Konto, das Kennwort ist weg', 'it-help', 'Passwords', 'Forgotten'],
  ['How long does a password have to be?', 'it-help', 'Passwords', 'Rules'],
  ['I sit in a hotel and cannot reach the files of the company', 'it-help', 'Network', 'VPN from home'],
  ['Ein Besucher möchte ins WLAN', 'it-help', 'Network', 'Guests'],
  ['Paper is stuck in the printer on our floor', 'it-help', 'Devices', 'Printer'],
  ['My laptop fell down and the display is black. I have a meeting in two hours', 'it-help', 'Devices', 'Broken laptop'],
  ['Ich habe mein Diensthandy im Taxi liegen lassen', 'it-help', 'Devices', 'Lost phone'],
  ['I opened the attachment of a strange mail. What now?', 'it-help', 'Verdächtige Mails', 'Schon geklickt'],
  ['Wer muss eine Bestellung über 8.000 Euro unterschreiben?', 'purchasing', 'Bestellgrenzen', 'Wer genehmigt'],
  ['How many quotes do I need for a machine for 7,000 euros?', 'purchasing', 'Bestellgrenzen', 'Angebote'],
  ['We want to buy from a company that we have never worked with', 'purchasing', 'Suppliers', 'New supplier'],
  ['Der Lieferant ist schon drei Wochen zu spät. Muss er etwas zahlen?', 'purchasing', 'Suppliers', 'Late delivery'],
  ['Where does a vendor send the bill, and what has to be on it?', 'purchasing', 'Rechnungen', 'Eingang'],
  ['Wann bezahlen wir unsere Lieferanten?', 'purchasing', 'Rechnungen', 'Zahlungsziel'],
  ['I need a second monitor and a better chair', 'purchasing', 'Office equipment', 'Screens and chairs'],
  ['Unser Team will ein neues Programm kaufen. Wer prüft das vorher?', 'purchasing', 'Office equipment', 'Software'],
  ['I start on 1 July. How much vacation do I get this year?', 'leave', 'Holidays', 'How many'],
  ['Verfallen meine freien Tage aus dem letzten Jahr?', 'leave', 'Holidays', 'Left over'],
  ['How early do I have to ask for a week off?', 'leave', 'Holidays', 'Asking for it'],
  ['Ab welchem Tag brauche ich ein Attest?', 'leave', 'Sickness', 'First day'],
  ['I got the flu during my vacation. Are those days lost?', 'leave', 'Sickness', 'Ill on holiday'],
  ['Meine Tochter hat Fieber und kann nicht in die Schule', 'leave', 'Sickness', 'Ill child'],
  ['When do I have to tell the company that I want to stay at home with the baby?', 'leave', 'Elternzeit', 'Anmelden'],
  ['Bekomme ich für meinen Umzug einen Tag frei?', 'leave', 'Sonderurlaub', 'Anlässe'],
  ['On which day is the money on my account?', 'payroll', 'Abrechnung', 'Zahltag'],
  ['Ich habe die Bank gewechselt. Was muss ich tun, damit mein Lohn ankommt?', 'payroll', 'Abrechnung', 'Neue Bankverbindung'],
  ['I got married. Do I have to send in anything for my taxes?', 'payroll', 'Abrechnung', 'Steuerklasse'],
  ['Ich habe diesen Monat zwölf Stunden länger gearbeitet. Bekomme ich die bezahlt?', 'payroll', 'Zuschläge', 'Überstunden'],
  ['What do I earn on top when I work on a Sunday?', 'payroll', 'Zuschläge', 'Nacht und Sonntag'],
  ['Ich habe im Februar gekündigt. Bekomme ich noch einen Bonus?', 'payroll', 'Bonus', 'When'],
  ['Does the company add something when I save for my pension?', 'payroll', 'Rente und Vorschuss', 'Betriebsrente'],
  ['Meine Waschmaschine ist kaputt und ich bin pleite. Kann ich einen Teil meines Lohns früher haben?', 'payroll', 'Rente und Vorschuss', 'Vorschuss'],
  ['Somebody asks for a copy of everything that we know about them. How much time do we have?', 'data-protection', 'Rechte von Personen', 'Auskunft'],
  ['A customer wants us to forget them completely, also their old invoices', 'data-protection', 'Rechte von Personen', 'Löschen'],
  ['Ich habe eine Liste mit Adressen an die falsche Firma geschickt', 'data-protection', 'Data breach', 'What to do'],
  ['How long may we keep the CV of somebody whom we did not hire?', 'data-protection', 'Aufbewahrung', 'Bewerbungen'],
  ['Wer darf sich die Bilder der Überwachungskamera anschauen?', 'data-protection', 'Aufbewahrung', 'Videoaufnahmen'],
  ['May we send advertising by mail to everybody who has ordered something?', 'data-protection', 'Consent', 'Newsletter'],
  ['Eine Agentur in den USA soll unsere Kundendaten auswerten. Geht das?', 'data-protection', 'Weitergabe', 'Auftragsverarbeiter'],
  ['Can my 17-year-old trainee drive the stacker?', 'safety', 'Forklift', 'Who may drive'],
  ['Wie schnell darf der Stapler in der Halle fahren?', 'safety', 'Forklift', 'Speed'],
  ['How heavy may a box be that I carry alone?', 'safety', 'Lifting', 'Weights'],
  ['Zahlt mir jemand die Schuhe mit Stahlkappe?', 'safety', 'Arbeitskleidung', 'Schuhe'],
  ['A colleague has cut their hand badly. Whom do I call?', 'safety', 'Accident and fire', 'Somebody is hurt'],
  ['Es brennt im Lager. Wohin gehen alle?', 'safety', 'Accident and fire', 'Fire'],
  ['What do we do with a swollen battery?', 'safety', 'Dangerous goods', 'Batteries'],
  ['Was kostet die große Kaffeemaschine?', 'prices', 'Price list', 'Coffee machines'],
  ['How much is the tablet with more memory?', 'prices', 'Price list', 'Tablets'],
  ['May I give an unhappy customer 15 percent off?', 'prices', 'Discounts', 'Who decides'],
  ['Im Laden nebenan ist das gleiche Gerät 20 Euro billiger. Gehen wir mit?', 'prices', 'Discounts', 'Price of another shop'],
  ['A company wants sixty lamps. What do they pay less?', 'prices', 'Firmenkunden', 'Staffel'],
  ['Does a kindergarten get a special price?', 'prices', 'Firmenkunden', 'Schulen und Vereine'],
  ['Bis wann kann ein Kunde aus seinem Wartungsvertrag heraus?', 'contracts', 'Kündigung', 'Frist'],
  ['Is a mail enough to end the coffee subscription?', 'contracts', 'Kündigung', 'Form'],
  ['Der Kunde ist gestorben. Was wird aus seinem Vertrag?', 'contracts', 'Kündigung', 'Vorzeitig'],
  ['Someone signed on the phone last week and has changed their mind', 'contracts', 'Withdrawal', 'Fourteen days'],
  ['Die Kundin hat zweimal nicht auf die Mahnung reagiert. Läuft der Vertrag weiter?', 'contracts', 'Zahlung', 'Mahnung'],
  ['The machine of a customer with a maintenance contract is down. When does the technician come?', 'contracts', 'Leistungen', 'Reaktionszeit'],
  ['Wo muss ich mich am ersten Arbeitstag melden?', 'onboarding', 'First day', 'Where and when'],
  ['I lost the card that opens the doors. What does a new one cost?', 'onboarding', 'First day', 'Badge'],
  ['How much notice do I have to give in my first months?', 'onboarding', 'Probezeit', 'Dauer'],
  ['Welche Schulungen muss ich am Anfang machen?', 'onboarding', 'Buddy and training', 'Must be done'],
  ['Was kostet das Mittagessen in der Kantine?', 'onboarding', 'Canteen', 'Lunch'],
  ['Eine Zeitung ruft an und will etwas über die Entlassungen wissen', 'press', 'Journalists', 'A call'],
  ['Can I print our logo in green?', 'press', 'Logo und Farben', 'Logo'],
  ['Darf ich auf LinkedIn von meinem Projekt erzählen?', 'press', 'Social media', 'Posts of employees'],
  ['The football club of my son asks whether we pay for the shirts', 'press', 'Events and sponsoring', 'Sponsoring'],
]
