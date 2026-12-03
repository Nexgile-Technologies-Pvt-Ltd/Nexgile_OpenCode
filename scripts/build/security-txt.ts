/**
 * RFC 9116's `/.well-known/security.txt`, for every site Nexgile publishes it on: `code.nexgile.com`
 * (scripts/build-nexgile-site.ts, DSK-08) and the web app of Cloud and Specs (apps/web/build/security-txt.ts,
 * OPS-05 step 5). Both take the address from SECURITY.md's "How to Report" section, point `Policy` at
 * `https://code.nexgile.com/security`, and are checked by `checkSecurityTxt` when they are built.
 *
 * Plain Node modules only: the web app's Vite config imports this under Node, where `import.meta.dir` and `Bun`
 * do not exist.
 */

/** RFC 9116: Expires is at most a year ahead; a site is rebuilt well before it passes. */
export const SECURITY_TXT_VALID_DAYS = 360
/** A security.txt whose Expires is closer than this fails the check, so the site is rebuilt in time. */
export const SECURITY_TXT_MIN_DAYS_LEFT = 30
/** The policy every security.txt points to: SECURITY.md as code.nexgile.com publishes it. */
export const SECURITY_POLICY_URL = 'https://code.nexgile.com/security'

const DAY_MS = 24 * 60 * 60 * 1000
const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}/

/**
 * The address people report vulnerabilities to: the first email address in SECURITY.md's
 * "How to Report" section, or undefined while it holds only the `<security contact>` placeholder.
 */
export function securityContactOf(securityMarkdown: string): string | undefined {
  const section = /^#{2,4}\s+How to Report\s*$([\s\S]*?)(?=^#{1,4}\s)/m.exec(`${securityMarkdown}\n# end`)?.[1] ?? ''
  return EMAIL.exec(section)?.[0]
}

/** The file's text: Contact, Expires (`SECURITY_TXT_VALID_DAYS` after `now`), Policy, Preferred-Languages, and Canonical when given. */
export function securityTxtText(options: { contact: string; now: Date; policy: string; canonical?: string }): string {
  const expires = new Date(options.now.getTime() + SECURITY_TXT_VALID_DAYS * DAY_MS)
  return [
    `Contact: mailto:${options.contact}`,
    `Expires: ${expires.toISOString()}`,
    `Policy: ${options.policy}`,
    'Preferred-Languages: en',
    ...(options.canonical ? [`Canonical: ${options.canonical}`] : []),
    '',
  ].join('\n')
}

/**
 * Problems of a security.txt: a missing Contact, Expires, Policy or Preferred-Languages field, an
 * Expires that is not a date, under 30 days away, or more than a year ahead.
 */
export function checkSecurityTxt(text: string, now: Date): string[] {
  const fields = new Map<string, string>()
  for (const line of text.split(/\r?\n/)) {
    const match = /^([A-Za-z-]+):\s*(.+)$/.exec(line.trim())
    if (match && !fields.has(match[1]!.toLowerCase())) fields.set(match[1]!.toLowerCase(), match[2]!.trim())
  }
  const problems: string[] = []
  for (const field of ['Contact', 'Expires', 'Policy', 'Preferred-Languages']) {
    if (!fields.get(field.toLowerCase())) problems.push(`security.txt has no ${field} field`)
  }
  const contact = fields.get('contact')
  if (contact && !/^(?:mailto:|https:\/\/)/.test(contact)) problems.push(`security.txt Contact must start with mailto: or https://, not "${contact}"`)
  const expires = fields.get('expires')
  if (expires) {
    const at = Date.parse(expires)
    if (Number.isNaN(at)) problems.push(`security.txt Expires is not a date: "${expires}"`)
    else {
      const daysLeft = Math.floor((at - now.getTime()) / DAY_MS)
      if (daysLeft < SECURITY_TXT_MIN_DAYS_LEFT) problems.push(`security.txt expires in ${daysLeft} days (${expires}): rebuild and publish the site`)
      if (at - now.getTime() > 365 * DAY_MS) problems.push(`security.txt Expires is more than a year ahead (${expires})`)
    }
  }
  return problems
}
