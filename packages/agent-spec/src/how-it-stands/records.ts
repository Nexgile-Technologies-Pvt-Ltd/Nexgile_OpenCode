/**
 * How a record of ours says that it stands (`index.ts`): `status: label_created`, `delivered_at: null`, `stock: 0`, `decision: pending`. What a field says is
 * taken as all that can be true with it: `status: shipped` can mean that it is on its way, and that it has arrived long ago. Of a record only what all of its
 * fields leave open stays. Where a word can mean two things, and where two fields of a record say the opposite, it says nothing. Pure.
 */
import { holds, isFields, isNothing, type Fields, namesIn, namesInWords, NO_THING, numberOf, ofField, PACKED, shown, STATUS, whole, wordsOf } from '../their-word/records.ts'
import type { StandsKind } from './index.ts'

export type StandsSubject = 'delivery' | 'money' | 'refund' | 'return' | 'contract' | 'decision' | 'stock'
const STATES = {
  delivery: ['packed', 'on_way', 'delivered', 'lost', 'called_off'],
  money: ['paid', 'open'],
  refund: ['refunded', 'not_refunded'],
  return: ['back', 'not_back', 'coming_back'],
  contract: ['ended', 'running'],
  decision: ['approved', 'refused', 'in_review'],
  stock: ['there', 'gone'],
} as const satisfies Record<StandsSubject, readonly string[]>
export type RecordState = (typeof STATES)[StandsSubject][number]
const SUBJECTS = Object.keys(STATES) as StandsSubject[]

/** With which states of a record each sentence can be true. */
const FITS: Readonly<Record<StandsKind, { subject: StandsSubject; states: readonly RecordState[] }>> = {
  on_its_way: { subject: 'delivery', states: ['on_way'] },
  sent: { subject: 'delivery', states: ['on_way', 'delivered', 'lost'] },
  delivered: { subject: 'delivery', states: ['delivered'] },
  not_sent: { subject: 'delivery', states: ['packed'] },
  paid: { subject: 'money', states: ['paid'] },
  unpaid: { subject: 'money', states: ['open'] },
  refunded: { subject: 'refund', states: ['refunded'] },
  came_back: { subject: 'return', states: ['back'] },
  not_back: { subject: 'return', states: ['not_back', 'coming_back'] },
  ended: { subject: 'contract', states: ['ended'] },
  running: { subject: 'contract', states: ['running'] },
  approved: { subject: 'decision', states: ['approved'] },
  refused: { subject: 'decision', states: ['refused'] },
  in_review: { subject: 'decision', states: ['in_review'] },
  in_stock: { subject: 'stock', states: ['there'] },
  sold_out: { subject: 'stock', states: ['gone'] },
}
export const SUBJECT_OF = (kind: StandsKind): StandsSubject => FITS[kind].subject

/** What one record says of one thing. */
export interface StandsRecord {
  subject: StandsSubject
  /** What can be true. */
  can: readonly RecordState[]
  /** The field that says most of it, as the system calls it, and what stands in it. Empty: nothing stands in it. */
  field: string
  value: string
  /** Its numbers and ids, and those of the records around it, in small letters. `own`: only those that stand in itself. */
  names: string[]
  own: string[]
  /** How people call it: the title of an article. */
  called: string[]
  /** What the decision is about, where its names say so: a loan, a holiday. */
  about: string[]
}
export interface StandsRecords {
  says: StandsRecord[]
  /** What stands in one record, so that the number of an order leads to its parcel. */
  together: string[][]
  /** The numbers of what holds a letter, such as a ticket. */
  letters: string[][]
}

/** What a field leaves open. `all`: nobody can tell, whatever the others say. `also`: this can be true beside what the others say. */
type Leaves = readonly RecordState[] | { also: readonly RecordState[] } | 'all' | null
interface Look {
  key: string
  value: unknown
  /** In words, when a text stands there. */
  text: string
  /** The names of the fields in which the record stands. */
  around: string
  /** The names of all fields of the record. */
  beside: string
  /** Whether the field, the record or what stands beside it is about the subject. */
  isHere: boolean
  isStatus: boolean
}
interface Reads {
  about: RegExp
  read(look: Look): Leaves
}

