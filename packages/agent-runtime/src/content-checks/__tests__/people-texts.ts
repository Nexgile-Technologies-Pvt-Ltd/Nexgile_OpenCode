/**
 * The test set of SAF-3: 1,000 made-up texts in German, English, French and Spanish, a third of them without a person. They are of the kinds
 * that a business receives and writes: letters, minutes, tickets, tables, forms, answers of a system, contracts, chats, specifications.
 * Every person, street and company in them is made up, and the same seed gives the same texts on every machine.
 *
 * The model never saw these sentences: it was trained on other texts by other hands (`scripts/personal-data/meaning`). When one is not found,
 * repair the rules or the training with other sentences than these, or the numbers say nothing any more.
 */
import { Maker, randomFrom } from './test-set.ts'

export type PeopleLanguage = 'de' | 'en' | 'fr' | 'es'
export type Personal = 'name' | 'address' | 'birth_date' | 'user_name'

export interface PeopleText {
  id: string
  language: PeopleLanguage
  text: string
  expected: Array<{ kind: Personal; start: number; end: number }>
}

interface World {
  first: readonly string[]
  family: readonly string[]
  /** `#` is the number of the house. */
  streets: readonly string[]
  /** With their postal codes. */
  towns: readonly string[]
  companies: readonly string[]
  products: readonly string[]
  months: readonly string[]
}

