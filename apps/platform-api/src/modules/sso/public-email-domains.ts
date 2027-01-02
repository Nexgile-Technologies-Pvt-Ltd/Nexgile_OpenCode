/**
 * Email domains anyone can get an address at (PLT-18 step 3, Proposed; reviewed by the OPS-05 owner). No organisation
 * may verify one of them, or a name under one (`mail.gmail.com`), because its addresses belong to the provider's
 * users, not to one company: `POST …/domains` answers 400 `domain_not_allowed`. The Runtime knows the same list.
 */
export { isPublicEmailDomain, PUBLIC_EMAIL_DOMAINS } from '@nexgile/agent-spec/mail-addresses'