const first = (text: string, all: ReadonlyArray<readonly [RegExp, Leaves]>): Leaves => all.find(([words]) => words.test(text))?.[1] ?? null
const isDone = (value: unknown): boolean => value === true || (typeof value === 'number' && value > 0) || (typeof value === 'string' && /\d{4}-\d{2}-\d{2}|\d{1,2}[./]\d{1,2}[./]\d{2,4}|^(?:yes|ja|oui|sí|si|sì|sim|tak|true)$/iu.test(value.trim()))
/** A field that is called as if it were so, such as `shipped_at`: with something in it, and with nothing. */
const named = (value: unknown, so: readonly RecordState[], not: readonly RecordState[]): Leaves => (isNothing(value) || numberOf(value) === 0 ? not : isDone(value) ? so : null)
const AT = String.raw`(?: (?:at|on|date|time|am|datum|le|el|il|op|em|dnia))?`
const PART = holds('partial(?:ly)?|part|teil(?:weise|zahlung|lieferung)?|partiel\\p{L}*|parcial\\p{L}*|parzial\\p{L}*|gedeeltelijk|deels|częściow\\p{L}*')

const ON_WAY = whole('in transit(?: .{1,40})?|out for delivery|on (?:the|its) way|under ?way|en route|arrived at (?:hub|depot|facility|sort\\p{L}* .{1,20})|unterwegs|in zustellung|in der zustellung|en cours de livraison|en camino|en tránsito|en reparto|in viaggio|in transito|in consegna|onderweg|a caminho|em trânsito|w drodze|w doręczeniu|w transporcie|delayed|verspätet|stuck')
const LEFT = whole('shipped|dispatched|fulfilled|handed (?:over )?to (?:the )?carrier|picked up by (?:the )?carrier|versandt|versendet|verschickt|expédiée?|enviad[oa]|expedid[oa]|despachad[oa]|spedit[oa]|verzonden|verstuurd|wysłan[aey]|nadan[aey]')
const ARRIVED = whole('delivered(?: .{1,40})?|picked up by (?:the )?(?:customer|recipient)|zugestellt(?: .{1,40})?|ausgeliefert|livrée?|distribuée?|entregad[oa]|consegnat[oa]|recapitat[oa]|bezorgd|afgeleverd|entregue|dostarczon[aey]|doręczon[aey]')
const LOST = whole('lost(?: in transit)?|undeliverable|delivery failed|failed delivery|returned to sender|return to sender|verloren|unzustellbar|zurück an absender|perdue?|égarée?|perdid[oa]|extraviad[oa]|pers[oa]|smarrit[oa]|kwijt|zagubion[aey]')
const NOT_ARRIVED = whole('undelivered|not (?:yet )?delivered|nicht (?:zugestellt|geliefert)|non livrée?|no entregad[oa]|non consegnat[oa]|niet (?:bezorgd|geleverd)|não entregue|niedostarczon[aey]')
const CALLED_OFF = whole('cancel+ed|voided|storniert|annulée?|cancelad[oa]|anulad[oa]|annullat[oa]|geannuleerd|anulowan[aey]')
const AT_WORK = whole('processing|pending|preparing|in preparation|in process|awaiting payment|waiting for payment|in bearbeitung|in vorbereitung|wird bearbeitet|en (?:cours de )?traitement|pendiente|procesando|en proceso|in lavorazione|in elaborazione|in behandeling|em processamento|w realizacji|w trakcie realizacji')

