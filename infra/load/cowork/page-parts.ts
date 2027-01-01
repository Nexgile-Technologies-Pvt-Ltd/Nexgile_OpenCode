/** The parts that the pages of more than one walk are built from. Without an import: a browser test reads them too, and the type check of the web app
 *  would read the platform and the Runtime with them. */

export const safe = (text: string): string => text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;')
export const table = (head: readonly string[], rows: ReadonlyArray<readonly string[]>): string =>
  `<div class="scroll"><table><thead><tr>${head.map(one => `<th scope="col">${safe(one)}</th>`).join('')}</tr></thead><tbody>${rows.map(row => `<tr>${row.map(cell => `<td>${safe(cell)}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`
export const part = (title: string, body: string): string => `<section><h2>${safe(title)}</h2>${body}</section>`
export const wide = (title: string, body: string): string => part(title, body).replace('<section>', '<section class="wide">')

export const STYLE = `
:root{color-scheme:light dark;--page:light-dark(#eef2f3,#101415);--card:light-dark(#fff,#181d1f);--line:light-dark(#dfe5e7,#2b3336);--text:light-dark(#14191b,#e9eef0);--quiet:light-dark(#566165,#a3afb3);
--good:light-dark(#0b6b4a,#7fd6b1);--good-back:light-dark(#e3f5ec,#143528);--bad:light-dark(#9a4a00,#ffc48a);--bad-back:light-dark(#fdeedd,#3b2512)}
*{box-sizing:border-box}body{margin:0;padding:28px;background:var(--page);color:var(--text);font:15px/1.5 system-ui,sans-serif}header{display:flex;flex-wrap:wrap;gap:4px 24px;align-items:baseline;justify-content:space-between;margin:0 0 16px}
h1{font-size:26px;margin:0}header p{margin:0;color:var(--quiet)}main{display:grid;gap:18px;grid-template-columns:repeat(auto-fit,minmax(min(100%,440px),1fr));align-items:start}
section{background:var(--card);border:1px solid var(--line);border-radius:14px;padding:16px 18px;min-width:0}h2{font-size:18px;margin:0 0 8px}.wide{grid-column:1/-1}
.scroll{overflow-x:auto}table{border-collapse:collapse;width:100%}th{text-align:left;font-weight:500;color:var(--quiet);font-size:13px}th,td{padding:9px 10px 9px 0;border-bottom:1px solid var(--line);vertical-align:top}tr:last-child td{border-bottom:0}
.number{white-space:nowrap;font-variant-numeric:tabular-nums}.mark{display:inline-block;padding:1px 11px;border-radius:99px;font-size:13px;font-weight:600;background:var(--good-back);color:var(--good)}.mark.bad{background:var(--bad-back);color:var(--bad)}p{margin:6px 0;color:var(--quiet)}`

/** One page of the long walks: its parts below the name and the time of the run. */
export const pageWith = (title: string, at: Date, parts: readonly string[]): string =>
  `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>The long walks: ${safe(title)}</title><style>${STYLE}</style></head><body>
<header><h1>The long walks</h1><p>page that the test program writes, run of ${safe(at.toISOString().slice(0, 16).replace('T', ', '))} UTC</p></header><main>${parts.join('\n')}</main></body></html>\n`
