/**
 * The files whose text is another one (DBR-9): the exports of the platforms on whose screens people set things up. What each
 * of them is, is known by its content; of a package (`.zip`) and of the contents of a table of SAP also by its name.
 * Browser-safe and free of Node imports.
 */
import { powerPlatformText } from './power-platform.ts'
import { isSapTable, sapTableText } from './sap.ts'
import { isServiceNow, serviceNowText } from './servicenow.ts'

export { exportedObject, exportLanguageOf, isExportLanguage, linesOfObject, readExportWords } from './words.ts'

/** The words of a solution's package; null for a package of something else. */
export const packageText = (bytes: Uint8Array): string | null => powerPlatformText(bytes)

/** What stands for the text of the file at `relPath`: the words of an export; undefined for every other file. */
export function exportWordsOf(relPath: string, text: string): string | undefined {
  if (/\.xml$/i.test(relPath)) return isServiceNow(text) ? serviceNowText(text) : undefined
  return isSapTable(relPath) ? sapTableText(relPath, text) : undefined
}
