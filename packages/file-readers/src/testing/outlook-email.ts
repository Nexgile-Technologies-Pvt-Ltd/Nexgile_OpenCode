/** An email as Outlook saves it after somebody has written it as rich text, with a table, a link, a screenshot, a sheet of Excel and a file between its lines. */
import { bitmap, shownAs } from './clipboard-picture.ts'
import { excelFile } from './excel-file.ts'
import type { MadeMessage } from './message-file.ts'
import { packedRich, richText } from './rich-text.ts'

const TABLE = "\\trowd\\cellx2000\\cellx4000\\pard\\intbl Part\\cell Price\\cell\\row Kestrel lamp\\cell {\\strike 1.200} 980 \\'80\\cell\\row\\pard "
const PAGE = `The prices of March:\\par ${TABLE}The sum is in \\objattph\\'20 and the rules in \\objattph\\'20 .\\par This comes up: \\objattph\\'20 \\par {\\field{\\*\\fldinst HYPERLINK "https://acme.test/order"}{\\fldrslt Order here}}\\par`

export const pricesFromOutlook = (): MadeMessage => ({
  subject: 'Prices',
  from: ['Ada Example', 'ada.example@acme.test'],
  rich: packedRich(richText(PAGE)),
  // what Outlook writes beside it knows no table and no file
  text: 'The prices of March: Kestrel lamp 1.200 980 € The sum is in and the rules in . This comes up: Order here',
  attachments: [
    // not in the order of the text
    { name: 'Picture (Device Independent Bitmap)', bytes: '', place: 300, object: { CONTENTS: bitmap(900, 420), '\u0003MailStream': shownAs(900, 420) } },
    { name: 'rules.txt', bytes: 'The ochre rules.', place: 200 },
    { name: 'Worksheet', bytes: '', place: 100, object: { Package: excelFile({ sheets: [{ name: 'Sum', rows: [['Falcon sum', 980]] }] }) } },
  ],
})
