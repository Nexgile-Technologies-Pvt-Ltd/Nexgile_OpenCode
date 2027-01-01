/**
 * How a document says that a number is that of a customer, an order or a product: "customer no. 4711", "Kd.-Nr. 4711", "numéro de client : 4711". The words of the map come first, and those
 * of its languages beside them, because a map has one title and its documents come from several countries. Pure.
 */

/** One line for each kind of thing: how it is called in English, German, French, Polish, Spanish, Italian and Dutch, in the forms that stand in front of a number. */
const THINGS: readonly string[] = [
  'customer customers client clients buyer debtor account kunde kunden kundin kundinnen kd kdn debitor debitoren debitorn auftraggeber auftraggebers mandant mandanten abnehmer client cliente clienti clientes klient klienta klientka klienci kontrahent kontrahenta odbiorca odbiorcy klant klanten acheteur',
  'supplier suppliers vendor vendors creditor lieferant lieferanten lief kreditor kreditoren fournisseur fournisseurs proveedor proveedores fornitore fornitori dostawca dostawcy leverancier',
  'order orders po auftrag auftrags auftraege aufträge bestellung bestellungen bestell commande commandes pedido pedidos ordine ordini zamówienie zamówienia zamowienie zamowienia bestelling',
  'product products article articles item items material sku part parts produkt produkte produkts artikel artikels art teil teile sach materialien produit produits référence reference producto productos artículo artículos prodotto prodotti articolo articoli produktu towar towaru',
  'invoice invoices bill rechnung rechnungen rechnungs facture factures factura facturas fattura fatture faktura faktury factuur',
  'contract contracts agreement vertrag vertrages vertrags verträge contrat contrats contrato contratos contratto contratti umowa umowy contract overeenkomst',
  'employee employees staff mitarbeiter mitarbeiters personal pers employé salarié empleado dipendente pracownik pracownika',
  'project projects projekt projekte projekts projet projets proyecto progetto projektu',
  'delivery deliveries shipment lieferung lieferungen lieferschein lieferscheins livraison entrega consegna dostawa dostawy levering',
  'claim claims case ticket schaden schadens fall vorgang vorgangs sinistre dossier siniestro szkoda szkody',
  'machine machines unit device equipment serial gerät geräte geraet maschine maschinen serien appareil máquina macchina maszyna urządzenie',
  'phone telephone fax mobile telefon tel handy mobil fax téléphone teléfono telefono', 'tax vat ust steuer tva nip iva', 'bank account iban konto compte cuenta conto',
  // places in a document
  'page pages sheet sheets section sections paragraph clause chapter line lines row step table figure version revision seite seiten blatt abschnitt absatz ziffer punkt kapitel zeile zeilen spalte schritt tabelle abbildung anlage anhang annexe ligne étape strona stronie strony sekcja punkt rozdział wiersz página páginas sección línea pagina pagine sezione riga regel bladzijde',
]
/** Of one line, and never of two: an "account" is a customer where the map says so, and else the one of a bank. */
const LINES = THINGS.map((line) => [...new Set(line.split(' '))])

/** "Number", in the forms that stand before it or behind it. */
const NUMBER = ['number', 'numbers', 'no', 'nos', 'nr', 'nrn', 'nummer', 'nummern', 'num', 'numéro', 'numero', 'número', 'numer', 'numery', 'nummers', 'n', 'id', 'ident', 'code', 'ref', 'reference', 'key', 'kennung', 'identifiant']

const lower = (text: string): string => text.normalize('NFC').toLowerCase()
const escaped = (word: string): string => word.replace(/[.*+?^${}()|[\]\\/-]/gu, '\\$&').replace(/\s+/gu, '[\\s-]+')
const oneOf = (words: Iterable<string>): string => `(?:${[...new Set(words)].sort((a, b) => b.length - a.length).map(escaped).join('|')})`

/** What stands in front of a number, or above it. */
export interface Labels {
  /** "Customer no.", "Kundennummer", "numéro de client": what comes behind it is the number. */
  named: RegExp
  /** "Customer" alone: a number counts only right behind it. */
  alone: RegExp
  /** What the number of another thing is called: "order no.", "Rechnung". */
  other: RegExp
}

/** `called`: how the map calls the thing: its title, its id and the other words for it. */
export function labelsOf(called: readonly string[]): Labels {
  const said = [...new Set(called.map(lower).map((word) => word.replaceAll('_', ' ').trim()).filter((word) => /\p{L}{2}/u.test(word)))]
  const own = LINES.filter((line) => said.some((word) => line.includes(word)))
  const words = [...said, ...own.flat()]
  const others = LINES.filter((line) => !own.includes(line)).flat().filter((word) => !words.includes(word))
  const [thing, other, number] = [oneOf(words), oneOf(others), `(?:${oneOf(NUMBER)}|n[°ºo]|№|#)`]
  const namedBy = (one: string): string =>
    // "Kundennummer", "Kd.-Nr.", "customer's number", and "numéro de client", "No. of the customer"
    `(?:${one}(?:s|['’]s)?[\\s.\\-–_/]{0,3}${number}(?![\\p{L}\\p{N}])|${number}\\.?\\s{0,2}(?:(?:of|de|du|des|der|del|della|di|do|da|van)\\s+(?:(?:the|our|your|la|le|el)\\s+)?|d['’])?${one}(?!\\p{L}))`
  const from = '(?<![\\p{L}\\p{N}])'
  return { named: new RegExp(`${from}${namedBy(thing)}`, 'giu'), alone: new RegExp(`${from}${thing}(?!\\p{L})`, 'giu'), other: new RegExp(`${from}(?:${namedBy(other)}|${other}(?!\\p{L}))`, 'giu') }
}