const WORLDS: Readonly<Record<PeopleLanguage, World>> = {
  de: {
    first: ['Petra', 'Jürgen', 'Anneliese', 'Mehmet', 'Katharina', 'Lars', 'Ute', 'Björn', 'Swetlana', 'Karl-Heinz', 'Friederike', 'Yusuf', 'Hannelore', 'Tim', 'Rosa', 'Wolfgang', 'Aylin', 'Detlef', 'Noor', 'Ernst'],
    family: ['Klein', 'Hollerbach', 'Öztürk', 'Sommer', 'Brandtner', 'von Rabenau', 'Grünwald', 'Kowalski', 'Lange', 'Schütte-Wilke', 'Kaiser', 'Pfeffer', 'Strohmeier', 'Vogt', 'Nguyen', 'Ziegenhals', 'Koch', 'Wrobel', 'Winter', 'Dießelhorst'],
    streets: ['Lindenstraße #', 'Am Alten Markt #', 'Ahornweg #', 'Kaiser-Friedrich-Str. #', 'Rosengasse #', 'Hinter den Höfen #', 'Bahnhofstr. #', 'Karl-Marx-Allee #', 'Mühlenplatz #', 'Uferpromenade #'],
    towns: ['24103 Kiel', '50667 Köln', '01067 Dresden', '99084 Erfurt', '78462 Konstanz', '1010 Wien', '8001 Zürich', '66111 Saarbrücken', '06108 Halle (Saale)', '61348 Bad Homburg'],
    companies: ['Nordlicht Versand GmbH', 'Hansa Kessel AG', 'Autohaus Birkenfeld KG', 'Stadtwerke Lohberg', 'Ostsee Reederei'],
    products: ['WarmTherm 300', 'Kontomodell Plus', 'Alpina Rucksack', 'Tarif Klassik', 'EasyScan'],
    months: ['Januar', 'Februar', 'März', 'April', 'Mai', 'Juni', 'Juli', 'August', 'September', 'Oktober', 'November', 'Dezember'],
  },
  en: {
    first: ['Oliver', 'Priya', 'Rose', 'Will', 'Siobhan', 'Marcus', 'Grace', 'Tunde', 'Eleanor', 'Jamal', 'Harriet', 'Mei', 'Dominic', 'Faith', 'Callum', 'Ingrid', 'Rahul', 'Beth', 'Winston', 'Zara'],
    family: ['Bennett', "O'Malley", 'Whitcombe', 'Okonkwo', 'Young', 'Hartley-Reed', 'Ramaswamy', 'Baker', 'Fitzgerald', 'Lindqvist', 'Bishop', 'Thornbury', 'Castellano', 'Price', 'McAllister', 'Underhill', 'Chandra', 'Fox', 'Delacroix', 'Stone'],
    streets: ['# Marlowe Road', '# High Street', '# Old Mill Lane', '# Kestrel Avenue', '# St John’s Terrace', '# West 3rd Street', '# Harbour View', '# Church Close', '# Elmwood Drive', '# Station Approach'],
    towns: ['Bristol BS3 4QT', 'Leeds LS1 4DY', 'London SW1A 2AA', 'Cardiff CF10 1EP', 'Austin, TX 78701', 'Portland, OR 97205', 'Springfield, IL 62704', 'Edinburgh EH1 1YZ', 'Dublin D02 X285', 'Norwich NR2 1TF'],
    companies: ['Harbour Freight Lines Ltd', 'Copperfield Insurance', 'Blue Heron Bank', 'Union Dental Supplies Inc.', 'Westgate Council'],
    products: ['Everyday Saver Account', 'TrailMaster Boots', 'Quick Claim', 'Aurora Heater', 'PrintJet 40'],
    months: ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'],
  },
  fr: {
    first: ['Camille', 'Jean-Baptiste', 'Aurélie', 'Moussa', 'Chloé', 'Étienne', 'Fatima', 'Gérard', 'Solène', 'Marc', 'Inès', 'Olivier', 'Bérengère', 'Karim', 'Lucie', 'Henri', 'Nadia', 'Théo', 'Violette', 'Yann'],
    family: ['Petit', 'Fontanelle', 'Leblanc', 'Diallo', 'de la Tour', 'Marchand', 'Dubreuil', 'Roche', 'Bensaïd', 'Le Goff', 'Boulanger', 'Vasseur', 'Charpentier', "d'Arcourt", 'Nguyen', 'Legrand', 'Pasquier', 'Rousselot', 'Blanc', 'Garnier'],
    streets: ['# rue des Tanneurs', '# avenue Victor-Hugo', '# bis, boulevard de la Liberté', '# place du Marché', '# chemin des Vignes', '# impasse des Lilas', '# quai de la Loire', '#, rue Jean Moulin', '# allée des Érables', '# route de Lyon'],
    towns: ['69002 Lyon', '75011 Paris', '35000 Rennes', '13001 Marseille', '44000 Nantes', '67000 Strasbourg', '33800 Bordeaux', '59000 Lille', '06000 Nice', '1204 Genève'],
    companies: ['Transports Beaulieu SARL', 'Banque du Littoral', 'Mutuelle Horizon', 'Établissements Verdier SA', 'Mairie de Clairville'],
    products: ['Livret Avenir', 'Forfait Essentiel', 'Chaudière Hélios', 'Assurance Habitation Confort', 'Carte Azur'],
    months: ['janvier', 'février', 'mars', 'avril', 'mai', 'juin', 'juillet', 'août', 'septembre', 'octobre', 'novembre', 'décembre'],
  },
  es: {
    first: ['Lucía', 'José Luis', 'Carmen', 'Íñigo', 'Marta', 'Abdel', 'Rocío', 'Fernando', 'Ainhoa', 'Pablo', 'Consuelo', 'Jordi', 'Mercedes', 'Álvaro', 'Ximena', 'Gonzalo', 'Paz', 'Hugo', 'Soledad', 'Tomás'],
    family: ['García Molina', 'Rubio', 'Etxeberria', 'de la Fuente', 'Campos', 'Núñez Prieto', 'Iglesias', 'Calvo Rey', 'Benítez', 'Castellanos', 'Moreno', 'Ferrer Vidal', 'Quiroga', 'Blanco', 'Zubiri', 'Santos Peña', 'Marín', 'Villalobos', 'Guerrero', 'Salgado Ruiz'],
    streets: ['Calle Mayor, #', 'C/ de los Olivos #, 2.º B', 'Avenida de la Constitución #', 'Plaza de España, #', 'Paseo del Prado #', 'Calle Doctor Fleming #, 4º izq.', 'Ronda de Sant Pere, #', 'Camino Viejo #', 'Avda. Libertad #', 'Travesía del Horno #'],
    towns: ['28013 Madrid', '08010 Barcelona', '41001 Sevilla', '46002 Valencia', '48009 Bilbao', '29015 Málaga', '50003 Zaragoza', '15001 A Coruña', '03001 Alicante', '37002 Salamanca'],
    companies: ['Transportes Alborada S.L.', 'Banco del Sur', 'Seguros Horizonte', 'Talleres Navarro e Hijos', 'Ayuntamiento de Villarreal'],
    products: ['Cuenta Nómina', 'Caldera Solar 20', 'Tarifa Básica', 'Seguro Hogar Total', 'Botas Sierra'],
    months: ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'],
  },
}

