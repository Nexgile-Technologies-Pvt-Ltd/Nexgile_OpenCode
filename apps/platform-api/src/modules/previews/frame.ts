/**
 * A person's own editor (SHW-6, docs/cloud/web-editor.md) stands in a frame of our web app, which is another site for the browser. Apps that somebody
 * shared never do: they are opened in a tab.
 *
 * - The pass of a frame is a cookie of its own (`Partitioned`): it counts in frames of our web app alone, and a tab of the same address does not have it.
 * - Every page says that only our web app shows it in a frame.
 * - What runs in the editor's page is code of its extensions too. So the page reaches nothing but its own address, whatever it says of itself: an extension
 *   gets to the hosts of the workspace's network list, through the workspace, and to no other.
 * - `editor.js`, which the runner puts into the page, tells our web app how far it is. It says it to that one origin, and hears two things from it: light
 *   or dark, because a frame knows the colours of the device and not those of the app around it, and that the panel closes, so that the editor writes what
 *   it keeps for later, as it does before a page goes.
 */
import { type DoorPage } from './pages.ts'
import { renderPage } from './page-html.ts'
import { PREVIEW_PATHS } from './service.ts'

export const FRAME_SCRIPT = `${PREVIEW_PATHS}/editor.js`
/** Files of the workspace in the page of an extension: a name that the editor's own service worker answers. */
const EDITOR_FILES = 'https://*.vscode-resource.vscode-cdn.net'

/** A person opens the address in a frame. */
export const isFramed = ({ method, headers }: Pick<Request, 'method' | 'headers'>): boolean => method === 'GET' && headers.get('sec-fetch-dest') === 'iframe' && headers.get('sec-fetch-mode') === 'navigate'

/**
 * `leave`: Alt+Shift+F6, the way out of the frame with the keyboard, because the editor takes Tab for itself.
 *
 * `away`: its lines to the server are gone, with `unsaved` when somebody typed a moment before that or since: the editor saves a second after the last key.
 * A line that comes back and ends at once, or on which the server says no more than its signature and its no, was refused: it says nothing about what was
 * typed before it, however long a server under load takes for its no.
 *
 * `beforeunload`: which files are open, and where, the editor writes once a minute and before its page goes. But then it ends its line to the server in the
 * same moment, and that last write is lost. It goes on, and writes, when it holds the page back (`window.confirmBeforeClose`: while a key such as Shift is
 * down). So it is told that one is, and the browser does not hear that the page is held back. With something that is not saved the editor decides itself.
 */
