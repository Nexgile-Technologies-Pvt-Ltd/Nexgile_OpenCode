/**
 * "Revenue by month, forklifts only" came as the whole turnover, as a checked number and without a word, in half of the tries (#2481): a number of the company that cannot be split by what stands there is
 * easy to take as it is. Whoever says "only" or "for" wants a part. When the query takes no part at all, and nothing in it is called like the one that the question names, the model hears it once, and the
 * card says it when the query stays as it is.
 */
import { type Askable, type AskedExpr, type CheckedQuestion, fold, isFormOf, isMark, parseQuery, wordsLeft, wordsOf } from '@nexgile/agent-spec/asked'
import { monthsIn, timesIn } from '@nexgile/shared/databases/asked-in'

const list = (words: string): Set<string> => new Set(words.split(' ').map(fold))
/** In front of what is meant, and for Japanese, Korean, Hindi and Arabic behind it. English and the Romance languages have it on both sides. */
const ONLY = list('only solely exclusively nur ausschließlich lediglich seulement uniquement exclusivement solo sólo solamente únicamente exclusivamente soltanto esclusivamente unicamente só somente apenas केवल सिर्फ सिर्फ़ فقط')
const FOR = list('for with für mit pour avec para con per com بالنسبة')
/** In front of what is counted too: "with the deleted ones" wants all of them. */
const TOO = list('with mit avec con com')
/** "stornierten" is "storniert". */
const isOfMarked = (word: string): boolean => [word, word.replace(/(?:e[nmrs]?|s)$/u, '')].some((one) => isMark(one, {} as Parameters<typeof isMark>[1]))
/** They join what stands beside them, and end it when something stood there already. */
const BESIDE = list('a an the of in on at by to from and or but that which who as is are was were per der die das den dem des ein eine einer eines einem einen von vom zu zum zur aus bei beim im am an auf um und oder aber als ist sind war waren pro je nach '
  + 'le la les l un une des du de d au aux et ou dans en sur chez par el los las unos unas del al y o e que es son i gli lo uno della dello delle degli dei nel nella su da dal dalla sono os um uma uns umas do dos das no na nos nas em ao às são को का की के में से और हैं है في من على إلى و')
/** Each and all of them are no part, and "for which reasons" asks for them. */
const EACH = list('what which whom how welche welcher welches welchen welchem wie wen wem quel quelle quels quelles combien qué cuál cuáles cuántos cuántas quale quali quanti quante qual quais quantos quantas each every all any whole entire jede jeder jedes jeden jedem alle allen aller sämtliche ganze gesamte chaque tous toutes tout toute cada todos todas todo toda ogni tutti tutte tutto tutta हर प्रत्येक सभी कुल كل جميع')
/** How something is shown or counted, whom it is for, and words in which people ask. They name no part of the rows. */
const NO_PART = list('me us you them it its this these those that their there here our ours my your one two three four five ten first second third fourth last next early late top best worst most least more less than not no yes now today please just same both others other another question answer '
  + 'number numbers total totals sum sums count counts amount amounts value values figure figures average percent percentage cent share shares rate rates ratio change changes growth trend trends comparison compared overview table list lists chart graph line lines column columns row rows name names title titles detail details decimals euro euros eur dollars usd cents currency '
  + 'report reports meeting board boss team management company business year years month months week weeks day days quarter quarters half time period date dates far vat tax taxes gross net once example instance reason reasons sale '
  + 'mich mir uns euch sie ihnen diese dieser dieses diesen jene unser unsere unserer unserem unseren mein meine ersten erste zweiten zweite dritten vierten letzten letzte letzter besten größten grössten kleinsten meisten mehr weniger nicht bitte heute jetzt selben gleiche anderen andere '
  + 'zahl zahlen anzahl summe summen gesamt gesamtsumme betrag beträge wert werte durchschnitt prozent anteil anteile quote veränderung wachstum trend vergleich vorjahresvergleich vorjahr übersicht tabelle liste diagramm grafik zeile zeilen spalte spalten name namen bezeichnung einzelheiten nachkommastellen bericht besprechung vorstand chef firma unternehmen '
  + 'jahr jahre jahres monat monate monats woche wochen tag tage quartal quartale halbjahr zeitraum datum mwst steuer umsatzsteuer brutto netto einmal beispiel verkauf '
  + 'moi nous vous eux notre nos mon mes premier premiers première second deuxième troisième quatrième derniers dernier dernière meilleurs plus moins nombre total totaux somme montant valeur moyenne pourcentage part évolution croissance tendance comparaison tableau liste graphique nom noms détails rapport réunion direction entreprise société année années mois semaine semaines jour jours trimestre trimestres période tva ttc hors exemple vente '
  + 'mí nosotros ustedes nuestro nuestra nuestros primeros primer primera segundo segunda tercer tercero cuarto último últimos mejores más menos número suma importe valor promedio media porcentaje participación cambio crecimiento tendencia comparación resumen tabla lista gráfico nombre nombres detalles informe reunión empresa año años mes meses semana semanas día días trimestre período iva ejemplo venta '
  + 'noi voi loro nostro nostra primi primo secondo terzo quarto prima metà ultimo ultimi migliori più meno numero somma importo valore percentuale quota variazione crescita tendenza confronto tabella elenco grafico nome nomi dettagli rapporto riunione azienda società anno anni mese mesi settimana settimane giorno giorni trimestre periodo esempio vendita '
  + 'mim nós vocês nosso nossa primeiros primeiro terceiro metade últimos melhores mais número soma montante porcentagem percentagem mudança crescimento tendência comparação tabela gráfico nome nomes detalhes relatório reunião ano anos mês semana semanas dia dias trimestre exemplo venda '
  + 'हमें मुझे संख्या कुल राशि प्रतिशत साल वर्ष महीने महीना तिमाही दिन सप्ताह आज नाम لنا عدد مجموع إجمالي مبلغ نسبة سنة عام شهر ربع يوم أسبوع اليوم اسم')
