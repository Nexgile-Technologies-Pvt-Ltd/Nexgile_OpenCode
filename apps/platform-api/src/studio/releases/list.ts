/** The releases of an organisation as its connected Runtimes get them (STU-8 for STU-12). What a list is, says `../runtimes/releases.ts`. */
import type { ReleaseList } from '../runtimes/releases.ts'
import { archiveForRuntimes, listForRuntimes, markOfList } from './store.ts'

export const RELEASES: ReleaseList = { list: listForRuntimes, mark: markOfList, file: archiveForRuntimes }
