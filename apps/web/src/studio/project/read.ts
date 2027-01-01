/** The files of a project, read for every view of it. Apart from `check.ts`: whoever reads them needs no checker, which is a megabyte. */
import { PackageMemory, readPackage, type PackageFiles, type ReadResult } from '@nexgile/agent-spec/files'

/** After a change nearly all files are as they were: only the others are read again (#1555). */
export const MEMORY = new PackageMemory()

export const readFiles = (files: PackageFiles): ReadResult => readPackage(files, MEMORY)
