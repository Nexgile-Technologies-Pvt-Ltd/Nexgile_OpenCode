/** Addresses of emails, as a person writes several of them into one field. */
export const listOf = (text: string): string[] => [...new Set(text.split(/[,;\s]+/).filter((one) => one !== ''))]
export const EMAIL = /^[^\s@<>"',;:\\]{1,64}@[^\s@<>"',;:\\]{1,190}$/
