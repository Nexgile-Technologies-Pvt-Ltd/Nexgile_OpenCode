/** The encodings of old files by the number that Windows gives each (`1252`), as `TextDecoder` names them. */
const CODE_PAGES: Readonly<Record<number, string>> = { 874: 'windows-874', 932: 'shift_jis', 936: 'gbk', 949: 'euc-kr', 950: 'big5', 10000: 'macintosh', 20127: 'windows-1252', 28591: 'windows-1252', 28592: 'iso-8859-2', 20866: 'koi8-r', 65001: 'utf-8' }
/** Null: one that nothing here reads. */
export const codePage = (page: number | null | undefined): string | null => (page === undefined || page === null ? null : page >= 1250 && page <= 1258 ? `windows-${page}` : (CODE_PAGES[page] ?? null))
