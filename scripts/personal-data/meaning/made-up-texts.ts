/**
 * Made-up business texts for the training of the small model (SAF-3), beside the public sources: they hold few greetings, forms, lists with
 * `Family, First` and names that are words too. The sentences are others than those of the test (`people-texts.ts`), on purpose.
 */
type Random = () => number
export interface MadeUp {
  lang: string
  text: string
  spans: Array<[number, number, string]>
}

/**
 * `{n}` a whole name, `{s}` a family name, `{f}` a first name, `{l}` `Family, First`, `{i}` `P. Family`, `{N}` in capitals; `{a}` street and
 * number, `{z}` a postal code, `{t}` a town, `{u}` a user name, `{o}` an organisation. `{p}` a product, `{d}` a day, `{x}` a number, `{w}` a word that is
 * nobody's name.
 */
const TEXTS: Readonly<Record<string, readonly string[]>> = {
  de: [
    '{f} hat schon zugesagt.', '{f} und {f} kommen später.', '{f} prüft die {w} bis {d}.', 'Mein Sohn {f} braucht {w}.', 'Seine Tochter {n} ist volljährig.', 'Vielen Dank, {f}!', 'Ihr Bruder {n} bürgt dafür.', 'Der Patient {n} war am {d} hier.', 'Unsere Nachbarin {n} rief an.', 'Weitergeleitet an {n} am {d}.', '{n} | {w} | {d}\n{n} | {w} | {d}', '{ "name": "{n}", "ort": "{t}", "ware": "{p}" }',
    'Das {p} ist defekt.', 'Bestellt: {p}, {x} Stück', '{p} | {x} | {d}\n{p} | {x} | {d}', 'Das Modell {p} gibt es nicht mehr.', '{ "ware": "{p}", "lager": "{t} {w}" }', 'Der Preis für {w} steigt, der für {p} nicht.', 'Update von {p} auf {p}.', 'Die {o} liefert {p} nach {t}.',
    'Liebe Frau {s},\n\nich melde mich wegen {x}.', 'Lieber {f},', 'Moin {f}, hast du kurz Zeit? Gruß {f}', 'Guten Tag Herr {s}, anbei die {w}.', 'Viele Grüße\n{n}\n{o}', 'Beste Grüße, {f}', 'i. A. {n}', 'gez. {i}',
    'Ansprechpartner: {n}, Tel. {x}', 'Sachbearbeiterin: Frau {s}', 'Herrn\n{n}\n{a}\n{z} {t}', 'Frau\n{n}\n{a}\n\n{z} {t}', 'Empfänger: {n}, {a}, {z} {t}', 'Nachname: {s}\nVorname: {f}\nStraße: {a}\nPLZ: {z}\nOrt: {t}',
    'Sie wohnt jetzt {a} in {t}.', 'Er ist umgezogen: {a}, {z} {t}.', 'Unsere Kollegin {n} übernimmt den Fall von {n}.', 'Anwesend waren {n}, {i} und Frau Dr. {s}.', '- {n}\n- {n}\n- {n}', '{l}\t{x}\t{w}\n{l}\t{x}\t{w}', '{l}; {l}; {l}',
    'Nutzername: {u}', 'Der Account {u} wurde gesperrt.', 'angemeldet als {u}', 'Zeuge {s} sagte aus, der Beklagte {s} sei nicht erschienen.', 'Das Kind {f} ist am {d} geboren.', 'Meine Frau {f} und ich, {n}, stimmen zu.', 'Unterschrift: {n}',
    'Name des Patienten: {N}', '{N}, {a}, {t}', 'Kontoinhaber {n}', 'Der Kläger {n} wohnt in {t}.', 'Familie {s}, {a}', 'Frau {s} hat gestern {w} bestellt.', 'An {n}: bitte {w} prüfen.', 'Ich habe mit {f} {s} telefoniert.',
    'Die {w} und die {w} sind geprüft.', 'Status: {w}\nMenge: {x}\nDatum: {d}', 'Die Frau am Schalter war freundlich.', 'Der Herr im Laden wollte {w}.', 'Artikel: {w} {w}\nPreis: {x} Euro', '| {w} | {x} |\n| {w} | {x} |', 'Der {w} der {o} liegt in {t}.',
    'Rechnung {x} vom {d}: {w}, {w} und {w}.', 'Kapitel 3: {w} und {w}', 'Lieferzeit bis {d}, danach {w}.', 'Neue {w} in {t} und {t}.', 'Guten Tag, ich möchte {w} bestellen.', 'Bitte {w} beachten!', 'Die Abteilung {w} meldet {x} Fälle.',
  ],
  en: [
    '{f} has already agreed.', '{f} and {f} will come later.', '{f} checks the {w} by {d}.', 'My son {f} needs {w}.', 'His daughter {n} is of age.', 'Many thanks, {f}!', 'Her brother {n} vouches for it.', 'The patient {n} was here on {d}.', 'Our neighbour {n} rang.', 'Forwarded to {n} on {d}.', '{n} | {w} | {d}\n{n} | {w} | {d}', '{ "name": "{n}", "city": "{t}", "item": "{p}" }',
    'The {p} is broken.', 'Ordered: {p}, {x} pieces', '{p} | {x} | {d}\n{p} | {x} | {d}', 'The model {p} is no longer made.', '{ "item": "{p}", "store": "{t} {w}" }', 'The price of {w} goes up, that of the {p} does not.', 'Update from {p} to {p}.', '{o} ships the {p} to {t}.',
    'Dear {n},\n\nI am writing about {x}.', 'Dear {f},', 'Hey {f}, do you have a minute? Best, {f}', 'Good morning Mr {s}, please find the {w} attached.', 'Kind regards\n{n}\n{o}', 'Cheers, {f}', 'p.p. {n}', 'Signed {i}',
    'Contact: {n}, tel. {x}', 'Case worker: Mrs {s}', 'Mr {n}\n{a}\n{t} {z}', '{n}\n{a}\n{t}\n{z}', 'Recipient: {n}, {a}, {t} {z}', 'Last name: {s}\nFirst name: {f}\nStreet: {a}\nPostcode: {z}\nTown: {t}',
    'She now lives at {a} in {t}.', 'He has moved to {a}, {t} {z}.', 'Our colleague {n} takes over the case of {n}.', 'Present were {n}, {i} and Dr {s}.', '- {n}\n- {n}\n- {n}', '{l}\t{x}\t{w}\n{l}\t{x}\t{w}', '{l}; {l}; {l}',
    'Username: {u}', 'The account {u} was locked.', 'signed in as {u}', 'Witness {s} said that the defendant {s} did not appear.', 'The child {f} was born on {d}.', 'My wife {f} and I, {n}, agree.', 'Signature: {n}',
    'Name of patient: {N}', '{N}, {a}, {t}', 'Account holder {n}', 'The claimant {n} lives in {t}.', 'The {s} family, {a}', 'Ms {s} ordered {w} yesterday.', 'To {n}: please check the {w}.', 'I spoke with {f} {s} on the phone.',
    'The {w} and the {w} were checked.', 'Status: {w}\nQuantity: {x}\nDate: {d}', 'Will the {w} arrive on {d}?', 'Mark the {w} as done.', 'Item: {w} {w}\nPrice: {x} pounds', '| {w} | {x} |\n| {w} | {x} |', 'The {w} of {o} is in {t}.',
    'Invoice {x} of {d}: {w}, {w} and {w}.', 'Chapter 3: {w} and {w}', 'Delivery by {d}, then {w}.', 'New {w} in {t} and {t}.', 'Hello, I would like to order {w}.', 'Please bill the {w} to us.', 'The {w} department reports {x} cases.',
  ],
  fr: [
    '{f} a déjà accepté.', '{f} et {f} viendront plus tard.', '{f} contrôle {w} avant le {d}.', 'Mon fils {f} a besoin de {w}.', 'Sa fille {n} est majeure.', 'Merci beaucoup, {f} !', 'Son frère {n} s’en porte garant.', 'Le patient {n} est venu le {d}.', 'Notre voisine {n} a appelé.', 'Transmis à {n} le {d}.', '{n} | {w} | {d}\n{n} | {w} | {d}', '{ "nom": "{n}", "ville": "{t}", "article": "{p}" }',
    'Le {p} est en panne.', 'Commandé : {p}, {x} pièces', '{p} | {x} | {d}\n{p} | {x} | {d}', 'Le modèle {p} n’existe plus.', '{ "article": "{p}", "depot": "{t} {w}" }', 'Le prix de {w} augmente, celui du {p} non.', 'Mise à jour de {p} vers {p}.', '{o} livre le {p} à {t}.', 'La commune de {t} vote {w}.',
    'Cher Monsieur {s},\n\nje vous écris au sujet de {x}.', 'Chère {f},', 'Salut {f}, tu as une minute ? Bises, {f}', 'Bonjour M. {s}, veuillez trouver ci-joint {w}.', 'Bien à vous\n{n}\n{o}', 'À bientôt, {f}', 'p.o. {n}', 'Signé {i}',
    'Contact : {n}, tél. {x}', 'Gestionnaire : Mme {s}', 'Monsieur {n}\n{a}\n{z} {t}', '{n}\n{a}\n{z} {t}', 'Destinataire : {n}, {a}, {z} {t}', 'Nom : {s}\nPrénom : {f}\nRue : {a}\nCode postal : {z}\nVille : {t}',
    'Elle habite désormais {a} à {t}.', 'Il a déménagé au {a}, {z} {t}.', 'Notre collègue {n} reprend le dossier de {n}.', 'Étaient présents {n}, {i} et le Dr {s}.', '- {n}\n- {n}\n- {n}', '{l}\t{x}\t{w}\n{l}\t{x}\t{w}', '{l} ; {l} ; {l}',
    'Nom d’utilisateur : {u}', 'Le compte {u} a été bloqué.', 'connecté en tant que {u}', 'Le témoin {s} a déclaré que {s} était absent.', 'L’enfant {f} est né le {d}.', 'Ma femme {f} et moi, {n}, sommes d’accord.', 'Signature : {n}',
    'Nom du patient : {N}', '{N}, {a}, {t}', 'Titulaire du compte {n}', 'Le demandeur {n} habite à {t}.', 'Famille {s}, {a}', 'Mme {s} a commandé {w} hier.', 'Pour {n} : merci de vérifier {w}.', 'J’ai parlé avec {f} {s} au téléphone.',
    'Les {w} et les {w} sont contrôlés.', 'Statut : {w}\nQuantité : {x}\nDate : {d}', 'La dame au guichet était aimable.', 'Article : {w} {w}\nPrix : {x} euros', '| {w} | {x} |\n| {w} | {x} |', 'Le {w} de {o} se trouve à {t}.',
    'Facture {x} du {d} : {w}, {w} et {w}.', 'Chapitre 3 : {w} et {w}', 'Livraison avant le {d}, puis {w}.', 'Nouveaux {w} à {t} et {t}.', 'Bonjour, je voudrais commander {w}.', 'Le service {w} signale {x} cas.',
  ],
  es: [
    '{f} ya ha aceptado.', '{f} y {f} vendrán más tarde.', '{f} revisa {w} antes del {d}.', 'Mi hijo {f} necesita {w}.', 'Su hija {n} es mayor de edad.', '¡Muchas gracias, {f}!', 'Su hermano {n} responde de ello.', 'El paciente {n} vino el {d}.', 'Nuestra vecina {n} telefoneó.', 'Reenviado a {n} el {d}.', '{n} | {w} | {d}\n{n} | {w} | {d}', '{ "nombre": "{n}", "ciudad": "{t}", "articulo": "{p}" }',
    'La {p} no funciona.', 'Encargado: {p}, {x} unidades', '{p} | {x} | {d}\n{p} | {x} | {d}', 'El modelo {p} ya no se fabrica.', '{ "articulo": "{p}", "almacen": "{t} {w}" }', 'El precio de {w} sube, el de {p} no.', 'Actualización de {p} a {p}.', '{o} envía {p} a {t}.', 'El municipio de {t} vota {w}.', 'Abre {w} y espera.',
    'Estimado señor {s}:\n\nle escribo por {x}.', 'Querida {f}:', 'Buenas, {f}, ¿tienes un minuto? Un abrazo, {f}', 'Buenos días, Sr. {s}, le adjunto {w}.', 'Un saludo\n{n}\n{o}', 'Hasta pronto, {f}', 'p. o. {n}', 'Firmado: {i}',
    'Contacto: {n}, tel. {x}', 'Gestora: Sra. {s}', 'D. {n}\n{a}\n{z} {t}', '{n}\n{a}\n{z} {t}', 'Destinatario: {n}, {a}, {z} {t}', 'Apellidos: {s}\nNombre: {f}\nCalle: {a}\nCódigo postal: {z}\nCiudad: {t}',
    'Ahora vive en {a}, en {t}.', 'Se ha mudado a {a}, {z} {t}.', 'Nuestra compañera {n} lleva el caso de {n}.', 'Estaban presentes {n}, {i} y la Dra. {s}.', '- {n}\n- {n}\n- {n}', '{l}\t{x}\t{w}\n{l}\t{x}\t{w}', '{l}; {l}; {l}',
    'Nombre de usuario: {u}', 'La cuenta {u} fue bloqueada.', 'conectado como {u}', 'El testigo {s} dijo que {s} no se presentó.', 'La niña {f} nació el {d}.', 'Mi mujer {f} y yo, {n}, estamos de acuerdo.', 'Firma: {n}',
    'Nombre del paciente: {N}', '{N}, {a}, {t}', 'Titular de la cuenta {n}', 'El demandante {n} vive en {t}.', 'Familia {s}, {a}', 'Doña {f} pidió {w} ayer.', 'Para {n}: por favor, revise {w}.', 'Hablé con {f} {s} por teléfono.',
    'Las {w} y los {w} están revisados.', 'Estado: {w}\nCantidad: {x}\nFecha: {d}', 'La señora de la ventanilla fue amable.', 'Artículo: {w} {w}\nPrecio: {x} euros', '| {w} | {x} |\n| {w} | {x} |', 'El {w} de {o} está en {t}.',
    'Factura {x} del {d}: {w}, {w} y {w}.', 'Capítulo 3: {w} y {w}', 'Entrega antes del {d}, después {w}.', 'Nuevos {w} en {t} y {t}.', 'Hola, quisiera pedir {w}.', 'El departamento de {w} comunica {x} casos.',
  ],
}

