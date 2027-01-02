/**
 * Gaps of a letter that nobody has filled in: "Dear [Customer Name]", `{{first_name}}`, "on XX.XX.2027". A model leaves them where it does not know
 * something, and where it has seen a template. Narrow on purpose: `[Ticket 4711]`, `[EXTERNAL]`, a link in Markdown and a mask such as
 * `XXXX XXXX XXXX 1234` stand in honest letters every day.
 */
import type { Stretch } from '../claims/sentences.ts'

/** What somebody is to fill in, in the languages in which most letters are written. */
const THINGS = new Set(words(`
  name surname forename firstname lastname fullname username date time day month year address street city town zip postcode zipcode country number no nr phone telephone mobile
  email mail amount price total sum balance currency company organisation organization title position role department signature link url website webpage reason deadline hours
  location venue code placeholder salutation greeting topic product item quantity percentage reference id details description text here
  vorname nachname anrede datum uhrzeit tag monat jahr anschrift adresse straße strasse ort stadt plz land nummer telefon telefonnummer handynummer betrag preis summe währung firma unternehmen titel
  position abteilung unterschrift grund frist öffnungszeiten standort platzhalter thema produkt menge angaben beschreibung hier kunde kundin empfänger
  nom prénom adresse rue ville pays numéro téléphone courriel montant prix société entreprise titre poste lien raison délai heure lieu référence ici
  nombre apellido apellidos fecha hora dirección calle ciudad país número teléfono correo importe monto precio empresa cargo departamento firma enlace motivo plazo lugar referencia aquí
  nome cognome data ora indirizzo via città paese numero telefono importo prezzo azienda ruolo reparto collegamento scadenza luogo riferimento qui
  naam voornaam achternaam datum tijd adres straat plaats land nummer telefoonnummer bedrag prijs bedrijf functie afdeling handtekening reden termijn hier
  sobrenome hora endereço rua cidade telefone valor preço empresa assinatura prazo motivo aqui`))
/** What can stand beside it: "[Customer Name]", "[Date of the delivery]", "[Ihr Name]". */
const BESIDE = new Set(words(`
  your my our his her their the a an of for to in on at and or with this that insert enter add fill put write include specify provide first last full middle new old exact actual current relevant appropriate specific
  customer client recipient sender user guest patient employee member contact account order invoice tracking ticket case booking reservation appointment delivery shipping return refund payment billing
  support service sales manager agent representative office store shop hotel due start end expected estimated opening business phone telephone mobile bank transaction contract policy event meeting job
  ihr ihre ihren ihrem ihres dein deine mein meine unser unsere der die das des dem den ein eine einen einer und oder für zur zum von vom im am bitte einfügen eintragen ergänzen einsetzen angeben
  kunden kunde rechnungs bestell liefer termin genaue genaues konkretes konkrete aktuelles voraussichtliches
  votre vos notre mon ma le la les du des de un une et ou à au insérer indiquer ajouter préciser compléter client commande facture livraison
  su sus tu nuestro nuestra mi el los las del un una y o insertar indicar añadir completar cliente pedido factura entrega
  suo sua vostro nostro il lo gli dei della del e inserire indicare aggiungere cliente ordine fattura consegna
  uw jouw onze mijn het een van en of invullen invoegen klant bestelling factuur levering
  seu sua nosso o os as do da dos das e ou inserir preencher cliente pedido fatura entrega`))
/** Behind one of these comes what is missing, whatever it is: "[insert the reason for the delay]". */
const FILL_IN = /^(?:please |bitte )?(?:insert|enter|fill in|add|put|specify|einfügen|eintragen|hier|insérer|indiquer|insertar|inserire|inserir|invullen)\b|\b(?:einfügen|eintragen|einsetzen|ergänzen|invullen|invoegen|here|hier|ici|aquí|qui|aqui)$/iu
/** Nouns of German and Dutch that were put together: "Rechnungsnummer", "Kundenname", "Lieferdatum". */
const PUT_TOGETHER = /(?:name|namen|nummer|datum|adresse|adres|anschrift|betrag|bedrag|termin|frist|preis)$/u

