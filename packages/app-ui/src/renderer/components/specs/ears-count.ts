import { lintEarsRequirements, parseRequirementsMd } from '@nexgile/shared/specs/ears'
import { findTemplatePlaceholders } from '@nexgile/shared/specs/placeholders'

/** What `EarsCheck` says about a requirements.md: how many criteria are in EARS form, which are not, and which are not filled in. */
export function earsCount(markdown: string) {
  const parsed = parseRequirementsMd(markdown)
  const criteria = parsed.requirements.flatMap(r => r.criteria)
  // `WHEN <trigger> THEN …` has the form and says nothing yet
  const blanks = criteria.filter(c => findTemplatePlaceholders(c.text).length > 0)
  return {
    total: criteria.length,
    ears: criteria.filter(c => c.ears && !blanks.includes(c)).length,
    blanks: blanks.length,
    issues: lintEarsRequirements(parsed),
    // the templates below are those of the document's language (LNG-3)
    language: parsed.language ?? 'en',
  }
}