const REFUNDED = whole('(?:partial(?:ly)?|fully|full)? ?(?:refunded|reimbursed)|(?:zurück)?erstattet|rückerstattet|remboursée?|reembolsad[oa]|rimborsat[oa]|terugbetaald|estornad[oa]|zwrócon[aey]')
const DECISIONS = 'applic|request|claim|approv|leave|vacation|holiday|absence|expense|loan|credit|permit|refund|return|quote|budget|requisition|complaint|decision|antr[aä]g|genehmig|freigab|anfrage|urlaub|spesen|darlehen|kredit|reklamation|bewerbung|demande|congé|prêt|candidature|réclamation|solicitud|vacacion|gasto|préstamo|reclamaci|richiesta|domanda|ferie|prestito|rimborso|spese|reclamo|aanvra|verlof|lening|declaratie|klacht|pedido|férias|empréstimo|reembolso|despesa|reclamaç|solicitaç|wnios|urlop|kredyt|reklamac|rozlicz'
/** What a decision is about. Two of them that are not the same say nothing of each other. */
const ABOUT: Readonly<Record<string, RegExp>> = {
  holiday: holds('leave|vacation|holiday|absence|urlaub|congé|vacacion|ferie|permesso|verlof|vakantie|férias|urlop'),
  expenses: holds('expense|travel cost|spesen|auslagen|reisekosten|abrechnung|notes? de frais|frais|gastos|spese|declaratie|onkosten|despesa|wydat|rozliczen|delegac'),
  loan: holds('loan|credit(?! note)|mortgage|darlehen|kredit|prêt|crédit|préstamo|crédito|prestito|lening|krediet|empréstimo|kredyt|pożycz'),
  refund: holds('refund|reimburs|(?:rück)?erstattung|remboursement|reembolso|rimborso|terugbetaling|zwrot\\p{L}* (?:kosztów|pieniędzy|środków)'),
  return: holds('return|rücksend|retour|devolución|reso(?!\\p{L})|devolução'),
  claim: holds('claim|damage|schaden|sinistre|siniestro|sinistro|schade|szkod'),
  complaint: holds('complaint|reklamation|réclamation|reclamaci|reclamo|klacht|reclamaç|reklamac'),
  job: holds('candidat|bewerbung|job|sollicitatie'),
  payment: holds('payment|card|transaction|zahlung|paiement|pago|pagamento|betaling|płatnoś'),
}
const aboutOf = (text: string): string[] => Object.entries(ABOUT).flatMap(([id, words]) => (words.test(text) ? [id] : []))

const THERE = whole('(?:back )?in stock|on stock|available(?: now| immediately)?|low stock|limited(?: stock| availability)?|auf lager|(?:sofort )?(?:verfügbar|lieferbar)|vorrätig|en stock|disponibles?|disponibil[ei]|in magazzino|op voorraad|leverbaar|beschikbaar|em stock|em estoque|disponíve(?:l|is)|w magazynie|dostępn[aey]')
const GONE = whole('out of stock|sold out|unavailable|(?:currently |temporarily )?(?:not|un) ?available|not in stock|no stock|discontinued|back ?ordered|ausverkauft|(?:derzeit )?nicht (?:auf lager|verfügbar|lieferbar|vorrätig)|vergriffen|épuisée?|(?:en )?rupture(?: de stock)?|indisponibles?|agotad[oa]|sin existencias|no disponible|sin stock|esaurit[oa]|non disponibile|uitverkocht|niet (?:op voorraad|leverbaar|beschikbaar)|esgotad[oa]|indisponíve(?:l|is)|sem stock|sem estoque|wyprzedan[aey]|niedostępn[aey]|brak')
const HOW_MANY = whole('(?:(?:in|on) )?(?:stock|hand|inventory)(?: (?:level|quantity|qty|count|available|on hand|units|amount))?|(?:quantity|qty|units|pieces|items) (?:available|in stock|on hand|left|remaining)|available(?: (?:quantity|stock|units|qty|to sell|inventory))?|(?:inventory|stock) (?:quantity|qty|level|available)|(?:lager)?bestand|verfügbar(?:e menge)?|auf lager|lagermenge|(?:quantité|stock) (?:disponible|en stock)|en stock|disponibles?|existencias|giacenza|(?:quantità )?disponibil[ei]|in magazzino|voorraad|(?:aantal )?beschikbaar|op voorraad|estoque|em stock|em estoque|(?:quantidade )?disponíve(?:l|is)|stan(?: magazynowy)?|(?:ilość )?dostępn[aey]')

