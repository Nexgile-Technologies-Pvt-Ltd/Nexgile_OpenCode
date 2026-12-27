/** What a new organisation of a domain could be called, from the domain alone: a start for a field the person can change. */

/** The second level of country domains that stands for a kind of owner, not for one: `co` of `acme.co.uk`. */
const KINDS = new Set(['ac', 'co', 'com', 'edu', 'go', 'gov', 'net', 'or', 'org', 'sch'])

export function nameFromDomain(domain: string): string | null {
  const labels = domain.split('.').filter(Boolean)
  if (labels.length < 2) return null
  labels.pop()
  if (labels.length > 1 && KINDS.has(labels.at(-1)!)) labels.pop()
  const label = labels.at(-1)!
  // Punycode says nothing to a person.
  if (label.startsWith('xn--')) return null
  const words = label.split('-').filter(Boolean)
  const name = words.map((word) => word.charAt(0).toUpperCase() + word.slice(1)).join(' ')
  return name.slice(0, 80) || null
}
