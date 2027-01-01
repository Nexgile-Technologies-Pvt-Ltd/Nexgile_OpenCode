/**
 * A command of an agent that lets Git start a program of a folder that nobody trusts. Looking is enough for that:
 * `git status` runs the watcher and the filters that the folder's own `.git/config` names (../../git/own-programs.ts).
 */
import { gitProgramOf } from '../../git/own-programs.ts';
import { changedDirectory, shellWordToPath } from './folder-scope.ts';
import { collectShellCommands, commandBaseName, unwrapCommand } from './shell-commands.ts';
import { literalVariables, withVariables } from './shell-reach.ts';

/** Programs that ask Git about the folder they are in. */
const ASKS_GIT = /^(?:git(?:-.+)?|gh|glab|hub|tig|lazygit|gitk|gita|delta|difft|jj)$/;
/** Options and variables with which Git is sent to another folder. */
const NAMES_A_FOLDER = /^(?:-C|--git-dir|--work-tree|--exec-path)$/;
const NAMED_FOLDER = /^(?:--git-dir|--work-tree|GIT_DIR|GIT_WORK_TREE|GIT_COMMON_DIR)=(.*)$/;

/** The setting that could start a program, or null. */
export function gitProgramOfCommand(command: string, base: string, platform: NodeJS.Platform = process.platform): string | null {
  const variables = literalVariables(command);
  for (const shellCommand of collectShellCommands(command)) {
    const words = shellCommand.argv.map(word => withVariables(word, variables));
    const moved = changedDirectory(words, base, platform);
    if (moved) {
      base = moved;
      continue;
    }
    const argv = unwrapCommand(words).argv;
    if (!ASKS_GIT.test(commandBaseName(argv[0] ?? ''))) continue;
    const named = words.flatMap((word, at) => NAMES_A_FOLDER.test(word) ? words.slice(at + 1, at + 2) : NAMED_FOLDER.exec(word)?.slice(1) ?? []);
    for (const folder of [base, ...named.map(word => shellWordToPath(word, base, platform))]) {
      const program = folder === null ? null : gitProgramOf(folder);
      if (program) return program;
    }
  }
  return null;
}
