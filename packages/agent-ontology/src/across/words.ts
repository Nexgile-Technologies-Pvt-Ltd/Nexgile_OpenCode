/**
 * What tables and columns of different systems are about, by their names and comments: `accounts` of a CRM, `KNA1` of an ERP and `clientes` of a shop are the customers.
 *
 * Inside one database `names.ts` compares names strictly, because a wrong word there makes a wrong link. Here a name only says which tables are worth a look: what makes two
 * of them the same are their keys and their rows. So the lists are wider, and hold more languages.
 */
import { GENERAL_WORDS, ID_WORDS, isShortFor, meaningsOf, PLAIN_WORDS, sameWord, wordsOf } from '../from-sql/names.ts'

/** What a table can be about. The first word is how it is called. */
const THINGS: readonly (readonly string[])[] = [
  ['customer', 'client', 'buyer', 'debitor', 'debtor', 'kunde', 'kundin', 'shopper', 'account', 'subscriber', 'abonnent', 'cliente', 'klant', 'klient', 'kund', 'acheteur', 'abnehmer', 'cust', 'acct', 'kd', 'kdn'],
  ['supplier', 'vendor', 'seller', 'creditor', 'kreditor', 'lieferant', 'fournisseur', 'proveedor', 'fornitore', 'leverancier', 'dostawca', 'zulieferer', 'vend', 'supp', 'lief'],
  ['business partner', 'partner', 'geschaeftspartner', 'company', 'firma', 'organisation', 'organization', 'unternehmen', 'societe', 'empresa', 'azienda', 'bedrijf', 'bp'],
  ['product', 'item', 'article', 'artikel', 'material', 'sku', 'ware', 'produkt', 'good', 'part', 'produit', 'producto', 'prodotto', 'articulo', 'articolo', 'teil', 'erzeugnis', 'prod', 'mat'],
  ['employee', 'staff', 'worker', 'mitarbeiter', 'mitarbeiterin', 'personnel', 'personal', 'user', 'benutzer', 'salesperson', 'empleado', 'employe', 'dipendente', 'medewerker', 'angestellter', 'colleague', 'emp', 'empl'],
  ['contact', 'kontakt', 'ansprechpartner', 'contacto', 'contatto', 'person', 'contactperson'],
  ['order', 'auftrag', 'bestellung', 'salesorder', 'commande', 'pedido', 'ordine', 'bestelling', 'zamowienie', 'kundenauftrag', 'ord', 'so', 'sales order'],
  ['purchase order', 'purchase', 'einkauf', 'procurement', 'achat', 'compra', 'acquisto', 'inkoop', 'po'],
  ['invoice', 'bill', 'billing', 'rechnung', 'faktura', 'facture', 'factura', 'fattura', 'factuur', 'inv'],
  ['payment', 'zahlung', 'zahlungseingang', 'paiement', 'pago', 'pagamento', 'betaling', 'receipt'],
  ['refund', 'erstattung', 'credit note', 'gutschrift', 'rueckzahlung', 'remboursement', 'reembolso', 'rimborso'],
  ['return', 'retoure', 'ruecksendung', 'rma', 'rueck', 'rueckgabe', 'ruecklieferung', 'retour', 'devolucion', 'reso', 'retourzending'],
  ['quote', 'quotation', 'angebot', 'offer', 'devis', 'presupuesto', 'preventivo', 'offerte'],
  ['opportunity', 'deal', 'chance', 'verkaufschance', 'pipeline'],
  ['lead', 'prospect', 'interessent'],
  ['contract', 'vertrag', 'agreement', 'contrat', 'contrato', 'contratto', 'subscription', 'abo', 'abonnement', 'contr'],
  ['ticket', 'case', 'incident', 'request', 'issue', 'anfrage', 'stoerung', 'fall', 'vorgang', 'complaint', 'reklamation', 'beschwerde', 'tick', 'tkt', 'incidencia', 'melding'],
  ['shipment', 'delivery', 'lieferung', 'versand', 'shipping', 'livraison', 'entrega', 'consegna', 'levering', 'sendung', 'parcel', 'paket'],
  ['warehouse', 'depot', 'lager', 'plant', 'werk', 'storage', 'entrepot', 'almacen', 'magazzino', 'magazijn', 'lagerort', 'whse', 'wh'],
  ['store', 'shop', 'filiale', 'branch', 'laden', 'standort', 'location', 'site', 'magasin', 'tienda', 'negozio', 'niederlassung'],
  ['stock', 'inventory', 'bestand', 'lagerbestand', 'inventar', 'existencias', 'giacenza', 'voorraad'],
  ['department', 'abteilung', 'division', 'unit', 'bereich', 'departement', 'departamento', 'reparto', 'afdeling'],
  ['cost center', 'costcenter', 'cost centre', 'kostenstelle', 'centro de costo'],
  ['project', 'projekt', 'projet', 'proyecto', 'progetto', 'proj'],
  ['asset', 'anlage', 'equipment', 'machine', 'maschine', 'geraet', 'device', 'equipo', 'attrezzatura'],
  ['vehicle', 'fahrzeug', 'car', 'truck', 'vehicule', 'vehiculo', 'veicolo'],
  ['campaign', 'kampagne', 'campagne', 'campana'],
  ['country', 'land', 'nation', 'pays', 'pais', 'paese', 'ctry', 'ctry cd', 'land kz'],
  ['currency', 'waehrung', 'devise', 'moneda', 'valuta', 'exchange rate', 'umrechnungskurs'],
  ['category', 'group', 'gruppe', 'class', 'klasse', 'kategorie', 'family', 'warengruppe', 'categorie', 'categoria', 'cat', 'cat cd', 'categoria', 'product grp'],
  ['region', 'territory', 'gebiet', 'sales office', 'verkaufsbuero', 'vertriebsgebiet'],
  ['price', 'preis', 'pricelist', 'preisliste', 'prix', 'precio', 'prezzo', 'tarif', 'prc', 'vk preis'],
  ['user account', 'login', 'konto'],
  ['call', 'anruf', 'activity', 'aktivitaet', 'meeting', 'besuch', 'visit', 'interaction'],
]
/** Behind the name of a thing they make another thing of it: the lines of an order, the prices of a product. */
const PARTS: readonly (readonly string[])[] = [
  ['line', 'position', 'positionen', 'zeile', 'detail', 'ligne', 'linea', 'regel', 'posten', 'orderline', 'orderitem'],
  ['address', 'adresse', 'anschrift', 'direccion', 'indirizzo', 'adres'],
  ['text', 'translation', 'uebersetzung', 'bezeichnung', 'description', 'beschreibung', 'language', 'sprache'],
  ['history', 'log', 'audit', 'verlauf', 'historie', 'protokoll', 'journal', 'event', 'change'],
  ['status', 'state', 'stufe', 'stage', 'stat', 'stat cd'],
  ['month', 'monat', 'monthly', 'daily', 'weekly', 'year', 'jahr', 'summary', 'statistic', 'statistik', 'total', 'aggregate', 'report', 'kennzahl', 'margin', 'marge'],
  ['note', 'notiz', 'comment', 'kommentar', 'attachment', 'anhang', 'document', 'dokument', 'file'],
  ['type', 'typ', 'art', 'kind'],
  ['mapping', 'map', 'xref', 'crossreference', 'link', 'zuordnung', 'bridge', 'assignment', 'membership', 'role', 'rolle'],
]
/** What a name says of a table that nobody should take for the real one. */
const NOT_REAL: readonly (readonly string[])[] = [
  ['test', 'tests', 'testing', 'demo', 'dummy', 'sample', 'sandbox', 'muster', 'playground', 'example', 'beispiel', 'fake', 'mock'],
  ['old', 'alt', 'legacy', 'archive', 'archiv', 'archived', 'obsolete', 'deprecated', 'former', 'bak', 'backup', 'copy', 'kopie', 'sicherung', 'snapshot', 'export', 'dump', 'extract', 'auszug', 'frozen'],
  ['import', 'staging', 'stage', 'stg', 'raw', 'landing', 'inbox', 'tmp', 'temp', 'load', 'interface', 'queue', 'outbox'],
]

