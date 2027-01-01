import { wordsIn } from '../../languages/texts.ts'
import type { DoorPage } from './pages.ts'

const STYLE = ':root{color-scheme:light dark}body{margin:0;min-height:100vh;display:grid;place-items:center;font:16px/1.5 system-ui,sans-serif;background:Canvas;color:CanvasText}main{max-width:34rem;padding:2rem}h1{font-size:1.375rem;line-height:1.3;margin:0 0 .5rem}p{margin:0 0 1rem}pre{margin:0 0 1rem;padding:.75rem 1rem;border:1px solid color-mix(in srgb,CanvasText 25%,transparent);border-radius:.5rem;font:14px/1.5 ui-monospace,monospace;white-space:pre-wrap;overflow-wrap:anywhere}pre.output{max-height:16rem;overflow:auto}ol{list-style:none;margin:0 0 1rem;padding:0}li{padding:.125rem 0 .125rem 1.75rem;position:relative}li::before{position:absolute;left:0;content:"\\25CB"}li.done::before{content:"\\2713"}li.now{font-weight:600}li.now::before{content:"\\25CF"}button{font:inherit;min-height:2.75rem;padding:.5rem 1rem;border:1px solid ButtonBorder;border-radius:.5rem;background:ButtonFace;color:ButtonText;cursor:pointer}'

export const escapeHtml = (text: string): string => text.replace(/[&<>"']/g, (char) => `&#${char.charCodeAt(0)};`)

/** What a screen reader says before each step. */
const SAID = { done: 'web.preview.door.step.done', now: 'web.preview.door.step.now', next: 'web.preview.door.step.next' } as const
const HIDDEN = 'position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%)'

/** `frame`: for a page in a frame of our web app (`frame.ts`). */
export function renderPage({ language, title, text, command, link, output, steps, startAgain }: Omit<DoorPage, 'status' | 'code'>, frame?: { code: string; script: string }): string {
  const t = wordsIn(language)
  return `<!doctype html>
<html lang="${language}"${frame ? ` data-nexgile="${escapeHtml(frame.code)}"` : ''}>
<head>${frame ? `<script src="${frame.script}" async></script>` : ''}<meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex"><title>${escapeHtml(title)} · Nexgile</title><style>${STYLE}</style></head>
<body><main><h1>${escapeHtml(title)}</h1><p role="status">${escapeHtml(text)}</p>${steps ? `<ol>${steps.map((step) => `<li class="${step.state}"><span style="${HIDDEN}">${escapeHtml(t(SAID[step.state]))} </span>${escapeHtml(step.text)}</li>`).join('')}</ol>` : ''}${command ? `<pre><code>${escapeHtml(command)}</code></pre>` : ''}${output ? `<pre class="output" tabindex="0" role="region" aria-label="${escapeHtml(t('web.preview.door.wrote'))}">${escapeHtml(output)}</pre>` : ''}${startAgain ? `<form method="post" action="/.nexgile/again?${escapeHtml(String(new URLSearchParams(startAgain)))}"><p><button>${escapeHtml(t('web.preview.door.startAgain'))}</button></p></form>` : ''}${link ? `<p><a href="${escapeHtml(link.href)}">${escapeHtml(link.text)}</a></p>` : ''}</main></body>
</html>
`
}
