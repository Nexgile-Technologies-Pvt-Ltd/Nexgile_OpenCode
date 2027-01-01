/** `Fischer, Lena <lena@shop.test>`, as a mail program copies a person: the address, and the words before it. */
const PERSON = /([^;<>\r\n]*)<(?:mailto:)?([^<>\s]+@[^<>\s]+)>/gi
const bare = (word: string): string => word.replace(/^["'(]*(?:mailto:)?/i, '').replace(/["')]*$/, '')

/** Addresses of emails, as a person writes or pastes several of them into one field. Of a name only what has an @ in it is one. */
export const listOf = (text: string): string[] => [
  ...new Set(
    text
      .replace(PERSON, (_, before: string, address: string) => `${before.split(/[,\s]+/).filter((word) => word.includes('@')).join(' ')} ${address} `)
      .split(/[,;\s]+/)
      .map(bare)
      .filter((one) => one !== ''),
  ),
]
export const EMAIL = /^[^\s@<>"',;:\\]{1,64}@[^\s@<>"',;:\\]{1,190}$/
