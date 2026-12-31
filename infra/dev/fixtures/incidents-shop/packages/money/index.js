/** money-format 2.4.1, a copy of the package. Amounts in cents. */
export function parse(text) {
  const plain = text.includes(',') ? text.replaceAll('.', '').replace(',', '.') : text
  if (!/^-?\d+(\.\d{1,2})?$/.test(plain)) throw new Error(`not an amount: "${text}"`)
  return Math.round(Number(plain) * 100)
}
export const sum = (amounts) => amounts.reduce((all, one) => all + one, 0)
export const print = (cents) => (cents / 100).toFixed(2).replace('.', ',').replace(/\B(?=(\d{3})+(?!\d))/g, '.')