const READS: Readonly<Record<StandsSubject, Reads>> = {
  delivery: {
    about: holds('deliver|ship|parcel|package|track|carrier|consignment|fulfil|order|dispatch|liefer|versand|paket|sendung|zustell|bestell|auftrag|livrais|colis|expédit|commande|envío|envio|entrega|paquete|pedido|spediz|consegn|pacco|ordine|pakket|bezorg|verzend|zending|bestelling|encomenda|paczk|przesył|dostaw|zamówien'),
    read({ key, value, text, isHere, isStatus, around }) {
      if (text !== '' && isStatus) {
        if (PART.test(text) && /\p{L}/u.test(text)) return isHere ? 'all' : null
        const sure = first(text, [[PACKED, ['packed']], [ON_WAY, ['on_way']], [LEFT, ['on_way', 'delivered']], [ARRIVED, ['delivered']], [LOST, ['lost']], [NOT_ARRIVED, ['packed', 'on_way', 'lost']]])
        // a letter that was "sent" and an invoice that is "processed" are no parcel
        if (sure !== null) return sure
        const isOfMoney = NO_PARCEL.test(`${around} ${key}`)
        if (isHere && !isOfMoney) {
          if (whole('sent').test(text)) return ['on_way', 'delivered']
          if (CALLED_OFF.test(text)) return ['called_off']
          if (AT_WORK.test(text)) return ['packed']
          if (whole('complete[d]?|closed|done|finished|archived|received|collected|abgeschlossen|erledigt|terminée?|completad[oa]|completat[oa]|voltooid|concluíd[oa]|zakończon[aey]').test(text)) return 'all'
        }
      }
      if (whole(String.raw`(?:is |was |has (?:been )?)?(?:shipped|dispatched|versandt|versendet|verschickt|expédiée?|enviad[oa]|spedit[oa]|verzonden|wysłan[aey])${AT}|(?:shipped|dispatched) by|date (?:shipped|dispatched)`).test(key)) return named(value, ['on_way', 'delivered', 'lost'], ['packed'])
      if (whole(String.raw`(?:is |was |has (?:been )?)?(?:delivered|zugestellt|ausgeliefert|livrée?|entregad[oa]|consegnat[oa]|bezorgd|geleverd|entregue|dostarczon[aey])${AT}|date delivered|delivered date`).test(key)) return named(value, ['delivered'], ['packed', 'on_way', 'lost', 'called_off'])
      if (whole('(?:signed|received) by|proof of delivery|empfangen von|unterschrieben von').test(key) && typeof value === 'string' && value.trim() !== '') return ['delivered']
      return null
    },
  },
  money: {
    about: holds('pay|paid|invoice|bill|dunning|rechnung|zahl|bezahl|mahn|factur|paiement|pago|pagam|fattur|factuur|betal|fatura|płat|faktur'),
    read({ key, value, text, around, beside }) {
      if (text !== '' && PART.test(text)) return STATUS.test(key) ? 'all' : null
      const says = ofField('paid', key, value, around, beside, false)
      return says === null ? null : says === 'yes' ? ['paid'] : ['open']
    },
  },
  refund: {
    about: holds('refund|reimburs|credit note|(?:rück|zurück)?erstatt|rückzahl|gutschrift|rembours|avoir|reembols|rimbors|terugbetal|creditnota|estorno|zwrot\\p{L}* (?:środków|pieniędzy|płatności)'),
    read({ key, value, text, isStatus, around }) {
      const isOfRefund = READS.refund.about.test(`${around} ${key}`)
      if (Array.isArray(value)) return isOfRefund && value.length === 0 && whole('(?:all )?(?:refunds|credit notes|erstattungen|gutschriften|remboursements|reembolsos|rimborsi|terugbetalingen|zwroty)').test(key) ? ['not_refunded'] : null
      if (text !== '' && isStatus) {
        if (whole('(?:not|never|un) ?refunded|nicht erstattet|non remboursée?|no reembolsad[oa]|non rimborsat[oa]|niet terugbetaald|não reembolsad[oa]').test(text)) return ['not_refunded']
        if (REFUNDED.test(text)) return ['refunded']
        if (isOfRefund) return first(text, [
          [whole('succeeded|successful|complete[d]?|paid(?: out)?|issued|sent|done|booked|credited|settled|closed|ausgezahlt|gebucht|abgeschlossen|versée?|émise?|pagad[oa]|completad[oa]|pagat[oa]|completat[oa]|uitbetaald|voltooid|pag[oa]|concluíd[oa]|wypłacon[aey]'), ['refunded']],
          [whole('none|no|requested|rejected|declined|refused|failed|denied|not (?:issued|approved|started|requested)|cancel+ed|(?:awaiting|pending|waiting for) (?:approval|review|return|decision)|in review|under review|open|new|draft|keine?|beantragt|abgelehnt|fehlgeschlagen|offen|aucun|demandée?|refusée?|échouée?|ningun[oa]|solicitad[oa]|rechazad[oa]|nessun[oa]|richiest[oa]|rifiutat[oa]|geen|aangevraagd|afgewezen|mislukt|nenhum|solicitad[oa]|recusad[oa]|brak|odrzucon[aey]'), ['not_refunded']],
          [/./u, 'all'],
        ])
      }
      if (whole(String.raw`(?:is |was |has (?:been )?)?(?:refunded|reimbursed|erstattet|remboursée?|reembolsad[oa]|rimborsat[oa]|terugbetaald)${AT}|refund (?:date|issued|paid|issued at|paid at|completed at)|refunded (?:amount|sum|total)|amount refunded|total refunded|erstattet(?:er betrag)?|montant remboursé|importe reembolsado|importo rimborsato`).test(key)) return named(value, ['refunded'], ['not_refunded'])
      return whole('refund|erstattung|remboursement|reembolso|rimborso|terugbetaling').test(key) && isNothing(value) ? ['not_refunded'] : null
    },
  },
  return: {
    about: holds('return|rma|rücksend|retour|rückgabe|devoluc|reso(?!l|u)|restituz|devoluç|zwrot'),
    read({ key, value, around, beside }) {
      const says = ofField('sent_back', key, value, around, beside, false)
      return says === null ? null : says === 'yes' ? ['back'] : says === 'no' ? ['not_back'] : ['coming_back']
    },
  },
  contract: {
    about: holds('contract|subscription|membership|plan(?!t)|tariff|policy|insurance|order|vertrag|abo|mitglied|tarif|police|versicherung|bestell|auftrag|contrat|adhésion|commande|suscripci|póliza|pedido|polizza|ordine|lidmaat|bestelling|assinatura|subscri|encomenda|umow|zamówien'),
    read({ key, value, text, around, beside }) {
      // it runs, and it is cancelled: both are true until its last day
      if (whole('cancel(?:lation)? at (?:period|term) end|(?:cancel(?:lation)?|termination|end|ends|expiry|expires|expiration|valid|runs) (?:on|at|date|until|effective(?: date)?|to)|end ?date|ends|auto ?renew(?:al)?|cancel at|(?:vertrags|laufzeit)?ende|endet am|kündigung (?:zum|wirksam\\p{L}*)|gültig bis|laufzeit bis|date de fin|fecha de (?:fin|baja)|data (?:di fine|de fim|fine)|einddatum|data zakończenia').test(key)) return isNothing(value) || (whole('auto ?renew(?:al)?').test(key) && value === true) ? null : { also: ['ended'] }
      if (text !== '' && whole('(?:pending|scheduled|upcoming) (?:cancellation|termination)|cancel+ing|cancels .{1,30}|notice given|in kündigung|non renewing').test(text)) return { also: ['ended'] }
      const says = ofField('ended', key, value, around, beside, false)
      return says === null ? null : says === 'yes' ? ['ended'] : ['running']
    },
  },
  decision: {
    about: holds(DECISIONS),
    read({ key, value, text, isHere, isStatus, around }) {
      // "declined" at a card is no decision of ours
      if (ABOUT.payment!.test(`${around} ${key}`) && !holds('request|application|refund|antrag|demande|solicitud|richiesta|aanvra|pedido|wnios').test(around)) return null
      const isSaid = isStatus || whole('(?:final |our )?(?:decision|result|outcome|verdict|entscheidung|ergebnis|décision|résultat|decisión|resultado|decisione|esito|besluit|beslissing|decisão|decyzja)').test(key)
      if (text !== '' && isSaid) {
        const sure = first(text, [
          [whole('(?:awaiting|pending|waiting for|needs|in|under|for) (?:review|approval|decision|assessment|authori[sz]ation)|(?:still )?(?:under|in) (?:review|consideration|assessment)|being reviewed|undecided|submitted|in prüfung|wird geprüft|zur (?:prüfung|freigabe|genehmigung)|nicht entschieden|eingereicht|en (?:cours d[’\']examen|attente de validation|attente d[’\']approbation)|à l[’\']étude|soumise?|en revisión|en estudio|in (?:revisione|esame|valutazione|approvazione)|in (?:beoordeling)|ingediend|em análise|em avaliação|submetid[oa]|w trakcie (?:rozpatrywania|weryfikacji)|rozpatrywan[aey]'), ['in_review']],
          [whole('(?:auto |pre )?approved(?: .{1,40})?|granted|authori[sz]ed|genehmigt|bewilligt|freigegeben|approuvée?|accordée?|validée?|aprobad[oa]|concedid[oa]|autorizad[oa]|approvat[oa]|concess[oa]|goedgekeurd|toegekend|aprovad[oa]|deferid[oa]|zatwierdzon[aey]|przyznan[aey]'), ['approved']],
          [whole('rejected(?: .{1,40})?|declined|refused|denied|turned down|not approved|abgelehnt|nicht genehmigt|refusée?|rejetée?|rechazad[oa]|denegad[oa]|rifiutat[oa]|respint[oa]|afgewezen|geweigerd|recusad[oa]|rejeitad[oa]|indeferid[oa]|odrzucon[aey]'), ['refused']],
        ])
        if (sure !== null) return sure
        if (isHere) return first(text, [
          [whole('pending|open|new|received|requested|processing|in progress|draft|waiting|on hold|offen|ausstehend|neu|in bearbeitung|eingegangen|en attente|en cours|nouvelle|pendiente|abiert[oa]|nuev[oa]|en trámite|in attesa|apert[oa]|in lavorazione|nuov[oa]|openstaand|in behandeling|nieuw|pendente|abert[oa]|oczekując[aey]|nowy|nowe|w toku'), ['in_review']],
          [whole('accepted|confirmed|ok|angenommen|akzeptiert|acceptée?|aceptad[oa]|accettat[oa]|accolt[oa]|geaccepteerd|akkoord|aceit[oa]|aceite|zaakceptowan[aey]|przyjęt[aey]'), ['approved']],
        ])
      }
      if (whole(String.raw`(?:is |was |has (?:been )?)?(?:approved|granted|genehmigt|bewilligt|freigegeben|approuvée?|aprobad[oa]|approvat[oa]|goedgekeurd|aprovad[oa]|zatwierdzon[aey])${AT}|approval date|approved by|genehmigt von`).test(key)) {
        if (/ (?:by|von)$/u.test(key)) return isNothing(value) ? ['refused', 'in_review'] : typeof value === 'string' ? ['approved'] : null
        return named(value, ['approved'], ['refused', 'in_review'])
      }
      if (whole(String.raw`(?:is |was |has (?:been )?)?(?:rejected|declined|denied|abgelehnt|refusée?|rejetée?|rechazad[oa]|rifiutat[oa]|respint[oa]|afgewezen|recusad[oa]|rejeitad[oa]|odrzucon[aey])${AT}|rejection date`).test(key)) return named(value, ['refused'], ['approved', 'in_review'])
      return whole(String.raw`(?:decided|entschieden|décidée?|decidid[oa]|decis[oa]|besloten)${AT}|decision(?: date)?|entscheidung|décision|decisión|decisione|besluit|beslissing|decisão|decyzja`).test(key) && isNothing(value) ? ['in_review'] : null
    },
  },
  stock: {
    about: holds('stock|inventor|availab|warehouse|on hand|lager|bestand|verfügbar|vorrat|vorrätig|lieferbar|disponib|existenc|almac|magazzin|giacenz|voorraad|beschikba|leverba|estoque|armaz|magazyn|dostępn|product|article|artikel|articolo|artículo|sku'),
    read({ key, value, text, isHere, isStatus }) {
      if (HOW_MANY.test(key)) {
        if (value === false) return ['gone']
        if (value === true) return ['there']
        const number = numberOf(value)
        if (number !== null) return number > 0 ? ['there'] : ['gone']
      }
      if (text === '' || !(isStatus || READS.stock.about.test(key)) || !(isHere || STOCK_WORDS.test(text))) return null
      return first(text, [[GONE, ['gone']], [THERE, ['there']]])
    },
  },
}
/** A status of these is none of a parcel. */
const NO_PARCEL = holds('pay|paid|invoice|bill|refund|return|rma|ticket|case|message|mail|letter|customer|account|approval|zahl|rechnung|erstatt|retour|rücksend|factur|paiement|rembours|pago|devoluc|pagam|fattur|rimbors|reso(?!l|u)|betal|factuur|fatura|płat|faktur|zwrot')
const STOCK_WORDS = holds('stock|sold out|lager|ausverkauft|vorrätig|voorraad|estoque|magazzino|magazynie|rupture|existencias|uitverkocht|agotad|esaurit|esgotad|wyprzedan|épuisé|vergriffen')

