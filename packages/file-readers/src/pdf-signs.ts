/** A look into the bytes of a PDF, without the program that reads it. */
import type { FileBytes } from './bytes.ts'

/** Words of which one is in every PDF with attached files, unless a part of the PDF is packed, and then it has the last one. */
const SIGNS = ['/EmbeddedFiles', '/FileAttachment', '/ObjStm']
/** Whether files can be attached to it. Of a PDF that lies elsewhere nobody fetches all bytes for this question, so the answer is yes. */
export const mayHoldFiles = (bytes: FileBytes): boolean => !(bytes instanceof Uint8Array) || SIGNS.some((sign) => Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).includes(sign))
