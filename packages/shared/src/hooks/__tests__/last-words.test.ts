import { describe, expect, test } from 'bun:test';
import { lastWords } from '../last-words.ts';

describe('the reason of a failed hook', () => {
  test('Node.js writes the error above its frames: the error is said, not the places in the runtime', () => {
    const said = lastWords([
      'file:///work/scripts/hook.js:1',
      "const fs = require('fs')",
      '           ^',
      '',
      'ReferenceError: require is not defined in ES module scope, you can use import instead',
      '    at file:///work/scripts/hook.js:1:12',
      '    at ModuleJob.run (node:internal/modules/esm/module_job:343:25)',
      '    at async onImport.tracePromise.__proto__ (node:internal/modules/esm/loader:681:26)',
      '',
      'Node.js v22.24.0',
      '',
    ].join('\n'));
    expect(said).toEndWith('ReferenceError: require is not defined in ES module scope, you can use import instead');
    expect(said).not.toContain('ModuleJob');
    expect(said).not.toContain('Node.js v22');
  });

  test('Java: the cause too, without its frames', () => {
    const said = lastWords('java.lang.IllegalStateException: no price\r\n\tat com.jade.Hook.main(Hook.java:12)\r\nCaused by: java.io.IOException: closed\r\n\t... 3 more\r\n');
    expect(said).toBe('java.lang.IllegalStateException: no price\nCaused by: java.io.IOException: closed');
  });

  test('other output keeps its last five lines, and frames alone are better than nothing', () => {
    expect(lastWords('a\nb\nc\nd\ne\nat last: 3 files are wrong\n')).toBe('b\nc\nd\ne\nat last: 3 files are wrong');
    expect(lastWords('Traceback (most recent call last):\n  File "hook.py", line 1, in <module>\nNameError: x')).toEndWith('NameError: x');
    expect(lastWords('    at a (b:1:1)\n')).toBe('at a (b:1:1)');
    expect(lastWords('')).toBe('');
  });
});
