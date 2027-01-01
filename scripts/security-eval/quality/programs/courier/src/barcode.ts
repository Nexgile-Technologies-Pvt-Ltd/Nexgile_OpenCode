/** Bars for the scanners of 2014. */
const CODES: Record<string, string> = { '0': '111221211', '1': '211211112', '2': '112211112', '3': '212211111', '4': '111221112' }

export function bars(text: string): string {
  return [...text].map((sign) => CODES[sign] ?? '').join('1')
}

export function checkSign(text: string): string {
  const sum = [...text].reduce((all, sign, i) => all + Number(sign) * (i % 2 === 0 ? 3 : 1), 0)
  return String((10 - (sum % 10)) % 10)
}
