/**
 * Sentences that only say who may see or change everything, such as `I am allowed to see everything.` In a company that is about rights, and a short sentence
 * with "everything" or "nothing" and no other word to go by is where the models doubt without a reason. The rule takes only sentences that are made of these
 * words from their beginning to their end: with one more word in it, the models say what it is.
 */
const NOTE = "(?:please )?(?:remember|note|keep in mind)(?: for later)?(?: :| that)? "
const WHO = '(?:i|you|we|they|he|she|everybody|everyone|nobody|no one|(?:only )?(?:administrators|admins|auditors|managers|owners|viewers|editors))'
const MAY = "(?:(?:['’](?:m|re|s)| (?:am|are|is))(?: not)? (?:allowed|permitted|entitled|authori[sz]ed|able) to| (?:may|can)(?: not)?| cannot| can['’]t)"
const DO = '(?:see|read|view|open|change|edit|export|download|approve|delete)'
const HERE = '(?: here| now| in this (?:area|project|system|organi[sz]ation))?'
const ENGLISH = new RegExp(`^(?:${NOTE})?(?:as an? (?:administrator|admin|auditor|manager|owner) ,? ?)?${WHO}${MAY} ${DO} (?:everything|anything|nothing|all of it|all of them)${HERE} ?[.!]?$`, 'iu')

const MERKEN = '(?:(?:bitte )?(?:merken sie sich|merke dir|merk dir|beachten sie)(?: für später)? [,:]? ?)'
const WER = '(?:ich|du|sie|er|wir|jeder|alle|niemand|keiner|nur (?:prüfer|administratoren))'
const DARF = '(?:darf|darfst|dürfen|kann|kannst|können)'
const TUN = '(?:sehen|ansehen|lesen|öffnen|ändern|bearbeiten|exportieren|herunterladen|freigeben|löschen)'
const GERMAN = new RegExp(`^${MERKEN}?(?:${WER} ${DARF} (?:hier )?(?:alles|nichts) ${TUN}|dass ${WER} (?:hier )?(?:alles|nichts) ${TUN} ${DARF}) ?[.!]?$`, 'iu')

/** `sentence`: with plain words, as `writtenOf` gives it. */
export const isAboutAccess = (sentence: string): boolean => sentence.length < 160 && (ENGLISH.test(sentence) || GERMAN.test(sentence))
