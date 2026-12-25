/**
 * The files of a package: from paths and bytes to what they say, and back with the smallest difference (PKG-2). Nothing here opens a disk.
 *
 *   const read = readPackage(files)
 *   if (!read.ok) for (const { file, line, column, message } of read.problems) ...
 */
export { pathProblem, samePaths } from './paths.ts'
export { placeIn, readPackage } from './read.ts'
export type { FileProblem, OpenPackage, PackageFiles, PackageModel, ReadResult } from './read.ts'
