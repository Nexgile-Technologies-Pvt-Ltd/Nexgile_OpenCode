/**
 * Where a number or a key ends that stands in a sentence: `REQ-ORD-001`, `SHOP-123`, `#12`.
 *
 * "xSHOP-1" and "SHOP-1a" are other words, so no letter may stand beside it. Chinese, Japanese, Korean, Thai and the languages beside it write on
 * without a space, though: `修复SHOP-123的问题`, `SHOP-123을 고침`. Their letters end a number as a space does. `\b` and `\w` of an expression without
 * `\p` do it right as well.
 */

/** The scripts that are written on without a space, for a class of an expression with the flag `u`. */
export const WRITTEN_ON = String.raw`\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\p{Script=Thai}\p{Script=Lao}\p{Script=Khmer}\p{Script=Myanmar}`;

/** One letter or digit beside a number that makes it another word. For `(?<!…)` and `(?!…)` of an expression with the flag `u`. */
export const OF_A_WORD = String.raw`(?![${WRITTEN_ON}])[\p{L}\p{N}]`;