/** "The customer with the largest turnover": the order of the answer names it. `NO_PART` has some of them for every query. */
const LARGEST = list('largest biggest highest greatest smallest lowest fewest longest shortest newest oldest '
  + 'höchsten höchste höchster niedrigsten niedrigste niedrigster wenigsten geringsten geringste längsten längste kürzesten kürzeste größte größter kleinste kleinster '
  + 'grand grande grands grandes élevé élevée élevés élevées petit petite petits petites faible mayor mayores menor menores alto alta bajo baja grandi maggior maggiore maggiori minore minori alti basso bassa maior maiores baixo baixa')
/** "Customers who became customers in 2026" are chosen by a day and by nothing else. */
const BECAME = list('become becomes became becoming signed up geworden devenu devenue devenus devenues devient deviennent sont convertido convertida convertidos convertidas hecho diventato diventata diventati diventate sono tornou tornaram')
/** Beside what somebody did. */
const DID = list('have has had did do does done got get gets can could would will been being haben hat hatte hatten habt wird werden wurde wurden worden kann können ont avait avaient été peuvent han había habían tienen tiene tenían hanno aveva avevano stati state avuto têm tem tinha tinham foram')
/** How a map calls the day on which somebody became a customer: `customer_since`, `signup_date`, `Kunde seit`. "Created" is written at every bill too, so it says nothing. */
const SINCE = list('since joined joining registered registration signup onboarded onboarding acquired acquisition became seit angemeldet anmeldung registriert registrierung depuis inscrit inscription desde registro iscrizione registrazione registado 登録日 登録 注册 가입')
/** Written without spaces. What stands between it and the next small word of the sentence. */
const JOINED = [
  /(?:^|[はがをにでとのも、。\s])((?:(?![はがをにでとのもへや、。])[\p{Script=Han}\p{Script=Katakana}\p{Script=Hiragana}ーA-Za-z]){2,12})(?:だけ|のみ)(?!教|を教|知|表示|見せ|で)/u,
  /(?:只|仅|僅)(?:看|算|要|统计|統計|包括|限|含)?((?:(?![的和与與在年月日，。？])\p{Script=Han}){2,8})/u,
  /([\p{Script=Hangul}]{2,10}?)(?:에서|에|으로|로)?만(?![\p{Script=Hangul}])/u,
]
const MOST_WORDS = 4
const isNoPart = (word: string): boolean => NO_PART.has(word) || (word.length > 3 && [...NO_PART].some((one) => one.length > 3 && isFormOf(one, word)))

