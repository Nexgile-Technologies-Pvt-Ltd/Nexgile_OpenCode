/**
 * The window's styles, in its own shadow root. `--a` and `--o` are the customer's colour and what is written on it. What is
 * `!important` for `:host` wins against the page's own `div { … !important }`.
 */
export const STYLES = `:host{all:initial!important}
dialog{all:initial;display:block;position:fixed;inset:0;width:100vw;height:100vh;height:100dvh;max-width:none;max-height:none;margin:0;padding:0;border:0;background:none;overflow:hidden;color:var(--t);font:400 15px/1.45 system-ui,sans-serif;--s:#fff;--t:#17211f;--m:#566462;--b:#7b8987;--w:#b3261e;--k:#eef3f2;color-scheme:light}
dialog.dark{--s:#1c2221;--t:#eef3f2;--m:#a9b6b3;--b:#74827f;--w:#ffb4ab;--k:#2a3230;color-scheme:dark}
dialog::backdrop{background:none}dialog *{box-sizing:border-box}
.panel{position:absolute;bottom:16px;inset-inline-end:16px;width:min(360px,100vw - 32px);max-height:calc(100% - 32px);overflow:auto;overscroll-behavior:contain;padding:16px;border:1px solid var(--k);border-radius:14px;background:var(--s);box-shadow:0 14px 40px rgba(0,0,0,.3);display:flex;flex-direction:column;gap:12px;overflow-wrap:anywhere}
.panel>*{flex:none}.left .panel{inset-inline-end:auto;left:16px}.right .panel{inset-inline-end:auto;right:16px}
.wide{width:min(720px,100vw - 32px)}.shooting .panel{visibility:hidden}
.row{display:flex;align-items:center;gap:8px}.row>.grow{flex:1;min-width:0}
h2{margin:0;font-size:17px;line-height:1.3;font-weight:650}h2:focus{outline:none}
p{margin:0}.quiet{color:var(--m);font-size:13px}.quiet svg{vertical-align:-2px}.bad{color:var(--w);font-size:14px}p:empty{display:none}
.mail{flex-wrap:wrap;justify-content:flex-end}.mail>.grow{flex:1 1 auto;display:grid}.mail .grow>*{grid-area:1/1}.mail span{height:0;overflow:hidden;white-space:nowrap;padding:0 14px}
textarea,input{width:100%;margin:0;padding:9px 11px;border:1px solid var(--b);border-radius:8px;background:var(--s);color:inherit;font:inherit}
textarea{display:block;min-height:84px;resize:vertical}::placeholder{color:var(--m);opacity:1}
[aria-invalid=true]{border-color:var(--w)}
button,.go{min-height:36px;padding:6px 12px;border:1px solid var(--b);border-radius:8px;background:var(--s);color:inherit;font:inherit;font-weight:550;cursor:pointer;text-decoration:none;display:inline-flex;align-items:center;gap:8px;justify-content:center}
button:hover{background:var(--k)}.send,.send:hover{background:var(--a);border-color:var(--a);color:var(--o)}.send:hover{filter:brightness(1.08)}
.plain{border-color:transparent;padding:6px;min-width:36px}.link{border:0;padding:0;min-height:0;display:inline;font-weight:400;text-decoration:underline}.link,.link:hover{background:none}
[aria-disabled=true]{opacity:.6;cursor:progress}
:focus-visible{outline:2px solid var(--t);outline-offset:2px}.send:focus-visible{outline-offset:3px}
canvas{display:block;max-width:100%;border-radius:7px;border:1px solid var(--b)}.small{width:74px;height:48px;object-fit:cover;object-position:top}
ul{list-style:none;margin:0;padding:0}li{display:flex;gap:8px;align-items:flex-start;padding:8px 0;border-top:1px solid var(--k)}li div{flex:1;min-width:0}li.out div{text-decoration:line-through;color:var(--m)}
pre{margin:0;padding:10px;max-height:220px;overflow:auto;border-radius:8px;background:var(--k);font:12px/1.5 ui-monospace,monospace;white-space:pre-wrap;direction:ltr;text-align:left}
.paper{position:relative;align-self:center;max-width:100%;line-height:0;direction:ltr}.paper canvas{max-height:min(60vh,560px);touch-action:none;cursor:crosshair}
.mark{position:absolute;border:2px dashed #fff;background:rgba(51,64,62,.7);pointer-events:none}.point{position:absolute;width:15px;height:15px;margin:-8px 0 0 -8px;border:2px solid #fff;outline:2px solid #17211f;border-radius:50%;pointer-events:none}
@media(max-width:480px),(pointer:coarse){button:not(.link),.go{min-height:44px}.plain{min-width:44px}textarea,input,.mail span{font-size:16px}textarea,input{min-height:44px}.link{padding:12px 0;margin:-12px 0}}
@media(max-width:480px){dialog::backdrop{background:rgba(0,0,0,.35)}.panel,.left .panel,.right .panel{inset:auto 0 0;width:100%;max-height:calc(100% - 24px);border-radius:16px 16px 0 0;padding-bottom:calc(16px + env(safe-area-inset-bottom,0px))}}
@media(forced-colors:active){.mark{border-color:Highlight}}`
