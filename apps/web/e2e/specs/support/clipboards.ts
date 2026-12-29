/**
 * What other programs put on the clipboard (EDT-5): made-up text in the HTML that each of them writes (Word and Word on the web, Excel, Google
 * Docs and Sheets, Confluence, Slack, Outlook, the chat of an AI), and the plain text of a PDF and of a mail; with what a document holds of it.
 */
export interface Clip {
  data: Record<string, string>
  /** The Markdown of the document. */
  read: string
  /** The program hides some of its text, which stays out and is said. */
  hides?: true
}

const frag = (body: string, head = '') => `<html xmlns:v="urn:schemas-microsoft-com:vml" xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:w="urn:schemas-microsoft-com:office:word" xmlns="http://www.w3.org/TR/REC-html40">\r\n<head>\r\n<meta http-equiv=Content-Type content="text/html; charset=utf-8">\r\n<meta name=ProgId content=Word.Document>\r\n<style>\r\n<!--\r\n p.MsoNormal {margin:0cm;}\r\n @list l0:level1 {mso-level-text:"%1.";}\r\n-->\r\n</style>${head}\r\n</head>\r\n<body lang=EN-US style='tab-interval:36.0pt;word-wrap:break-word'>\r\n<!--StartFragment-->${body}<!--EndFragment-->\r\n</body>\r\n</html>`
const li = (marker: string, level: number, text: string, cls = 'MsoListParagraphCxSpMiddle', list = 'l0') => `\r\n<p class=${cls} style='margin-left:${level * 36}pt;text-indent:-18.0pt;mso-list:${list} level${level} lfo1'><![if !supportLists]><span style='mso-ascii-font-family:Calibri;mso-bidi-font-family:Calibri'><span style='mso-list:Ignore'>${marker}<span style='font:7.0pt "Times New Roman"'>&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp; </span></span></span><![endif]>${text}<o:p></o:p></p>\r\n`
const n = (text: string) => `\r\n<p class=MsoNormal>${text}<o:p></o:p></p>\r\n`
export const CLIPS = {
  'word: text, lists, table': {
    data: {
      'text/plain': 'x',
      'text/html': frag(`<h1><a name="_Toc1"></a>1<span style='mso-tab-count:1'>      </span>Checkout<o:p></o:p></h1>${n("The basket is\r\nkept <b>21 days</b> after the <i>last</i> change, see <a href=\"https://example.com/contract\">the contract</a>.")}${li('1.', 1, 'A customer puts something in the basket.', 'MsoListParagraphCxSpFirst')}${li('a.', 2, 'It is counted.')}${li('b.', 2, 'It is priced.')}${li('2.', 1, 'The customer pays.', 'MsoListParagraphCxSpLast')}
<table class=MsoTableGrid border=1 cellspacing=0 cellpadding=0 style='border-collapse:collapse;border:none;mso-border-alt:solid windowtext .5pt'>
 <tr style='mso-yfti-irow:0;mso-yfti-firstrow:yes'><td width=200 valign=top style='width:150.25pt;border:solid windowtext 1.0pt'><p class=MsoNormal style='margin-bottom:0cm'><b>Field<o:p></o:p></b></p></td><td width=200 colspan=2 valign=top><p class=MsoNormal><b>Rule<o:p></o:p></b></p></td></tr>
 <tr><td rowspan=2><p class=MsoNormal>Amount<o:p></o:p></p></td><td><p class=MsoNormal>at most</p><p class=MsoNormal>5,000 EUR</p></td><td><p class=MsoNormal>a | b<o:p></o:p></p></td></tr>
 <tr><td><p class=MsoNormal>more than 0<o:p></o:p></p></td><td><p class=MsoNormal><o:p>&nbsp;</o:p></p></td></tr></table>${n('<o:p>&nbsp;</o:p>')}${n('After the table.')}`),
    },
    read: ['# 1 Checkout', '', 'The basket is kept **21 days** after the _last_ change, see [the contract](https://example.com/contract).', '', '1. A customer puts something in the basket.', '   1. It is counted.', '   2. It is priced.', '2. The customer pays.', '', '| Field | Rule |  |', '| --- | --- | --- |', '| Amount | at most 5,000 EUR | a \\| b |', '|  | more than 0 |  |', '', 'After the table.'].join('\n'),
  },
  'word: tracked changes, a comment, hidden text, a footnote': {
    data: {
      'text/plain': 'x',
      'text/html': frag(`${n(`A basket is kept <span class=msoDel><del cite="mailto:Olivia%20Owner" datetime="2026-12-20T10:00">14</del></span><span class=msoIns><ins cite="mailto:Olivia%20Owner" datetime="2026-12-20T10:00">21</ins></span> days<a style='mso-footnote-id:ftn1' href="#_ftn1" name="_ftnref1" title=""><span class=MsoFootnoteReference><span style='mso-special-character:footnote'><![if !supportFootnotes]><span class=MsoFootnoteReference><span style='font-size:11.0pt'>[1]</span></span><![endif]></span></span></a>.`)}${n(`<a style='mso-comment-reference:OO_1;mso-comment-date:20261220T1000'>The price is fixed</a><span class=MsoCommentReference><span style='font-size:8.0pt'><![if !supportAnnotations]><a class=msocomanchor id="_anchor_1" onmouseover="msoCommentShow('_anchor_1','_com_1')" onmouseout="msoCommentHide('_com_1')" href="#_msocom_1" language=JavaScript name="_msoanchor_1">[OO1]</a><![endif]><span style='mso-special-character:comment'>&nbsp;</span></span></span> at night.<span style='display:none;mso-hide:all'>Internal: margin is 40 percent.</span>`)}
<div style='mso-element:footnote-list'><![if !supportFootnotes]><br clear=all><hr align=left size=1 width="33%"><![endif]><div style='mso-element:footnote' id=ftn1><p class=MsoFootnoteText><a style='mso-footnote-id:ftn1' href="#_ftnref1" name="_ftn1" title=""><span class=MsoFootnoteReference><span style='mso-special-character:footnote'><![if !supportFootnotes]>[1]<![endif]></span></span></a> As agreed in March.<o:p></o:p></p></div></div>
<div style='mso-element:comment-list'><![if !supportAnnotations]><hr class=msocomoff align=left size=1 width="33%"><![endif]><div style='mso-element:comment'><![if !supportAnnotations]><div id="_com_1" class=msocomtxt language=JavaScript onmouseover="msoCommentShow('_anchor_1','_com_1')"><![endif]><span style='mso-comment-author:"Olivia Owner"'><![if !supportAnnotations]><a name="_msocom_1"></a><![endif]><p class=MsoCommentText><span class=MsoCommentReference><span style='font-size:8.0pt'><span style='mso-special-character:comment'>&nbsp;<![if !supportAnnotations]><a href="#_msoanchor_1" class=msocomoff>[OO1]</a><![endif]></span></span></span>Do not tell the customer.<o:p></o:p></p></span><![if !supportAnnotations]></div><![endif]></div></div>`),
    },
    read: ['A basket is kept 21 days[1].', '', 'The price is fixed at night.', '', '[1] As agreed in March.'].join('\n'),
    hides: true,
  },
  'word: table of contents, a definition with a tab': {
    data: {
      'text/plain': 'x',
      'text/html': frag(`<p class=MsoToc1 style='tab-stops:right dotted 450.8pt'><!--[if supportFields]><span style='mso-element:field-begin'></span><span style='mso-spacerun:yes'> </span>TOC \\o &quot;1-3&quot; \\h \\z \\u <span style='mso-element:field-separator'></span><![endif]--><span class=MsoHyperlink><span style='mso-no-proof:yes'><a href="#_Toc123456">1 Introduction<span style='color:windowtext;display:none;mso-hide:screen;text-decoration:none;text-underline:none'><span style='mso-tab-count:1 dotted'>. </span></span><!--[if supportFields]><span style='color:windowtext;display:none;mso-hide:screen'><span style='mso-element:field-begin'></span></span><span style='color:windowtext;display:none;mso-hide:screen'> PAGEREF _Toc123456 \\h </span><span style='display:none'><span style='mso-element:field-separator'></span></span><![endif]--><span style='color:windowtext;display:none;mso-hide:screen;text-decoration:none'>3</span></a></span></span><o:p></o:p></p>${n("Term<span style='mso-tab-count:2'>            </span>What it means")}${n("2&nbsp;000&nbsp;EUR — <span style='background:yellow;mso-highlight:yellow'>marked</span> <u>underlined</u> <span style='font-family:\"Courier New\"'>code_like</span> <s>struck</s>")}`),
    },
    read: ['1 Introduction', '', 'Term What it means', '', '2 000 EUR — ==marked== underlined code_like ~~struck~~'].join('\n'),
  },
  'word on the web': {
    data: {
      'text/plain': 'x',
      'text/html': `<meta charset='utf-8'><div class="OutlineElement Ltr SCXW1 BCX0" style="direction: ltr;"><p class="Paragraph SCXW1 BCX0" xml:lang="EN-US" lang="EN-US" paraid="1" paraeid="{a}{1}" role="heading" aria-level="2" style="font-weight: normal; font-style: normal;"><span data-contrast="none" xml:lang="EN-US" lang="EN-US" class="TextRun SCXW1 BCX0" style="font-size: 16pt;"><span class="NormalTextRun SCXW1 BCX0">Checkout</span></span><span class="EOP SCXW1 BCX0" data-ccp-props="{}">&nbsp;</span></p></div><div class="OutlineElement Ltr SCXW1 BCX0"><p class="Paragraph SCXW1 BCX0" style="font-weight: normal;"><span class="TextRun SCXW1 BCX0" style="font-size: 11pt; font-weight: normal;"><span class="NormalTextRun SCXW1 BCX0">The basket is kept </span></span><span class="TextRun SCXW1 BCX0" style="font-weight: bold;"><span class="NormalTextRun SCXW1 BCX0">21 days</span></span><span class="TextRun SCXW1 BCX0"><span class="NormalTextRun SCXW1 BCX0">.</span></span><span class="EOP SCXW1 BCX0" data-ccp-props="{}">&nbsp;</span></p></div><div class="ListContainerWrapper SCXW1 BCX0" style="position: relative;"><ol class="NumberListStyle1 SCXW1 BCX0" role="list" start="1"><li data-leveltext="%1." data-font="" data-listid="1" data-list-defn-props="{}" aria-setsize="-1" data-aria-posinset="1" data-aria-level="1" role="listitem" class="OutlineElement Ltr SCXW1 BCX0"><p class="Paragraph SCXW1 BCX0"><span class="TextRun"><span class="NormalTextRun">First</span></span><span class="EOP SCXW1 BCX0">&nbsp;</span></p></li></ol></div><div class="ListContainerWrapper SCXW1 BCX0"><ol class="NumberListStyle2 SCXW1 BCX0" role="list" start="1"><li data-leveltext="%2." data-listid="1" data-aria-posinset="1" data-aria-level="2" role="listitem" class="OutlineElement Ltr SCXW1 BCX0"><p class="Paragraph SCXW1 BCX0"><span class="TextRun"><span class="NormalTextRun">Inside the first</span></span><span class="EOP SCXW1 BCX0">&nbsp;</span></p></li></ol></div><div class="ListContainerWrapper SCXW1 BCX0"><ol class="NumberListStyle1 SCXW1 BCX0" role="list" start="2"><li data-leveltext="%1." data-listid="1" data-aria-posinset="2" data-aria-level="1" role="listitem" class="OutlineElement Ltr SCXW1 BCX0"><p class="Paragraph SCXW1 BCX0"><span class="TextRun"><span class="NormalTextRun">Second</span></span><span class="EOP SCXW1 BCX0">&nbsp;</span></p></li></ol></div><div class="OutlineElement Ltr SCXW1 BCX0"><div class="TableContainer SCXW1 BCX0"><table border="1" class="Table Ltr TableGrid SCXW1 BCX0" data-tablestyle="MsoTableGrid"><tbody><tr class="TableRow" role="row"><td data-celllook="0" class="FirstRow FirstCol SCXW1 BCX0" role="columnheader"><div class="TableCellContent"><div class="OutlineElement"><p class="Paragraph"><span class="TextRun">Field</span><span class="EOP">&nbsp;</span></p></div></div></td><td role="columnheader"><div><p class="Paragraph"><span class="TextRun">Rule</span><span class="EOP">&nbsp;</span></p></div></td></tr><tr><td><p class="Paragraph"><span class="TextRun">Amount</span><span class="EOP">&nbsp;</span></p></td><td><p class="Paragraph"><span class="TextRun">more than 0</span><span class="EOP">&nbsp;</span></p></td></tr></tbody></table></div></div>`,
    },
    read: ['## Checkout', '', 'The basket is kept **21 days**.', '', '1. First', '   1. Inside the first', '2. Second', '', '| Field | Rule |', '| --- | --- |', '| Amount | more than 0 |'].join('\n'),
  },
  'google docs': {
    data: {
      'text/plain': 'x',
      'text/html': `<meta charset='utf-8'><b style="font-weight:normal;" id="docs-internal-guid-1"><h2 dir="ltr" style="line-height:1.38;margin-top:18pt;"><span style="font-size:16pt;font-family:Arial,sans-serif;color:#000000;background-color:transparent;font-weight:400;font-style:normal;text-decoration:none;vertical-align:baseline;white-space:pre;white-space:pre-wrap;">Checkout</span></h2><p dir="ltr"><span style="font-weight:400;font-style:normal;text-decoration:none;white-space:pre-wrap;">The basket is kept </span><span style="font-weight:700;font-style:normal;text-decoration:none;white-space:pre-wrap;">21 days</span><span style="font-weight:400;font-style:italic;white-space:pre-wrap;"> after</span><span style="font-weight:400;text-decoration:line-through;white-space:pre-wrap;"> gone</span><span style="font-family:'Courier New',monospace;font-weight:400;"> code_like</span><span style="background-color:#ffff00;font-weight:400;"> marked</span>, see <a href="https://example.com/contract" style="text-decoration:none;"><span style="color:#1155cc;font-weight:400;text-decoration:underline;">the contract</span></a></p><br /><ol style="margin-top:0;margin-bottom:0;padding-inline-start:48px;"><li dir="ltr" style="list-style-type:decimal;" aria-level="1"><p dir="ltr" role="presentation"><span style="font-weight:400;">First</span></p></li><ol style="margin-top:0;"><li dir="ltr" style="list-style-type:lower-alpha;" aria-level="2"><p dir="ltr" role="presentation"><span>Inside the first</span></p></li></ol><li dir="ltr" aria-level="1"><p dir="ltr" role="presentation"><span>Second</span></p></li></ol><br /><div dir="ltr" style="margin-left:0pt;" align="left"><table style="border:none;border-collapse:collapse;"><colgroup><col width="301" /><col width="301" /></colgroup><tbody><tr style="height:0pt"><td style="vertical-align:top"><p dir="ltr"><span style="font-weight:700;">Field</span></p></td><td><p dir="ltr"><span>Rule</span></p></td></tr><tr><td><p dir="ltr"><span>Amount</span></p></td><td><p dir="ltr"><span>more than 0</span></p></td></tr></tbody></table></div></b><br class="Apple-interchange-newline">`,
    },
    read: ['## Checkout', '', 'The basket is kept **21 days** _after_ ~~gone~~ code\\_like ==marked==, see [the contract](https://example.com/contract)', '', '1. First', '   1. Inside the first', '2. Second', '', '| Field | Rule |', '| --- | --- |', '| Amount | more than 0 |'].join('\n'),
  },
  'excel: hidden column and row, two lines in a cell, joined cells': {
    data: {
      'text/plain': 'Field\tRule\r\nAmount\tmore than 0\r\n',
      'text/html': `<html xmlns:v="urn:schemas-microsoft-com:vml" xmlns:x="urn:schemas-microsoft-com:office:excel" xmlns="http://www.w3.org/TR/REC-html40"><head><meta name=ProgId content=Excel.Sheet><style><!--table {mso-displayed-decimal-separator:"\\.";} .xl65 {font-weight:700;}--></style></head><body link="#0563C1" vlink="#954F72"><table border=0 cellpadding=0 cellspacing=0 width=256 style='border-collapse:collapse;width:192pt'><!--StartFragment--> <col width=64 style='width:48pt'><col width=0 style='display:none;mso-width-source:userset;mso-width-alt:0'><col width=64 style='width:48pt'> <tr height=20 style='height:15.0pt'>  <td height=20 class=xl65 width=64 style='height:15.0pt;width:48pt'>Field</td>  <td class=xl65 width=0 style='display:none'>Salary</td>  <td class=xl65 width=64>Rule</td> </tr> <tr height=20>  <td height=20>Amount</td>  <td style='display:none'>90000</td>  <td>more than 0,<br>    at most 5,000</td> </tr> <tr height=0 style='display:none'> <td>Hidden</td><td style='display:none'>1</td><td>row</td></tr> <tr height=20><td colspan=3 height=20>Total for both</td></tr><!--EndFragment--></table></body></html>`,
    },
    read: ['| Field | Rule |', '| --- | --- |', '| Amount | more than 0, at most 5,000 |', '| Total for both |  |'].join('\n'),
    hides: true,
  },
  'google sheets: one cell': {
    data: {
      'text/plain': 'more than 0', 'text/html': `<meta charset='utf-8'><google-sheets-html-origin><style type="text/css"><!--td {border: 1px solid #cccccc;}br {mso-data-placement:same-cell;}--></style><span style="font-size:10pt;font-family:Arial;font-style:normal;" data-sheets-root="1">more than 0</span>`
    },
    read: ['more than 0'].join('\n'),
  },
  'excel: one cell': {
    data: {
      'text/plain': 'more than 0\r\n', 'text/html': `<html xmlns:x="urn:schemas-microsoft-com:office:excel"><head></head><body><table border=0 cellpadding=0 cellspacing=0 width=64><!--StartFragment--><col width=64><tr height=20><td height=20 width=64>more than 0</td></tr><!--EndFragment--></table></body></html>`
    },
    read: ['more than 0'].join('\n'),
  },
  'excel: one column': {
    data: {
      'text/plain': 'WHEN a order is paid THE SYSTEM SHALL send it.\r\nWHEN it is late THE SYSTEM SHALL say so.\r\n', 'text/html': `<html xmlns:x="urn:schemas-microsoft-com:office:excel"><head></head><body><table border=0 cellpadding=0 cellspacing=0 width=64><!--StartFragment--><col width=64><tr height=20><td height=20 width=64>WHEN an order is paid THE SYSTEM SHALL send it.</td></tr><tr><td>WHEN it is late THE SYSTEM SHALL say so.</td></tr><!--EndFragment--></table></body></html>`
    },
    read: ['WHEN an order is paid THE SYSTEM SHALL send it.', '', 'WHEN it is late THE SYSTEM SHALL say so.'].join('\n'),
  },
  'confluence cloud': {
    data: {
      'text/plain': 'x',
      'text/html': `<meta charset='utf-8'><h2 data-local-id="1" data-pm-slice="1 1 []">Checkout</h2><div data-panel-type="info" class="ak-editor-panel"><div class="ak-editor-panel__icon"></div><div class="ak-editor-panel__content"><p>Ask finance first.</p></div></div><p>State <span data-node-type="status" data-color="green" data-local-id="s" data-style="" contenteditable="false">DONE</span>, asks <span data-mention-id="712020:1" data-local-id="m" contenteditable="false">@Olivia Owner</span> on <span timestamp="1766188800000" data-node-type="date">1766188800000</span>, see <a data-inline-card="" href="https://acme.example/browse/SHOP-12" data-card-data="">https://acme.example/browse/SHOP-12</a></p><div data-node-type="actionList" data-task-list-local-id="t" style="list-style: none; padding-left: 0"><div data-task-local-id="a" data-task-state="DONE">Ask the bank</div><div data-task-local-id="b" data-task-state="TODO">Write the text</div></div><ol data-node-type="decisionList" data-decision-list-local-id="d" style="list-style: none"><li data-decision-local-id="e" data-decision-state="DECIDED">We keep 21 days</li></ol><table data-number-column="false" data-table-width="760"><tbody><tr><th class="ak-renderer-tableHeader-sortable-column__wrapper"><p><strong>Field</strong></p></th><th><p><strong>Rule</strong></p></th></tr><tr><td><p>Amount</p></td><td><ul><li><p>more than 0</p></li><li><p>at most 5,000</p></li></ul></td></tr></tbody></table>`,
    },
    read: ['## Checkout', '', 'Ask finance first.', '', 'State DONE, asks @Olivia Owner on 2025-12-20, see [https://acme.example/browse/SHOP-12](https://acme.example/browse/SHOP-12)', '', '- [x] Ask the bank', '- [ ] Write the text', '', '- We keep 21 days', '', '| **Field** | **Rule** |', '| --- | --- |', '| Amount | • more than 0 • at most 5,000 |'].join('\n'),
  },
  slack: {
    data: {
      'text/plain': 'x',
      'text/html': `<meta charset='utf-8'><span>Two things </span><b data-stringify-type="bold">today</b><span> </span><img data-stringify-type="emoji" data-stringify-emoji=":tada:" src="https://a.slack-edge.com/production-standard-emoji-assets/14.0/google-medium/1f389.png" alt=":tada:"><ul data-stringify-type="unordered-list" class="p-rich_text_list p-rich_text_list__bullet" data-indent="0" data-border="0"><li data-stringify-indent="0" data-stringify-border="0">First</li></ul><ul data-stringify-type="unordered-list" data-indent="1"><li data-stringify-indent="1">Inside the first</li></ul><ul data-stringify-type="unordered-list" data-indent="0"><li data-stringify-indent="0">Second, see <a target="_blank" class="c-link" data-stringify-link="https://example.com/contract" href="https://example.com/contract">the contract</a></li></ul><pre class="c-mrkdwn__pre" data-stringify-type="pre">let a = 1\nlet b = 2</pre>`,
    },
    read: ['Two things **today** 🎉', '', '- First', '  - Inside the first', '- Second, see [the contract](https://example.com/contract)', '', '```', 'let a = 1', 'let b = 2', '```'].join('\n'),
  },
  'outlook mail': {
    data: {
      'text/plain': 'x',
      'text/html': frag(`${n('Dear all,')}${n('<o:p>&nbsp;</o:p>')}${n(`the new terms are <a href="https://eur01.safelinks.protection.outlook.com/?url=https%3A%2F%2Fexample.com%2Fterms%3Fv%3D2&amp;data=05%7C02%7Colivia.owner%40acme.test%7Cabc%7Cdef%7C0%7C0%7C638&amp;sdata=x%3D&amp;reserved=0" originalsrc="https://example.com/terms?v=2" shash="x">here</a> and <a href="https://www.google.com/url?q=https%3A%2F%2Fexample.com%2Fshop&amp;sa=D&amp;source=docs&amp;ust=1&amp;usg=AOv">there</a>, write to <a href="mailto:help@acme.test">help@acme.test</a>.`)}`),
    },
    read: ['Dear all,', '', 'the new terms are [here](https://example.com/terms?v=2) and [there](https://example.com/shop), write to [help@acme.test](mailto:help@acme.test).'].join('\n'),
  },
  'web page: nav text hidden, definition list, details, caption': {
    data: {
      'text/plain': 'x',
      'text/html': `<meta charset='utf-8'><!--StartFragment--><p style="color:rgb(0,0,0);font-family:Times;white-space:normal">Rules of <abbr title="x">VAT</abbr>&nbsp;for&nbsp;shops</p><dl><dt>Basket</dt><dd>What a customer wants to buy.</dd><dt>Order</dt><dd>What a customer has bought.</dd></dl><blockquote><p>Kept 21 days</p></blockquote><hr><table><caption>Limits</caption><thead><tr><th>Field</th><th>Rule</th></tr></thead><tbody><tr><td>Amount</td><td>more than 0</td></tr></tbody></table><p>Line one<br>Line two</p><p><kbd>Ctrl</kbd>+<kbd>C</kbd> <q>quoted</q> <mark>marked</mark></p><!--EndFragment-->`,
    },
    read: ['Rules of VAT for shops', '', '**Basket**', '', 'What a customer wants to buy.', '', '**Order**', '', 'What a customer has bought.', '', '> Kept 21 days', '', '---', '', 'Limits', '', '| Field | Rule |', '| --- | --- |', '| Amount | more than 0 |', '', 'Line one\\', 'Line two', '', 'Ctrl+C “quoted” ==marked=='].join('\n'),
  },
  'chat of an AI': {
    data: {
      'text/plain': 'x',
      'text/html': `<meta charset='utf-8'><h3 data-start="0" data-end="10">Checkout</h3><p data-start="11">Price: <span class="katex"><span class="katex-mathml"><math xmlns="http://www.w3.org/1998/Math/MathML"><semantics><mrow><msup><mi>x</mi><mn>2</mn></msup></mrow><annotation encoding="application/x-tex">x^2</annotation></semantics></math></span><span class="katex-html" aria-hidden="true"><span class="base"><span class="mord mathnormal">x</span><span class="vlist"><span class="mord mtight">2</span></span></span></span></span></p><ul><li><p>First</p><ul><li><p>Inside the first</p></li></ul></li></ul><pre class="overflow-visible!" data-start="1"><div class="contain-inline-size"><div class="flex">sql</div><div class="sticky"><button>Copy code</button></div><div class="overflow-y-auto p-4"><code class="whitespace-pre! language-sql"><span>select 1;\nselect 2;\n</span></code></div></div></pre><p>End.</p>`,
    },
    read: ['### Checkout', '', 'Price: x^2', '', '- First', '  - Inside the first', '', '```sql', 'select 1;', 'select 2;', '```', '', 'End.'].join('\n'),
  },
  'confluence date without text, expand': {
    data: {
      'text/plain': 'x', 'text/html': `<meta charset='utf-8'><p data-pm-slice="1 1 []">Until <span data-node-type="date" data-timestamp="1766188800000"></span> we wait <span data-emoji-short-name=":smile:" data-emoji-id="1f604" data-emoji-text="😄" contenteditable="false">😄</span></p><div data-node-type="expand" data-title="Who asked" data-expanded="true"><p>Finance.</p></div>`
    },
    read: ['Until 2025-12-20 we wait 😄', '', '**Who asked**', '', 'Finance.'].join('\n'),
  },
  'mail: plain text': {
    data: {
      'text/plain': 'Dear all,\r\n\r\nthe terms are at https://eur01.safelinks.protection.outlook.com/?url=https%3A%2F%2Fexample.com%2Fterms&data=05%7C02%7Colivia.owner%40acme.test%7C0 and hold\r\nfrom March on.\r\n\r\n•\tFirst\r\no\tInside the first\r\n•\tSecond\r\n\r\nOlivia Owner\r\nAcme\r\nMain Street 5\r\n'
    },
    read: ['Dear all,', '', 'the terms are at https://example.com/terms and hold from March on.', '', '- First', '  - Inside the first', '- Second', '', 'Olivia Owner', 'Acme', 'Main Street 5'].join('\n'),
  },
  'pdf: a paragraph of a page': {
    data: {
      'text/plain': 'The customer may give the goods back within twenty-one\nDays of the delivery, when they are unused, in the box\nthat they came in, and with the bill that was in it.\nThe shop pays the postage.'
    },
    read: ['The customer may give the goods back within twenty-one Days of the delivery, when they are unused, in the box that they came in, and with the bill that was in it. The shop pays the postage.'].join('\n'),
  },
  'pdf: hard line ends': {
    data: {
      'text/plain': 'The basket is kept for twenty-one days after\r\nthe last change. After that it is emptied and the\r\ncustomer gets a mail.\r\n\r\n1. A customer puts something in the basket and\r\ncomes back later.\r\n2. The customer pays.\r\n'
    },
    read: ['The basket is kept for twenty-one days after the last change. After that it is emptied and the customer gets a mail.', '', '1. A customer puts something in the basket and comes back later.', '2. The customer pays.'].join('\n'),
  },
} satisfies Record<string, Clip>
