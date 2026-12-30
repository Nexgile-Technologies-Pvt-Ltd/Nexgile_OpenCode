/** How a service of a cloud knows whom an entry is about: by a name that says nothing about them, so that nobody reads it in an address, in a list or in the record of the cloud. */
import { createHmac } from 'node:crypto'

/**
 * The same for the same person in the same area, and another one in every other area: nobody can find it out without the name of the space, which is
 * made by chance. It has nothing but letters and digits, whatever stands in the name of a customer.
 */
export const nameOfOwner = (space: string, about: string): string => createHmac('sha256', space).update(about.normalize('NFC')).digest('hex').slice(0, 40)
