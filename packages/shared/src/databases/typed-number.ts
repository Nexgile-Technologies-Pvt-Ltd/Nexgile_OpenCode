const SIGNS = /[\s'’\u00a0\u202f]/g
/**
 * A number as somebody types it, as a database writes it: `1,234.50`, `1.234,50`, `1 234,5` and `1234.5` are one. With one sign alone it is the one of the language, whose sign for thousands is
 * `thousands`: in English `1,234` is a thousand, and `1,5` is one and a half. Null: it is no number. The page Quality, "This is wrong" and the bot of a chat program read the same.
 */
export function readTypedNumber(text: string, thousands: string | undefined): string | null {
  const typed = text.replace(/^\s*[+]/, '').replace(SIGNS, '').replace(/^−/, '-')
  if (!/^-?\d[\d.,]*$/.test(typed)) return null
  const [point, comma] = [typed.split('.').length - 1, typed.split(',').length - 1]
  let sign = ''
  if (point > 0 && comma > 0) sign = typed.lastIndexOf('.') > typed.lastIndexOf(',') ? '.' : ','
  else if (point + comma === 1) {
    const one = point === 1 ? '.' : ','
    sign = one === thousands && /^-?[1-9]\d{0,2}[.,]\d{3}$/.test(typed) ? '' : one
  }
  const groups = sign === '.' ? ',' : sign === ',' ? '.' : null
  // more than one sign for the digits behind it, or groups that are none
  if (sign !== '' && typed.split(sign).length > 2) return null
  const [whole = '', behind = ''] = sign === '' ? [typed] : typed.split(sign)
  const inGroups = groups === null ? whole.split(/[.,]/) : whole.split(groups)
  if (inGroups.length > 1 && !(/^-?\d{1,3}$/.test(inGroups[0]!) && inGroups.slice(1).every((group) => /^\d{3}$/.test(group)))) return null
  const digits = inGroups.join('').replace(/^(-?)0+(?=\d)/, '$1')
  const plain = behind === '' ? digits : `${digits}.${behind}`
  return /^-?(?:0|[1-9]\d{0,39})(?:\.\d{1,12})?$/.test(plain) ? plain : null
}
