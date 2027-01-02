/**
 * Addresses of emails in the input of an action (docs/agents/who-gets-it.md): which of them an agent has read nowhere, and who of them belong together. Pure,
 * with no account and no list of anybody: what it knows of an address is what is written in it.
 */
export { addressIn, addressesAt, type AddressAt, textsAt } from './places.ts'
export { companyOf, isOneOf, partyOf } from './parties.ts'
export { isPublicEmailDomain, PUBLIC_EMAIL_DOMAINS } from './public.ts'
export { addressesInText, ReadAddresses } from './read.ts'
export { togetherIn } from './together.ts'