const script = (app: string): string => `(()=>{const say=(state,code)=>{if(parent!==self)parent.postMessage({nexgile:'web-editor',state,code},${JSON.stringify(app)})};
const code=document.documentElement.dataset.nexgile;if(code)return say('refused',code);
addEventListener('keydown',(e)=>{if(e.key==='F6'&&e.altKey&&e.shiftKey&&!e.ctrlKey&&!e.metaKey){e.preventDefault();e.stopImmediatePropagation();say('leave')}},true);
const Line=WebSocket;let lines=0,lost=0,typed=0,told;const tell=()=>{if(lines>0||lost===0)return;const code=typed>lost-2e3?'unsaved':'saved';if(code!==told)say('away',told=code)};
self.WebSocket=class extends Line{constructor(...to){super(...to);let from=0,got=0;this.addEventListener('open',()=>{from=Date.now();lines++});this.addEventListener('message',()=>{got++});this.addEventListener('close',()=>{if(!from)return;lines--;if(!/[?&]reconnection=true/.test(to[0])||(got>2&&Date.now()-from>3e3)){lost=Date.now();told=undefined}tell()})}};
const types=(e)=>{if(e.isTrusted&&e.target?.closest?.('.monaco-editor')&&(e.type!=='keydown'||(e.ctrlKey||e.metaKey?/^[vxzy]$/i:/^(.|Enter|Tab|Backspace|Delete|Process)$/u).test(e.key))){typed=Date.now();if(lines===0)tell()}};for(const kind of ['keydown','paste','cut','drop'])addEventListener(kind,types,true);
const real=matchMedia.bind(self),lists=[];let theme=new URLSearchParams(location.search).get('nexgileTheme');
self.matchMedia=(query)=>{const list=real(query),is=/^\\(prefers-color-scheme: (dark|light)\\)$/.exec(query);if(!is)return list;const own=new EventTarget();
Object.defineProperties(own,{media:{value:query},matches:{get:()=>theme?theme===is[1]:list.matches}});own.addListener=(f)=>own.addEventListener('change',f);own.removeListener=(f)=>own.removeEventListener('change',f);
list.addEventListener('change',()=>{if(!theme)own.dispatchEvent(new Event('change'))});lists.push(own);return own};
addEventListener('message',(e)=>{const word=e.data;if(e.source!==parent||e.origin!==${JSON.stringify(app)}||word?.nexgile!=='web-editor')return;
if(word.state==='closes')return void dispatchEvent(new Event('beforeunload',{cancelable:true}));const to=word.theme;if((to!=='light'&&to!=='dark')||to===theme)return;theme=to;for(const own of lists)own.dispatchEvent(new Event('change'))});
addEventListener('beforeunload',(e)=>{if(e.isTrusted&&document.querySelector('.tab.dirty'))return;Object.defineProperties(e,{preventDefault:{value:()=>{}},returnValue:{get:()=>'',set:()=>{}}});
const key=(type,shiftKey)=>dispatchEvent(new KeyboardEvent(type,{key:'Shift',shiftKey}));key('keydown',true);setTimeout(()=>key('keyup',false))});
const isThere=()=>document.querySelector('.monaco-workbench .part.editor')!==null;
if(isThere())return say('open');const watch=new MutationObserver(()=>{if(isThere()){watch.disconnect();say('open')}});watch.observe(document.documentElement,{childList:true,subtree:true})})();
`
export const frameScriptAnswer = (app: string): Response => new Response(script(app), { headers: { 'content-type': 'text/javascript; charset=utf-8', 'cache-control': 'no-cache', 'cross-origin-resource-policy': 'same-origin', 'x-content-type-options': 'nosniff' } })

/** A page of the door in a frame of our web app, which hears its code. */
export function framedPage(page: DoorPage, app: string): Response {
  return new Response(renderPage(page, { code: page.code, script: FRAME_SCRIPT }), {
    status: page.status,
    headers: {
      'cache-control': 'no-store', 'referrer-policy': 'no-referrer', 'x-content-type-options': 'nosniff', 'content-type': 'text/html; charset=utf-8', ...(page.again !== undefined && { refresh: String(page.again), 'retry-after': String(page.again) }),
      'content-security-policy': `default-src 'none'; script-src 'self'; style-src 'unsafe-inline'; form-action 'none'; base-uri 'none'; frame-ancestors ${app}`,
    },
  })
}

/** What an answer of the editor may do in a browser, beside what it says itself: a second policy never allows more than the first. */
export function editorHeaders(headers: Headers, { origin, app }: { origin: string; app: string }): void {
  headers.delete('x-frame-options')
  headers.append('content-security-policy', [
    "default-src 'self'",
    `script-src 'self' 'unsafe-inline' 'unsafe-eval' blob: data: ${EDITOR_FILES}`,
    `style-src 'self' 'unsafe-inline' blob: data: ${EDITOR_FILES}`,
    ...['img-src', 'font-src', 'media-src'].map((kind) => `${kind} 'self' blob: data: ${EDITOR_FILES}`),
    `connect-src 'self' ${origin.replace(/^http/, 'ws')} blob: data: ${EDITOR_FILES}`,
    "worker-src 'self' blob: data:",
    "frame-src 'self' blob: data:",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    `frame-ancestors 'self' ${app}`,
  ].join('; '))
}
