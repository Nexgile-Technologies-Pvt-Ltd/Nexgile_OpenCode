/**
 * The program that a script of an agent runs in on this computer, and the folders that it needs beside those of the system. In its sandbox the home folder is
 * not there (`isolateAgentScript`), and often that is where a person has their Node or Python: behind a link, or behind a small program of a version manager,
 * which looks into files of theirs for the version. So the real one is found first, outside of the sandbox, and nothing that an agent can write has a say in it:
 * it is looked for from the top of the disk, without a project.
 */
import { execFile } from 'node:child_process';
import { existsSync, realpathSync } from 'node:fs';
import { basename, dirname, join, parse } from 'node:path';
import type { ResolvedScriptRuntime, ScriptRuntimeLanguage } from './resolve-script-runtime.ts';
import { createSanitizedEnv } from './sandbox-env.ts';

export interface LocalProgram {
  command: string;
  /** Real paths of what it reads: itself, and the libraries beside it. */
  places: string[];
}

export const SCRIPT_PYTHON = '3.12';
const LOOK_MS = 20_000;
/** The first script in Python may have to wait for Python: about 30 MB. */
const GET_PYTHON_MS = 180_000;

const found = new Map<string, LocalProgram>();

function said(command: string, args: string[], timeout: number): Promise<string> {
  return new Promise((done, fail) => {
    execFile(command, args, { cwd: parse(process.execPath).root, env: createSanitizedEnv(), timeout, windowsHide: true, encoding: 'utf8' }, (error, stdout, stderr) => {
      if (error) fail(new Error(stderr.trim().split('\n').at(-1) || error.message));
      else done(stdout.trim());
    });
  });
}

async function pythonOf(uv: string): Promise<string> {
  const find = () => said(uv, ['python', 'find', '--no-project', '--system', SCRIPT_PYTHON], LOOK_MS);
  try {
    return await find();
  } catch {
    // Not there yet. `uv run` would get it as well, but inside of the sandbox it has no network
    try {
      await said(uv, ['python', 'install', '--no-bin', SCRIPT_PYTHON], GET_PYTHON_MS);
    } catch (error) {
      throw new Error(`Python ${SCRIPT_PYTHON} is not on this computer, and uv could not get it: ${error instanceof Error ? error.message : String(error)}`);
    }
    return find();
  }
}

/** The file, and the libraries of its own: `<top>/bin/node` has them in `<top>/lib`. Never the whole of `<top>`, which can be the home folder itself. */
export function placesOfProgram(file: string): string[] {
  const top = basename(dirname(file)) === 'bin' ? dirname(dirname(file)) : null;
  return [file, ...(top ? ['lib', 'lib64'].map(name => join(top, name)).filter(path => existsSync(path)) : [])];
}

export async function localProgram(language: ScriptRuntimeLanguage, runtime: ResolvedScriptRuntime): Promise<LocalProgram> {
  const key = `${language} ${runtime.command}`;
  const known = found.get(key);
  if (known && existsSync(known.command)) return known;
  const file = language === 'python3'
    ? await pythonOf(runtime.command)
    : runtime.source === 'bundled' ? runtime.command : await said(runtime.command, language === 'node' ? ['-p', 'process.execPath'] : ['-e', 'console.log(process.execPath)'], LOOK_MS);
  const command = realpathSync(file);
  const program = { command, places: placesOfProgram(command) };
  found.set(key, program);
  return program;
}
