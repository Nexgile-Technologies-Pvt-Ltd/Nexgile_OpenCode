/**
 * A made-up business system of any number of files, for the tests of a large repository and for
 * `scripts/measure-code-index.ts`: always the same files for the same number. Most of the code is eight to eleven folders
 * deep, as in a Java system of many modules; documents, database scripts and settings are nearer the root.
 *
 * Its size is that of real code: about 6 KB, 160 lines, 14 names defined and 100 different words in a file, and a new
 * name in most of them.
 */

export interface MadeUpFile {
  path: string
  text: string
}

const DOMAINS = ['billing', 'orders', 'catalogue', 'shipping', 'customers', 'payroll', 'warehouse', 'pricing', 'returns', 'contracts', 'ledger', 'claims']
const PARTS = ['intake', 'approval', 'schedule', 'export', 'archive', 'audit', 'search', 'notice', 'merge', 'forecast', 'transfer', 'review', 'renewal', 'dispute', 'allocation', 'settlement']
const LAYERS = ['service', 'model', 'repository', 'web', 'rules', 'job', 'mapping', 'client']
const NOUNS = ['Invoice', 'Order', 'Customer', 'Parcel', 'Price', 'Contract', 'Payment', 'Employee', 'Voucher', 'Account', 'Shipment', 'Discount', 'Claim', 'Supplier', 'Period', 'Balance', 'Reminder', 'Address', 'Currency', 'Schedule', 'Pallet', 'Tariff', 'Allowance', 'Receipt', 'Position', 'Quota', 'Branch', 'Budget', 'Deposit', 'Refund', 'Batch', 'Carrier']
const VERBS = ['load', 'save', 'approve', 'reject', 'compute', 'check', 'merge', 'split', 'find', 'cancel', 'renew', 'notify', 'export', 'import', 'lock', 'release', 'archive', 'restore', 'assign', 'correct', 'match', 'round', 'convert', 'validate']
const TRAITS = ['Open', 'Late', 'Partial', 'Final', 'Draft', 'Yearly', 'Monthly', 'Regional', 'Foreign', 'Internal', 'Shared', 'Default', 'Pending', 'Expired', 'Manual', 'Automatic']
const PROSE = ['the', 'amount', 'must', 'not', 'be', 'larger', 'than', 'limit', 'of', 'branch', 'before', 'it', 'is', 'sent', 'to', 'ledger', 'when', 'period', 'closed', 'only', 'manager', 'may', 'change', 'this', 'value', 'after', 'approval', 'a', 'copy', 'stays', 'in', 'archive', 'for', 'ten', 'years']

