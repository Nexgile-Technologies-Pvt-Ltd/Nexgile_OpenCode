/**
 * What the person typed into an html artifact's page survives the agent's update (ART-39, #272).
 *
 * The viewer draws an html artifact in a sandboxed frame it cannot reach into (scripts, no same
 * origin), so the page carries a small script (`withFormStateScript`) that talks to the viewer
 * by `postMessage`:
 *
 * - asked `{ type: FORM_STATE_GET, nonce }`, it answers `{ type: FORM_STATE_REPLY, nonce, state }`
 *   with every field the person changed from the page's own value, keyed by element id (else by
 *   `name`, a radio button by name and value);
 * - drawn with a state (`withFormStateScript(html, state)`), it puts each value back once the page
 *   has loaded, fires `input` and `change` so the page's own script sees it, and posts
 *   `{ type: FORM_STATE_RESTORED, restored, missing, unkeyed }`: the viewer warns about fields
 *   the new version no longer has, and about changed fields with neither id nor name.
 *
 * Passwords and files are never read. Pure and browser-safe.
 */

export const FORM_STATE_GET = 'nexgile:form-state:get'
export const FORM_STATE_REPLY = 'nexgile:form-state'
export const FORM_STATE_RESTORED = 'nexgile:form-state:restored'

export type FormFieldValue = string | boolean | string[]

export interface FormState {
  /** Changed fields by key (`#id`, `name:<name>`, `name:<name>:<value>` for a radio) */
  fields: Record<string, FormFieldValue>
  /** Changed fields that have neither id nor name, which cannot be put back */
  unkeyed: number
}

export interface FormStateRestored {
  restored: number
  /** Keys the new version has no field for */
  missing: string[]
  unkeyed: number
}

export function isEmptyFormState(state: FormState | null | undefined): boolean {
  return !state || (Object.keys(state.fields).length === 0 && state.unkeyed === 0)
}

/*
 * The page side, plain ES5 in a string: a bundler never rewrites it (a function's own text would
 * carry whatever helpers the build adds, which the page does not have).
 */
const PAGE_SCRIPT = `function (GET, REPLY, RESTORED, initial) {
  function fields() { return Array.prototype.slice.call(document.querySelectorAll('input, textarea, select')); }
  function skipped(el) { return el.tagName === 'INPUT' && /^(password|file|hidden|submit|button|reset|image)$/i.test(el.type); }
  function isCheck(el) { return el.tagName === 'INPUT' && /^(checkbox|radio)$/i.test(el.type); }
  function options(el) { return Array.prototype.slice.call(el.options); }
  function keyOf(el) {
    if (el.id) return '#' + el.id;
    var name = el.getAttribute('name');
    if (!name) return null;
    return el.tagName === 'INPUT' && el.type === 'radio' ? 'name:' + name + ':' + el.value : 'name:' + name;
  }
  function changed(el) {
    if (isCheck(el)) return el.checked !== el.defaultChecked;
    if (el.tagName === 'SELECT') return options(el).some(function (o) { return o.selected !== o.defaultSelected; });
    return el.value !== el.defaultValue;
  }
  function valueOf(el) {
    if (isCheck(el)) return el.checked;
    if (el.tagName === 'SELECT' && el.multiple) return options(el).filter(function (o) { return o.selected; }).map(function (o) { return o.value; });
    return el.value;
  }
  function collect() {
    var state = { fields: {}, unkeyed: 0 };
    fields().forEach(function (el) {
      if (skipped(el) || !changed(el)) return;
      var key = keyOf(el);
      if (key === null) state.unkeyed += 1; else state.fields[key] = valueOf(el);
    });
    return state;
  }
  function restore(state) {
    var byKey = {};
    fields().forEach(function (el) {
      var key = keyOf(el);
      if (key !== null && !skipped(el) && !(key in byKey)) byKey[key] = el;
    });
    var missing = [], restored = 0;
    Object.keys(state.fields).forEach(function (key) {
      var el = byKey[key], value = state.fields[key];
      if (!el) { missing.push(key); return; }
      if (isCheck(el)) el.checked = value === true;
      else if (el.tagName === 'SELECT' && el.multiple && Array.isArray(value)) options(el).forEach(function (o) { o.selected = value.indexOf(o.value) >= 0; });
      else el.value = String(value);
      el.dispatchEvent(new Event('input', { bubbles: true }));
      el.dispatchEvent(new Event('change', { bubbles: true }));
      restored += 1;
    });
    parent.postMessage({ type: RESTORED, restored: restored, missing: missing, unkeyed: state.unkeyed }, '*');
  }
  window.addEventListener('message', function (event) {
    var data = event.data;
    if (event.source !== parent || !data || data.type !== GET) return;
    parent.postMessage({ type: REPLY, nonce: data.nonce, state: collect() }, '*');
  });
  if (initial) {
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', function () { restore(initial); });
    else restore(initial);
  }
}`

/** JSON safe inside a `<script>` element. */
function scriptJson(value: unknown): string {
  return JSON.stringify(value).replace(/</g, '\\u003c').replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029')
}

/** The script element the page carries; `state` is put back once it has loaded. */
export function formStateScriptTag(state: FormState | null = null): string {
  const args = [FORM_STATE_GET, FORM_STATE_REPLY, FORM_STATE_RESTORED].map((v) => JSON.stringify(v)).join(', ')
  return `<script data-nexgile-form-state>(${PAGE_SCRIPT})(${args}, ${scriptJson(isEmptyFormState(state) ? null : state)});</script>`
}

/**
 * The page with the form-state script: at the end of `<body>` when it has one (so the fields
 * exist when it runs), else at the end.
 */
export function withFormStateScript(html: string, state: FormState | null = null): string {
  const tag = formStateScriptTag(state)
  const close = html.search(/<\/body\s*>(?![\s\S]*<\/body\s*>)/i)
  return close >= 0 ? `${html.slice(0, close)}${tag}${html.slice(close)}` : `${html}${tag}`
}
