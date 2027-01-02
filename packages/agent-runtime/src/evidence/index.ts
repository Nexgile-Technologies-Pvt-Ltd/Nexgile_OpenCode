/** What the record of an area shows for the rules of a standard, for whoever checks it (GRD-1): who changed what, and all of it as files. */
export { type Archive, archiveOf } from './archive.ts'
export { CHANGE_GROUP_IDS, CHANGE_GROUPS, type ChangeGroup, CHANGE_KINDS, type ChangeKind, readChange, type ShownChange, shownChange } from './changes.ts'
export { evidenceArchive, type EvidenceQuestion, MOST_LINES, spanOf, wordsAbout } from './files.ts'
