/**
 * The Library's pick limits and words without Node (WEB-14): the web app checks a browser pick with
 * them before any byte is sent, and `library.ts` refuses a pick with the same sentences.
 */
import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  LIBRARY_FILE_LIMITS,
  LIBRARY_FOLDER_LIMITS,
  libraryFileTooBigMessage,
  libraryPickProblem,
  libraryPickTooBigMessage,
  libraryTooManyFilesMessage,
} from '../library-limits.ts';
import * as library from '../library.ts';

const MiB = 1024 * 1024;
const files = (count: number, size = 1) => Array.from({ length: count }, (_, i) => ({ name: `f${i}.txt`, size }));

describe('libraryPickProblem', () => {
  test('a pick within every limit is fine, at each edge', () => {
    expect(libraryPickProblem([])).toBeNull();
    expect(libraryPickProblem(files(100))).toBeNull();
    expect(libraryPickProblem([{ name: 'exact.bin', size: 1024 * MiB }])).toBeNull();
    // 2048 MiB exactly, in three files
    expect(libraryPickProblem([{ name: 'large.bin', size: 1024 * MiB }, ...files(2, 512 * MiB)])).toBeNull();
  });

  test('101 files; a file one byte over 1 GiB (named); a pick over 2 GiB', () => {
    expect(libraryPickProblem(files(101))).toEqual({ code: 'tooManyFiles', message: 'Pick at most 100 files at a time.' });
    expect(libraryPickProblem([{ name: 'ok.txt', size: 1 }, { name: 'huge.bin', size: 1024 * MiB + 1 }])).toEqual({
      code: 'fileTooBig',
      message: 'huge.bin is larger than 1 GB, the most one file can be.',
    });
    expect(libraryPickProblem([...files(3, 512 * MiB), { name: 'rest.bin', size: 512 * MiB + 1 }])).toEqual({
      code: 'pickTooBig',
      message: 'These files come to more than 2 GB, the most one pick can be.',
    });
  });

  test('checked in library.ts\'s order: how many, then each file, then the total', () => {
    expect(libraryPickProblem([...files(100), { name: 'huge.bin', size: 1025 * MiB }])?.code).toBe('tooManyFiles');
    expect(libraryPickProblem([{ name: 'a.bin', size: 1025 * MiB }, ...files(5, 1024 * MiB)])?.code).toBe('fileTooBig');
  });
});

describe('one source for the limits and the words', () => {
  test('library.ts exports the same limit objects', () => {
    expect(library.LIBRARY_FILE_LIMITS).toBe(LIBRARY_FILE_LIMITS);
    expect(library.LIBRARY_FOLDER_LIMITS).toBe(LIBRARY_FOLDER_LIMITS);
    expect(LIBRARY_FILE_LIMITS).toEqual({ files: 100, fileBytes: 1024 * MiB, totalBytes: 2048 * MiB });
  });

  test('the sentences are the ones the Library has always used', () => {
    expect(libraryTooManyFilesMessage()).toBe('Pick at most 100 files at a time.');
    expect(libraryFileTooBigMessage('/tmp/x.bin')).toBe('/tmp/x.bin is larger than 1 GB, the most one file can be.');
    expect(libraryPickTooBigMessage()).toBe('These files come to more than 2 GB, the most one pick can be.');
  });

  test('the module is browser-safe: it imports nothing', () => {
    const source = readFileSync(join(import.meta.dir, '..', 'library-limits.ts'), 'utf8');
    expect(source).not.toMatch(/^\s*import\s/m);
  });
});