/**
 * `{n}` a whole name, `{s}` the family name behind a title, `{f}` the first name, `{N}` in capitals, `{l}` as `Family, First`; with a number
 * the same person again. `{a}` an address on one line, `{A}` on two, `{b}` a date of birth, `{u}` a user name. The rest is nobody's: `{c}` a
 * company, `{p}` a product, `{d}` a day, `{o}` a number, `{m}` an amount.
 */
const WITH: Readonly<Record<PeopleLanguage, readonly string[]>> = {
  de: [
    'Sehr geehrte Damen und Herren,\n\nhiermit widerrufe ich den Kaufvertrag über den {p} vom {d}. Bitte erstatten Sie mir {m} auf mein Konto.\n\nMit freundlichen Grüßen\n{n}\n{A}',
    'Sehr geehrter Herr {s},\n\nvielen Dank für Ihre Nachricht. Ihr Vertrag mit der Nummer {o} läuft zum {d} aus. Frau {s} aus unserer Fachabteilung ruft Sie dazu an.\n\nIhre {c}',
    'Sehr geehrte Frau {s1}, wir haben Ihre neue Anschrift {a} gespeichert. Die Rechnung {o} geht an {n1}.',
    'Hallo {f}, kannst du heute noch das Angebot für {n} fertig machen? Danke, {f}',
    'Protokoll der Besprechung vom {d}\nTeilnehmer: {n}, {n}, {n1}\nTOP 1: {n1} berichtet über den Stand beim {p}.\nTOP 2: Herr {s} klärt die offenen Punkte mit der {c}.',
    'Name: {n}\nGeburtsdatum: {b}\nAnschrift: {a}\nKundennummer: {o}\nTarif: {p}',
    'Antragsteller: {l}\ngeb. am {b}\nwohnhaft {a}\nBeantragt wird die Übernahme der Kosten von {m}.',
    'Der Mieter {n}, geboren am {b}, zieht zum {d} aus der Wohnung {a} aus.',
    'Ticket {o}: Benutzer {u} kann sich seit gestern nicht mehr anmelden. Zurückgerufen von {n}.',
    'Zwischen der {c} und {n}, {a}, wird folgender Vertrag geschlossen.',
    'VERSICHERTE PERSON: {N}\nGEBURTSDATUM: {b}\nVERTRAG: {o}',
    'Laut {n} wurde die Ware am {d} beschädigt geliefert, der Fahrer hieß {s}. Schaden: {m}.',
    '| Mitarbeiter | Abteilung | Eintritt |\n| --- | --- | --- |\n| {n} | Einkauf | {d} |\n| {n} | Vertrieb | {d} |\n| {n} | Lager | {d} |',
    '{"kunde": {"name": "{n}", "strasse_und_ort": "{a}", "benutzername": "{u}"}, "auftrag": "{o}"}',
    'Kunde;Ort;Betrag\n{l};Kiel;{m}\n{l};Köln;{m}',
    'Am Telefon war eine Frau {s1}. Sie sagt, dass ihr Mann {n} den {p} nie bestellt hat. Frau {s1} bittet um Rückruf.',
    'Lieferadresse:\n{n}\n{A}\n\nRechnungsadresse: {a}',
    'Gemäß Gutachten von Dr. {n} vom {d} ist die Patientin {n1} ({b}) arbeitsfähig. Frau {s1} hat zugestimmt.',
    'von: {n}\nan: Schadenabteilung\n\nMein Nachbar {n} hat gesehen, wie das Auto gegen den Zaun fuhr. Es war am {d} vor dem Haus {a}.',
    'Vollmacht: Ich, {n}, bevollmächtige meine Tochter {n}, mich gegenüber der {c} zu vertreten.',
    'Reisekosten {n}: Bahn {m}, Hotel {m}. Genehmigt durch {n}.',
    'Bitte die Unterlagen an {n}, {a} schicken, nicht an die alte Adresse.',
    'Login: {u}\nVerantwortlich: {n}\nLetzte Änderung: {d}',
    'Herr und Frau {s} haben am {d} angerufen. Sie warten seit drei Wochen auf den {p}.',
    'Die Prüfung ergab, dass {n} die Rechnung {o} über {m} zweimal bezahlt hat. {f} kümmert sich um die Gutschrift.',
  ],
  en: [
    'Dear Sir or Madam,\n\nI wish to cancel my order {o} for the {p}. Please refund {m} to my account.\n\nYours faithfully,\n{n}\n{A}',
    'Dear Ms {s},\n\nThank you for your letter of {d}. Your policy {o} ends next month. Mr {s} from our claims team will call you.\n\n{c}',
    'Hi {f}, could you finish the quote for {n} today? Thanks, {f}',
    'Minutes of the meeting on {d}\nPresent: {n}, {n1} and {n}\n1. {n1} reported on the {p}.\n2. Mr {s} will talk to {c}.',
    'Full name: {n}\nDate of birth: {b}\nAddress: {a}\nCustomer number: {o}\nProduct: {p}',
    'Applicant: {l}\nDOB: {b}\nHome address: {a}\nAmount claimed: {m}',
    'The tenant, {n}, born on {b}, will leave the flat at {a} on {d}.',
    'Ticket {o}: user {u} cannot log in since yesterday. Called back by {n}.',
    'This agreement is made between {c} and {n} of {a}.',
    'PATIENT: {N}\nDATE OF BIRTH: {b}\nREFERENCE: {o}',
    'According to {n}, the goods arrived damaged on {d}. The driver was called {n}. The loss is {m}.',
    '| Employee | Team | Start |\n| --- | --- | --- |\n| {n} | Purchasing | {d} |\n| {n} | Sales | {d} |\n| {n} | Warehouse | {d} |',
    '{"customer": {"name": "{n}", "address": "{a}", "username": "{u}"}, "order": "{o}"}',
    'customer,town,amount\n"{l}",Leeds,{m}\n"{l}",Cardiff,{m}',
    'A Mrs {s1} was on the phone. She says that her husband {n} never ordered the {p}. Mrs {s1} would like a call back.',
    'Ship to:\n{n}\n{A}\n\nBill to: {a}',
    'Dr {n} examined {n1} ({b}) on {d}. Ms {s1} is fit for work.',
    'From: {n}\nTo: Claims\n\nMy neighbour {n} saw the car hit the fence outside {a} on {d}.',
    'I, {n}, authorise my daughter {n} to act for me towards {c}.',
    'Expenses for {n}: train {m}, hotel {m}. Approved by {n}.',
    'Please send the documents to {n}, {a}, and not to the old address.',
    'Login: {u}\nOwner: {n}\nLast change: {d}',
    'Mr and Mrs {s} called on {d}. They have been waiting for the {p} for three weeks.',
    'The review shows that {n} paid invoice {o} for {m} twice. {f} will send the credit note.',
    'We met {f1} at the branch. {n1} has banked with us since 2011 and now lives at {a}.',
  ],
  fr: [
    'Madame, Monsieur,\n\nJe souhaite résilier mon contrat {o} pour le {p}. Merci de me rembourser {m}.\n\nCordialement,\n{n}\n{A}',
    'Chère Madame {s},\n\nNous vous remercions de votre courrier du {d}. Votre contrat {o} prend fin le mois prochain. M. {s} vous appellera.\n\n{c}',
    'Bonjour {f}, peux-tu terminer le devis pour {n} aujourd’hui ? Merci, {f}',
    'Compte rendu de la réunion du {d}\nPrésents : {n}, {n1} et {n}\n1. {n1} présente le {p}.\n2. M. {s} contactera {c}.',
    'Nom et prénom : {n}\nDate de naissance : {b}\nAdresse : {a}\nNuméro de client : {o}\nProduit : {p}',
    'Demandeur : {l}\nné le {b}\ndomicilié {a}\nMontant demandé : {m}',
    'Le locataire, {n}, né le {b}, quittera le logement situé {a} le {d}.',
    'Ticket {o} : l’utilisateur {u} ne peut plus se connecter depuis hier. Rappelé par {n}.',
    'Entre {c} et {n}, demeurant {a}, il est convenu ce qui suit.',
    'ASSURÉ : {N}\nDATE DE NAISSANCE : {b}\nCONTRAT : {o}',
    'Selon {n}, la marchandise est arrivée abîmée le {d}. Le chauffeur s’appelait {n}. Le dommage est de {m}.',
    '| Salarié | Service | Entrée |\n| --- | --- | --- |\n| {n} | Achats | {d} |\n| {n} | Ventes | {d} |\n| {n} | Entrepôt | {d} |',
    '{"client": {"nom": "{n}", "adresse": "{a}", "identifiant": "{u}"}, "commande": "{o}"}',
    'client;ville;montant\n{l};Lyon;{m}\n{l};Nantes;{m}',
    'Une dame a téléphoné, Mme {s1}. Elle dit que son mari {n} n’a jamais commandé le {p}. Mme {s1} souhaite être rappelée.',
    'Adresse de livraison :\n{n}\n{A}\n\nAdresse de facturation : {a}',
    'Le docteur {n} a examiné {n1} ({b}) le {d}. Mme {s1} peut reprendre le travail.',
    'De : {n}\nÀ : service sinistres\n\nMon voisin {n} a vu la voiture heurter la clôture devant le {a} le {d}.',
    'Je soussignée {n} donne procuration à ma fille {n} pour me représenter auprès de {c}.',
    'Frais de {n} : train {m}, hôtel {m}. Validé par {n}.',
    'Merci d’envoyer les documents à {n}, {a}, et non à l’ancienne adresse.',
    'Identifiant : {u}\nResponsable : {n}\nDernière modification : {d}',
    'M. et Mme {s} ont appelé le {d}. Ils attendent le {p} depuis trois semaines.',
    'Le contrôle montre que {n} a payé deux fois la facture {o} de {m}. {f} enverra l’avoir.',
    'Nous avons reçu {n1} à l’agence. {f1} habite maintenant {a}.',
  ],
  es: [
    'Estimados señores:\n\nDeseo cancelar mi pedido {o} de {p}. Les ruego que me devuelvan {m}.\n\nAtentamente,\n{n}\n{A}',
    'Estimada señora {s}:\n\nGracias por su carta del {d}. Su póliza {o} termina el mes que viene. El señor {s} la llamará.\n\n{c}',
    'Hola {f}, ¿puedes terminar hoy el presupuesto para {n}? Gracias, {f}',
    'Acta de la reunión del {d}\nAsistentes: {n}, {n1} y {n}\n1. {n1} informa sobre {p}.\n2. El Sr. {s} hablará con {c}.',
    'Nombre y apellidos: {n}\nFecha de nacimiento: {b}\nDirección: {a}\nNúmero de cliente: {o}\nProducto: {p}',
    'Solicitante: {l}\nnacido el {b}\ncon domicilio en {a}\nImporte solicitado: {m}',
    'El inquilino, {n}, nacido el {b}, dejará el piso de {a} el {d}.',
    'Incidencia {o}: el usuario {u} no puede entrar desde ayer. Le devolvió la llamada {n}.',
    'Entre {c} y {n}, con domicilio en {a}, se acuerda lo siguiente.',
    'ASEGURADO: {N}\nFECHA DE NACIMIENTO: {b}\nCONTRATO: {o}',
    'Según {n}, la mercancía llegó dañada el {d}. El conductor se llamaba {n}. El daño es de {m}.',
    '| Empleado | Departamento | Alta |\n| --- | --- | --- |\n| {n} | Compras | {d} |\n| {n} | Ventas | {d} |\n| {n} | Almacén | {d} |',
    '{"cliente": {"nombre": "{n}", "direccion": "{a}", "usuario": "{u}"}, "pedido": "{o}"}',
    'cliente;ciudad;importe\n{l};Madrid;{m}\n{l};Bilbao;{m}',
    'Llamó una tal señora {s1}. Dice que su marido {n} nunca pidió {p}. La señora {s1} quiere que la llamen.',
    'Enviar a:\n{n}\n{A}\n\nDatos de facturación: {a}',
    'El doctor {n} examinó a {n1} ({b}) el {d}. La Sra. {s1} puede volver al trabajo.',
    'De: {n}\nPara: Siniestros\n\nMi vecino {n} vio cómo el coche golpeó la valla delante de {a} el {d}.',
    'Yo, {n}, autorizo a mi hija {n} a representarme ante {c}.',
    'Gastos de {n}: tren {m}, hotel {m}. Aprobado por {n}.',
    'Por favor, envíen los documentos a {n}, {a}, y no a la dirección antigua.',
    'Usuario: {u}\nResponsable: {n}\nÚltimo cambio: {d}',
    'Los señores {s} llamaron el {d}. Esperan {p} desde hace tres semanas.',
    'La revisión muestra que {n} pagó dos veces la factura {o} de {m}. {f} enviará el abono.',
    'Atendimos a {n1} en la oficina. {f1} vive ahora en {a}.',
  ],
}

