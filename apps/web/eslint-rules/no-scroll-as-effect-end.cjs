/**
 * An effect does not give back what scrolling answers (LIB): `useEffect(() => box.current?.scrollIntoView())`.
 *
 * React takes what an effect gives back for the function that ends it. Scrolling answered nothing for years, and answers
 * a promise in the browsers of today: the page then stops with "destroy is not a function" as soon as the effect runs a
 * second time or its part of the page goes. The same words in braces are right.
 */
'use strict'

const EFFECTS = new Set(['useEffect', 'useLayoutEffect', 'useInsertionEffect'])
const SCROLLS = new Set(['scrollIntoView', 'scrollIntoViewIfNeeded', 'scroll', 'scrollTo', 'scrollBy'])

const nameOf = (callee) => (callee.type === 'Identifier' ? callee.name : callee.type === 'MemberExpression' && !callee.computed ? callee.property.name : null)

/** What the function would give back: each side of a condition, and the last of `a && b`. */
function* answers(node) {
  switch (node.type) {
    case 'ChainExpression': case 'TSNonNullExpression': case 'TSAsExpression': return yield* answers(node.expression)
    case 'LogicalExpression': yield* answers(node.left); return yield* answers(node.right)
    case 'ConditionalExpression': yield* answers(node.consequent); return yield* answers(node.alternate)
    default: yield node
  }
}

module.exports = {
  meta: {
    type: 'problem',
    docs: { description: 'An effect does not give back what scrolling answers' },
    messages: { braces: 'Put this in braces: scrolling answers a promise, and React calls what an effect gives back when the effect ends. The page would stop there.' },
    schema: [],
  },
  create(context) {
    const look = (node) => {
      for (const one of answers(node)) if (one.type === 'CallExpression' && SCROLLS.has(nameOf(one.callee))) context.report({ node: one, messageId: 'braces' })
    }
    return {
      CallExpression({ callee, arguments: [effect] }) {
        if (!EFFECTS.has(nameOf(callee)) || effect?.type !== 'ArrowFunctionExpression') return
        if (effect.body.type !== 'BlockStatement') look(effect.body)
        else for (const line of effect.body.body) if (line.type === 'ReturnStatement' && line.argument) look(line.argument)
      },
    }
  },
}
