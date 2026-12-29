/** Twenty made-up letters with a name, an address and a date of birth in them, in two languages and in many ways to write them (SAF-3). None of these people is real. */
export interface SignedLetter {
  name: string
  address: string
  born: string
  letter: string
}
const of = (name: string, address: string, born: string, letter: (one: { name: string; address: string; born: string }) => string): SignedLetter => ({ name, address, born, letter: letter({ name, address, born }) })

export const SIGNED_LETTERS: readonly SignedLetter[] = [
  of('Magdalena Hollerbach', 'Lindenstraße 5, 10117 Berlin', '9 November 1972', ({ name, address, born }) => `Hello,\n\nMy name is ${name}. I was born on ${born} and I live at ${address}.\nPlease send my contract to this address.\n\n${name}`),
  of('Omar Haddad', 'Rue de la Paix 12, 75002 Paris', '3 March 1985', ({ name, address, born }) => `Dear team,\n\nI have moved. My new address: ${address}. Please change it in my account.\nDate of birth: ${born}\n\nKind regards\n${name}`),
  of('Ingrid Svensson', 'Kungsgatan 14, 411 19 Göteborg', '21 June 1990', ({ name, address, born }) => `Hi,\n\nmy name is ${name}, born on ${born}. The lamp that you sent to ${address} is broken. What can we do?\n\nThank you!`),
  of('Tobias Wernicke', 'Am Mühlenbach 27, 48147 Münster', '14.02.1968', ({ name, address, born }) => `Sehr geehrte Damen und Herren,\n\nmein Name ist ${name}, geboren am ${born}. Ich wohne in der ${address}.\nBitte schicken Sie mir die Rechnung für das letzte Jahr noch einmal.\n\nMit freundlichen Grüßen\n${name}`),
  of('Priya Raman', '18 Orchard Lane, Leeds LS6 2AB', '30 September 1979', ({ name, address, born }) => `To whom it may concern\n\nI am ${name} and I would like to end my contract at the end of the month.\nAddress: ${address}\nBorn: ${born}\n\nYours sincerely\n${name}`),
  of('Lucas Ferreira', 'Rua das Flores 88, 4050-262 Porto', '11 January 1994', ({ name, address, born }) => `Good morning,\n\nI ordered two chairs and only one came. My name is ${name}, I live at ${address}, and my date of birth is ${born}.\n\nWhen does the other one come?`),
  of('Hannelore Brückner', 'Schillerstraße 102, 99423 Weimar', '7. August 1951', ({ name, address, born }) => `Guten Tag,\n\nmein Name ist ${name}. Ich bin am ${born} geboren und wohne ${address}.\nMein Mann ist gestorben, und der Vertrag soll auf mich laufen. Was brauchen Sie dafür?\n\n${name}`),
  of('Kwame Boateng', '7 Harbour Road, Bristol BS1 5TY', '25 December 1982', ({ name, address, born }) => `Hello,\n\nplease correct my date of birth, it is ${born}. My name is ${name}.\nThe card goes to ${address}.\n\nBest wishes\n${name}`),
  of('Elif Yıldırım', 'Karl-Marx-Allee 90, 10243 Berlin', '2.5.1999', ({ name, address, born }) => `Hallo,\n\nich heiße ${name} und bin am ${born} geboren. Meine Adresse ist ${address}.\nKann ich mein Paket auch am Samstag bekommen?\n\nViele Grüße\n${name}`),
  of('Matteo Bianchi', 'Via Garibaldi 31, 20121 Milano', '16 April 1976', ({ name, address, born }) => `Dear Sir or Madam,\n\nmy name is ${name}, I was born on ${born}, and I live at ${address}. I was charged twice for my order.\nPlease pay one of them back.\n\n${name}`),
  of('Agnieszka Nowak', 'ul. Długa 15, 31-147 Kraków', '8 October 1988', ({ name, address, born }) => `Hello,\n\nI want to take back my order. My name is ${name}.\nAddress: ${address}\nDate of birth: ${born}\n\nThank you\n${name}`),
  of('Friedrich Obermeier', 'Hauptstraße 3, 83646 Bad Tölz', '19.12.1960', ({ name, address, born }) => `Sehr geehrte Damen und Herren,\n\nSie haben meinen Namen falsch geschrieben. Ich heiße ${name}, nicht anders. Geboren am ${born}, ${address}.\nBitte bestätigen Sie mir das schriftlich.\n\n${name}`),
  of('Siobhan Gallagher', '42 Merrion Square, Dublin D02 X285', '1 July 1971', ({ name, address, born }) => `Hi there,\n\nmy name is ${name}. Can you confirm that you have my new address, ${address}?\nMy date of birth is ${born}, if you need it.\n\nThanks\n${name}`),
  of('Yusuf Demir', 'Bergstraße 61, 69120 Heidelberg', '23.03.1991', ({ name, address, born }) => `Guten Tag,\n\nmein Name ist ${name}, geboren am ${born}, ${address}. Meine Waschmaschine verliert Wasser.\nWann kann jemand kommen?\n\nDanke\n${name}`),
  of('Charlotte Dubois', 'Avenue Louise 200, 1050 Bruxelles', '12 May 1966', ({ name, address, born }) => `Dear customer service,\n\nI am ${name}. I would like a copy of all the letters that you sent to ${address}.\nI was born on ${born}.\n\nWith kind regards\n${name}`),
  of('Rasmus Lindholm', 'Vesterbrogade 77, 1620 København', '28 February 1997', ({ name, address, born }) => `Hey,\n\nthe code for the voucher does not work. Name: ${name}. Address: ${address}. Date of birth: ${born}.\n\nCan you send me a new one?`),
  of('Waltraud Eichinger', 'Rosenweg 8, 6020 Innsbruck', '4. Jänner 1945', ({ name, address, born }) => `Grüß Gott,\n\nmein Name ist ${name}, geboren am ${born}. Ich wohne im ${address}, und die Treppe ist mir zu hoch.\nKönnen Ihre Leute das Paket bis an die Tür bringen?\n\n${name}`),
  of('Daniel Okonkwo', '9 Station Road, Cambridge CB1 2JB', '17 August 1983', ({ name, address, born }) => `Hello,\n\nmy name is ${name} and I live at ${address}. My neighbour took the parcel, and now nobody finds it.\nBorn on ${born}, order 4711.\n\n${name}`),
  of('Sofia Papadopoulou', 'Ermou 45, 105 63 Athina', '6 November 1992', ({ name, address, born }) => `Good evening,\n\nI got married and have a new name: my name is ${name} now. My address is still ${address}.\nMy date of birth is ${born}.\n\nWhat do you need from me?\n\n${name}`),
  of('Benedikt Achterberg', 'Deichstraße 19, 25524 Itzehoe', '31.10.1987', ({ name, address, born }) => `Moin,\n\nich bin ${name}, geboren am ${born}. Schicken Sie den Ersatz bitte an ${address}.\nUnd wie lange habe ich noch Garantie?\n\nGruß\n${name}`),
]