/** SAP calls its tables by codes, and so do the many companies that copy them into a warehouse. Each one in the words of the lists above. */
const TABLES_OF_SAP: Readonly<Record<string, string>> = {
  KNA1: 'customer', KNB1: 'customer company', KNVV: 'customer sales', KNVK: 'contact', KNVP: 'customer role', BUT000: 'business partner', ADRC: 'address', LFA1: 'supplier', LFB1: 'supplier company', LFM1: 'supplier purchase',
  MARA: 'product', MAKT: 'product text', MARC: 'product warehouse', MARD: 'stock', MBEW: 'product price', MVKE: 'product sales', T023: 'category', T023T: 'category text',
  VBAK: 'order', VBAP: 'order line', VBEP: 'order line', VBUK: 'order status', VBRK: 'invoice', VBRP: 'invoice line', LIKP: 'shipment', LIPS: 'shipment line', VTTK: 'shipment',
  EKKO: 'purchase order', EKPO: 'purchase order line', EBAN: 'purchase order', BKPF: 'journal', BSEG: 'journal line', BSID: 'invoice', BSAD: 'invoice', PA0001: 'employee', PA0002: 'employee', T001: 'company', T001W: 'store warehouse', T001L: 'warehouse',
  CSKS: 'cost center', CSKT: 'cost center text', AUFK: 'project', AFKO: 'order', PROJ: 'project', PRPS: 'project', ANLA: 'asset', EQUI: 'asset', EQKT: 'asset text', T005: 'country', T005T: 'country text', TCURR: 'currency', TCURC: 'currency', TVKBT: 'region text', TVKBZ: 'region', QMEL: 'ticket', VEDA: 'contract', CRMD_ORDERADM_H: 'ticket',
}

