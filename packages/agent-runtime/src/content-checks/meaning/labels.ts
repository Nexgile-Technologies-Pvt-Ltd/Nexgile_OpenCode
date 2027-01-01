/**
 * What a field, a column or a line says about its value: `"lastName": "Klein"`, a table with the head `Nachname`, `Straße: Am Markt 5`. Then
 * the value is what the label says, also where the word alone could be anything.
 */
import { SPACES, tablesIn } from '../beside.ts'
import { namedCellsIn } from '../cells.ts'
import { plainOf } from './features.ts'

/** `nobody`: the value is something else, also where people are called so: `City: Florence`, `Farbe: Rose`. `maybe_user`: `created by` a person, or by `import`. */
export type Labelled = 'name' | 'maybe_name' | 'address' | 'user_name' | 'maybe_user' | 'nobody'

const list = (words: string): string[] => words.trim().split(/\s*,\s*/)

/** What else has a name: `HostName`, `file_name`. */
const THINGS_WITH_NAMES = new Set(list('host, server, file, folder, domain, field, table, column, sheet, project, projekt, queue, event, service, app, application, campaign, report, device, node, cluster, bucket, branch, datei, ordner, feld, tabelle, spalte, dienst, bericht, gerat, fichier, dossier, champ, archivo, carpeta, campo'))

/** In small letters, without accents, with one space between two words. */
const LABELS: ReadonlyMap<string, Labelled> = new Map([
  ...list(`vorname, vornamen, nachname, familienname, zuname, rufname, geburtsname, vor und nachname, vor- und nachname, vollstandiger name, name vorname,
    first name, last name, middle name, given name, given names, family name, surname, full name, forename, maiden name, contact name, customer name, patient name, employee name, account holder, cardholder, cardholder name, policyholder,
    prenom, prenoms, nom de famille, nom complet, nom et prenom, nom prenom, nom du client, titulaire, titulaire du compte,
    apellido, apellidos, primer apellido, segundo apellido, nombre y apellidos, nombre completo, nombre del cliente, titular, titular de la cuenta,
    kontoinhaber, kontoinhaberin, karteninhaber, ansprechpartner, ansprechpartnerin, antragsteller, antragstellerin, versicherter, versicherungsnehmer, versicherungsnehmerin, kundenname, sachbearbeiter, sachbearbeiterin,
    cognome, nome e cognome, voornaam, achternaam, imie, nazwisko, imie i nazwisko`).map((word) => [word, 'name'] as const),
  ...list(`name, names, nom, nombre, nome, naam, nm, kunde, kundin, customer, client, cliente, patient, patientin, paciente, employee, mitarbeiter, mitarbeiterin, empleado, employe, contact, contacto, person, absender, empfanger, sender, recipient, destinataire, destinatario, owner, author, autor, auteur, fahrer, driver, zeuge, witness, applicant, demandeur, solicitante, assigned to, created by, signed by, unterschrift, signature, firma del cliente, from, to, von, an, de, para, a`).map((word) => [word, 'maybe_name'] as const),
  ...list(`strasse, strassenname, strasse und hausnummer, strasse hausnummer, strasse nr, anschrift, adresse, postanschrift, wohnanschrift, wohnort, lieferadresse, lieferanschrift, rechnungsadresse, rechnungsanschrift,
    address, address line, address line 1, address line 2, address 1, address 2, line 1, street, street name, strt nm, adr line, street 1, street line 1, street address, home address, postal address, mailing address, billing address, shipping address, delivery address, residence,
    rue, adresse postale, adresse de livraison, adresse de facturation, domicile, direccion, domicilio, direccion postal, direccion de envio, calle, indirizzo, via, adres, ulica`).map((word) => [word, 'address'] as const),
  ...list(`benutzername, benutzer, benutzerkennung, nutzername, anmeldename, kennung, login, login name, username, user name, user, userid, user id, screen name, handle, nickname, nom d'utilisateur, nom d’utilisateur, identifiant, pseudo, pseudonyme, usuario, nombre de usuario, alias, nome utente, gebruikersnaam, nazwa uzytkownika`).map((word) => [word, 'user_name'] as const),
  ...list(`city, town, village, county, country, region, state, province, branch, site, store, season, month, weekday, day, status, stage, phase, step, priority, severity, type, kind, category, class, group, tag, product, product name, article, item, brand, model, version, colour, color, size, material, unit, currency, language, industry, department, course, ship, vessel,
    stadt, ort, gemeinde, land, bundesland, kreis, filiale, standort, werk, lager, jahreszeit, saison, monat, wochentag, stufe, dringlichkeit, art, typ, kategorie, klasse, gruppe, produkt, produktname, artikel, artikelname, marke, modell, farbe, grosse, einheit, wahrung, sprache, branche, abteilung, kurs, schiff, tarif,
    ville, commune, pays, departement, agence, magasin, saison, mois, jour, statut, etape, priorite, categorie, groupe, produit, nom du produit, marque, modele, couleur, taille, unite, devise, langue, secteur, service, bateau,
    ciudad, municipio, pueblo, pais, comunidad, provincia, sucursal, tienda, estacion, temporada, mes, dia, estado, etapa, fase, prioridad, tipo, categoria, clase, grupo, producto, nombre del producto, articulo, marca, modelo, color, talla, unidad, moneda, idioma, sector, departamento, servicio, barco,
    citta, comune, paese, mese, prodotto, colore, plaats, stad, maand, kleur, miasto, kraj, miesiac, produkt, kolor`).map((word) => [word, 'nobody'] as const),
  ...list(`created by, updated by, last updated by, changed by, modified by, last modified by, edited by, entered by, approved by, closed by, opened by, signed by, requested by, submitted by, assigned to, assignee, author, creator, editor, owner,
    erstellt von, angelegt von, geandert von, zuletzt geandert von, bearbeitet von, erfasst von, freigegeben von, zugewiesen an, bearbeiter, bearbeiterin, autor, autorin, ersteller, erstellerin, verfasser, verfasserin,
    cree par, modifie par, auteur, creado por, modificado por, asignado a`).map((word) => [word, 'maybe_user'] as const),
])

