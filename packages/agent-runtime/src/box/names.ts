/** The names of files on their way into a box and out of it. A name that leads out of the folder is no name. */

export const MOST_NAME = 255
const MOST_DEPTH = 8

/** Why this is not the name of a file in the folder. Null: it is one. */
export function whyNoName(name: string): string | null {
  if (name === '' || Buffer.byteLength(name) > MOST_NAME) return `is empty or longer than ${MOST_NAME} bytes`
  // a separator of Windows and a sign that nobody sees make another file out of it somewhere else
  if (/[\\\p{Cc}\p{Cs}\u2028\u2029\u202a-\u202e\u2066-\u2069]/u.test(name)) return 'has a sign in it that no name of a file should have'
  const parts = name.split('/')
  if (parts.some((part) => part === '' || part === '.' || part === '..')) return 'leads out of the folder'
  return parts.length > MOST_DEPTH ? `is more than ${MOST_DEPTH} folders deep` : null
}
