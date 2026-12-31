/** Encrypting and signing with keys of the area, for a step `protect` (STP-1): docs/agents/protect.md. */
export { type FileToProtect, nameOfLocked, nameOfOpened, nameSaysLocked, type NotProtected, type ProtectedFile, type ProtectedFiles, type ProtectedFilesOptions, StoredProtectedFiles } from './files.ts'
export { madeUpRing, type ProtectKeys } from './keys.ts'
export { changeFields, checkItems, fieldAt, isObject, lockedText, namesOf, onlyFields, openedText, signaturesOf, signersOf, textOfFields, textOfValue, withSignatures } from './values.ts'