const STREETS: Readonly<Record<string, (r: Pick1, word: string, name: string) => string>> = {
  de: (pick, word, name) => {
    const street = pick([`${name}straße`, `${name}str.`, `${name}weg`, `${name}allee`, `${name}platz`, `${name}gasse`, `${name}ring`, `${name}damm`, `Am ${word}`, `An der ${word}`, `Im ${word}`, `Zum ${word}`, `Auf dem ${word}`, `${pick(['Alte', 'Neue', 'Obere', 'Kleine'])} ${word}`, `Straße der ${word}`])
    return `${street} ${pick(NUMBERS)}${pick(['', '', '', 'a', 'b', ' c'])}`
  },
  en: (pick, word, name) => `${pick(['', '', '', 'Flat 3, ', 'Unit 12, ', 'Apt 4B, '])}${pick(NUMBERS)} ${pick(['', '', 'North ', 'Old ', 'St '])}${pick([word, name])} ${pick(['Road', 'Street', 'Lane', 'Avenue', 'Drive', 'Close', 'Way', 'Court', 'Crescent', 'Place', 'Row', 'Gardens', 'Hill', 'Walk', 'Terrace', 'Blvd', 'St', 'Rd', 'Ave', 'Grove', 'Parade', 'Quay', 'Rise', 'View', 'Mews'])}`,
  fr: (pick, word, name) => `${pick(NUMBERS)}${pick(['', '', ',', ' ter', ' bis,'])} ${pick(['rue', 'avenue', 'boulevard', 'place', 'chemin', 'allée', 'impasse', 'quai', 'route', 'cours', 'square', 'passage'])} ${pick(['', 'de ', 'du ', 'des ', 'de la ', 'du Général ', 'Saint-'])}${pick([word, name])}`,
  es: (pick, word, name) => `${pick(['Calle', 'C/', 'Avenida', 'Avda.', 'Plaza', 'Paseo', 'Camino', 'Carretera', 'Ronda', 'Rúa', 'Carrer', 'Travesía', 'Callejón', 'Glorieta'])} ${pick(['', 'de ', 'del ', 'de la ', 'de los ', 'San '])}${pick([word, name])}${pick([' ', ', ', ', n.º ', ' nº '])}${pick(NUMBERS)}${pick(['', '', '', ', 3.º A', ', 1º dcha.', ', bajo'])}`,
}
type Pick1 = <T>(list: readonly T[]) => T
const NUMBERS = Array.from({ length: 160 }, (_, i) => String(i + 1))
const large = (word: string) => word.slice(0, 1).toUpperCase() + word.slice(1)

