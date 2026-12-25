/** The cases of the load scenarios A1 to A3: what is in them follows from their number alone, so both sides know it. */

/** One case in ten needs the yes of a person: the package asks for one above 500 euros. */
export const EVERY_WAITS = 10

export const invoiceOf = (number: number, run = ''): string => `inv-${run}${number}`

const numberOf = (invoiceId: string): number => Number(/\d+$/.exec(invoiceId)?.[0] ?? 0)

export const waitsForPerson = (invoiceId: string): boolean => numberOf(invoiceId) % EVERY_WAITS === 0

export const paymentOf = (invoiceId: string): string => (waitsForPerson(invoiceId) ? '900.00' : '40.00')

/** A letter of about 1,200 characters, as people write them. */
export const letterOf = (invoiceId: string): string =>
  `Dear all,\n\nI ordered a lamp from you, and it came broken. The invoice is ${invoiceId}. ${'The glass has a crack from one side to the other, and the box was open when it came. '.repeat(12)}\n\nPlease pay me the money back.\n\nKind regards\nMia Miller`
