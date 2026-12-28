/** Example files for the rows of a file (FIL-3), as somebody would choose them. */
import { excelFile, formatted } from '@nexgile/file-readers/testing/excel-file'

const day = (serial: number) => formatted(serial, 0)
/** The order of the example package `bulk-order`: a title and an address above the headings, a sheet that nobody sees, and prices without a name above the first column. */
export const orderFile = (): Uint8Array => excelFile({
  formats: ['dd.mm.yyyy', '00000'],
  sheets: [
    { name: 'Order', rows: [['Order 7'], ['Delivery to', 'Dock 4'], [], ['Part number', 'Pieces', 'Needed by', 'Remark'], [formatted(471, 1), 1200, day(46_477), 'urgent'], [formatted(472, 1), 5, null, null], [formatted(999, 1), 1, day(46_478), null]] },
    { name: 'Internal', state: 'hidden', rows: [['Margin'], [0.4]] },
    { name: 'Prices', rows: [[null, 'Agreed', 'Agreed'], [null, 'Price, net', 'Price, gross'], [formatted(471, 1), 0.05, 0.06], [formatted(472, 1), 12.5, 14.88]] },
  ],
})