interface Piece { text: string; word: string; from: number; to: number; /** Something other than a blank stands in front of it. */ isApart: boolean }
function piecesOf(question: string): Piece[] {
  let end = 0
  return [...question.matchAll(/[\p{L}\p{M}\p{N}]+(?:[-'’&][\p{L}\p{M}\p{N}]+)*/gu)].map(({ 0: text, index }) => {
    const isApart = end > 0 && /[^\s"“”„«»']/u.test(question.slice(end, index))
    end = index + text.length
    return { text, word: fold(text), from: index, to: end, isApart }
  })
}
/** The words that stand behind one, or in front of it, as far as they belong together. */
function beside(pieces: readonly Piece[], at: number, step: 1 | -1): Piece[] {
  const found: Piece[] = []
  for (let next = at + step; next >= 0 && next < pieces.length && found.length < MOST_WORDS; next += step) {
    const one = pieces[next]!
    if ((step === 1 ? one : pieces[next + 1]!).isApart) break
    if (/\p{N}/u.test(one.word)) break
    // "with which three customers" asks for them, and "which" is a small word too
    if (step === 1 && found.length === 0 && EACH.has(one.word)) return [one]
    if (BESIDE.has(one.word) || FOR.has(one.word) || ONLY.has(one.word)) { if (found.length > 0) break; continue }
    found.push(one)
  }
  return step === 1 ? found : found.reverse()
}

/** What the question wants a part of, as it was said, each with the words that name it. `isSure`: it says "only", or it says it in English, as most maps are written. */
export function partsAsked(question: string): Array<{ said: string; words: string[]; isSure: boolean }> {
  const pieces = piecesOf(question)
  const made = (at: number, found: readonly Piece[]) => {
    const [first, last] = [Math.min(pieces[at]!.from, found[0]!.from), Math.max(pieces[at]!.to, found.at(-1)!.to)]
    return { said: question.slice(first, last), words: found.flatMap(({ text }) => wordsOf(text)), isSure: ONLY.has(pieces[at]!.word) || pieces[at]!.word === 'for' || pieces[at]!.word === 'with' }
  }
  const named = pieces.flatMap(({ word }, at) => {
    if (!ONLY.has(word) && !FOR.has(word)) return []
    const sides = ONLY.has(word) ? [beside(pieces, at, 1), beside(pieces, at, -1)] : [beside(pieces, at, 1)]
    return sides.filter((found) => found.length > 0 && !found.some((one) => EACH.has(one.word)) && !(TOO.has(word) && found.length < 3 && found.some((one) => isOfMarked(one.word)))).map((found) => made(at, found)).slice(0, 1)
  })
  return [...named, ...JOINED.flatMap((pattern) => { const found = pattern.exec(question); return found ? [{ said: found[0].replace(/^[はがをにでとのも、。\s]/u, ''), words: wordsOf(found[1]!), isSure: true }] : [] })]
}

/** "Customers who rented a crane", until the sentence goes on: who they are, and what is said of them. */
const WHOM = new RegExp(String.raw`(?<!\p{L})(?:customers?|clients?|buyers?|debtors?|companies|firms|kunden|kundinnen|firmen|debitoren|clientes|empresas|entreprises|clienti|aziende)(?:\s*,)?\s+(?:who|that|which|whose|having|die|deren|denen|welche|qui|dont|ayant|que|cuy[oa]s?|quienes|che|cui|cuj[oa]s?)\s+([^,;:.?!]+)`, 'iu')
/** "A crane" behind it is something that they have or did, and one word is enough. */
const ONE_OF = /(?<!\p{L})(?:an?|any|ein(?:e[nmrs]?)?|une?|una|uno|uma?)\s+([\p{L}\p{M}'’-]+(?:\s+[\p{L}\p{M}'’-]+)?)/giu
/** "Customers who bought the most" chooses nobody by what they bought: it puts them in order. */
const IN_ORDER = /(?<!\p{L})(?:most|least|more|fewe[rs]t?|best|largest|biggest|highest|meisten?|wenigsten?|mehr|weniger|größten?|höchsten?|plus|moins|más|menos|mais|più|meno)(?!\p{L})/iu

const isDay = (value: string): boolean => /^\d{4}(?:\D|$)/.test(value)
const IS_TIME = /^(?:during|date_trunc|trunc|today|now|current_date|year|quarter|month|week|day|weekday|extract|date|datetrunc|year_month)$/i
/** Whether a query takes some rows and leaves others out, by more than their day, by what a number of the company says anyway (`own`), and by whether they were cancelled. */
function choosesSome(text: string, question: CheckedQuestion, { tables }: Askable, own: readonly string[]): boolean {
  const parsed = parseQuery(text, { mayChoose: true, mayWorkOn: true })
  if (!parsed.ok) return true
  const { query } = parsed
  if (query.having !== null || query.kept || query.around) return true
  const used = tables.filter(({ id }) => question.tables.some((one) => one.id === id))
  const isOwn = (name: string, values: readonly string[]): boolean => own.some((where) => where.includes(name) && values.every((value) => where.includes(`"${value}"`) || where.includes(`'${value}'`)))
  const isMarked = (name: string): boolean => used.some(({ fields }) => fields[name] !== undefined && isMark(name, fields[name]))
  const chooses = (expr: AskedExpr): boolean => {
    switch (expr.kind) {
      case 'logic': return chooses(expr.left) || chooses(expr.right)
      case 'not': return chooses(expr.of)
      case 'compare': case 'between': case 'in': case 'like': case 'missing': {
        const sides = expr.kind === 'compare' ? [expr.left, expr.right] : expr.kind === 'between' ? [expr.of, expr.low, expr.high] : expr.kind === 'in' ? [expr.of, ...expr.values] : [expr.of]
        if (sides.some((side) => side.kind === 'day' || (side.kind === 'text' && isDay(side.value)) || (side.kind === 'call' && IS_TIME.test(side.name)))) return false
        const [names, values] = [sides.flatMap((side) => (side.kind === 'name' ? [side.name] : [])), sides.flatMap((side) => (side.kind === 'text' ? [side.value] : []))]
        // one column beside another one brings two tables together
        if (expr.kind === 'compare' && names.length === 2) return false
        return names.length !== 1 || !(isOwn(names[0]!, values) || isMarked(names[0]!))
      }
      case 'call': return !IS_TIME.test(expr.name)
      case 'name': return !isMarked(expr.name)
      default: return true
    }
  }
  const inside = (expr: AskedExpr): boolean => {
    switch (expr.kind) {
      case 'call': return (expr.only !== null && chooses(expr.only)) || expr.args.some(inside)
      case 'math': return inside(expr.left) || inside(expr.right)
      case 'minus': return inside(expr.of)
      case 'case': return true
      case 'over': return expr.of !== null && inside(expr.of)
      default: return false
    }
  }
  return (query.where !== null && chooses(query.where)) || query.joins.some(({ on }) => on !== null && chooses(on)) || query.items.some(({ expr }) => inside(expr))
}

/** The query takes those who came in some time. `customer_since >= '2026-01-01' OR …` lets others through, so only what always holds counts. */
function takesWhoCame(text: string, { tables }: Askable): boolean {
  const parsed = parseQuery(text, { mayChoose: true, mayWorkOn: true })
  if (!parsed.ok || parsed.query.where === null) return false
  const all = (expr: AskedExpr): AskedExpr[] => (expr.kind === 'logic' && expr.op === 'and' ? [...all(expr.left), ...all(expr.right)] : [expr])
  const isSince = (side: AskedExpr | undefined): boolean => side?.kind === 'name' && tables.some(({ fields }) => { const field = fields[side.name]; return field !== undefined && wordsOf(`${side.name.replace(/_|(?<=\p{Ll})(?=\p{Lu})/gu, ' ')} ${field.title ?? ''}`).some((word) => SINCE.has(word)) })
  return all(parsed.query.where).some((one) => (one.kind === 'compare' ? isSince(one.left) || isSince(one.right) : one.kind === 'between' ? isSince(one.of) : one.kind === 'call' && one.name.toLowerCase() === 'during' && isSince(one.args[0])))
}

const BY_LINES = / Or (?:count them in|add up the amounts of) [^\n]*$/u
/**
 * "Turnover by quarter with customers who rented a crane": a query that brings the cranes along with JOIN hears how the turnover is counted by the lines of the invoices, and only what the cranes brought
 * is in that. Everything of these customers was asked for (#2558). `told`: what the query was refused with.
 */
export function ofThemAll(asking: string, told: string): string {
  const whom = WHOM.exec(asking)
  if (whom === null || IN_ORDER.test(whom[1]!) || partsAsked(asking).some(({ said }) => !isOnlyThem(asking, whom, said))) return told
  return told.replace(BY_LINES, ` The question says "${whom[0].trim()}", so everything of them counts, also what has nothing to do with that. Keep the number of the company as it is, and take what chooses them out of JOIN: WHERE EXISTS (SELECT 1 FROM … WHERE … = the key of the customer AND …), with its tables and its conditions inside.`)
}
/** "Mit Kunden, die …" names them by what comes behind it. */
const isOnlyThem = (asking: string, whom: RegExpExecArray, said: string): boolean => asking.slice(0, whom.index + whom[0].search(/[\s,]/u)).endsWith(said)

/**
 * The part that the question names and the query never takes, as it was said. `unit`: what the answer says that it counts, in the language of the question. Null: there is none, or the query takes some
 * part. `isSure`: whoever reads the answer hears it too. "Sterne für die Reklamationen" over a map in English is the same as its claims, and no program sees that, so only the model is asked about it.
 */
export function partLeftOut(asking: string, text: string, question: CheckedQuestion, askable: Askable, unit: string | null = null): { said: string; isSure: boolean } | null {
  const [parts, whom] = [partsAsked(asking), WHOM.exec(asking)]
  if (parts.length === 0 && whom === null) return null
  const ids = new Set(question.used.numbers)
  if (choosesSome(text, question, askable, [...askable.numbers, ...(askable.overThings?.numbers ?? [])].filter(({ id }) => ids.has(id)).map(({ written }) => written.where ?? ''))) return null
  const left = new Set(wordsLeft(asking, text, question, askable))
  const counted = wordsOf(unit ?? '')
  const times = new Set([...timesIn(asking), ...monthsIn(asking).map(({ said }) => said)].flatMap(wordsOf))
  // "customers that Support knows": Support is the source that the query reads
  const sources = askable.tables.filter(({ id }) => question.tables.some((one) => one.id === id)).flatMap(({ connection }) => wordsOf(connection))
  // in order by what is worked out, and not by the month or the name beside it
  const isInOrder = question.order.some(({ by }) => 'formula' in by)
  const isOpen = (word: string): boolean => left.has(word) && !isNoPart(word) && !times.has(word) && !(isInOrder && LARGEST.has(word)) && ![...counted, ...sources].some((one) => isFormOf(one, word))
  // "turnover with customers who rented a tower crane" came as the turnover of everybody (#2558)
  if (whom !== null && !IN_ORDER.test(whom[1]!)) {
    const isOne = [...whom[1]!.matchAll(ONE_OF)].some(([, named]) => wordsOf(named!).some(isOpen))
    const [who] = wordsOf(whom[0])
    const told = new Set(wordsOf(whom[1]!).filter((word) => isOpen(word) && !DID.has(word) && !BESIDE.has(word)))
    // "Kunden, die 2026 Kunde geworden sind" are told by the day alone, and the card of a query that looks at that day said that it never names them (#2558)
    const isByDay = [...told].every((word) => BECAME.has(word) || SINCE.has(word) || isFormOf(who!, word) || isFormOf(word, who!)) && takesWhoCame(text, askable)
    if (!isByDay && (isOne || told.size > 1)) return { said: whom[0].trim(), isSure: true }
  }
  // "only forklift revenue": the revenue is counted, and one word that nothing has is enough
  const part = parts.find(({ said, words }) => !(whom !== null && isOnlyThem(asking, whom, said)) && words.some(isOpen))
  return part === undefined ? null : { said: part.said, isSure: part.isSure }
}
