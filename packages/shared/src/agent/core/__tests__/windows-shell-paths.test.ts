/**
 * Windows QA run (10 Nov 2026), item 8:
 * - `rm "C:\NexgileQA\project\test.js"` was shown as deleting `C:\NexgileQA\project<tab>est.js`.
 *
 * The Windows path logic takes the platform as a parameter, so it runs here on any OS.
 */
import { describe, expect, it } from 'bun:test';
import { bashQuoteRemoval, parseBash } from '../../bash-parse.ts';
import { getAlwaysAskMatch } from '../always-ask.ts';
import { getBashPathArguments } from '../ignore-guard.ts';
import { collectShellCommands } from '../shell-commands.ts';

const argvOf = (command: string) => collectShellCommands(command).map(c => c.argv);

describe('shell words keep their backslashes (item 8)', () => {
  it('double, single and unquoted words follow bash, not JavaScript escapes', () => {
    expect(argvOf(String.raw`rm "C:\NexgileQA\project\test.js"`)).toEqual([['rm', String.raw`C:\NexgileQA\project\test.js`]]);
    expect(argvOf(String.raw`rm 'C:\new\test.js'`)).toEqual([['rm', String.raw`C:\new\test.js`]]);
    // Unquoted, bash removes the backslash and keeps the next character
    expect(argvOf(String.raw`rm C:\\a\\test.js a\ b`)).toEqual([['rm', String.raw`C:\a\test.js`, 'a b']]);
    expect(argvOf(String.raw`echo "x\"y" "a\$b" "c\d"`)).toEqual([['echo', 'x"y', 'a$b', String.raw`c\d`]]);
  });

  it('commands inside $(...) and backticks are read from their own text', () => {
    expect(argvOf(String.raw`echo $(rm 'C:\tmp\x') ` + '`rm "D:\\n.txt"`')).toEqual([
      ['echo', String.raw`$(rm 'C:\tmp\x')`, '`rm "D:\\n.txt"`'],
      ['rm', String.raw`C:\tmp\x`],
      ['rm', String.raw`D:\n.txt`],
    ]);
  });

  it('the fallback tokenizer (input bash-parser rejects) removes quotes like bash', () => {
    // bash-parser cannot parse $'...'; the fallback still keeps Windows backslashes in quotes
    const argv = argvOf(String.raw`printf $'x' ; rm "C:\NexgileQA\test.js" 'C:\b\t.js'`);
    expect(argv.at(-1)).toEqual(['rm', String.raw`C:\NexgileQA\test.js`, String.raw`C:\b\t.js`]);
  });

  it('bashQuoteRemoval covers the quoting forms', () => {
    expect(bashQuoteRemoval(String.raw`'a\tb'`)).toBe(String.raw`a\tb`);
    expect(bashQuoteRemoval(String.raw`"a\tb\\c\"d"`)).toBe(String.raw`a\tb\c"d`);
    expect(bashQuoteRemoval(String.raw`$'a\tb\'c'`)).toBe("a\tb'c");
    expect(bashQuoteRemoval(String.raw`pre"mid"'end'\x`)).toBe('premidendx');
    expect(bashQuoteRemoval('a\\\nb')).toBe('ab');
  });

  it('parseBash keeps the AST shape (no loc) for other callers', () => {
    const ast = parseBash('ls -la') as { commands: Array<{ name: { text: string; loc?: unknown } }> };
    expect(ast.commands[0]!.name.text).toBe('ls');
    expect(ast.commands[0]!.name.loc).toBeUndefined();
  });

  it('the deletion prompt names the real file', () => {
    const match = getAlwaysAskMatch('Bash', { command: String.raw`rm "/w/te\test.js"` }, { workingDirectory: '/w', workspaceRootPath: '/ws' });
    expect(match?.kind).toBe('deletion');
    expect(match?.description).toBe(String.raw`Permanently deletes /w/te\test.js`);
    expect(match?.description).not.toContain('\t');
  });

  it('.nexgileignore checks see the real path, not one with a tab in it', () => {
    // On Windows `secret\token.txt` is secret/token.txt; the old parsing made it `secret<tab>oken.txt`
    expect(getBashPathArguments(String.raw`cat "secret\token.txt"`, '/w')).toEqual([String.raw`secret\token.txt`]);
  });
});
