/**
 * "How many credit notes did we write in December, and over what amount?" asks for two numbers. A card that shows the 54 alone is right, and half an answer: nobody is told that the amount is missing
 * (#2481). Words of a question are all there is to go by, so what is not surely a second number counts as none.
 */

/** An amount, in the words of each language. */
const AMOUNT = {
  en: 'sums?|amounts?|values?|total|share|percentage|average|turnover|revenue|volume|price|costs?|worth', de: String.raw`\p{L}{0,30}(?:summe|betrag|wert|anteil|umsatz|höhe|durchschnitt|volumen|preis|kosten)`,
  fr: String.raw`montant|somme|total|valeur|part|pourcentage|moyenne|chiffre d['’]affaires|volume|prix|coût`, es: 'importe|suma|total|valor|monto|parte|porcentaje|media|promedio|volumen|precio|coste|costo|facturación',
  it: 'importo|somma|totale|valore|quota|percentuale|media|fatturato|volume|prezzo|costo', pt: 'valor|montante|soma|total|parte|percentual|percentagem|média|volume|preço|custo|faturamento|faturação',
  nl: 'bedrag|som|totaal|waarde|aandeel|percentage|gemiddelde|omzet|volume|prijs|kosten',
}
/** Up to two words between "what" and "amount". */
const SOME = String.raw`(?:[\p{L}'’]{1,30} ){0,2}`
/** Behind something that was asked: "…, and how much". A question that begins with "And how many" goes on from the one before it. */
const SECOND = new RegExp(String.raw`(?<=[\p{L}\p{N}][^\p{L}\p{N}]{1,3})(?:${[
  String.raw`(?:and|as well as) (?:(?:for|over|of|at|in|with|to|by|about|on|from|across|among) )?(?:how (?:many|much)|(?:what|which) ${SOME}(?:${AMOUNT.en}))`, String.raw`und (?:(?:über|für|mit|in|von|zu|um|auf|an|bei|aus|nach) )?(?:wie ?viele?n?|wie hoch|welche[mnrs]? ${SOME}(?:${AMOUNT.de})|was (?:sind|waren|ist|war) (?:sie|es|er|diese|das) (?:zusammen |insgesamt )?wert)`,
  String.raw`et (?:(?:pour|de|à|sur|avec|en|par|dans|chez) )?(?:combien|quel(?:le)?s? ${SOME}(?:${AMOUNT.fr}))`, String.raw`[ye] (?:(?:por|de|con|a|en|para|sobre|entre) )?(?:cu[áa]nt[oa]s?|(?:qué|que|cuál) ${SOME}(?:${AMOUNT.es}))`,
  String.raw`ed? (?:(?:per|di|con|a|in|da|su|tra) )?(?:quant[oiae]|(?:quale?|che) ${SOME}(?:${AMOUNT.it}))`, String.raw`e (?:(?:por|de|com|em|a|para|sobre|entre) )?(?:quant[oa]s?|(?:que|qual) ${SOME}(?:${AMOUNT.pt}))`,
  String.raw`en (?:(?:voor|van|met|in|over|op|aan|bij|uit) )?(?:hoeveel|(?:welke?|wat) ${SOME}(?:${AMOUNT.nl}))`,
].join('|')})(?!\p{L})`, 'iu')
/** "Number and value of the credit notes" */
const OF = String.raw`(?: [\p{L}'’-]{1,30}){0,4}`
const PAIR = new RegExp(String.raw`(?<!\p{L})(?:${[
  String.raw`(?:number|count)${OF} and ${SOME}(?:${AMOUNT.en})`, String.raw`anzahl${OF} und ${SOME}(?:${AMOUNT.de})`, String.raw`nombre${OF} et ${SOME}(?:${AMOUNT.fr})`, String.raw`número${OF} [ye] ${SOME}(?:${AMOUNT.es}|${AMOUNT.pt})`,
  String.raw`numero${OF} ed? (?:l['’])?${SOME}(?:${AMOUNT.it})`, String.raw`aantal${OF} en ${SOME}(?:${AMOUNT.nl})`,
].join('|')})(?!\p{L})`, 'iu')
/** In these languages the word for it stands wherever its noun does, and what joins the two is a sign or a syllable. The Arabic one begins a word: the same letter inside the word for an average joins nothing. "In which month" is no count in Korean. */
const ELSEWHERE = new RegExp([
  '(?:何[件個社人枚本台回]|いくつ|件数).{0,40}(?:で|と|、|，|および|及び).{0,40}(?:いくら|金額|総額|合計)', '(?:多少|[几幾][个個件家笔筆张張]|[数數]量).{0,40}[,，、；;和与與及并並].{0,40}(?:金[额額]|[总總][额額]|合[计計]|[总總][计計]|多少)', '(?:몇(?! ?(?:월|년|분기|주차|퍼센트|%))|건수).{0,40}(?:얼마|금액|총액|합계)',
  'कितन[ेाी].{0,40}(?:और|तथा|,).{0,40}(?:कितन[ेाी]|राशि|रक़?म|मूल्य)', String.raw`كم.{0,40}(?<!\p{L})و.{0,40}(?:كم|مبلغ|قيم[ةت]|[إا]جمالي)`,
].join('|'), 'u')

/** What a question asks for beside its first number, in its own words. Null: it asks for one thing. */
export function secondAsked(question: string): string | null {
  const text = question.normalize('NFC').replace(/\s+/g, ' ')
  return (SECOND.exec(text) ?? PAIR.exec(text) ?? ELSEWHERE.exec(text))?.[0] ?? null
}
