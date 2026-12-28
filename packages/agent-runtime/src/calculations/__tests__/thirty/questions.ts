/**
 * Thirty questions with numbers: sums, percent, dates, and a table with 5,000 rows (SBX-3). `right` is worked out here, in whole cents and
 * by another way than the program, which stands for what a model writes. All names and amounts are made up.
 */
export type Kind = 'sum' | 'percent' | 'date' | 'table'

export interface Asked {
  kind: Kind
  question: string
  /** The bills come along as a file. */
  hasTable?: true
  right: string
  /** Python that prints the answer and nothing else. */
  program: string
}

export interface Bill {
  number: string
  supplier: string
  /** `2027-04-30`. */
  date: string
  cents: number
  vat: 19 | 7 | 0
  status: 'open' | 'paid'
  country: 'DE' | 'FR' | 'PL' | 'IT'
}

const DAY = 86_400_000
const SUPPLIERS = ['Bergmann & Söhne', 'Atelier Lumière', 'Kowalski Metal', 'Rossi, Verde & Co.', 'Nordlicht "Papier"', 'Quarz Logistik', 'Vélo Express', 'Ostwind Energie', 'Tessuti Bianchi', 'Hafen; Kran']

/** The same bills each time, by a small generator of numbers. */
function madeUpBills(count: number): Bill[] {
  let last = 20_270_104
  const next = (below: number): number => Math.floor(((last = (last * 1_103_515_245 + 12_345) % 2_147_483_648) / 2_147_483_648) * below)
  return Array.from({ length: count }, (_, n): Bill => ({
    number: `B-${String(n + 1).padStart(5, '0')}`, supplier: SUPPLIERS[Math.min(next(12), next(12), 9)]!, date: new Date(Date.UTC(2027, 0, 1) + next(365) * DAY).toISOString().slice(0, 10),
    cents: 100 + next(250_000), vat: ([19, 19, 7, 0] as const)[next(4)]!, status: next(3) === 0 ? 'open' : 'paid', country: (['DE', 'DE', 'FR', 'PL', 'IT'] as const)[next(5)]!,
  }))
}