/** How people call a thing. */
const CALLED = whole('(?:product |item |article |display |short )?(?:name|title)|product|item|article|(?:artikel|produkt)(?: ?(?:name|bezeichnung))?|bezeichnung|nom|désignation|libellé|produit|nombre|producto|artículo|nome|titolo|prodotto|articolo|naam|omschrijving|título|produto|artigo|nazwa|produkt|description')
const DEEPEST = 10
const MOST_GROUPS = 5_000
const MOST_NAMES = 30
const isName = (value: unknown): value is string => typeof value === 'string' && /\p{L}{3}/u.test(value) && value.length <= 120

/**
 * How the records in the answer of a system stand. `from`: the name of what was asked, such as `orders.find`, since its answer says often only `status`.
 * `skip`: a group of fields that is a letter, and no record.
 */
export function statesIn(answer: unknown, { from = '', skip = () => false }: { from?: string; skip?: (fields: Fields) => boolean } = {}): StandsRecords {
  const found: StandsRecords = { says: [], together: [], letters: [] }
  const isLetter = (one: unknown): boolean => isFields(one) && skip(one)
  const root = wordsOf(from)
  let left = MOST_GROUPS
  const walk = (value: unknown, path: readonly string[], near: readonly string[], names: readonly string[], called: readonly string[], depth: number): void => {
    if (depth === 0 || left-- <= 0) return
    if (Array.isArray(value)) return value.forEach((one) => walk(one, path, [], names, called, depth - 1))
    if (!isFields(value)) return
    const own = [...new Set([...namesIn(value), ...near])].slice(0, MOST_NAMES)
    if (skip(value)) return void found.letters.push(own)
    const all = [...new Set([...own, ...names])].slice(0, MOST_NAMES)
    if (own.length > 0) found[Object.values(value).some((one) => (Array.isArray(one) ? one.some(isLetter) : isLetter(one))) ? 'letters' : 'together'].push(own)
    const around = path.length > 0 ? path.map(wordsOf).join(' ') : root
    const isPerson = NO_THING.test(around)
    const mine = isPerson ? [] : Object.entries(value).flatMap(([name, one]) => (isName(one) && CALLED.test(wordsOf(name)) ? [one] : []))
    const beside = Object.keys(value).map(wordsOf).join(' ')
    for (const subject of SUBJECTS) {
      const { about, read } = READS[subject]
      let can: readonly RecordState[] | null = null
      let isOpen = false
      const also: RecordState[] = []
      let shows: { name: string; value: unknown; isState: boolean; isThere: boolean } | null = null
      for (const [name, one] of Object.entries(value)) {
        if (typeof one === 'object' && one !== null && !Array.isArray(one)) continue
        const key = wordsOf(name)
        const isState = STATUS.test(key)
        const leaves = read({
          key, value: one, text: typeof one === 'string' && /\p{L}/u.test(one) ? wordsOf(one) : '', around: path.length > 0 ? `${root} ${around}` : root, beside,
          isHere: about.test(key) || about.test(around) || (path.length > 0 && about.test(root)) || (subject !== 'decision' && subject !== 'stock' && about.test(beside)), isStatus: isState || about.test(key),
        })
        if (leaves === null) continue
        if (leaves === 'all') isOpen = true
        else if ('also' in leaves) {
          also.push(...leaves.also)
          continue
        } else can = can === null ? leaves : can.filter((state) => leaves.includes(state))
        const isThere = !isNothing(one)
        // the state of a record says more than the day beside it, and something more than nothing
        if (shows === null || (isState && !shows.isState) || (isState === shows.isState && isThere && !shows.isThere)) shows = { name, value: one, isState, isThere }
      }
      if (shows === null || (can === null && !isOpen)) continue
      // two fields that cannot both be true: nobody can tell
      found.says.push({
        subject, can: isOpen || can === null || can.length === 0 ? STATES[subject] : [...new Set([...can, ...also])], field: [...path, shows.name].join('.'), value: shown(shows.value), names: all, own, called: mine.length > 0 ? mine : [...called],
        about: subject === 'decision' ? aboutOf(`${around} ${path.length > 0 ? root : ''} ${beside}`) : [],
      })
    }
    for (const [name, one] of Object.entries(value)) if (typeof one === 'object' && one !== null) walk(one, [...path, name].slice(-3), own, all, mine.length > 0 ? mine : called, depth - 1)
  }
  walk(answer, [], [], [], [], DEEPEST)
  return found
}