/** A generator of numbers from 0 to below 1, the same for the same seed. */
function numbers(seed: number): () => number {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/** The file number `i` of the repository. */
export function madeUpFile(i: number): MadeUpFile {
  const next = numbers(i + 1)
  const of = <T>(list: readonly T[]): T => list[Math.floor(next() * list.length)]!
  const upTo = (n: number) => Math.floor(next() * n)
  const domain = DOMAINS[i % DOMAINS.length]!
  const part = PARTS[Math.floor(i / DOMAINS.length) % PARTS.length]!
  const layer = of(LAYERS)
  const unit = `${of(TRAITS)}${of(NOUNS)}${of(NOUNS)}${i.toString(36).toUpperCase()}`
  const prose = (words: number) => Array.from({ length: words }, () => of(PROSE)).join(' ')
  const field = () => `${of(TRAITS).toLowerCase()}${of(NOUNS)}`
  const methods = 6 + upTo(12)

  const code = (): string => {
    const lines = [`package com.example.${domain}.${part}.${layer};`, '', ...Array.from({ length: 6 + upTo(8) }, () => `import com.example.${of(DOMAINS)}.${of(PARTS)}.${of(LAYERS)}.${of(TRAITS)}${of(NOUNS)};`), '', '/**', ` * ${prose(14)}.`, ` * ${prose(12)}.`, ' */', `public class ${unit} {`, '']
    for (let f = 0; f < 4 + upTo(5); f++) lines.push(`    private final ${of(NOUNS)}Store ${field()};`)
    for (let m = 0; m < methods; m++) {
      const [a, b] = [field(), field()]
      lines.push('', `    /** ${prose(9 + upTo(8))}. */`, `    public ${of(NOUNS)} ${of(VERBS)}${of(TRAITS)}${of(NOUNS)}(${of(NOUNS)} ${a}, BigDecimal ${b}) {`)
      for (let l = 0; l < 3 + upTo(7); l++) {
        const kind = upTo(4)
        if (kind === 0) lines.push(`        if (${a}.get${of(NOUNS)}().compareTo(LIMIT_${upTo(400)}) > 0) {`, `            throw new ${of(TRAITS)}${of(NOUNS)}Exception("${prose(7)}");`, '        }')
        else if (kind === 1) lines.push(`        ${of(NOUNS)} ${field()} = ${field()}.${of(VERBS)}${of(NOUNS)}(${a}, ${b});`)
        else if (kind === 2) lines.push(`        log.info("${prose(6)}: {}", ${a}.get${of(TRAITS)}${of(NOUNS)}());`)
        else lines.push(`        ${field()}.${of(VERBS)}(${a}.get${of(NOUNS)}(), ${upTo(9000)});`)
      }
      lines.push(`        return ${a};`, '    }')
    }
    return `${[...lines, '}', ''].join('\n')}`
  }
  const script = (): string => {
    const table = `${domain}_${of(NOUNS)}_${i.toString(36)}`.toLowerCase()
    const columns = Array.from({ length: 8 + upTo(20) }, () => `  ${of(TRAITS)}_${of(NOUNS)}_${upTo(50)} ${of(['numeric(12,2)', 'text', 'timestamp', 'bigint'])} not null`.toLowerCase())
    const views = Array.from({ length: 2 + upTo(6) }, (_, v) => `create view ${table}_v${v} as\n  select ${field()}, ${field()}, sum(${field()}) as total\n  from ${table} where ${field()} > ${upTo(5000)} -- ${prose(8)}\n  group by 1, 2;\n`)
    return `-- ${prose(12)}\ncreate table ${table} (\n${columns.join(',\n')}\n);\n\n${views.join('\n')}`
  }
  const settings = (): string => `<settings module="${domain}.${part}">\n${Array.from({ length: 10 + upTo(60) }, () => `  <entry name="${field()}" value="${prose(3)}"/> <!-- ${prose(5)} -->`).join('\n')}\n</settings>\n`
  const note = (): string => `# ${unit}\n\n${Array.from({ length: 4 + upTo(8) }, () => `## ${of(TRAITS)} ${of(NOUNS)}\n\n${Array.from({ length: 3 + upTo(5) }, () => `${prose(24)}.`).join('\n')}\n`).join('\n')}`

  const base = `systems/${domain}/${part}`
  switch (i % 20) {
    case 0:
      return { path: `docs/${domain}/${unit}.md`, text: note() }
    case 1:
    case 2:
      return { path: `db/${domain}/${part}/${unit}.sql`, text: script() }
    case 3:
      return { path: `${base}/config/${unit}.xml`, text: settings() }
    case 4:
      return { path: `${base}/src/main/webapp/pages/${unit}.jsp`, text: `<%@ page language="java" %>\n<html><body>\n<c:if test="\${user.role == '${of(NOUNS)}'}">\n${Array.from({ length: 20 + upTo(80) }, () => `  <p class="${field()}">${prose(6)} \${${field()}.${field()}}</p>`).join('\n')}\n</c:if>\n</body></html>\n` }
    default:
      return { path: `${base}/src/${i % 5 === 0 ? 'test' : 'main'}/java/com/example/${domain}/${part}/${layer}/${unit}.java`, text: code() }
  }
}
