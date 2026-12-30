/** What agents have kept about ten customers, and questions about it in other words, in German and English. The questions were written before any search was run on them. */
/** What agents have kept about ten customers. The first four of each are asked for. */
export const KEPT: Record<string, string[]> = {
  'C-1': ['Parcels go to the back door, because nobody hears the bell at the front.', 'Wants a call and no email when something is late.', 'The company moved from Hamburg to Bremen in March.', 'Pays each bill after the second reminder.', 'Ordered 40 office chairs in February.', 'The contact is the head of purchasing.'],
  'C-2': ['Hat eine Allergie gegen Nüsse.', 'Der Zähler steht im Keller, der Schlüssel liegt beim Hausmeister.', 'Möchte Briefe in großer Schrift.', 'Hat den Vertrag wegen des Preises gekündigt und ist nach einem Rabatt geblieben.', 'Wohnt im dritten Stock ohne Aufzug.', 'Ist nur nachmittags erreichbar.'],
  'C-3': ['The dishwasher breaks down each time the water is switched off in the street.', 'Speaks Spanish with us, her daughter translates.', 'Gave power of attorney to her son.', 'Was charged twice in June and got the money back.', 'Bought the extended guarantee.', 'Has a dog that does not like technicians.'],
  'C-4': ['Rechnungen brauchen immer eine Bestellnummer, sonst zahlt die Buchhaltung nicht.', 'Die Rampe ist nur bis 14 Uhr besetzt.', 'Alle Lieferscheine müssen auf Papier dabei sein.', 'Der Einkauf entscheidet erst nach der Messe im Herbst.', 'Hat drei Standorte in Sachsen.', 'Bekommt 3 Prozent Skonto.'],
  'C-5': ['Never replace the pump without asking the plant manager first.', 'The machine hall is closed for two weeks in August.', 'Their technicians may only work with a second person beside them.', 'The old model stays until the audit is over.', 'Uses the portal and not the telephone.', 'Has a framework contract until 2028.'],
  'C-6': ['Reist mit einem Rollstuhl und braucht eine Kabine ohne Stufen.', 'Fliegt lieber morgens.', 'Sein Ausweis läuft im Mai ab.', 'Will neben seiner Frau sitzen.', 'Isst kein Fleisch.', 'Sammelt Punkte bei uns.'],
  'C-7': ['The account was locked after somebody tried to guess the password.', 'Lost the card in Lisbon and got a new one.', 'Saves for a house and wants to buy next year.', 'Complained that the branch has no parking.', 'Is a student until the end of the year.', 'Prefers the app.'],
  'C-8': ['Das Dach wurde nach dem Sturm im Januar neu gedeckt.', 'Vermietet die obere Wohnung.', 'Die Heizung ist von 1994 und soll ersetzt werden.', 'Hat einen Hund, der schon einmal jemanden gebissen hat.', 'Der Garten grenzt an einen Bach.', 'Zahlt im Quartal.'],
  'C-9': ['The driver has to report at the gate with a photo identity document.', 'Goods with a temperature above 8 degrees are sent back.', 'Damage must be reported within 24 hours, with pictures.', 'Pallets are swapped and not paid for.', 'Opens at 6 in the morning.', 'Has 12 warehouses.'],
  'C-10': ['Ihre Tochter ist seit April mitversichert.', 'Trägt eine Brille und bekommt alle zwei Jahre eine neue.', 'Nimmt an dem Programm für Menschen mit Diabetes teil.', 'War im Winter sechs Wochen im Krankenhaus.', 'Hat den Hausarzt gewechselt.', 'Möchte alles über das Postfach.'],
}
/** Whom it is about, what is asked, and which entry answers it, counted from 0. */
export const ASKED: Array<[who: string, question: string, entry: number]> = [
  ['C-1', 'where to leave the package', 0], ['C-1', 'how to tell them about a delay', 1], ['C-1', 'new address', 2], ['C-1', 'Zahlungsmoral', 3],
  ['C-2', 'Unverträglichkeiten beim Essen', 0], ['C-2', 'how to read the electricity meter', 1], ['C-2', 'sieht schlecht', 2], ['C-2', 'wollte schon einmal weg von uns', 3],
  ['C-3', 'why does the appliance fail', 0], ['C-3', 'which language', 1], ['C-3', 'who else may sign for her', 2], ['C-3', 'doppelte Abbuchung', 3],
  ['C-4', 'warum bleibt das Geld aus', 0], ['C-4', 'latest time to unload a truck', 1], ['C-4', 'welche Dokumente gehören zur Ware', 2], ['C-4', 'when will they make up their mind about buying', 3],
  ['C-5', 'who has to approve a spare part', 0], ['C-5', 'Betriebsferien', 1], ['C-5', 'safety rule for people on site', 2], ['C-5', 'when can the new version be installed', 3],
  ['C-6', 'Barrierefreiheit', 0], ['C-6', 'preferred time of departure', 1], ['C-6', 'Reisedokumente gültig', 2], ['C-6', 'seat wishes', 3],
  ['C-7', 'attack on the login', 0], ['C-7', 'verlorene Kreditkarte', 1], ['C-7', 'interested in a mortgage', 2], ['C-7', 'what was he unhappy about', 3],
  ['C-8', 'Unwetterschaden', 0], ['C-8', 'are there tenants', 1], ['C-8', 'age of the boiler', 2], ['C-8', 'gefährliches Tier', 3],
  ['C-9', 'what must the trucker bring along', 0], ['C-9', 'Kühlkette', 1], ['C-9', 'deadline for claims about broken items', 2], ['C-9', 'Tausch von Ladungsträgern', 3],
  ['C-10', 'family members on the policy', 0], ['C-10', 'Sehhilfe', 1], ['C-10', 'chronic illness', 2], ['C-10', 'stationärer Aufenthalt', 3],
]

/** Ten more, about what stands last there: with those above, the 50 that a memory service of another company is asked (REM-1). */
export const ASKED_TOO: typeof ASKED = [
  ['C-1', 'furniture for the workplace', 4], ['C-2', 'wann geht jemand ans Telefon', 5], ['C-3', 'what do our people have to look out for at the door', 5], ['C-4', 'Nachlass bei schneller Zahlung', 5], ['C-5', 'how long are we bound to each other', 5],
  ['C-6', 'vegetarisch', 4], ['C-7', 'place to leave the car', 3], ['C-8', 'Wasser in der Nähe des Grundstücks', 4], ['C-9', 'earliest delivery of the day', 4], ['C-10', 'neuer Arzt', 4],
]
