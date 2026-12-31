/** The lines of a document of Word that a run has written, for tests that read it as a person does. */
import { unzipSync } from 'fflate'

export const linesOfWord = (word: Uint8Array): string[] =>
  new TextDecoder().decode(unzipSync(word)['word/document.xml']!).split('</w:p>').map((line) => line.replace(/<[^>]+>/g, '').replaceAll('&amp;', '&').trim()).filter(Boolean)