/** Whether this record leaves it open that it is so. */
export const agrees = (kind: StandsKind, { subject, can }: Pick<StandsRecord, 'subject' | 'can'>): boolean => subject === FITS[kind].subject && can.some((state) => FITS[kind].states.includes(state))

const WORDS_OF_NAME = /\p{L}[\p{L}\p{N}-]{3,}/gu
const wordsIn = (text: string): string[] => (text.toLowerCase().match(WORDS_OF_NAME) ?? []).map(withoutEnd)
/** "Lampe" and "Lampen" are one lamp. */
const withoutEnd = (word: string): string => word.replace(/(?<=\p{L}{4})(?:en|es|s|n|e)$/u, '')
/** Those of the records that the sentence calls by a name that no other one has. */
function calledIn(sentence: string, all: readonly StandsRecord[]): StandsRecord[] {
  const names = new Map(all.flatMap(({ called }) => called).map((one) => [one, new Set(wordsIn(one))]))
  if (names.size < 2) return []
  const said = new Set(wordsIn(sentence))
  const meant = [...names].filter(([, words]) => [...words].some((word) => said.has(word) && [...names.values()].filter((others) => others.has(word)).length === 1)).map(([name]) => name)
  return all.filter(({ called }) => called.some((one) => meant.includes(one)))
}

