/** An index as one file that is searched in pieces, where the repository is not (WIS-1). */
export { KEPT_TEXT_MAX_BYTES, PORTABLE_VERSION, type PortableHead, type PortablePaths } from './format.ts'
export { PortableFormatError, PortableIndex, type PortableSearchOptions, type PortableSource, type Ranked } from './read.ts'
export { PortableSourceError, writePortableIndex, type PortableInput } from './write.ts'
