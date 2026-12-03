'use strict'
/**
 * The API of the npm package `curry` 1.2.0, written for Nexgile Code under the MIT licence (LICENSE in this folder).
 * The npm package declares no licence and ships none, so the owner decided to replace it (DSK-14, #441): the root
 * package.json's `overrides` installs this workspace package as `curry` for every package that depends on it
 * (bash-parser, map-iterable, iterable-transform-replace and transform-spread-iterable).
 *
 * - `curry(fn)`: a function of `fn.length` arguments that takes them over any number of calls; once it has them all
 *   it calls `fn` with exactly that many (extra arguments are dropped) and `this` null. Calling it with none
 *   returns an equivalent function.
 * - `curry.to(arity, fn)`: the same with `arity` instead of `fn.length` (itself curried).
 * - `curry.adaptTo(arity, fn)` and `curry.adapt(fn)`: the curried function's first argument becomes the last
 *   argument of `fn`, for a function that takes its context last.
 *
 * Every function it returns reports, as `length`, how many arguments it still needs.
 * Tested in scripts/__tests__/curry-replacement.test.ts.
 */

/** @typedef {(...args: any[]) => any} AnyFunction */

/**
 * A function that collects `arity` arguments for `fn`, with `args` already given.
 * @param {AnyFunction} fn
 * @param {unknown[]} args
 * @param {number} arity
 * @returns {AnyFunction}
 */
function collect(fn, args, arity) {
  /** @type {AnyFunction} */
  const curried = function () {
    const all = args.concat(Array.prototype.slice.call(arguments)).slice(0, arity)
    return all.length === arity ? fn.apply(null, all) : collect(fn, all, arity)
  }
  Object.defineProperty(curried, 'length', { value: arity - args.length })
  return curried
}

/**
 * @param {AnyFunction} fn
 * @returns {AnyFunction}
 */
function curry(fn) {
  return collect(fn, [], fn.length)
}

curry.to = curry(
  /**
   * @param {number} arity
   * @param {AnyFunction} fn
   */
  function (arity, fn) {
    return collect(fn, [], arity)
  },
)

curry.adaptTo = curry(
  /**
   * @param {number} arity
   * @param {AnyFunction} fn
   */
  function (arity, fn) {
    return curry.to(
      arity,
      /**
       * @this {unknown}
       * @param {any} context an array is spread, as Array.prototype.concat spreads it in curry 1.2.0
       */
      function (context) {
        return fn.apply(this, Array.prototype.slice.call(arguments, 1).concat(context))
      },
    )
  },
)

/**
 * @param {AnyFunction} fn
 * @returns {AnyFunction}
 */
curry.adapt = function (fn) {
  return curry.adaptTo(fn.length, fn)
}

module.exports = curry
