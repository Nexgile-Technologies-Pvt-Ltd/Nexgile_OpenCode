/**
 * Texts of real cases with signs that mean something to Telegram, Discord or Markdown: 60 of them. Each stands in a message as it is written here,
 * without a look of its own. `as`: what somebody has to write for it in Markdown.
 */
const PLAIN = [
  '5 * 3 = 15', '2 ** 8 is 256', 'snake_case_name', '__init__.py', '_draft_ or not', '*urgent*', 'a*b*c', '~20 pieces', '~~not this~~', '`rm -rf`', 'a ` alone', '``double``',
  '<b>not bold</b>', '<a href="https://example.test">here</a>', 'if a < b && b > c', 'x << 2', '&lt; stays &amp; so does this', 'AT&T', '<script>alert(1)</script>', '</b>', '<', '&', '&#42;',
  '[a](b)', '[not a link]', '[link](https://example.test)', '![picture](x.png)', '(brackets [in] {others})', '[x] done', '[ ] open', '[^1]',
  '# no heading', '## 2 of 3', '#4711', '> no quote', '>>> python', '- no list', '+49 30 1234567', '1. May', '4) fourth', '---', '===', '***', '___',
  '|a|b|', '| Floor | Count |', '||hidden||', 'C:\\Users\\kim', '\\*', 'ends with \\', '$5 and $6', '$$x$$', '@everyone', '@here come', '<@123456789012345678>', '<#123456789012345678>', ':smile:', 'http://example.test/a_b_c?x=*y*', 'kim_example@example.test', '100 % sure!',
]
export const SPECIAL: readonly string[] = PLAIN
