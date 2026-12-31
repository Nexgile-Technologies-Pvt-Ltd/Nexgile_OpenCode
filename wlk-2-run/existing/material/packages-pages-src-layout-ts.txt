import { html, type Html } from './html.ts'

export interface Shell {
  title: string
  /** Links at the top: the words and where they lead. */
  menu: ReadonlyArray<readonly [string, string]>
  message?: string | null
  body: Html
}

const STYLE = `
  body { font: 16px/1.5 system-ui, sans-serif; color: #20302a; background: #fbfbf7; margin: 0 }
  header, main { max-width: 960px; margin: 0 auto; padding: 16px }
  header { display: flex; gap: 20px; align-items: baseline; flex-wrap: wrap }
  header strong { font-size: 22px }
  a { color: #1f6b46 }
  .message { background: #fff3d1; border: 1px solid #dcb94b; border-radius: 6px; padding: 10px 14px }
  .cards { display: grid; grid-template-columns: repeat(auto-fill, minmax(210px, 1fr)); gap: 14px; padding: 0; list-style: none }
  .cards li { background: #fff; border: 1px solid #dde3dc; border-radius: 8px; padding: 14px }
  table { border-collapse: collapse; width: 100% }
  th, td { text-align: left; padding: 8px; border-bottom: 1px solid #dde3dc }
  label { display: block; margin: 10px 0 }
  input, select { font: inherit; padding: 6px 8px; max-width: 100%; box-sizing: border-box }
  button { font: inherit; padding: 8px 16px; border: 0; border-radius: 6px; background: #1f6b46; color: #fff }
  button.quiet { background: #e5ebe4; color: #20302a }
`

export const page = ({ title, menu, message, body }: Shell, status = 200): Response => new Response(html`<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>${title} · Quillfern</title><style>${STYLE}</style></head>
<body>
<header><strong>Quillfern</strong>${menu.map(([words, to]) => html`<a href="${to}">${words}</a>`)}</header>
<main><h1>${title}</h1>${message ? html`<p class="message" role="status">${message}</p>` : null}${body}</main>
</body>
</html>`.text, { status, headers: { 'content-type': 'text/html; charset=utf-8' } })