export interface Meant {
  kind: StandsKind
  sentence: string
  isAnother: boolean
  /** What is meant where the sentence has no number, the surest first: what the action and its text name, and what stands beside the letter. */
  named: ReadonlyArray<readonly string[]>
}

/** What stands before the first figure: "INV" and "C" name two sorts of things. */
const sortOf = (name: string): string => /^\P{N}*/u.exec(name)![0]
/** The one contract of somebody is meant, also in a letter that names the number of an invoice. Of two contracts nobody knows which one. */
const isOneOfAnotherSort = (all: readonly StandsRecord[], numbers: readonly string[]): boolean => {
  const sorts = new Set(numbers.map(sortOf))
  return all.every(({ names }) => names.length > 0 && names.some((name) => all[0]!.names.includes(name)) && !names.some((name) => sorts.has(sortOf(name))))
}

/**
 * The record that says something else than the sentence, so that both cannot be true. Null: one leaves it open, or nobody knows. `all.says`: of a record
 * that was read twice only the last time.
 */
export function otherwiseIn({ kind, sentence, isAnother, named }: Meant, { says, together }: Pick<StandsRecords, 'says' | 'together'>): StandsRecord | null {
  const { subject } = FITS[kind]
  let all = says.filter((one) => one.subject === subject)
  if (all.length === 0) return null
  // what has arrived says nothing of what comes in its place
  if (isAnother && subject === 'delivery') all = all.filter(({ can }) => !can.includes('delivered'))
  if (subject === 'decision') {
    const about = aboutOf(sentence.toLowerCase()).filter((id) => id !== 'payment')
    if (about.length > 0) all = all.filter((one) => one.about.length === 0 || one.about.some((id) => about.includes(id)))
  }
  const inWords = namesInWords(sentence)
  const has = (these: readonly string[]): string[][] => together.filter((group) => group.some((one) => these.includes(one)))
  // an order that was never read is another one. A long number alone can be anything, such as the one of a parcel
  if (inWords.some((one) => /\p{L}/u.test(one) && /\p{N}/u.test(one)) && has(inWords).length === 0) return null
  for (const these of [inWords, ...named]) {
    const known = has(these)
    if (known.length === 0) continue
    const direct = all.filter((one) => one.names.some((name) => these.includes(name)))
    const beside = new Set(known.flat())
    const about = direct.length > 0 ? direct : all.filter((one) => one.names.some((name) => beside.has(name)))
    if (about.length === 0 && these !== inWords && isOneOfAnotherSort(all, known.flat().filter((name) => these.includes(name)))) continue
    all = about
    break
  }
  const called = calledIn(sentence, all)
  if (called.length > 0) all = called
  return all.length > 0 && !all.some((one) => agrees(kind, one)) ? all.find(({ value }) => value !== '') ?? all[0]! : null
}
