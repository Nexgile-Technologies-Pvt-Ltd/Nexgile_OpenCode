/** The path of a file on Windows in a command of the browser: `C:\\new\\report.pdf` has no line break in it. */
import { describe, expect, test } from 'bun:test';
import { tokenizeCommand } from '../browser-command-line.ts';
import { browserCommandFiles } from '../browser-tool-runtime.ts';

const PATH = String.raw`C:\Users\rita\new\tests\report;1.pdf`;
const SERVER = String.raw`\\files\reports\new.pdf`;

describe('a path of Windows', () => {
  test('is the file that it names, in each command that gives a page a file', () => {
    for (const path of [PATH, String.raw`C:\Temp\nature.png`, 'c:/new/report.pdf', SERVER]) {
      const written = path.replaceAll(';', '\\;');
      expect(tokenizeCommand(`upload @e3 ${written}`)).toEqual(['upload', '@e3', path]);
      expect(tokenizeCommand(`upload @e3 "${path}"`)).toEqual(['upload', '@e3', path]);
      expect(tokenizeCommand(`Upload ${written} '${path}'`)).toEqual(['Upload', path, path]);
      expect(tokenizeCommand(`drop @e4 --data text/plain=x --path ${written}`)).toEqual(['drop', '@e4', '--data', 'text/plain=x', '--path', path]);
      // Who is asked sees the same path that the page gets
      expect(browserCommandFiles(`upload @e3 "${path}"; drop @e4 --path ${written}`)).toEqual([path, path]);
    }
  });

  test('with doubled signs is the same path', () => {
    expect(tokenizeCommand(`upload @e3 ${PATH.replaceAll('\\', '\\\\').replaceAll(';', '\\;')}`)).toEqual(['upload', '@e3', PATH]);
    expect(tokenizeCommand(`upload "${SERVER.replaceAll('\\', '\\\\')}"`)).toEqual(['upload', SERVER]);
  });

  test('changes nothing for what is typed, nor for the names of files elsewhere', () => {
    expect(tokenizeCommand(String.raw`fill @e5 a:\nb`)).toEqual(['fill', '@e5', 'a:\nb']);
    expect(tokenizeCommand(String.raw`drop @e4 --data C:\new`)).toEqual(['drop', '@e4', '--data', 'C:\new']);
    expect(tokenizeCommand(String.raw`upload @e3 "/home/rita/a \"b\".pdf" /x\ty`)).toEqual(['upload', '@e3', '/home/rita/a "b".pdf', '/x\ty']);
  });
});
