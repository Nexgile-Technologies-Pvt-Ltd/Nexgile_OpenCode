/** One made-up file of an insurer: a routine for each tariff (CIX-9). */

export type LargeLanguage = 'java' | 'vb' | 'plsql'

/** Terms of the trade, so that the routines differ as those of a real file do. */
const RISKS = ['hail', 'flood', 'theft', 'glass', 'legal', 'travel', 'storm', 'fire', 'accident', 'liability', 'dental', 'pension', 'animal', 'cyber', 'marine', 'crop']
const STEPS = ['discount', 'surcharge', 'commission', 'reserve', 'deductible', 'indexation', 'reinsurance', 'bonus', 'penalty', 'rebate', 'levy']

/** The routine of tariff `i`, with `steps` steps. */
export function routineText(language: LargeLanguage, i: number, steps: number): string {
  const risk = RISKS[i % RISKS.length]!
  const step = (n: number) => ({ word: STEPS[(i + n) % STEPS.length]!, year: 1970 + ((i * 7 + n) % 60), share: (i * 13 + n * 5) % 97 })
  const lines = Array.from({ length: steps }, (_, n) => step(n))
  if (language === 'java') {
    return `  /** Works out the ${risk} premium of tariff ${i}. */\n  public BigDecimal premiumOfTariff${i}x(Policy policy, LocalDate at) {\n    BigDecimal base = policy.sumInsured().multiply(rate(${i}, at));\n${lines.map(s => `    if (at.getYear() > ${s.year}) base = base.subtract(${risk}_${s.word}(policy, ${s.share}));\n`).join('')}    return base;\n  }\n\n`
  }
  if (language === 'vb') {
    return `    ''' <summary>Works out the ${risk} premium of tariff ${i}.</summary>\n    Public Function PremiumOfTariff${i}x(policy As Policy, at As Date) As Decimal\n        Dim base As Decimal = policy.SumInsured * Rate(${i}, at)\n${lines.map(s => `        If at.Year > ${s.year} Then base -= ${risk}_${s.word}(policy, ${s.share})\n`).join('')}        Return base\n    End Function\n\n`
  }
  return `  -- Works out the ${risk} premium of tariff ${i}\n  FUNCTION premium_of_tariff_${i}x(p_policy IN NUMBER, p_at IN DATE) RETURN NUMBER IS\n    v_base NUMBER := rate(${i}, p_at);\n  BEGIN\n${lines.map(s => `    IF EXTRACT(YEAR FROM p_at) > ${s.year} THEN v_base := v_base - ${risk}_${s.word}(p_policy, ${s.share}); END IF;\n`).join('')}    RETURN v_base;\n  END premium_of_tariff_${i}x;\n\n`
}

const FRAME: Record<LargeLanguage, [string, string, string]> = {
  java: ['class PremiumEngine {\n', '}\n', '// '],
  vb: ['Public Class PremiumEngine\n', 'End Class\n', "' "],
  plsql: ['CREATE OR REPLACE PACKAGE BODY premiums AS\n', 'END premiums;\n/\n', '-- '],
}

/** A file of exactly `bytes` bytes: with `routines` routines of equal length, or as many of ten steps as fit. */
export function largeSource(language: LargeLanguage, bytes: number, routines?: number): string {
  const [head, tail, comment] = FRAME[language]
  const steps = routines === undefined ? 10 : Math.max(1, Math.floor((bytes / routines - routineText(language, 100, 0).length - 8) / (routineText(language, 100, 101).length - routineText(language, 100, 100).length + 1)))
  let out = head
  for (let i = 0; routines === undefined || i < routines; i++) {
    const text = routineText(language, i, steps)
    if (out.length + text.length + tail.length > bytes - 4) break
    out += text
  }
  // filled up with a comment of many lines
  const rest = bytes - out.length - tail.length
  const filler = `${comment}${'filler '.repeat(9)}\n`
  const lines = filler.repeat(Math.floor(rest / filler.length))
  const left = rest - lines.length
  return `${out}${lines}${left > 0 ? `${' '.repeat(left - 1)}\n` : ''}${tail}`
}
