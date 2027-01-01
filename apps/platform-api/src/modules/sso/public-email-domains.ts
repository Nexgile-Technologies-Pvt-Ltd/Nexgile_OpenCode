/**
 * Email domains anyone can get an address at (PLT-18 step 3, Proposed; reviewed by the OPS-05 owner). No organisation
 * may verify one of them, or a name under one (`mail.gmail.com`), because its addresses belong to the provider's
 * users, not to one company: `POST …/domains` answers 400 `domain_not_allowed`.
 *
 * The large free mail providers, with their common country domains. Add a domain here when a provider gives addresses
 * to the public; the list is matched exactly and by suffix, in lower case and punycode.
 */
export const PUBLIC_EMAIL_DOMAINS: ReadonlySet<string> = new Set([
  // Google
  'gmail.com',
  'googlemail.com',
  // Microsoft
  'outlook.com',
  'outlook.co.uk',
  'outlook.de',
  'outlook.fr',
  'outlook.in',
  'outlook.jp',
  'hotmail.com',
  'hotmail.co.uk',
  'hotmail.de',
  'hotmail.es',
  'hotmail.fr',
  'hotmail.it',
  'live.com',
  'live.co.uk',
  'live.de',
  'live.fr',
  'msn.com',
  // Yahoo and AOL
  'yahoo.com',
  'yahoo.co.uk',
  'yahoo.co.in',
  'yahoo.co.jp',
  'yahoo.de',
  'yahoo.es',
  'yahoo.fr',
  'yahoo.it',
  'ymail.com',
  'rocketmail.com',
  'aol.com',
  'aim.com',
  // Apple
  'icloud.com',
  'me.com',
  'mac.com',
  // Proton, Tuta, Fastmail, HEY
  'proton.me',
  'protonmail.com',
  'protonmail.ch',
  'pm.me',
  'tutanota.com',
  'tutanota.de',
  'tuta.io',
  'tuta.com',
  'fastmail.com',
  'hey.com',
  // GMX, WEB.DE, mail.com, Zoho
  'gmx.com',
  'gmx.de',
  'gmx.net',
  'gmx.at',
  'web.de',
  'mail.com',
  'zoho.com',
  'zohomail.com',
  // Yandex, Mail.ru
  'yandex.com',
  'yandex.ru',
  'ya.ru',
  'mail.ru',
  'bk.ru',
  'inbox.ru',
  'list.ru',
  // China, Korea, India
  'qq.com',
  'foxmail.com',
  '163.com',
  '126.com',
  'yeah.net',
  'sina.com',
  'naver.com',
  'daum.net',
  'hanmail.net',
  'rediffmail.com',
])

/** As many labels as a name of the list can have, and more: a made-up name of ten thousand of them is not looked up as often. */
const LABELS = 8

/** True when `domain` (lower case, punycode) is a public email domain or a name under one. */
export function isPublicEmailDomain(domain: string): boolean {
  const labels = domain.split('.').slice(-LABELS)
  for (let i = 0; i < labels.length - 1; i++) {
    if (PUBLIC_EMAIL_DOMAINS.has(labels.slice(i).join('.'))) return true
  }
  return false
}