/** What a column can hold, so that `name`, `NAME1` and `firma` are found together. The first word is how it is called. */
const FIELDS: readonly (readonly string[])[] = [
  ['name', 'name 1', 'company name', 'customer name', 'cust name', 'custname', 'company', 'firma', 'firmenname', 'bezeichnung', 'title', 'titel', 'nom', 'nombre', 'nome', 'naam', 'display name', 'account name', 'maktx', 'short text', 'kurztext', 'nm', 'desc', 'descr', 'bez'],
  ['first name', 'vorname', 'given name', 'prenom', 'vorna'],
  ['last name', 'nachname', 'surname', 'family name', 'nachn'],
  ['street', 'strasse', 'str', 'stras', 'address line', 'address', 'adresse', 'anschrift', 'rue', 'calle', 'via', 'billing street', 'addr', 'addr 1', 'address line 1'],
  ['postal code', 'postcode', 'zip', 'zip code', 'zipcode', 'plz', 'postleitzahl', 'pstlz', 'billing postal code', 'cap', 'code postal'],
  ['city', 'ort', 'ort 01', 'town', 'stadt', 'ville', 'ciudad', 'citta', 'plaats', 'billing city'],
  ['country', 'land', 'land 1', 'country code', 'laenderkennzeichen', 'pays', 'pais', 'billing country'],
  ['region', 'vkbur', 'sales office', 'verkaufsbuero', 'territory', 'gebiet', 'state', 'bundesland', 'regio'],
  ['phone', 'telephone', 'telefon', 'tel', 'telf 1', 'mobile', 'handy', 'phone number', 'phone no', 'fon'],
  ['email', 'e mail', 'mail', 'smtp addr', 'email address', 'correo', 'mail address'],
  ['website', 'url', 'homepage', 'domain'],
  ['tax number', 'vat', 'vat id', 'vat number', 'ustid', 'ust id', 'stceg', 'tax id', 'steuernummer', 'stcd 1'],
  ['branch', 'industry', 'branche', 'brsch', 'sector', 'segment', 'vkgrp', 'sales group', 'ind cd', 'sector'],
  ['responsible', 'owner', 'in charge', 'account manager', 'sales rep', 'betreuer', 'zustaendig', 'salesperson', 'vertreter', 'rep', 'rep nm', 'responsable', 'kundenbetreuer'],
  ['credit limit', 'kreditlimit', 'klimk', 'kreditrahmen'],
  ['created', 'created at', 'created on', 'erdat', 'angelegt', 'angelegt am', 'erstellt', 'creation date', 'customer since', 'kunde seit', 'entry date', 'crt dt', 'create date', 'created dt', 'creado', 'cree le', 'anlagedatum'],
  ['changed', 'changed at', 'updated at', 'modified', 'aedat', 'geaendert', 'last change', 'last modified', 'laeda', 'upd dt', 'update date', 'modified on', 'changed on', 'modificado', 'geaendert am', 'last upd'],
  ['day', 'date', 'datum', 'ordered at', 'order date', 'auftragsdatum', 'audat', 'bestelldatum', 'placed at', 'fecha', 'data', 'dt', 'tag'],
  ['delivery day', 'delivery date', 'lieferdatum', 'vdatu', 'due date', 'wadat', 'shipped at', 'liefertermin'],
  ['invoice day', 'invoice date', 'rechnungsdatum', 'fkdat'],
  ['amount', 'total', 'betrag', 'netwr', 'net value', 'nettowert', 'summe', 'sum', 'value', 'wert', 'montant', 'importe', 'net', 'net amount', 'amt', 'net amt', 'tot', 'total amount'],
  ['price', 'preis', 'netpr', 'list price', 'unit price', 'listenpreis', 'verkaufspreis', 'vkp', 'prix', 'precio'],
  ['cost', 'kosten', 'stprs', 'standard cost', 'einstandspreis', 'purchase price', 'einkaufspreis', 'ekp'],
  ['currency', 'waehrung', 'waerk', 'waers', 'devise', 'currency code', 'moneda'],
  ['quantity', 'menge', 'qty', 'kwmeng', 'fkimg', 'labst', 'anzahl', 'stock', 'bestand', 'on hand', 'pieces', 'stueck'],
  ['unit', 'einheit', 'meins', 'vrkme', 'uom', 'unit of measure'],
  ['weight', 'gewicht', 'brgew', 'ntgew', 'poids', 'peso'],
  ['category', 'matkl', 'warengruppe', 'product group', 'kategorie', 'group', 'gruppe', 'family'],
  ['barcode', 'ean', 'ean 11', 'gtin', 'upc'],
  ['channel', 'kanal', 'vtweg', 'vertriebsweg', 'sales channel'],
  ['status', 'state', 'gbstk', 'stand', 'zustand', 'estado', 'stato', 'statut', 'stage'],
  ['kind', 'type', 'typ', 'art', 'auart', 'record type'],
  ['language', 'sprache', 'spras', 'lang', 'locale'],
  ['birthday', 'birth date', 'geburtsdatum', 'gbdat', 'date of birth'],
  ['begins', 'begins on', 'start date', 'valid from', 'beginn', 'gueltig ab', 'begda', 'from'],
  ['ends', 'ends on', 'end date', 'valid to', 'valid until', 'ende', 'gueltig bis', 'endda', 'until'],
]

