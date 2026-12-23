/**
 * The fields of SAP's tables that say who: who created a row, who changed it, whom it is for. Their names are the same in
 * all tables, because they come from SAP's dictionary. Browser-safe and free of Node imports.
 */
const WHO_RE = /^(?:UNAME|USNAM|USERNAME|USER_?ID|BNAME|ERNAM|AENAM|ERFNAM|AENNAM|ANNAM|CRNAM|CHNAM|CPUNAM|UDNAM|LUSER|XUBNAME|SACHB|SACHA|SBNAM|PERNR|AS4USER|GBOPCREATE|GBOPCHANGE|CREATED_?BY|CHANGED_?BY|LAST_?CHANGED_?BY|LAST_?USER|CREATOR|SMTP_ADDR|.*_(?:UNAME|USER|USNAM|ERNAM|AENAM|CREATED_BY|CHANGED_BY))$/i

export const isAlwaysHidden = (field: string): boolean => WHO_RE.test(field)
