/**
 * The files of a package: from paths and bytes to what they say, and back with the smallest difference (PKG-2). Nothing here opens a disk.
 *
 *   const read = readPackage(files)
 *   if (!read.ok) for (const { file, line, column, message } of read.problems) ...
 *
 *   const model = structuredClone(read.package.model)
 *   model.actions['book-refund'].limit.max = '2000.00'
 *   const written = writePackage(model, read.package)   // written.changed: ['ontology/actions/book-refund.yaml'], one line is different
 */
export { areNoBytes, bytesOfWords, isNoText, NOT_A_TEXT, sizeOfWords, wordsOf } from './bytes.ts'
export { editYaml } from './edit.ts'
export { lookAt } from './look.ts'
export type { FileLook, Lines } from './look.ts'
export { PackageMemory } from './memory.ts'
export { MIGRATIONS, migratePackage } from './migrate.ts'
export type { MigrateResult, Migration } from './migrate.ts'
export { bytesOfDraft, unreadableBecause, valueOfFile } from './one-file.ts'
export { readYamlFile, yamlFileOf } from './one-yaml.ts'
export type { ReadYamlFile, YamlProblem } from './one-yaml.ts'
export { GIT_ATTRIBUTES, pathProblem, samePaths } from './paths.ts'
export { placeIn, placesIn, placesOfAll, readPackage } from './read.ts'
export type { FileProblem, OpenPackage, PackageFiles, PackageModel, ReadResult } from './read.ts'
export { decode, encode, placesOf } from './text.ts'
export type { TextFile } from './text.ts'
export { tidiesUp } from './tidy.ts'
export { writeFile, writePackage } from './write.ts'
export type { WriteResult } from './write.ts'