/** How SAP calls the numbers of these things, in every table in which one stands. */
const COLUMNS_OF_SAP: Readonly<Record<string, string>> = {
  KUNNR: 'customer', KUNAG: 'customer', KUNRG: 'customer', KUNWE: 'customer', LIFNR: 'supplier', PARTNER: 'business partner', MATNR: 'product', VBELN: 'order invoice shipment contract', AUBEL: 'order', VGBEL: 'order', EBELN: 'purchase order', AUFNR: 'order', PERNR: 'employee', WERKS: 'warehouse store', LGORT: 'warehouse',
  KOSTL: 'cost center', EQUNR: 'asset', ANLN1: 'asset', PSPNR: 'project', QMNUM: 'ticket', MATKL: 'category',
}

/** In a system of SAP this column holds a number that other tables know too. */
export const isNumberOfSap = (column: string): boolean => column.toUpperCase() in COLUMNS_OF_SAP

const folded = (text: string): string[] => wordsOf(text.replaceAll('ä', 'ae').replaceAll('ö', 'oe').replaceAll('ü', 'ue').replaceAll('Ä', 'Ae').replaceAll('Ö', 'Oe').replaceAll('Ü', 'Ue'))
const prepared = (lists: readonly (readonly string[])[]): readonly (readonly string[])[][] => lists.map((list) => list.map(folded))
const [things, parts, notReal, fields] = [prepared(THINGS), prepared(PARTS), prepared(NOT_REAL), prepared(FIELDS)]

/** The phrases of a list that end with this word, each with its group. A source has thousands of tables and far fewer words. */
function endingWith(lists: readonly (readonly string[])[][]): (word: string) => readonly { group: number; phrase: readonly string[] }[] {
  const all = lists.flatMap((phrases, group) => phrases.map((phrase) => ({ group, phrase })))
  const known = new Map<string, readonly (typeof all)[number][]>()
  return (word) => {
    let found = known.get(word)
    if (!found) { found = all.filter(({ phrase }) => sameWord(phrase.at(-1)!, word)); if (known.size < 20_000) known.set(word, found) }
    return found
  }
}
const [thingsWith, partsWith] = [endingWith(things), endingWith(parts)]

const endsIn = (words: readonly string[], phrase: readonly string[]): boolean => words.length >= phrase.length && phrase.every((word, at) => sameWord(words[words.length - phrase.length + at]!, word))
const holds = (words: readonly string[], phrase: readonly string[]): boolean => words.some((_, at) => endsIn(words.slice(0, words.length - at), phrase))

