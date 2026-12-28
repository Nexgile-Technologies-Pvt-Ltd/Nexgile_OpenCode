/** What a file is, by its content (FIL-1): the Runtime, a try in Studio and the commands of the kit say the same about it. docs/agents/files.md is the page. */
export { type FoundKind, kindOfBytes, kindOfFile, type Readable } from './look.ts'
export { isDangerous, KIND_WORDS, type KindWord, plainType, takesType, TYPES, typesOfWord, wordOfType, wordsOfTypes } from './types.ts'
export { entriesOf, type ZipEntry } from './zip.ts'
