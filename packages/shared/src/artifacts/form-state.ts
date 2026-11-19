/**
 * What the person typed into an html artifact's page survives the agent's update (ART-39, #272).
 *
 * The viewer draws an html artifact in a sandboxed frame (scripts, no same origin) whose document
 * is exactly the stored content: nothing is injected into it (PageFrame's lease contract). The
 * main process reaches the frame instead (`WebFrameMain.executeJavaScript`, the frame found by its
 * `name`) and runs these scripts in it:
 *
 * - `formStateCollectScript()` returns every field the person changed from the page's own value,
 *   keyed by element id (else by `name`, a radio button by name and value), as a `FormState`;
 * - `formStateRestoreScript(state)`, run in the next version's frame once it has loaded, puts each
 *   value back, fires `input` and `change` so the page's own script sees it, and returns a
 *   `FormStateRestored`: the viewer warns about fields the new version no longer has, and about
 *   changed fields with neither id nor name.
 *
 * Passwords and files are never read. Pure and browser-safe.
 */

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
const FORM_STATE_LIB = `function () {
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
    return { restored: restored, missing: missing, unkeyed: state.unkeyed };
  }
  return { collect: collect, restore: restore };
}`

/** JSON safe to put into a script's text. */
function scriptJson(value: unknown): string {
  return JSON.stringify(value).replace(/</g, '\\u003c').replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029')
}

/** An expression whose value is the frame's `FormState`. */
export function formStateCollectScript(): string {
  return `(${FORM_STATE_LIB})().collect()`
}

/** An expression that puts `state` back into the frame; its value is a `FormStateRestored`. */
export function formStateRestoreScript(state: FormState): string {
  return `(${FORM_STATE_LIB})().restore(${scriptJson(state)})`
}

function isFieldValue(value: unknown): value is FormFieldValue {
  return typeof value === 'string' || typeof value === 'boolean' || (Array.isArray(value) && value.every(v => typeof v === 'string'))
}

/** The frame's answer, checked: it comes from a page the agent wrote. */
export function readFormState(value: unknown): FormState | null {
  if (!value || typeof value !== 'object') return null
  const v = value as { fields?: unknown; unkeyed?: unknown }
  if (!v.fields || typeof v.fields !== 'object' || Array.isArray(v.fields)) return null
  const fields: Record<string, FormFieldValue> = {}
  for (const [key, field] of Object.entries(v.fields as Record<string, unknown>)) {
    if (isFieldValue(field)) fields[key] = field
  }
  return { fields, unkeyed: typeof v.unkeyed === 'number' && v.unkeyed >= 0 ? Math.floor(v.unkeyed) : 0 }
}

/** The restore answer, checked. */
export function readFormStateRestored(value: unknown): FormStateRestored | null {
  if (!value || typeof value !== 'object') return null
  const v = value as { restored?: unknown; missing?: unknown; unkeyed?: unknown }
  if (typeof v.restored !== 'number' || !Array.isArray(v.missing)) return null
  return { restored: v.restored, missing: v.missing.filter((k): k is string => typeof k === 'string'), unkeyed: typeof v.unkeyed === 'number' ? v.unkeyed : 0 }
}