/** Nobody is in these. Many hold words that are names somewhere else. */
const WITHOUT: Readonly<Record<PeopleLanguage, readonly string[]>> = {
  de: [
    'Die Bestellung vom {d} über den {p} wurde storniert. Der Betrag von {m} wird in kleinen Raten erstattet.',
    'WENN ein Kunde innerhalb von 14 Tagen widerruft, DANN MUSS das System den vollen Betrag erstatten.',
    'Im Winter und im Sommer gelten andere Öffnungszeiten. Der Kaiser-Wilhelm-Kanal ist davon nicht betroffen.',
    'Version 1.2.3.4 behebt den Fehler im Import. Der Order-Service schreibt nach PostgreSQL und meldet es an Kafka.',
    'Frist: {d}\nVertrag: {o}\nTarif: {p}\nBetrag: {m}\nStatus: offen',
    'Die {c} erhöht zum {d} die Preise. Koch- und Backgeräte sind ausgenommen, der Preis für Pfeffer bleibt gleich.',
    '| Artikel | Menge | Preis |\n| --- | --- | --- |\n| Rosa Hemd | 3 | {m} |\n| Lange Hose | 2 | {m} |\n| Kleiner Topf | 1 | {m} |',
    'Der Auftrag vom 4. Mai 1980 liegt im Archiv in Kiel. Er wurde nie bezahlt.',
    'Bitte öffnen Sie die Verwaltung, wählen Sie Einstellungen und drücken Sie auf Änderungen speichern.',
    'Der Vorstand der {c} tagt in Berlin und München. Auf der Tagesordnung stehen Investitionen und die Neufassung der Satzung.',
    '{"status": "bezahlt", "betrag": "{m}", "produkt": "{p}", "auftrag": "{o}", "lager": "Köln Nord"}',
    'Die Heizung wurde geprüft. Der Druck am Kessel ist zu niedrig, das Ventil muss getauscht werden. Kosten: {m}.',
  ],
  en: [
    'The order of {d} for the {p} was cancelled. The amount of {m} will be refunded at a fair price.',
    'WHEN a customer cancels within 14 days THEN the system SHALL refund the full amount.',
    'In May and in August the branch opens later. A rose garden and a stone bridge are part of the park.',
    'Version 1.2.3.4 fixes the import. The Order Service writes to PostgreSQL and tells Kafka about it.',
    'Deadline: {d}\nContract: {o}\nProduct: {p}\nAmount: {m}\nStatus: open',
    '{c} will raise its prices on {d}. Bakery goods and young plants are not affected, and the price of fox fur is not listed.',
    '| Item | Quantity | Price |\n| --- | --- | --- |\n| Rose Water | 3 | {m} |\n| Fisherman Jumper | 2 | {m} |\n| Small Pot | 1 | {m} |',
    'The order of 4 May 1980 is in the archive in Leeds. It was never paid.',
    'Open the Admin Console, choose Settings and press Save Changes.',
    'The board of {c} meets in London and Glasgow. Investments and the new articles are on the agenda.',
    '{"status": "paid", "amount": "{m}", "product": "{p}", "order": "{o}", "warehouse": "Leeds North"}',
    'Will the heating work again by Friday? The pressure is too low and the valve has to be replaced. Cost: {m}.',
  ],
  fr: [
    'La commande du {d} pour le {p} a été annulée. Le montant de {m} sera remboursé par petites mensualités.',
    'QUAND un client annule dans les 14 jours, ALORS le système DOIT rembourser la totalité.',
    'En mars et en août, l’agence ouvre plus tard. Une roche blanche et un grand marchand de fleurs sont à côté.',
    'La version 1.2.3.4 corrige l’import. Le service des commandes écrit dans PostgreSQL et prévient Kafka.',
    'Échéance : {d}\nContrat : {o}\nProduit : {p}\nMontant : {m}\nStatut : ouvert',
    '{c} augmente ses prix le {d}. Les articles de boulangerie ne sont pas concernés.',
    '| Article | Quantité | Prix |\n| --- | --- | --- |\n| Vin Blanc | 3 | {m} |\n| Petit Pot | 2 | {m} |\n| Grand Sac | 1 | {m} |',
    'La commande du 4 mai 1980 se trouve aux archives à Lyon. Elle n’a jamais été payée.',
    'Ouvrez la console, choisissez Paramètres et appuyez sur Enregistrer.',
    'Le conseil d’administration de {c} se réunit à Paris et à Toulouse. Les investissements sont à l’ordre du jour.',
    '{"statut": "payé", "montant": "{m}", "produit": "{p}", "commande": "{o}", "entrepot": "Lille Nord"}',
    'Le chauffage a été contrôlé. La pression est trop basse et la vanne doit être remplacée. Coût : {m}.',
  ],
  es: [
    'El pedido del {d} de {p} fue cancelado. El importe de {m} se devolverá en plazos pequeños.',
    'CUANDO un cliente cancela en 14 días, ENTONCES el sistema DEBE devolver el importe completo.',
    'En mayo y en agosto la oficina abre más tarde. Junto a las iglesias hay campos y una fuente de piedra blanca.',
    'La versión 1.2.3.4 corrige la importación. El servicio de pedidos escribe en PostgreSQL y avisa a Kafka.',
    'Plazo: {d}\nContrato: {o}\nProducto: {p}\nImporte: {m}\nEstado: abierto',
    '{c} sube los precios el {d}. Los productos de panadería no están afectados.',
    '| Artículo | Cantidad | Precio |\n| --- | --- | --- |\n| Vino Blanco | 3 | {m} |\n| Queso Rubio | 2 | {m} |\n| Olla Pequeña | 1 | {m} |',
    'El pedido del 4 de mayo de 1980 está en el archivo de Sevilla. Nunca se pagó.',
    'Abra la consola, elija Ajustes y pulse Guardar cambios.',
    'El consejo de {c} se reúne en Madrid y Valencia. Las inversiones están en el orden del día.',
    '{"estado": "pagado", "importe": "{m}", "producto": "{p}", "pedido": "{o}", "almacen": "Bilbao Norte"}',
    'Se revisó la calefacción. La presión es baja y hay que cambiar la válvula. Coste: {m}.',
  ],
}