/** "[Your Team]" is a gap, and "[Support Team]" stands in front of a subject. */
const WHOSE = new Set(words('your my our ihr ihre ihrem dein deine unser unsere votre notre su tu nuestro suo sua vostro uw jouw onze seu nosso'))
const WITH_WHOSE = new Set(words('team service support équipe equipo squadra equipe'))

function words(list: string): string[] {
  return list.split(/\s+/u).filter(Boolean)
}
/** `customerName`, `customer_name` and "customer's name" have the same words. */
export const wordsOf = (text: string): string[] => text.replace(/(\p{Ll})(\p{Lu})/gu, '$1 $2').toLowerCase().replace(/['’]s\b|\((?:s|en|n)\)/gu, '').split(/[^\p{L}\p{N}]+/u).filter(Boolean)

/** Whether what stands between brackets says what is to be filled in there. */
function isToFillIn(inside: string): boolean {
  const own = wordsOf(inside)
  // a list of fields is code: [id, name, address]
  if (own.length === 0 || own.length > 12 || inside.split(',').length > 2 || /^\s*["'`]|^\.{2,}/u.test(inside)) return false
  if (FILL_IN.test(inside.trim()) && own.length > 1) return true
  // a number behind it says which one of several, and a longer one is the thing itself: [Address 2], [Order 4711]
  const named = own.filter((word) => !/^\d$/u.test(word))
  const isWhose = WHOSE.has(named[0] ?? '') && named.some((word) => WITH_WHOSE.has(word))
  const isThing = (word: string): boolean => THINGS.has(word) || PUT_TOGETHER.test(word) || (isWhose && WITH_WHOSE.has(word))
  return named.length > 0 && named.length <= 8 && named.every((word) => isThing(word) || BESIDE.has(word)) && named.some(isThing)
}

/** The sign for a value that the Runtime hides from a model, such as `[name 1 kfzqt]`: whoever gets the letter reads the value. */
const OF_THE_RUNTIME = /^\p{Ll}[\p{L} -]{1,30}[ \u00a0]\d{1,9}(?:\.\d{1,3})?[ \u00a0][a-z]{5}(?:[ \u00a0]|$)/u

/** Whoever begins a letter writes one of these first. */
export const HELLO = [
  'dear', 'hello', 'hi', 'hey', 'good (?:morning|afternoon|evening)', 'sehr geehrte[rs]?', 'liebe[rs]?', 'hallo', 'guten (?:[Tt]ag|[Mm]orgen|[Aa]bend)', 'bonjour', 'chère?', 'hola', 'estimad[oa]', 'buen(?:os|as) (?:días|tardes)',
  'gentile', 'car[oa]', 'ciao', 'buongiorno', 'beste', 'geachte', 'olá', 'prezad[oa]',
].map((one) => `[${one[0]!.toUpperCase()}${one[0]}]${one.slice(1)}`).join('|')
const MR = String.raw`(?:(?:Mr|Mrs|Ms|Mx|Dr|Herr|Frau|M|Mme|Sr|Sra|Sig|Dhr|Mevr|dhr|mevrouw)\.?\s+)?`
/** Nobody is called that. A program has written it where it had no name. `Null` is a name, and `null` is none. */
const NO_NAME = new RegExp(String.raw`^[ \t>*_]*(?:${HELLO})\s+${MR}(?<it>null|undefined|None|NaN|nan|N\/A|n\/a|(?:Customer|Client|Recipient|User|First|Last|Your|Full) Name|Customer_Name|FirstName|LastName)[ \t*_]*[,!:.]?[ \t]*$`, 'gmu')
/** "Dear ,": only where a name has to follow. "Hello, " is a greeting of its own. */
const NOBODY_GREETED = /^[ \t>*_]*(?:Dear|Sehr geehrte[rs]?(?:\/r)?|Liebe[rs]?|Chère?|Estimad[oa]|Gentile|Geachte|Prezad[oa])(?:\s+(?:Mr|Mrs|Ms|Herr|Frau|Herr\/Frau)\.?)?\s+[,!:]/gmu

interface Way {
  /** The whole gap is the match, or its group `it`. */
  is: RegExp
  /** Whether what stands in the group `in` has to say what is missing. */
  byWords?: true
}

const WAYS: readonly Way[] = [
  // the tags of templates: Handlebars, Jinja, Mustache, Mailchimp, ERB
  { is: /\{\{[^{}\n]{1,80}\}\}/gu }, { is: /\{%[^{}\n]{1,80}%\}/gu }, { is: /\*\|[A-Z][A-Z0-9_:]{1,40}\|\*/gu }, { is: /<%=?[^<>\n]{1,80}%>/gu }, { is: /(?<![$\\])\$\{[\p{L}_][\p{L}\p{N}_. ]{0,60}\}/gu }, { is: /(?<![%\p{L}\p{N}])%{1,2}[A-Z][A-Z0-9]*(?:_[A-Z0-9]+)+%{1,2}(?![\p{L}\p{N}])/gu },
  // [Customer Name], and no link of Markdown, no footnote and no box of a list
  { is: /(?<![\]\\!\p{L}\p{N}])\[{1,2}(?<in>[^[\]\n]{2,90})\]{1,2}(?![([\p{L}\p{N}]|:\s?(?:https?:|[</]))/gu, byWords: true },
  // {customer_name}, and no part of an address, a formula or JSON
  { is: /(?<![\p{L}\p{N}{}^_$\\/=])\{(?<in>\p{L}[\p{L}\p{N}_. -]{1,60})\}(?![{}\p{L}\p{N}_/])/gu, byWords: true },
  // <Customer Name>, <<name>>. One word alone is an element of HTML, such as <address>
  { is: /<{1,2}(?<in>\p{L}[\p{L}'’.-]*(?:[ _]+[\p{L}'’.-]+){1,8})>{1,2}/gu, byWords: true }, { is: /<<(?<in>\p{L}[\p{L}\p{N}_ ]{1,60})>>/gu, byWords: true },
  { is: NO_NAME }, { is: NOBODY_GREETED },
  { is: /\[object Object\]|(?<![\p{L}])Invalid Date(?![\p{L}])/gu }, { is: /(?<![\p{L}])(?:EUR|USD|GBP|CHF|[€$£])\s?(?:NaN|undefined|null|None)(?![\p{L}])|(?<![\p{L}])(?:NaN|undefined)\s?(?:EUR|USD|GBP|CHF|[€$£])/gu },
  // a day: XX.XX.2027, 2027-XX-XX
  { is: /(?<![\p{L}\p{N}./-])(?:[Xx]{2}|\d{1,2})[./-][Xx]{2}[./-](?:[Xx]{2,4}|(?:19|20)\d{2})(?![\p{L}\p{N}])|(?<![\p{L}\p{N}./-])(?:[Xx]{4}|(?:19|20)\d{2})-[Xx]{2}-[Xx]{2}(?![\p{L}\p{N}])/gu },
  // an amount: EUR XX.XX
  { is: /(?<![\p{L}])(?:EUR|USD|GBP|CHF|[€$£])\s?[Xx]{2,}(?:[.,][Xx]{2,3})*(?![\p{L}\p{N}])|(?<![\p{L}\p{N}.,])[Xx]{2,}(?:[.,][Xx]{2,3})*\s?(?:EUR|USD|GBP|CHF|[€$£])(?![\p{L}])/gu },
  { is: /(?<![\p{L}])lorem ipsum(?![\p{L}])/giu }, { is: /(?<![\p{L}\p{N}])(?:TODO|FIXME|PLACEHOLDER|PLATZHALTER)(?:\s?:|(?=\]|\)))/gu },
]

/** Runs of X that stand for digits nobody knew: "call 0800 XXX XXXX", "order XXXXX". With digits behind them they hide a number that is known. */
const RUN_OF_X = /(?<![\p{L}\p{N}])(?<before>\+?\d[\d ()/-]{1,12}[ /-])?X{3,12}(?:[ -]X{3,12})*(?![\p{L}])(?<behind>[ -]?\d)?/gu
/** "TT.MM.JJJJ" where a day has to stand, and not where somebody is told how to write one. */
const DAY_IN_LETTERS = /(?<![\p{L}\p{N}./-])(?:DD|TT|JJ|GG|MM)[./-](?:MM|DD)[./-](?:YYYY|JJJJ|AAAA|YY)(?![\p{L}\p{N}])|(?<![\p{L}\p{N}./-])(?:YYYY|JJJJ|AAAA)-MM-(?:DD|TT|JJ)(?![\p{L}\p{N}])/gu
const HOW_TO_WRITE = /format|pattern|write|written|enter|type|schreib|eingeb|angeb|muster|écri|saisi|escrib|introdu|scriv|formato|noteer|schrijf/iu
/** A line to write on. In a form that somebody signs or fills in by hand it is none. */
const LINE_TO_WRITE_ON = /(?<![_\p{L}\p{N}])_{3,}(?![_\p{L}\p{N}])/gu
const BY_HAND = /sign|fill (?:in|out)|complete|unterschr|unterzeichn|ausfüll|ausgefüllt|zurücksend|signer|remplir|firm(?:ar|e)|rellen|compil|ondertek|invul|preench|assin/iu

/** Code is meant as it stands there. Same length, so that each place stays where it is. */
export const withoutCode = (text: string): string =>
  text.replace(/```[\s\S]*?(?:```|$)|~~~[\s\S]*?(?:~~~|$)|`[^`\n]+`|<(code|pre|script|style)\b(?:(?!<\1\b)[\s\S])*?<\/\1>/giu, (code) => code.replace(/[^\n]/gu, ' '))

const lineAround = (text: string, at: number): string => text.slice(text.lastIndexOf('\n', at - 1) + 1, text.indexOf('\n', at) === -1 ? text.length : text.indexOf('\n', at))

/** `Your letter says "Dear [Name]"`: whoever writes that speaks of a gap. */
export function isQuoted(text: string, start: number, end: number): boolean {
  const line = lineAround(text, start)
  const from = text.lastIndexOf('\n', start - 1) + 1
  const [before, behind] = [line.slice(Math.max(0, start - from - 200), start - from), line.slice(end - from, end - from + 200)]
  if (/[“„«‹][^“”„«»‹›]*$/u.test(before) && /^[^“”„«»‹›]*[”“»›]/u.test(behind)) return true
  return ((before.match(/(?<!\d)"/gu)?.length ?? 0) % 2 === 1) && behind.includes('"')
}

/** In their order, and none inside of another one. */
export function gapsIn(text: string): Stretch[] {
  const read = withoutCode(text)
  const found: Stretch[] = []
  const add = (start: number, end: number): void => void (found.some((one) => one.start < end && one.end > start) || found.push({ start, end }))
  // `[b]` and `[/b]`: a forum writes its letters in bold with them
  const hasTags = /\[\/(?:b|i|u|url|img|quote|code|name|list|size|color)\]/iu.test(read)
  for (const { is, byWords } of WAYS) {
    for (const match of read.matchAll(is)) {
      const inside = match.groups?.['in']
      if (byWords && (inside === undefined || OF_THE_RUNTIME.test(inside) || (hasTags && match[0].startsWith('[')) || !isToFillIn(inside))) continue
      const own = match.groups?.['it'] ?? match[0]
      const start = match.index + match[0].lastIndexOf(own)
      add(start + (own.length - own.trimStart().length), start + own.trimEnd().length)
    }
  }
  for (const match of read.matchAll(RUN_OF_X)) if (match.groups?.['behind'] === undefined && (match.groups?.['before'] !== undefined || /X{4,}/u.test(match[0]))) add(match.index, match.index + match[0].length)
  for (const match of read.matchAll(DAY_IN_LETTERS)) if (!HOW_TO_WRITE.test(lineAround(read, match.index))) add(match.index, match.index + match[0].length)
  if (!BY_HAND.test(read)) for (const match of read.matchAll(LINE_TO_WRITE_ON)) if (/\p{L}/u.test(lineAround(read, match.index))) add(match.index, match.index + match[0].length)
  return found.filter(({ start, end }) => !isQuoted(read, start, end)).sort((a, b) => a.start - b.start)
}
