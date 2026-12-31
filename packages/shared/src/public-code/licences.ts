/**
 * What a licence asks of whoever uses the code (SCN-7), in four kinds. It says what the text of the licence is known for, not what a court would say:
 * `unknown` is everything that is on no list, also a project without a licence, whose code nobody may use without asking.
 */
export type LicenceKind = 'permissive' | 'weak' | 'strong' | 'unknown'

const PERMISSIVE = /^(?:0BSD|AFL-.*|Apache-.*|Artistic-2\.0|BlueOak-.*|BSD(?:-.*)?|BSL-1\.0|bzip2-.*|CC0-1\.0|CC-BY-\d.*|curl|ISC|JSON|libpng.*|MIT(?:-.*)?|MS-PL|NCSA|OFL-.*|OpenSSL.*|PHP-.*|PostgreSQL|PSF-.*|Python-.*|Ruby|Unicode-.*|Unlicense|UPL-1\.0|Vim|W3C.*|WTFPL|X11|Zlib|ZPL-.*)$/i
const WEAK = /^(?:LGPL-.*|MPL-.*|EPL-.*|CDDL-.*|CPL-.*|IPL-.*|MS-RL|APSL-.*|CECILL-C|Artistic-1.*|ErlPL-.*|NPL-.*|SISSL.*|LGPL)$/i
const STRONG = /^(?:GPL-.*|AGPL-.*|GPL|AGPL|SSPL-.*|OSL-.*|EUPL-.*|CECILL-(?!C$).*|CC-BY-SA-.*|QPL-.*|RPL-.*|Sleepycat)$/i
/** An exception that lets a program under other terms use the code all the same. */
const SOFTENED = /^(?:Classpath-exception.*|GCC-exception.*|LLVM-exception|Linux-syscall-note|OpenJDK-assembly-exception.*|Autoconf-exception.*|Bison-exception.*|Font-exception.*|LGPL-3\.0-linking-exception|Universal-FOSS-exception.*)$/i
/** From what asks for least to what asks for most. */
const ORDER: readonly LicenceKind[] = ['permissive', 'weak', 'strong', 'unknown']

function ofOne(id: string, exception: string | null): LicenceKind {
  if (PERMISSIVE.test(id)) return 'permissive'
  if (WEAK.test(id)) return 'weak'
  if (STRONG.test(id)) return exception !== null && SOFTENED.test(exception) ? 'weak' : 'strong'
  return 'unknown'
}

/** The kind of a licence in SPDX words. `A OR B`: whoever uses it may choose, so the one that asks for less. `A AND B`: both hold, so the one that asks for more. */
export function licenceKind(expression: string): LicenceKind {
  const tokens = expression.replace(/[()]/g, ' $& ').split(/\s+/).filter(Boolean)
  let at = 0
  const isWord = (word: string) => tokens[at]?.toUpperCase() === word
  const atom = (): LicenceKind | null => {
    const token = tokens[at++]
    if (token === undefined || token === ')' || /^(?:AND|OR|WITH)$/i.test(token)) return null
    if (token === '(') {
      const inner = either()
      return tokens[at++] === ')' ? inner : null
    }
    if (!isWord('WITH')) return ofOne(token, null)
    at++
    const exception = tokens[at++]
    return exception === undefined ? null : ofOne(token, exception)
  }
  const joined = (word: 'AND' | 'OR', part: () => LicenceKind | null, pick: (a: number, b: number) => number) => (): LicenceKind | null => {
    let left = part()
    while (left !== null && isWord(word)) {
      at++
      const right = part()
      left = right === null ? null : ORDER[pick(ORDER.indexOf(left), ORDER.indexOf(right))]!
    }
    return left
  }
  const both = joined('AND', atom, Math.max)
  const either = joined('OR', both, Math.min)
  const kind = either()
  return kind !== null && at === tokens.length ? kind : 'unknown'
}

/** The one that asks for least first. */
export const byKind = (a: string, b: string): number => ORDER.indexOf(licenceKind(a)) - ORDER.indexOf(licenceKind(b))
