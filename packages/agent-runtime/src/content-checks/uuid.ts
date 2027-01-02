/** Where the five parts of a UUID start in it. Some of them have the check digits of an account, or of an identity card, by chance. */
const PARTS = [0, 9, 14, 19, 24]
const LENGTH = 36
const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}(?![\p{LC}\p{N}])/iu

/** Whether this is only a piece of a UUID. A whole one can be the number of a device. */
export const inUuid = (text: string, start: number, end: number): boolean =>
  PARTS.some((at) => start >= at && !(at === 0 && end - start >= LENGTH) && UUID.test(text.slice(start - at, start - at + LENGTH + 1)))