/** `customerLastName`, `customer_last_name`, `Last name (as in the passport)` and `**Last name**` are `customer last name` and `last name`. */
export const wordsOfLabel = (written: string): string[] => {
  if (written.length > 80) return []
  const words = plainOf(written.replace(/([\p{Ll}\p{N}])(?=\p{Lu})|(\p{Ll})(?=\d)/gu, '$1$2 ').replace(/\([^)]*\)/g, ' ')).replace(/[^\p{L}\p{N}'’ -]|_/gu, ' ').replace(/\s+/g, ' ').trim()
  return words === '' ? [] : words.split(' ')
}
export function labelOf(written: string): Labelled | null {
  const parts = wordsOfLabel(written)
  // the whole label, or its end: `customer last name`
  for (let i = 0; i < parts.length && i < 4; i++) {
    const found = labelled(parts.slice(i).join(' '))
    // `product name`, `file name`, `host name`: the word before says that nobody is meant
    if (found && (i === 0 || (found !== 'maybe_name' && found !== 'user_name'))) return found
  }
  if (parts.length > 1 && /^(?:name|nom|nombre|naam|nome)$/.test(parts.at(-1)!)) {
    // `person name`, `kunde name`: who it is says that the name is one of a person, and `billing city name` that it is none
    const whose = THINGS_WITH_NAMES.has(parts.at(-2)!) ? 'nobody' : labelled(parts.at(-2)!)
    if (whose === 'nobody' || (parts.length === 2 && (whose === 'name' || whose === 'maybe_name'))) return whose === 'nobody' ? 'nobody' : 'name'
  }
  return null
}

/** Several are named like one: `contacts`, `addresses`. */
const labelled = (words: string): Labelled | undefined => LABELS.get(words) ?? (words.length > 4 && words.endsWith('s') ? (LABELS.get(words.slice(0, -1)) ?? LABELS.get(words.replace(/es$/, ''))) : undefined)

/** `customerLastName` and `customer_last_name` in the words of a person. */
export const wordsOfField = (name: string): string => name.replace(/([\p{Ll}\p{N}])(?=\p{Lu})/gu, '$1 ').replace(/[_\s]+/gu, ' ').trim()

export interface LabelledValue<What = Labelled> {
  what: What
  start: number
  end: number
}

const JSON_FIELD = /"([^"\\\n]{1,60})"\s{0,3}:\s{0,3}"(?!\s{0,8}[[{])((?:[^"\\\n]|\\.){1,200})"/g
/** `'last_name': 'Klein'`, `lastName: "Klein"`, `:last_name => "Klein"`: as the languages of programs write it. */
const IN_PROGRAM = /(?<=[\s,{(:])(['"]?)([\p{L}_][\p{L}\p{N}_.-]{1,40})\1\s{0,2}(?::|=>)\s{0,2}(['"])((?:(?!\3)[^\\\n]|\\.){1,200})\3/gu
const LINE = /^[^\S\n]*(?:[-*>•]\s+|\d{1,2}[.)]\s+)?[*_]{0,3}([\p{L}][^:\n|;=\t]{0,50}?)[*_]{0,3}\s?[:=][*_]{0,3}[^\S\n]+([^\n|;\t]{1,200})$/gmu
const XML = /<([\p{L}][\p{L}\p{N}_:-]{1,40})(?:\s[^<>]{0,200})?>([^<>\n]{1,200})<\/\1>/gu
/** `<contact lastName="Klein">`, and a line of a log: `user="pklein"` */
const ATTRIBUTE = /(?<=[\s,;(])([\p{L}][\p{L}\p{N}_:.-]{1,40})=["']([^"'<>\n]{1,200})["']/gu
/** A filled form: `<input name="lastName" value="Klein">` */
const INPUT = /<input\s[^<>]{0,200}?(?<=\s)name=["']([^"'<>\n]{1,60})["'][^<>]{0,200}?(?<=\s)value=["']([^"'<>\n]{1,200})["']/giu
/** `https://shop.example/thanks?first_name=Petra&last_name=Klein`, and what a form sends. A value of several words is one where the next field follows. */
const IN_LINK = /(?:(?<=[?&])|(?<![^\s"'])(?=[\w.%+[\]-]{1,40}=[^\s&][^&\n]{0,400}&))([\w.%+[\]-]{1,40})=([^\s&#"'<>]{1,200}(?:(?: [^\s&#"'<>=]{1,60}){1,6}(?=&[\w.%+[\]-]{1,40}=))?)/g
/** `level=info user=pklein` */
const LOG_FIELD = /(?<=^|[^\S\n])([\p{L}][\p{L}\p{N}_.]{1,40})=([\p{L}\p{N}][^\s"'<>=(){}[\];,&]{0,80})(?=$|\s)/gmu

/** Every value with a label, and what the label says of it. `of` reads the label; the usual one knows names and addresses. */
export function labelledIn(written: string): Generator<LabelledValue>
export function labelledIn<What extends string>(written: string, of: (label: string) => What | null): Generator<LabelledValue<What>>
export function* labelledIn(written: string, of: (label: string) => string | null = labelOf): Generator<LabelledValue<string>> {
  // `\"name\": \"Klein\"`: JSON in a text of JSON, with as many characters
  const text = /\\["']/.test(written) ? written.replace(/\\{1,8}(?=["'])/g, (signs) => ' '.repeat(signs.length)) : written
  const value = (what: string, start: number, end: number): LabelledValue<string> => {
    const written = text.slice(start, end)
    const [before, behind] = [/^[\s"'“„«*_]*/.exec(written)![0].length, /(?<![\s"'”“»*_,;])[\s"'”“»*_,;]*$/.exec(written)![0].length]
    return { what, start: start + before, end: Math.max(start + before, end - behind) }
  }
  for (const pattern of [JSON_FIELD, LINE, XML]) {
    for (const match of text.matchAll(pattern)) {
      const what = of(match[1]!)
      if (!what) continue
      const end = match.index + match[0].length - (pattern === JSON_FIELD ? 1 : pattern === XML ? match[1]!.length + 3 : 0)
      yield value(what, end - match[2]!.length, end)
    }
  }
  if (text.includes("'") || /[\p{L}_]\s{0,2}(?::|=>)\s{0,2}"/u.test(text)) {
    for (const match of text.matchAll(IN_PROGRAM)) {
      const what = of(match[2]!)
      const end = match.index + match[0].length - 1
      if (what) yield value(what, end - match[4]!.length, end)
    }
  }
  if (text.includes('=')) {
    for (const pattern of [ATTRIBUTE, INPUT, IN_LINK, LOG_FIELD]) {
      for (const match of text.matchAll(pattern)) {
        const what = of(pattern === IN_LINK ? match[1]!.replace(/%5[BD]/gi, ' ') : match[1]!)
        // a user name behind `=` is found by its word, and `via=mail` is no street
        if (!what || (what === 'user_name' && pattern !== INPUT) || (what === 'address' && (pattern === LOG_FIELD || (pattern === IN_LINK && !/^(?=.*\p{L}{2}).+(?:\+|%20).*\d/u.test(match[2]!))))) continue
        const end = match.index + match[0].length - (pattern === ATTRIBUTE || pattern === INPUT ? 1 : 0)
        yield value(what, end - match[2]!.length, end)
      }
    }
  }
  for (const { start, end, cellEnd, heads } of tablesIn(text)) {
    const columns = heads.map(of)
    if (columns.every((what) => what === null)) continue
    let lineStart = text.indexOf('\n', start) + 1
    while (lineStart > 0 && lineStart < end) {
      const lineEnd = Math.min(end, text.indexOf('\n', lineStart) === -1 ? end : text.indexOf('\n', lineStart))
      let at = lineStart
      for (const [column, cell] of cellsOf(text.slice(lineStart, lineEnd), cellEnd).entries()) {
        const what = columns[column]
        if (what && cell.trim() !== '' && !/^[\s:|-]*$/.test(cell)) yield value(what, at, at + cell.length)
        at += cell.length + 1
      }
      lineStart = lineEnd + 1
    }
  }
  for (const { start, end, heads } of namedCellsIn(text)) {
    const what = heads.map(of).find((one) => one !== null)
    // the head of a column beside another one is no value of it
    if (what && end - start <= 200 && of(text.slice(start, end)) === null) yield value(what, start, end)
  }
}

/** The cells as they are written, with their quotes and spaces. */
function cellsOf(line: string, cellEnd: string): string[] {
  // one of the spaces is taken for the end of the cell, as a semicolon is
  if (cellEnd === SPACES) return line.split(/(?<=\S {1,200}) (?=\S)/)
  const cells: string[] = []
  let [from, quoted] = [0, false]
  for (let i = 0; i < line.length; i++) {
    if (line[i] === '"') quoted = !quoted
    else if (line[i] === cellEnd && !quoted) {
      cells.push(line.slice(from, i))
      from = i + 1
    }
  }
  return [...cells, line.slice(from)]
}