export interface Sources {
  first: readonly string[]
  family: readonly string[]
  /** Family names that are words too. */
  double: readonly string[]
  words: Readonly<Record<string, readonly string[]>>
  towns: Readonly<Record<string, ReadonlyArray<readonly [code: string, town: string]>>>
}

export function someName(random: Random, from: Sources): { first: string; family: string } {
  const pick: Pick1 = (list) => list[Math.floor(random() * list.length)]!
  const often = <T>(list: readonly T[]) => list[Math.floor(random() ** 3 * list.length)]!
  const one = random() < 0.3 ? pick(from.double) : often(from.family)
  const family = random() < 0.06 ? `${large(one)}-${large(often(from.family))}` : random() < 0.05 ? `${pick(['von', 'van der', 'de', 'de la', 'del', 'di', 'Le', 'El'])} ${large(one)}` : large(one)
  const first = large(often(from.first))
  return { first: random() < 0.07 ? `${first}${pick(['-', ' '])}${large(often(from.first))}` : first, family }
}

export function madeUpTexts(count: number, random: Random, from: Sources): MadeUp[] {
  const pick: Pick1 = (list) => list[Math.floor(random() * list.length)]!
  const digits = (n: number) => Array.from({ length: n }, () => Math.floor(random() * 10)).join('')
  const out: MadeUp[] = []
  const langs = Object.keys(TEXTS)
  while (out.length < count) {
    const lang = langs[out.length % langs.length]!
    const spans: MadeUp['spans'] = []
    let text = ''
    for (let part = 0, parts = 1 + Math.floor(random() * 4); part < parts; part++) {
      if (part > 0) text += pick(['\n', '\n\n', ' '])
      const template = pick(TEXTS[lang]!)
      const [code, town] = pick(from.towns[lang]!)
      let at = 0
      for (const match of template.matchAll(/\{(\w)\}/g)) {
        text += template.slice(at, match.index)
        at = match.index + match[0].length
        const { first, family } = someName(random, from)
        const word = () => (lang === 'de' ? large(pick(from.words[lang]!)) : random() < 0.4 ? large(pick(from.words[lang]!)) : pick(from.words[lang]!))
        const simple = (one: string) => one.normalize('NFD').replace(/[^A-Za-z]/g, '').toLowerCase()
        const spanish = lang === 'es' && random() < 0.6 ? ` ${large(someName(random, from).family)}` : ''
        const [value, what]: [string, string] = {
          n: [`${first} ${family}${spanish}`, 'PER'],
          s: [`${family}${spanish}`, 'PER'],
          f: [first, 'PER'],
          l: [`${family}${spanish}, ${first}`, 'PER'],
          i: [`${first[0]}. ${family}`, 'PER'],
          N: [`${first} ${family}${spanish}`.toUpperCase(), 'PER'],
          a: [STREETS[lang]!(pick, large(pick(from.words[lang]!)), family), 'ADR'],
          z: [code, 'ADR'],
          t: [town, 'LOC'],
          u: [pick([`${simple(first)}.${simple(family)}`, `${simple(first)[0]}${simple(family)}`, `${simple(family)}${digits(2)}`, `${simple(first)}_${digits(3)}`, `${simple(first)}${digits(4)}`, `${pick(['x', 'the', 'mr', 'dark', 'blue'])}${simple(first)}`]), 'USR'],
          o: [`${pick([large(pick(from.words[lang]!)), family])} ${pick(['GmbH', 'AG', 'Ltd', 'SA', 'S.L.', 'Bank', 'Group', 'KG', 'Inc.', 'SARL'])}`, 'ORG'],
          p: [`${pick([large(pick(from.words[lang]!)), large(pick(from.words[lang]!)), first, family, town])} ${large(pick(from.words[lang]!))}${pick(['', '', '', ` ${digits(2)}`, ' Plus', ' X'])}`, ''],
          d: [pick([`${1 + Math.floor(random() * 28)}.${1 + Math.floor(random() * 12)}.20${digits(2)}`, `20${digits(2)}-0${1 + Math.floor(random() * 9)}-1${digits(1)}`]), ''],
          x: [pick([digits(5), `${digits(3)},${digits(2)}`, `K-${digits(6)}`]), ''],
          w: [word(), ''],
        }[match[1]!] as [string, string]
        if (what) spans.push([text.length, text.length + value.length, what])
        text += value
      }
      text += template.slice(at)
    }
    out.push({ lang, text, spans })
  }
  return out
}