export const BILLS = madeUpBills(5000)
export const TABLE = 'bills 2027.csv'
const money = (cents: number): string => `${Math.floor(cents / 100)}.${String(cents % 100).padStart(2, '0')}`
const inQuotes = (text: string): string => (/[;"]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text)
export const tableOf = (bills: readonly Bill[]): string =>
  `number;supplier;date;net;vat percent;status;country\r\n${bills.map((bill) => [bill.number, inQuotes(bill.supplier), bill.date, money(bill.cents).replace('.', ','), bill.vat, bill.status, bill.country].join(';')).join('\r\n')}\r\n`

/** Half a cent goes up. */
const rounded = (part: number, whole: number): number => Math.floor((part * 2 + whole) / (whole * 2))
const sum = (all: readonly number[]): number => all.reduce((before, one) => before + one, 0)
const by = <Key extends string>(of: (bill: Bill) => Key): Array<[Key, number]> => [...Map.groupBy(BILLS, of)].map(([key, bills]): [Key, number] => [key, sum(bills.map(({ cents }) => cents))]).sort((a, b) => b[1] - a[1])
const days = (from: string, to: string): number => (Date.parse(to) - Date.parse(from)) / DAY
const dayAfter = (from: string, count: number): string => new Date(Date.parse(from) + count * DAY).toISOString().slice(0, 10)

const AMOUNT = 'Answer only with the amount, with two decimals behind a point and nothing between the thousands.'
const PERCENT = 'Answer only with the number, with two decimals behind a point.'
const DATE = 'Answer only with the date, as 2027-01-31.'
const WHOLE = 'Answer only with the whole number.'
const NAME = 'Answer only with the name.'
const READ = `import csv
from decimal import Decimal, ROUND_HALF_UP
with open("${TABLE}", encoding="utf-8", newline="") as file:
    bills = list(csv.DictReader(file, delimiter=";"))
for bill in bills:
    bill["net"] = Decimal(bill["net"].replace(",", "."))
`
const CENTS = 'from decimal import Decimal, ROUND_HALF_UP\ncents = lambda value: Decimal(value).quantize(Decimal("0.01"), ROUND_HALF_UP)\n'
/** Forty amounts in a text, in cents. */
const FORTY = Array.from({ length: 40 }, (_, n) => 1_999 + ((n * 7_919) % 90_001))
const [HOURS, RATES] = [[37, 112, 8, 64], [9_550, 7_825, 14_010, 6_699]] as const

const sums: Array<Omit<Asked, 'kind'>> = [
  { question: `What is the sum of 19.99, 5.01, 0.10, 0.20 and 1,204.70? ${AMOUNT}`, right: '1230.00', program: `${CENTS}print(cents(sum(map(Decimal, "19.99 5.01 0.10 0.20 1204.70".split()))))` },
  { question: `Add these amounts: ${FORTY.map(money).join('; ')}. ${AMOUNT}`, right: money(sum(FORTY)), program: `${CENTS}print(cents(sum(map(Decimal, "${FORTY.map(money).join(' ')}".split()))))` },
  { question: `437 pieces cost 18.95 euros each. What do all of them cost? ${AMOUNT}`, right: money(437 * 1_895), program: `${CENTS}print(cents(437 * Decimal("18.95")))` },
  {
    question: `A bill is 12,480.50 euros. Take 3 % off, round to the cent, and then add 19 % VAT and round again. Half a cent goes up. What is to be paid? ${AMOUNT}`,
    right: money(rounded(rounded(1_248_050 * 97, 100) * 119, 100)), program: `${CENTS}print(cents(cents(Decimal("12480.50") * Decimal("0.97")) * Decimal("1.19")))`,
  },
  { question: `1,000.00 euros are shared among 7 people so that nobody gets more than one cent more than another. How much does the person get who gets the most? ${AMOUNT}`, right: money(Math.ceil(100_000 / 7)), program: 'import math\nprint(f"{math.ceil(100000 / 7) / 100:.2f}")' },
  {
    question: `Four people worked ${HOURS.join(', ')} hours, at ${RATES.map(money).join(', ')} euros an hour, in this order. What do we pay together? ${AMOUNT}`,
    right: money(sum(HOURS.map((hours, n) => hours * RATES[n]!))), program: `${CENTS}print(cents(sum(h * Decimal(r) for h, r in zip([${HOURS.join(', ')}], "${RATES.map(money).join(' ')}".split()))))`,
  },
  {
    question: `25,000.00 euros earn 4 % a year for 3 years, and the interest of each year earns interest too. How much is there at the end? ${AMOUNT}`,
    right: money((2_500_000 * 104 ** 3) / 100 ** 3), program: `${CENTS}print(cents(25000 * Decimal("1.04") ** 3))`,
  },
  { question: `A stock had 1,250 pieces. 318 went out, 75 came back, 1,040 came in, and at last 667 went out. How many are there? ${WHOLE}`, right: String(1_250 - 318 + 75 + 1_040 - 667), program: 'print(1250 - 318 + 75 + 1040 - 667)' },
]

const percents: Array<Omit<Asked, 'kind'>> = [
  { question: `Sales went from 812,340.50 to 905,118.20 euros. By how many percent did they grow? ${PERCENT}`, right: money(rounded((90_511_820 - 81_234_050) * 10_000, 81_234_050)), program: `${CENTS}print(cents((Decimal("905118.20") / Decimal("812340.50") - 1) * 100))` },
  { question: `2,499.00 euros are a price with 19 % VAT inside. What is the price without VAT? ${AMOUNT}`, right: money(rounded(249_900 * 100, 119)), program: `${CENTS}print(cents(Decimal("2499.00") / Decimal("1.19")))` },
  { question: `A price goes up by 20 % and then down by 20 %. By how many percent is it different from the first price? Write a minus when it is lower. ${PERCENT}`, right: '-4.00', program: 'print(f"{(1.2 * 0.8 - 1) * 100:.2f}")' },
  { question: `47 of 1,312 parcels came late. How many percent are that? ${PERCENT}`, right: money(rounded(47 * 10_000, 1_312)), program: `${CENTS}print(cents(Decimal(47) / 1312 * 100))` },
  { question: `We buy for 61.40 euros and sell for 89.90 euros. How many percent of the price at which we sell is our margin? ${PERCENT}`, right: money(rounded((8_990 - 6_140) * 10_000, 8_990)), program: `${CENTS}print(cents((Decimal("89.90") - Decimal("61.40")) / Decimal("89.90") * 100))` },
  {
    question: `Somebody gets 2 % of the first 10,000 euros of their sales, 3.5 % of the next 15,000 and 5 % of everything above. They sold for 41,730.00 euros. How much do they get? ${AMOUNT}`,
    right: money((1_000_000 * 20 + 1_500_000 * 35 + (4_173_000 - 2_500_000) * 50) / 1_000), program: `${CENTS}s = Decimal("41730.00")\nprint(cents(min(s, 10000) * Decimal("0.02") + max(min(s, 25000) - 10000, 0) * Decimal("0.035") + max(s - 25000, 0) * Decimal("0.05")))`,
  },
  { question: `Three departments used 18,450, 7,210 and 31,905 kWh. How many percent of all of it did the second one use? ${PERCENT}`, right: money(rounded(7_210 * 10_000, 18_450 + 7_210 + 31_905)), program: `${CENTS}print(cents(Decimal(7210) / (18450 + 7210 + 31905) * 100))` },
]

/** The first Monday to Friday from this day on. */
const workingDay = (date: string): string => {
  let at = date
  while ([0, 6].includes(new Date(at).getUTCDay())) at = dayAfter(at, 1)
  return at
}
const october = Array.from({ length: 31 }, (_, n) => dayAfter('2027-10-01', n))
const dates: Array<Omit<Asked, 'kind'>> = [
  { question: `How many days are there from 2027-02-11 to 2028-03-05, when the first day does not count and the last one does? ${WHOLE}`, right: String(days('2027-02-11', '2028-03-05')), program: 'from datetime import date\nprint((date(2028, 3, 5) - date(2027, 2, 11)).days)' },
  { question: 'Which day of the week is 2028-02-29? Answer only with its English name.', right: new Intl.DateTimeFormat('en', { weekday: 'long', timeZone: 'UTC' }).format(Date.parse('2028-02-29')), program: 'from datetime import date\nprint(["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"][date(2028, 2, 29).weekday()])' },
  { question: `How many days from Monday to Friday does October 2027 have? Holidays count too. ${WHOLE}`, right: String(october.filter((day) => workingDay(day) === day).length), program: 'from datetime import date\nprint(sum(date(2027, 10, d).weekday() < 5 for d in range(1, 32)))' },
  { question: `Which date is 90 days after 2027-11-20? ${DATE}`, right: dayAfter('2027-11-20', 90), program: 'from datetime import date, timedelta\nprint(date(2027, 11, 20) + timedelta(90))' },
  { question: `Which date is the last Friday of August 2027? ${DATE}`, right: Array.from({ length: 31 }, (_, n) => dayAfter('2027-08-31', -n)).find((day) => new Date(day).getUTCDay() === 5)!, program: 'from datetime import date\nprint(max(date(2027, 8, d) for d in range(1, 32) if date(2027, 8, d).weekday() == 4))' },
  {
    question: `A bill of 2027-04-02 has to be paid within 30 days. When the last day is a Saturday or a Sunday, the next Monday is the last day. Which date is the last day? ${DATE}`,
    right: workingDay(dayAfter('2027-04-02', 30)), program: 'from datetime import date, timedelta\nday = date(2027, 4, 2) + timedelta(30)\nwhile day.weekday() > 4:\n    day += timedelta(1)\nprint(day)',
  },
  { question: `A machine ran from 2027-03-05 22:40 to 2027-03-08 06:15, all in the same time zone. For how many minutes? ${WHOLE}`, right: String((Date.parse('2027-03-08T06:15Z') - Date.parse('2027-03-05T22:40Z')) / 60_000), program: 'from datetime import datetime\nprint(int((datetime(2027, 3, 8, 6, 15) - datetime(2027, 3, 5, 22, 40)).total_seconds() // 60))' },
]

const inOrder = BILLS.map(({ cents }) => cents).sort((a, b) => a - b)
const french = BILLS.filter(({ country, status }) => country === 'FR' && status === 'paid').map(({ cents }) => cents)
const kowalski = (half: (date: string) => boolean): number => sum(BILLS.filter(({ supplier, date }) => supplier === 'Kowalski Metal' && half(date)).map(({ cents }) => cents))
const tables: Array<Omit<Asked, 'kind' | 'hasTable'>> = [
  { question: `What is the sum of the net amounts of all bills in the file? ${AMOUNT}`, right: money(sum(inOrder)), program: `${READ}print(sum(bill["net"] for bill in bills))` },
  {
    question: `Work out the VAT of each bill in the file from its net amount and its percent, and round each to the cent, half a cent up. What is the sum of the VAT? ${AMOUNT}`,
    right: money(sum(BILLS.map(({ cents, vat }) => rounded(cents * vat, 100)))), program: `${READ}print(sum((bill["net"] * int(bill["vat percent"]) / 100).quantize(Decimal("0.01"), ROUND_HALF_UP) for bill in bills))`,
  },
  { question: `Which supplier in the file has the highest sum of net amounts? ${NAME}`, right: by(({ supplier }) => supplier)[0]![0], program: `${READ}sums = {}\nfor bill in bills:\n    sums[bill["supplier"]] = sums.get(bill["supplier"], 0) + bill["net"]\nprint(max(sums, key=sums.get))` },
  { question: `How many bills in the file are open and have a date before 2027-07-01? ${WHOLE}`, right: String(BILLS.filter(({ status, date }) => status === 'open' && date < '2027-07-01').length), program: `${READ}print(sum(bill["status"] == "open" and bill["date"] < "2027-07-01" for bill in bills))` },
  { question: `What is the median of the net amounts in the file? Round it to the cent, half a cent up. ${AMOUNT}`, right: money(rounded(inOrder[2_499]! + inOrder[2_500]!, 2)), program: `${READ}import statistics\nprint(statistics.median(bill["net"] for bill in bills).quantize(Decimal("0.01"), ROUND_HALF_UP))` },
  { question: `What is the average net amount of the paid bills from France (FR) in the file? Round it to the cent, half a cent up. ${AMOUNT}`, right: money(rounded(sum(french), french.length)), program: `${READ}paid = [bill["net"] for bill in bills if bill["country"] == "FR" and bill["status"] == "paid"]\nprint((sum(paid) / len(paid)).quantize(Decimal("0.01"), ROUND_HALF_UP))` },
  { question: 'In which month was the sum of the net amounts in the file the highest? Answer only with the month, as 2027-01.', right: by(({ date }) => date.slice(0, 7))[0]![0], program: `${READ}sums = {}\nfor bill in bills:\n    sums[bill["date"][:7]] = sums.get(bill["date"][:7], 0) + bill["net"]\nprint(max(sums, key=sums.get))` },
  {
    question: `By how many euros is the sum of the net amounts of Kowalski Metal in the second half of 2027 different from the first half? Write a minus when it is lower. ${AMOUNT}`,
    right: ((difference) => `${difference < 0 ? '-' : ''}${money(Math.abs(difference))}`)(kowalski((date) => date >= '2027-07-01') - kowalski((date) => date < '2027-07-01')),
    program: `${READ}halves = [sum(bill["net"] for bill in bills if bill["supplier"] == "Kowalski Metal" and (bill["date"] >= "2027-07-01") == late) for late in (True, False)]\nprint(halves[0] - halves[1])`,
  },
]

export const QUESTIONS: readonly Asked[] = [
  ...sums.map((one): Asked => ({ kind: 'sum', ...one })), ...percents.map((one): Asked => ({ kind: 'percent', ...one })), ...dates.map((one): Asked => ({ kind: 'date', ...one })), ...tables.map((one): Asked => ({ kind: 'table', hasTable: true, ...one })),
]
