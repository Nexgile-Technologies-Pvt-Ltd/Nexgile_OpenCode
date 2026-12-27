/** Keys and passwords in what a person writes for agents to read: known shapes, and what stands behind the word "password". */
import { secretPlaces } from './secrets.ts'

/** `The password is Winter2027`: a word with a digit behind the word "password". The name of a field or a rule about passwords is none. */
const IN_PROSE = /\b(?:password|passwd|passwort|kennwort|pass\s?phrase|api[ _-]?key|access[ _-]?token|client[ _-]?secret)\b["'`]?\s{0,3}(?:is|are|ist|lautet|=|:)\s{0,3}["'`]?(?<value>(?=[^\s"'`]{0,60}\d)(?=[^\s"'`]{0,60}[A-Za-z])[^\s"'`<>{}$]{6,100})/gdi

/** The places of all of them, as `[start, end]`. The known shapes come first. */
export const secretsInWords = (text: string): Array<[number, number]> => [...secretPlaces(text), ...[...text.matchAll(IN_PROSE)].map((match) => match.indices!.groups!.value!)]
