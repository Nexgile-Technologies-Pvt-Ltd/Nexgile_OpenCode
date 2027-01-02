/**
 * "How much of what we billed in November is still not paid?" came as the amount overdue: 5,308.40 in place of 5,770.00, because a bill whose days are not over is not paid either (#2481). The number looked
 * right, and the model had called it "unpaid amount". What is open and what is late are two numbers in every company, so here is whether a question asks for the one and the query has the other.
 */
const words = (...all: string[]): string => String.raw`(?<![\p{L}\p{N}])(?:${all.join('|')})(?![\p{L}\p{N}])`
const OPEN = new RegExp([
  words(
    'unpaid', String.raw`(?:not|n['’]t|never)(?: (?:yet|been|fully)){0,2} (?:paid|settled)`, 'unsettled', 'outstanding', String.raw`open (?:\p{L}+ )?(?:invoices?|bills?|items?|amounts?|receivables?|balances?)`, 'receivables?', String.raw`(?:still )?ow(?:e|es|ed|ing)`,
    String.raw`unbezahlt\p{L}*`, String.raw`(?:noch )?nicht (?:voll(?:ständig)? )?(?:be|ge)zahlt\p{L}*`, 'unbeglichen\\p{L}*', String.raw`offene[nrs]? (?:\p{L}+ )?(?:posten|rechnung\p{L}*|betr(?:ag|äge)\p{L}*|forderung\p{L}*|summe\p{L}*|belege?)`, 'außenst(?:and|ände)\\p{L}*', 'ausstehend\\p{L}*',
    String.raw`(?:non|pas(?: encore)?) (?:payé|réglé)\p{L}*`, String.raw`(?:sin|por) (?:pagar|cobrar)`, String.raw`pendientes? de (?:pago|cobro)`, String.raw`non (?:ancora )?(?:pagat|saldat)\p{L}+`, String.raw`da (?:incassare|pagare)`, String.raw`não (?:\p{L}+ )?pag[oa]s?`, 'em aberto', 'a receber',
  ), '未払|未入金|未収|未精算|未付|未收|未支付|未结|미납|미수|미결제|미지급',
].join('|'), 'iu')
const LATE = new RegExp([
  words(
    'overdue', 'past(?: their| its)? due', 'late', 'delinquent', 'in arrears', 'arrears', String.raw`dunn(?:ed|ing)`, String.raw`(?:über|ueber)f(?:ä|ae)llig\p{L}*`, 'versp(?:ä|ae)tet\\p{L}*', 'zu spät', '(?:in|im) verzug', 'gemahnt\\p{L}*', String.raw`en retard`, 'échue?s?', 'en souffrance', String.raw`vencid[oa]s?`,
    String.raw`atrasad[oa]s?`, String.raw`scadut[oaie]`, 'in ritardo', 'morosos?',
  ), '延滞|滞納|期限切れ|期日超過|遅延|연체|기한 ?경과|逾期|过期|超期',
].join('|'), 'iu')
/** Of a number that only counts what is late its title, when the question asks for all that is open. `numbers`: those of the company that the query has. */
export function lateForOpen(asking: string, numbers: ReadonlyArray<{ title: string; also?: readonly string[] }>): string | null {
  if (!OPEN.test(asking) || LATE.test(asking)) return null
  return numbers.find(({ title, also = [] }) => { const names = [title, ...also].join('. ').replaceAll('_', ' '); return LATE.test(names) && !OPEN.test(names) })?.title ?? null
}