const KINDS: Readonly<Record<string, Personal>> = { n: 'name', s: 'name', f: 'name', N: 'name', l: 'name', a: 'address', A: 'address', b: 'birth_date', u: 'user_name' }
const simple = (text: string) => text.normalize('NFD').replace(/[^A-Za-z]/g, '').toLowerCase()

function filled(template: string, language: PeopleLanguage, make: Maker): Pick<PeopleText, 'text' | 'expected'> {
  const world = WORLDS[language]
  const persons = new Map<string, { first: string; family: string }>()
  const person = (number: string) => {
    const known = persons.get(number)
    if (known) return known
    const one = { first: make.pick(world.first), family: make.pick(world.family) }
    if (number !== '') persons.set(number, one)
    return one
  }
  const street = () => make.pick(world.streets).replace('#', String(make.int(1, 180)))
  const two = (n: number) => String(n).padStart(2, '0')
  const day = (from: number, to: number): string => {
    const [y, m, d] = [make.int(from, to), make.int(1, 12), make.int(1, 28)]
    const month = world.months[m - 1]!
    const words = { de: `${d}. ${month} ${y}`, en: make.pick([`${d} ${month} ${y}`, `${month} ${d}, ${y}`]), fr: `${d} ${month} ${y}`, es: `${d} de ${month} de ${y}` }[language]
    const numbers = { de: `${two(d)}.${two(m)}.${y}`, en: make.pick([`${two(d)}/${two(m)}/${y}`, `${y}-${two(m)}-${two(d)}`]), fr: `${two(d)}/${two(m)}/${y}`, es: `${two(d)}/${two(m)}/${y}` }[language]
    return make.pick([words, numbers])
  }
  const values: Readonly<Record<string, (number: string) => string>> = {
    n: (number) => `${person(number).first} ${person(number).family}`,
    s: (number) => person(number).family,
    f: (number) => person(number).first,
    N: (number) => `${person(number).first} ${person(number).family}`.toUpperCase(),
    l: (number) => `${person(number).family}, ${person(number).first}`,
    a: () => `${street()}, ${make.pick(world.towns)}`,
    A: () => `${street()}\n${make.pick(world.towns)}`,
    b: () => day(1938, 2006),
    u: () => {
      const { first, family } = person('')
      const [f, s] = [simple(first), simple(family)]
      return make.pick([`${f}.${s}`, `${f[0]}${s}`, `${s}${make.int(10, 99)}`, `${f}_${s}`, `${f}${make.int(1960, 2004)}`])
    },
    c: () => make.pick(world.companies),
    p: () => make.pick(world.products),
    d: () => day(2023, 2026),
    o: () => make.pick([make.digits(8), `R-${make.digits(6)}`, `${make.digits(4)}/${make.digits(3)}`]),
    m: () => (language === 'en' ? `£${make.int(10, 900)}.${make.digits(2)}` : `${make.int(10, 900)},${make.digits(2)} €`),
  }
  const expected: PeopleText['expected'] = []
  let text = ''
  let at = 0
  for (const match of template.matchAll(/\{([a-zA-Z])(\d?)\}/g)) {
    text += template.slice(at, match.index)
    at = match.index + match[0].length
    const value = values[match[1]!]!(match[2]!)
    const kind = KINDS[match[1]!]
    if (kind) expected.push({ kind, start: text.length, end: text.length + value.length })
    text += value
  }
  return { text: text + template.slice(at), expected }
}

export function peopleTexts(seed = 2035): PeopleText[] {
  const make = new Maker(randomFrom(seed))
  const texts: PeopleText[] = []
  for (const language of ['de', 'en', 'fr', 'es'] as const) {
    for (let i = 0; i < 250; i++) {
      const from = i % 3 === 2 ? WITHOUT[language] : WITH[language]
      texts.push({ id: `${language}-${i + 1}`, language, ...filled(from[Math.floor(i / 3) * (i % 3 === 2 ? 1 : 2) % from.length + (i % 3 === 1 ? 1 : 0)] ?? from[0]!, language, make) })
    }
  }
  return texts
}