export interface About {
  /** Groups of `THINGS`, those of the last words first. */
  things: number[]
  /** Groups of `PARTS`: another thing that belongs to one of them. */
  parts: number[]
  /** A word that says that nobody should take it for the real one: `test`, `old`, `staging`. */
  notReal: string | null
  /** What is left of the name when nothing of it is known, to compare it as it is. */
  words: string[]
}
/** A glued German word is known by its end: `Kundenstamm` and `Auftragspositionen` by what stands in them. */
function unglued(word: string): string[] {
  if (thingsWith(word).some(({ phrase }) => phrase.length === 1)) return [word]
  for (const ending of ['stammdaten', 'stammsatz', 'stamm', 'kopfdaten', 'koepfe', 'kopf', 'positionen', 'position', 'daten', 'liste', 'tabelle', 'preise', 'adressen', 'texte', 'historie', 'bestand', 'nummer', 'gruppen', 'gruppe', 'lines', 'line', 'items', 'item']) {
    if (word.length > ending.length + 3 && word.endsWith(ending)) return [word.slice(0, -ending.length).replace(/(?<=\p{L}{4})s$/u, ''), ending]
  }
  return [word]
}

/** What a table is about, by its name, by what SAP calls so, and by its comment. */
export function aboutOf(name: string, comment?: string): About {
  const sap = TABLES_OF_SAP[name.toUpperCase().replace(/^(?:.*[_./])?(?=(?:[A-Z]{2,4}\d{0,4}|[A-Z]\d{3}[A-Z]?|PA\d{4})$)/, '')]
  const own = (sap ? folded(sap) : folded(name).flatMap(unglued)).filter((word) => !/^\d+$/.test(word))
  /** Each group with the place at which its name ends. */
  const find = (by: typeof thingsWith, words: readonly string[]): Map<number, number> => {
    const found = new Map<number, number>()
    for (const [at, word] of words.entries()) for (const { group, phrase } of by(word)) if (endsIn(words.slice(0, at + 1), phrase)) found.set(group, Math.max(found.get(group) ?? -1, at + 0.1 * phrase.length))
    return found
  }
  const ordered = (found: ReadonlyMap<number, number>): number[] => [...found].sort((left, right) => right[1] - left[1] || left[0] - right[0]).map(([group]) => group)
  // a comment is a sentence, and its first words say what the table is: "Companies that buy from us or might"
  const said = comment === undefined ? [] : folded(comment.split(/[.:;,(]/, 1)[0]!).slice(0, 8).flatMap(unglued)
  const [byName, byComment] = [ordered(find(thingsWith, own)), said.length <= 3 ? ordered(find(thingsWith, said)) : []]
  // `CUST_ALL`, `prod_master`: only where nothing else says it, because a short form can be one of many words
  const byShort = byName.length + byComment.length > 0 ? [] : things.flatMap(([[first]], at) => (own.some((word) => word.length >= 4 && isShortFor(word, first!)) ? [at] : []))
  const found = byName.length > 0 ? byName : byComment.length > 0 ? byComment : byShort.slice(0, 1)
  const isPart = [...new Set([...find(partsWith, own).keys(), ...(byName.length === 0 && said.length <= 3 ? find(partsWith, said).keys() : [])])].sort((left, right) => left - right)
  const warns = notReal.flatMap((phrases) => phrases.flat()).find((word) => own.includes(word) || (sap !== undefined && folded(name).includes(word)))
  return { things: found, parts: isPart, notReal: warns ?? null, words: own }
}

/**
 * What a column can point to by its name, without the word for a number: `customer_no`, `KundenNr`, `codigo_cliente` and `KUNNR` all point to a customer. SAP calls the number of an
 * order, an invoice and a delivery all `VBELN`, so there can be several. Nothing when the name does not say it.
 */
export function pointsTo(name: string): number[] {
  const sap = COLUMNS_OF_SAP[name.toUpperCase()]
  if (sap) return things.flatMap((phrases, at) => (phrases.some((phrase) => holds(folded(sap), phrase)) ? [at] : []))
  const words = folded(name).flatMap((word) => { const [, before] = /^(\p{L}{3,}?)(?:no|nr|id|num|nummer|code)$/u.exec(word) ?? []; return before ? [before] : [word] })
  // `bill_to_customer_id` is a customer: the last word says it, and of two that end there the longer one
  let best: { group: number; end: number } | null = null
  for (const [at, word] of words.entries()) for (const { group, phrase } of thingsWith(word)) if (endsIn(words.slice(0, at + 1), phrase) && (best === null || at + 0.1 * phrase.length > best.end)) best = { group, end: at + 0.1 * phrase.length }
  return best === null ? [] : [best.group]
}

/** A name without the word for a number: `meter_no`, `MeterId` and `meter` are all "meter". Nothing when what is left could be in any table: a name, a kind, a position. */
function ownWords(name: string): readonly string[] {
  const words = folded(name).filter((word) => !ID_WORDS.has(word) && !/^\d+$/.test(word))
  return words.every((word) => PLAIN_WORDS.has(word) || GENERAL_WORDS.has(word)) || fieldOf(words.join(' ')) !== null ? [] : words
}
/**
 * What a table is called by the company itself, where no list above knows it: the meters of a power supplier, the wards of a hospital. It is the column of its key without the word for a number, or
 * the name of the table. Nothing for a table that the lists know: its own words find it.
 */
export const calledBy = ({ things: known, words }: About, [key, ...more]: readonly string[]): (readonly string[])[] =>
  known.length > 0 ? [] : [more.length === 0 && key !== undefined ? ownWords(key) : [], ownWords(words.join(' '))].filter((phrase) => phrase.length > 0)
/** Whether a column names it in the same words: `old_meter` and `METER_ID` name a meter, and `metering_point` another thing. */
export const isCalled = (column: string, phrases: readonly (readonly string[])[]): boolean => { const words = ownWords(column); return phrases.some((phrase) => endsIn(words, phrase)) }

/** How much two tables are about the same by what they are called: 1 the same thing, 0 another one, and between them when nobody knows. */
export function sameAbout(left: About, right: About): number {
  const [both, one] = [left.things.filter((group) => right.things.includes(group)), left.things.length > 0 && right.things.length > 0]
  const partsAgree = left.parts.length === 0 && right.parts.length === 0 ? 1 : left.parts.some((group) => right.parts.includes(group)) ? 1 : 0.25
  if (both.length > 0) {
    const isMain = left.things[0] === right.things[0]
    return (isMain ? 1 : 0.6) * partsAgree
  }
  const shared = left.words.filter((word) => word.length > 2 && right.words.some((other) => sameWord(word, other) || meaningsOf(word).some((group) => meaningsOf(other).includes(group)))).length
  const alike = shared / Math.max(1, Math.min(left.words.length, right.words.length))
  if (one) return 0.1 * alike
  return alike >= 1 ? 0.9 * partsAgree : alike > 0 ? 0.4 * alike * partsAgree : 0.3
}
/** How a thing is called in English, for a proposal without a model. */
export const nameOfThing = (about: About): string | null => (about.things.length === 0 ? null : THINGS[about.things[0]!]![0]!)

const known = new Map<string, readonly number[]>()
/** The groups of a column in `FIELDS`: more than one when its name has several meanings, as `state` has. */
function fieldGroups(name: string): readonly number[] {
  let groups = known.get(name)
  if (groups === undefined) {
    const words = folded(name)
    const lengths = fields.map((phrases) => Math.max(0, ...phrases.filter((phrase) => endsIn(words, phrase) && words.length - phrase.length <= 1).map((phrase) => phrase.length + (words.length === phrase.length ? 0.5 : 0))))
    const most = Math.max(...lengths)
    groups = most > 0 ? lengths.flatMap((length, at) => (length === most ? [at] : [])) : []
    if (known.size < 50_000) known.set(name, groups)
  }
  return groups
}
/** How much two columns say the same by their names: 1 when it is clear, and a little less when one of them has several meanings. */
export function sameField(left: string, right: string): number {
  const [a, b] = [fieldGroups(left), fieldGroups(right)]
  if (a.some((group) => b.includes(group))) return a.length + b.length === 2 ? 1 : 0.8
  const [one, two] = [folded(left), folded(right)]
  if (one.join('') === two.join('')) return 1
  if (a.length > 0 && b.length > 0) return 0
  const shared = one.filter((word) => word.length > 2 && two.some((other) => sameWord(word, other))).length
  return shared === 0 ? 0.1 : (0.6 * shared) / Math.max(one.length, two.length)
}
/** How a field is called in English, when its name is known. */
export const fieldOf = (name: string): string | null => { const [group] = fieldGroups(name); return group === undefined ? null : FIELDS[group]![0]! }
