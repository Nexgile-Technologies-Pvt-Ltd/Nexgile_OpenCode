/**
 * What a file is that holds no text, and what reads it. Pi's `read` took every file as UTF-8: for a PDF, a database or a film the model got up to 50 KB of broken
 * signs, which say nothing and stay in the chat (#2305).
 */

interface Kind {
  is: string;
  /** Commands that say what is in it; `$FILE` stands for the quoted path. */
  by?: string;
}

const ZIPPED: Record<string, Kind> = {
  docx: { is: 'a Word file', by: 'markitdown $FILE' },
  xlsx: { is: 'an Excel file', by: 'markitdown $FILE, or xlsx-tool read $FILE' },
  pptx: { is: 'a PowerPoint file', by: 'markitdown $FILE, or pptx-tool extract $FILE' },
  odt: { is: 'a LibreOffice text', by: 'unzip -p $FILE content.xml' },
  ods: { is: 'a LibreOffice spreadsheet', by: 'unzip -p $FILE content.xml' },
  odp: { is: 'a LibreOffice presentation', by: 'unzip -p $FILE content.xml' },
};
const ALIKE: Record<string, string> = { docm: 'docx', dotx: 'docx', dotm: 'docx', xlsm: 'xlsx', xltx: 'xlsx', xltm: 'xlsx', pptm: 'pptx', potx: 'pptx', potm: 'pptx', ppsx: 'pptx', ott: 'odt', ots: 'ods', otp: 'odp' };
const ZIP: Kind = { is: 'a zip archive', by: 'unzip -l $FILE' };

/** By the first bytes: a name may say anything. */
const BEGINNINGS: ReadonlyArray<[starts: string, kind: Kind, at?: number]> = [
  ['%PDF-', { is: 'a PDF file', by: 'pdf-tool extract $FILE, or pdf-tool to-image $FILE for pages that are pictures' }],
  ['\xd0\xcf\x11\xe0', { is: "a file of Office's older format or an Outlook email", by: 'markitdown $FILE' }],
  ['SQLite format 3\0', { is: 'an SQLite database', by: `python3 -c 'import sqlite3, sys; [print(*row) for row in sqlite3.connect("file:" + sys.argv[1] + "?mode=ro", uri=True).execute("select type, name, sql from sqlite_master")]' $FILE` }],
  ['\x1f\x8b', { is: 'a gzip archive', by: 'tar -tzf $FILE, or gzip -cd $FILE for a single file' }],
  ['BZh', { is: 'a bzip2 archive', by: 'tar -tjf $FILE' }],
  ['\xfd7zXZ\0', { is: 'an xz archive', by: 'tar -tJf $FILE' }],
  ['ustar', { is: 'a tar archive', by: 'tar -tf $FILE' }, 257],
  ['PAR1', { is: 'a Parquet table', by: 'uv run --with pyarrow python3 with pyarrow.parquet' }],
  ['\x7fELF', { is: 'a program' }],
  ['MZ', { is: 'a Windows program or library' }],
  ['\0asm', { is: 'a WebAssembly module' }],
  ['\xca\xfe\xba\xbe', { is: 'a compiled Java class or a macOS program' }],
  ['ID3', { is: 'a sound recording' }],
  ['OggS', { is: 'a sound recording' }],
  ['fLaC', { is: 'a sound recording' }],
  ['WAVE', { is: 'a sound recording' }, 8],
  ['ftyp', { is: 'a film, a sound recording or a picture' }, 4],
  ['\x1aE\xdf\xa3', { is: 'a film' }],
  ['BM', { is: 'a picture', by: 'img-tool convert' }],
  ['II*\0', { is: 'a picture', by: 'img-tool convert' }],
  ['MM\0*', { is: 'a picture', by: 'img-tool convert' }],
  ['\0\0\x01\0', { is: 'an icon', by: 'img-tool convert' }],
  ['wOF', { is: 'a font' }],
];

/** From so many bytes of its beginning. */
export const HEAD_BYTES = 8192;

function kindOf(head: Buffer, path: string): Kind {
  if (head.toString('latin1', 0, 4) === 'PK\x03\x04') {
    const ending = /\.([a-z]+)$/i.exec(path)?.[1]?.toLowerCase() ?? '';
    return ZIPPED[ALIKE[ending] ?? ending] ?? ZIP;
  }
  return BEGINNINGS.find(([starts, , at = 0]) => head.toString('latin1', at, at + starts.length) === starts)?.[1] ?? { is: 'a file of bytes' };
}

/** Whether these first bytes are of a file that `read` must not give as text. Text in UTF-16 begins with a mark. */
export function isNoText(head: Buffer): boolean {
  if (head.toString('latin1', 0, 5) === '%PDF-') return true;
  const mark = head.toString('latin1', 0, 2);
  return mark !== '\xff\xfe' && mark !== '\xfe\xff' && head.includes(0);
}

const size = (bytes: number): string => (bytes < 1024 ? `${bytes} bytes` : bytes < 1024 * 1024 ? `${Math.round(bytes / 1024)} KB` : `${(bytes / 1024 / 1024).toFixed(1)} MB`);

/** In place of its bytes. */
export function aboutNoText(head: Buffer, path: string, bytes: number): string {
  const { is, by } = kindOf(head, path);
  const quoted = `'${path.replaceAll("'", "'\\''")}'`;
  return `${path} has no lines of text to read: it is ${is} (${size(bytes)}). ${by ? `To see what is in it, use the bash tool: ${by.replaceAll('$FILE', () => quoted)}` : `The bash tool can look for words in it: strings ${quoted} | head`}`;
}
