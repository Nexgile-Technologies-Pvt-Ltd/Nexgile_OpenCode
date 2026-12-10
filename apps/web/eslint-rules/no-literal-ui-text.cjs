/**
 * No literal UI text in the web app (WEB-12 step 9): every word a person reads comes from the locale file, so the
 * shell can be translated and FND-08's lints see every string.
 *
 * Flags:
 * - JSX text that contains a letter (`<p>Save</p>`), and a string written as a JSX child (`<p>{'Save'}</p>`);
 * - a string with a letter in a prop a person reads or hears: `aria-label`, `title`, `placeholder`, `alt`, `label`
 *   (`<button aria-label="Close">`, `title={'Close'}`, `` label={`Close`} ``).
 *
 * Allowed: `t(...)` calls and any other expression (the product name is `t('web.shell.productName')`), text without a
 * letter (`·`, `—`, `/`, `2`), and the texts of `ALLOWED`, each with its reason. A file can pass more with the
 * option `{ allow: [...] }`.
 */
'use strict'

/** Texts that are not words of the interface, each with why. */
const ALLOWED = new Map([
  // Keyboard keys are shown as the key caps read, in every language
  ['⌘', 'a key cap'],
  ['Ctrl', 'a key cap'],
  ['Alt', 'a key cap'],
  ['Shift', 'a key cap'],
  ['Esc', 'a key cap'],
  ['Enter', 'a key cap'],
  ['Tab', 'a key cap'],
  // Names that are the same in every language
  ['SPEC104', 'the code of a spec check, as the checks name it'],
  ['THIRD_PARTY_LICENSES.txt', 'the name of the file the notice links to'],
  ['gpt-4.1-mini', 'an example model id, as the provider names it'],
  ['https://github.com/owner/repo/pull/1', 'an example address, the same in every language'],
])

/** Props whose text a person reads or hears. */
const READ_PROPS = new Set(['aria-label', 'title', 'placeholder', 'alt', 'label'])

const LETTER = /\p{L}/u

const MESSAGE_TEXT = 'Literal UI text "{{text}}": put it in the locale file and show it with t() (WEB-12, apps/web/eslint-rules/no-literal-ui-text.cjs).'
const MESSAGE_PROP = 'Literal text "{{text}}" in {{prop}}: put it in the locale file and pass t() (WEB-12, apps/web/eslint-rules/no-literal-ui-text.cjs).'

/** The text of a string literal or a template literal without expressions, else null. */
function staticText(node) {
  if (!node) return null
  if (node.type === 'Literal' && typeof node.value === 'string') return node.value
  if (node.type === 'TemplateLiteral' && node.expressions.length === 0) return node.quasis.map(q => q.value.cooked ?? q.value.raw).join('')
  return null
}

function propName(attribute) {
  const name = attribute.name
  if (!name) return null
  if (name.type === 'JSXIdentifier') return name.name
  if (name.type === 'JSXNamespacedName') return `${name.namespace.name}:${name.name.name}`
  return null
}

/** @type {import('eslint').Rule.RuleModule} */
module.exports = {
  meta: {
    type: 'problem',
    docs: { description: 'Disallow literal UI text in JSX: show words from the locale file with t()' },
    schema: [
      {
        type: 'object',
        properties: { allow: { type: 'array', items: { type: 'string' } } },
        additionalProperties: false,
      },
    ],
    messages: { text: MESSAGE_TEXT, prop: MESSAGE_PROP },
  },
  ALLOWED,
  create(context) {
    const extra = new Set((context.options[0] && context.options[0].allow) || [])
    const allowed = text => ALLOWED.has(text) || extra.has(text)
    const flags = text => {
      const trimmed = text.trim()
      return trimmed !== '' && LETTER.test(trimmed) && !allowed(trimmed)
    }
    const shown = text => (text.trim().length > 40 ? `${text.trim().slice(0, 40)}…` : text.trim())

    return {
      JSXText(node) {
        if (flags(node.value)) context.report({ node, messageId: 'text', data: { text: shown(node.value) } })
      },
      JSXExpressionContainer(node) {
        const parent = node.parent
        if (!parent || (parent.type !== 'JSXElement' && parent.type !== 'JSXFragment')) return
        const text = staticText(node.expression)
        if (text !== null && flags(text)) context.report({ node, messageId: 'text', data: { text: shown(text) } })
      },
      JSXAttribute(node) {
        const prop = propName(node)
        if (!prop || !READ_PROPS.has(prop) || !node.value) return
        const value = node.value.type === 'JSXExpressionContainer' ? node.value.expression : node.value
        const text = staticText(value)
        if (text !== null && flags(text)) context.report({ node, messageId: 'prop', data: { text: shown(text), prop } })
      },
    }
  },
}
