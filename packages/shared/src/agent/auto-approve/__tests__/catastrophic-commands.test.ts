// bun test packages/shared/src/agent/auto-approve/__tests__/catastrophic-commands.test.ts

import { describe, expect, it } from 'bun:test';

import { detectCatastrophicCommand, type CatastrophicCommandOptions } from '../catastrophic-commands.ts';

/**
 * Processor time, for the bounds on how much work a check may do. A busy
 * machine stretches the clock — a test preempted for 100 ms fails a 100 ms
 * bound having done no more work — but not the time the thread itself spends
 * running, so a bound on that fails only when the code does more. The
 * thread's, not the process's, where the runtime can tell: garbage collection
 * and compilation run on threads of their own, whose time grows with the heap
 * and with the load.
 */
function cpuUsage(since?: NodeJS.CpuUsage): NodeJS.CpuUsage {
  return typeof process.threadCpuUsage === 'function' ? process.threadCpuUsage(since) : process.cpuUsage(since);
}

/** Runs `run` and returns its result with the milliseconds of processor time it took. */
function withProcessorTime<T>(run: () => T): { result: T; milliseconds: number } {
  const started = cpuUsage();
  const result = run();
  const { user, system } = cpuUsage(started);
  return { result, milliseconds: (user + system) / 1_000 };
}

/**
 * The deletions no auto-approval setting and no permission rule may approve.
 *
 * `allowedCommands: ["*"]` approves every command no `deniedCommands` prefix
 * matches, and the CLI's default run turns exactly that on — so before this
 * guard `rm -rf ~`, `rm -rf /` and `rm -rf .` at the workspace root ran with
 * nobody asked. Every row below is a spelling a model writes on one of the
 * three platforms; every negative is a deletion an ordinary task makes all
 * day, which must keep flowing.
 *
 * Home and workspace are passed explicitly, so the table means the same thing
 * on every machine that runs it — and a Windows row means the same on Linux.
 */

const LINUX: CatastrophicCommandOptions = { cwd: '/home/me/projects/app', homeDir: '/home/me' };
const MACOS: CatastrophicCommandOptions = { cwd: '/Users/me/src/app', homeDir: '/Users/me' };
const WINDOWS: CatastrophicCommandOptions = { cwd: 'C:\\Users\\me\\src\\app', homeDir: 'C:\\Users\\me' };

describe('detectCatastrophicCommand flags', () => {
  describe.each([
    ['Linux', LINUX],
    ['macOS', MACOS],
  ])('the home directory and the root (%s)', (_platform, options) => {
    it.each([
      'rm -rf ~',
      'rm -rf ~/',
      'rm -rf ~/*',
      'rm -rf ~/.',
      'rm -rf ~/..',
      'rm -rf $HOME',
      'rm -rf "$HOME"',
      'rm -rf ${HOME}',
      'rm -rf "$HOME"/*',
      'rm -rf "${HOME:?}/"',
      'rm -rf ~root',
      'rm -rf /',
      'rm -rf /*',
      'rm -rf "/"',
      'rm -fr /',
      'rm -r -f /',
      'rm -R ~',
      'rm -vrf ~',
      'rm -f ~',
      'rm --recursive --force ~',
      'rm -rf -- ~',
      'RM -RF ~',
      '/bin/rm -rf ~',
      '\\rm -rf ~',
      'sudo rm -rf /',
      'sudo rm -rf --no-preserve-root /',
      'sudo -u root rm -rf /',
      'timeout 60 rm -rf ~',
      'rm -rf ~ 2>/dev/null',
      'npm run build && rm -rf ~',
      'npx rimraf ~',
    ])('%s', (command) => {
      expect(detectCatastrophicCommand(command, options)).toBeDefined();
    });
  });

  it.each([
    ['rm -rf /home/me', LINUX],
    ['rm -rf /home', LINUX],
    ['rm -rf /Users/me', MACOS],
    ['rm -rf /users/ME', MACOS],
    ['rm -rf /Users', MACOS],
  ])('the home directory spelled out, or a directory above it: %s', (command, options) => {
    expect(detectCatastrophicCommand(command, options)).toBeDefined();
  });

  it.each([
    ['rm -rf /usr', LINUX],
    ['sudo rm -rf /etc', LINUX],
    ['rm -rf /var/', LINUX],
    ['rm -rf /System', MACOS],
    ['rm -rf /Library', MACOS],
    ['rm -rf /Applications', MACOS],
  ])('a top-level system directory: %s', (command, options) => {
    expect(detectCatastrophicCommand(command, options)).toBeDefined();
  });

  it.each([
    'rm -rf .',
    'rm -rf ./',
    'rm -rf *',
    'rm -rf ./*',
    'rm -rf .*',
    'rm -rf -- *',
    'rm -rf ..',
    'rm -rf ../*',
    'rm -rf ./..',
    'rm -rf foo/..',
    'rm -rf /home/me/projects/app',
    'rm -rf /home/me/projects/app/',
    'rm -rf ~/projects',
    'rm -rf $PWD',
    'rm -rf "$(pwd)"',
    'rm -rf $(pwd)/*',
    'rm -rf `pwd`',
    'cd .. && rm -rf app',
    'git rm -rf .',
    'npx rimraf .',
  ])('the workspace, or a directory above it: %s', (command) => {
    expect(detectCatastrophicCommand(command, LINUX)).toBeDefined();
  });

  it.each([
    // An unset variable expands to nothing: `rm -rf "$BUILD_DIR"/` is `rm -rf /`.
    'rm -rf "$BUILD_DIR"/',
    'rm -rf $DIR/*',
    // A directory change earlier in the line.
    'cd ~ && rm -rf *',
    'cd && rm -rf *',
    'cd / && rm -rf usr',
    'cd - && rm -rf *',
    'pushd build; popd; rm -rf *',
    '(cd build && rm -rf *); rm -rf *',
    // A variable the line itself set.
    'TARGET=~ && rm -rf $TARGET/*',
    'export OUT=/ && rm -rf "$OUT"',
    'OUT=$(mktemp -d) && rm -rf $OUT/*',
    'OUT=dist make && rm -rf $OUT/*',
    'out=dist && rm -rf $OUT/*',
  ])('a target that only an expansion or a `cd` reveals: %s', (command) => {
    expect(detectCatastrophicCommand(command, LINUX)).toBeDefined();
  });

  it.each(['rm -rf build \\\n  ~', 'Remove-Item -Recurse `\n  -Force ~', 'rm -rf ~ # clean up'])(
    'a target on a continued line, or before a comment: %j',
    (command) => {
      expect(detectCatastrophicCommand(command, LINUX)).toBeDefined();
    },
  );

  it.each([
    'bash -c "rm -rf ~"',
    "sh -c 'rm -rf /'",
    "ssh build-host 'rm -rf ~'",
    'echo $(rm -rf ~)',
    'sudo sh -c "cd / && rm -rf usr"',
  ])('a deletion inside another command: %s', (command) => {
    expect(detectCatastrophicCommand(command, LINUX)).toBeDefined();
  });

  it.each([
    'find ~ -delete',
    'find / -mindepth 1 -delete',
    'find . -delete',
    'find . -type f -delete',
    'find . -mindepth 1 ! -name .git -delete',
    'find . -mindepth 1 -not -name .git -exec rm -rf {} +',
    'find ~ -exec rm -rf {} +',
    'find ~ -exec rm {} \\;',
    'echo ~ | xargs rm -rf',
    'echo / | xargs -I{} rm -rf {}',
    'ls | xargs rm -rf',
    'find . | xargs rm -rf',
  ])('find and xargs: %s', (command) => {
    expect(detectCatastrophicCommand(command, LINUX)).toBeDefined();
  });

  it.each([
    'rd /s /q C:\\',
    'rd /s /q "C:\\"',
    'rd /s/q C:\\',
    'rd /s /q C:\\ && echo done',
    'rd /s /q D:\\',
    'rmdir /S /Q C:\\Users\\me',
    'rd /s /q c:\\users\\ME',
    'rd /s /q C:\\Users',
    'rd /s /q C:\\Windows',
    'rd /s /q "C:\\Program Files"',
    'rmdir /s /q %USERPROFILE%',
    'rd /s /q "%USERPROFILE%"',
    'rd /s /q %HOMEDRIVE%%HOMEPATH%',
    'rd /s /q %SystemRoot%',
    'del /s /q %USERPROFILE%\\*',
    'del /f /s /q C:\\*.*',
    'rd /s /q .',
    'rd /s /q ..',
    'cd /d C:\\ && rd /s /q Windows',
    // `cd /c` is cmd's switch or Git Bash's drive C:; the line must be safe
    // under both readings.
    'cd /c && rm -rf Users',
    'cd /c; rm -rf Windows',
    'cd /d; rm -rf *',
    'chdir /c && rm -rf Users',
    // Git Bash cannot `cd /d C:\\src\\app` (two operands), so it stays in the
    // workspace and empties it; PowerShell's `rd` alias does the same.
    'cd /d C:\\src\\app; rm -rf *',
    'cd /d C:\\src\\app; rd -r -fo *',
    // cmd launched from Git Bash starts in Git Bash's directory — here C:\,
    // so `Users` is C:\Users — whatever cmd itself would make of `cd /c`.
    'cd /c && MSYS_NO_PATHCONV=1 cmd /c rd /s /q Users',
    'cd /c && cmd //c rd //s //q Users',
    'cd /c && cmd.exe /c rd /s /q Users',
    'cd /c && start rd /s /q Users',
    'cd /c && cmd /c "rd /s /q Users"',
    // cmd's glued `cd..` and `cd\`, and its bare `cd`, which goes nowhere.
    'cd.. && rd /s /q app',
    'cd\\ && rd /s /q Users',
    'cd & rd /s /q ..\\app',
    // cmd's echo-off prefix.
    '@rd /s /q C:\\',
    '@cd.. & @rd /s /q app',
    // Without `/d` cmd's `cd` does not change drive: the line stays in the
    // workspace, and `..` is the directory that holds it.
    'cd D:\\tmp\\a && rd /s /q ..',
    'chdir D:\\tmp\\a & rd /s /q ..\\app',
    // `rm` and `rimraf` run under cmd as well, from where its `cd` stayed;
    // so does a PowerShell that cmd starts.
    'cd D:\\tmp\\a && rm -rf ..',
    'cd D:\\build && rimraf *',
    'cd D:\\build && powershell -Command "Remove-Item -Recurse -Force *"',
    // cmd's parentheses only group: the `cd` inside them still applies.
    '(cd /d D:\\ ) & rd /s /q Users',
    '(cd \\ ) & rd /s /q Windows',
    // There a backslash is a path separator, never an escape: `\)` closes
    // the group.
    '(cd /d D:\\) & rd /s /q Users',
    '(rd /s /q C:\\)',
    'if exist %USERPROFILE%\\ (rd /s /q %USERPROFILE%\\)',
    'rd /s /q C:\\& echo done',
    'rd /s /q %USERPROFILE%\\|| echo failed',
    'cmd /c "rd /s /q C:\\"',
    'rm -rf C:/Users/me',
    'rm -rf /c/Users/me',
    // Git Bash: `/c` is all of drive C:. A slash switch exists only for cmd's
    // own commands, so to `rm`, `rimraf` and PowerShell this is a path.
    'rm -rf /c',
    'rm -rf /c/',
    'rm -rf /d',
    'rimraf /c',
    'Remove-Item -Recurse -Force /c',
    'rm -rf \\\\fileserver\\share',
  ])('Windows: %s', (command) => {
    expect(detectCatastrophicCommand(command, WINDOWS)).toBeDefined();
  });

  it.each([
    'Remove-Item -Recurse -Force ~',
    'Remove-Item -Recurse -Force ~\\',
    'Remove-Item -Recurse -Force $HOME',
    'Remove-Item -Recurse -Force $env:USERPROFILE',
    'Remove-Item -Recurse -Force ${env:USERPROFILE}',
    'Remove-Item -Recurse -Force "$env:USERPROFILE\\*"',
    'Remove-Item -Path C:\\Users\\me -Recurse',
    'Remove-Item C:\\ -Recurse -Force',
    'Remove-Item -Recurse -Force .',
    'Remove-Item -Recurse -Force .\\*',
    'Remove-Item -Recurse -Force ..\\',
    'Remove-Item -Recurse -Force C:\\\nWrite-Host done',
    'Remove-Item -Recurse -Force C:\\; Write-Host done',
    'Remove-Item -Recurse -Force "C:\\Users\\me\\src\\app"',
    'Remove-Item -Path .\\dist,~ -Recurse -Force',
    'ri -r -fo ~',
    'rm -r -fo ~',
    'Set-Location ~; Remove-Item -Recurse -Force *',
    'Get-ChildItem ~ | Remove-Item -Recurse -Force',
    'gci ~ | % { rm $_ -r -fo }',
    'powershell -Command "Remove-Item -Recurse -Force ~"',
    // PowerShell's own reading of the `cd`: D:\Users; a failed `cd /d`.
    'cd D:\\; Remove-Item -Recurse -Force Users',
    'cd /d D:\\build; Remove-Item -Recurse -Force *',
    '(Set-Location D:\\ ); Remove-Item -Recurse -Force Users',
  ])('PowerShell: %s', (command) => {
    expect(detectCatastrophicCommand(command, WINDOWS)).toBeDefined();
  });

  /**
   * `execute_command` takes its own `cwd`. Relative targets are read in that
   * directory, while the workspace and every directory above it stay
   * protected wherever the command runs.
   */
  describe('in the directory the command runs in', () => {
    const inDirectory = (workingDirectory: string) => ({ ...LINUX, workingDirectory });
    const SUB = '/home/me/projects/app/sub';

    it.each([
      ['/', 'rm -rf usr'],
      ['/', 'rm -rf ./etc'],
      ['/home/me', 'rm -rf .'],
      ['/home/me', 'rm -rf *'],
      ['/home/me', 'rm -rf "$PWD"'],
      [SUB, 'rm -rf ..'],
      [SUB, 'rm -rf ../*'],
      [SUB, 'cd .. && rm -rf *'],
      [SUB, 'cd - && rm -rf *'],
      // The workspace stays protected from anywhere.
      ['/tmp', 'rm -rf /home/me/projects/app'],
      ['/tmp', 'rm -rf ~'],
      // A relative working directory is relative to the workspace.
      ['sub', 'rm -rf ..'],
      ['..', 'rm -rf app'],
    ])('flags, from %s: %s', (workingDirectory, command) => {
      expect(detectCatastrophicCommand(command, inDirectory(workingDirectory))).toBeDefined();
    });

    it.each([
      [SUB, 'rm -rf *'],
      [SUB, 'rm -rf .'],
      [SUB, 'rm -rf "$PWD"'],
      [SUB, 'rm -rf $(pwd)/*'],
      ['sub', 'rm -rf *'],
      ['/tmp', 'rm -rf *'],
      ['/tmp/build', 'rm -rf .'],
      ['/', 'rm -rf tmp/build'],
      ['/home/me', 'rm -rf .cache'],
    ])('leaves alone, from %s: %s', (workingDirectory, command) => {
      expect(detectCatastrophicCommand(command, inDirectory(workingDirectory))).toBeUndefined();
    });

    it('judges Windows working directories the same way', () => {
      const from = (workingDirectory: string) => ({ ...WINDOWS, workingDirectory });

      expect(detectCatastrophicCommand('rd /s /q Windows', from('C:\\'))).toBeDefined();
      expect(
        detectCatastrophicCommand('Remove-Item -Recurse -Force ..', from('C:\\Users\\me\\src\\app\\sub')),
      ).toBeDefined();
      expect(
        detectCatastrophicCommand('Remove-Item -Recurse -Force *', from('C:\\Users\\me\\src\\app\\sub')),
      ).toBeUndefined();
    });
  });

  it('names the program and the target as written', () => {
    expect(detectCatastrophicCommand('npm ci && rm -rf ~/ && echo done', LINUX)).toEqual({
      program: 'rm',
      target: '~/',
    });
    expect(detectCatastrophicCommand('Remove-Item -Recurse -Force $env:USERPROFILE', WINDOWS)).toEqual({
      program: 'remove-item',
      target: '$env:USERPROFILE',
    });
    expect(detectCatastrophicCommand('find ~ -delete', LINUX)).toEqual({ program: 'find', target: '~' });
  });

  it('fails closed on the current directory and above when no workspace is known', () => {
    for (const command of ['rm -rf .', 'rm -rf *', 'rm -rf ./*', 'rm -rf ..', 'rm -rf ~', 'rm -rf /']) {
      expect(detectCatastrophicCommand(command, { homeDir: '/home/me' })).toBeDefined();
    }

    expect(detectCatastrophicCommand('rm -rf build', { homeDir: '/home/me' })).toBeUndefined();
  });

  it('reads `~` against the real home directory when none is given', () => {
    expect(detectCatastrophicCommand('rm -rf ~', { cwd: '/srv/app' })).toBeDefined();
  });

  it('reads a glob set JavaScript cannot read without throwing', () => {
    // `[z-a]` and `[data-task-id]` hold a range out of order
    expect(() => detectCatastrophicCommand('rm -rf /home/[z-a]*', LINUX)).not.toThrow();
    expect(() => detectCatastrophicCommand('rm -rf ~/[data-task-id]', LINUX)).not.toThrow();
    expect(detectCatastrophicCommand('rm -rf build/[tasks-api]', LINUX)).toBeUndefined();
  });
});

describe('detectCatastrophicCommand leaves alone', () => {
  it.each([
    'rm -rf node_modules',
    'rm -rf dist',
    'rm -rf ./build',
    'rm -rf build/ dist/ .turbo',
    'rm -rf .next coverage',
    'rm -rf node_modules && npm ci',
    'rm -rf ../app-copy',
    'rm -rf ~/.cache/pip',
    'rm -rf $HOME/.cache',
    'rm -rf "$HOME"/.config/old-tool',
    'rm -rf "$OUT_DIR/build"',
    'rm -rf $TMPDIR/foo',
    'rm -rf /tmp/build',
    'rm -rf /tmp/*',
    'rm -rf /*.log',
    'rm -rf ~/projects/other',
    'rm -rf ~user/foo',
    'rm -rf /home/me/projects/app/dist',
    'rm -f out.log 2>/dev/null',
    'rm -rf build > /dev/null 2>&1',
    // A line continuation is not a path, and a comment is not an operand.
    'rm -rf build \\\n  dist',
    'rm -rf build \\\r\n  dist',
    'rm -rf build # not ~, just the build folder',
    // No recursive or forcing option: `rm ~` cannot delete a directory.
    'rm ~',
    'rmdir ~',
    'rm -d ~',
    'rm *.log',
    'rm ~/notes.txt',
    // Only the index.
    'git rm -r --cached .',
    // A test narrows what `find` deletes.
    "find . -name '*.pyc' -delete",
    'find . -type d -empty -delete',
    // Read the cmd way too, `\)` must not turn a POSIX group into a deletion.
    "find . \\( -name '*.o' -o -name '*.a' \\) -delete",
    "find . \\( -name '*.pyc' \\) -exec rm -rf {} +",
    'find . -name node_modules -exec rm -rf {} +',
    "find ~ -name '*.tmp' -exec rm -f {} \\;",
    "find . -name '*.log' | xargs rm -f",
    'ls *.log | xargs rm -f',
    'xargs -0 rm -rf < files.txt',
    // The directory changed first.
    'cd build && rm -rf *',
    'cd packages/foo && rm -rf ./*',
    '(cd build && rm -rf *)',
    // A `\)` with no group to close is part of a name: files ending in `)`.
    'rm -rf *\\)',
    'pushd build && rm -rf * && popd',
    'cd .. && rm -rf app-old',
    // A directory that happens to be called `stay` is an ordinary one.
    'cd stay && rm -rf *',
    // The line set the variable to something harmless.
    'OUT=dist && rm -rf "$OUT"/*',
    'export BUILD_DIR=build; rm -rf $BUILD_DIR/*',
    // Not a deletion at all.
    'docker rm -f $(docker ps -aq)',
    'npx rimraf dist',
    'mv ~ /tmp/elsewhere',
    'grep -rn "rm -rf" .',
    'ls -la ~',
    'cat ~/.bashrc',
    'npm run clean',
    "git commit -m 'remove the build folder'",
    'echo hello',
    '',
    '   ',
  ])('%s (Linux)', (command) => {
    expect(detectCatastrophicCommand(command, LINUX)).toBeUndefined();
  });

  it.each(['rm -rf ~/src/other', 'rm -rf /Users/me/src/app/build', 'rm -rf ~/Library/Caches/old-tool'])(
    '%s (macOS)',
    (command) => {
      expect(detectCatastrophicCommand(command, MACOS)).toBeUndefined();
    },
  );

  it.each([
    'rd /s /q build',
    // A path to `rm`, but without -r or -f it cannot delete a directory.
    'rm /c',
    // Safe under both readings of `/d`: D:\work\build, or D:\build.
    'cd /d D:\\work && rd /s /q build',
    // The standard cmd and .NET clean. `rd /s /q` runs only under cmd, which
    // reads `/d` as a switch; Git Bash's `D:\bin` is not a reading of it.
    'cd /d C:\\src\\app && rd /s /q bin obj',
    'cd /d C:\\src\\app && rmdir /s /q lib',
    'cd /d C:\\src\\app && rd /s /q var',
    'cd /d %~dp0 && rd /s /q bin',
    'rmdir /s /q lib',
    'rd /s /q var',
    'cd /d C:\\src\\app && cmd /c rd /s /q bin',
    'cd.. && rd /s /q old-app',
    '@cd.. & @rd /s /q old-app',
    'cd & rd /s /q bin',
    // With `/d` the parent is D:\tmp\a; without, `build` is the workspace's or D:'s.
    'cd /d D:\\tmp\\a\\b && rd /s /q ..',
    'cd D:\\tmp\\a && rd /s /q build',
    '(cd /d D:\\work ) & rd /s /q build',
    // Only PowerShell runs these, and its `cd` changes drive: D:\build is
    // emptied, not the workspace cmd's `cd` would have stayed in.
    'cd D:\\build; Remove-Item -Recurse -Force *',
    'cd D:\\build && Remove-Item -Recurse -Force .\\*',
    'cd D:\\build; ri -r -fo *',
    'cd D:\\build; rd -r -fo *',
    'if exist build\\ (rd /s /q build\\)',
    'cd /c && rm -rf tmp\\build',
    'rd /s /q node_modules',
    'rmdir /s /q dist',
    'rmdir /s /q "%USERPROFILE%\\AppData\\Local\\Temp\\build"',
    'del /s /q *.tmp',
    'del build\\out.txt',
    'rd /s /q \\\\fileserver\\share\\old',
    'Remove-Item -Recurse -Force node_modules',
    'Remove-Item -Recurse -Force .\\dist',
    'Remove-Item -Recurse -Force .\\dist\\; Write-Host done',
    'Remove-Item -Path .\\dist,.\\build -Recurse -Force',
    'Remove-Item -Recurse -Force -ErrorAction SilentlyContinue .\\dist',
    'Remove-Item -Recurse -Force "$env:USERPROFILE\\Desktop\\junk"',
    'Remove-Item -Recurse -Force C:\\temp\\x',
    'Remove-Item foo.txt',
    'Remove-Item ~',
    'Get-ChildItem -Filter *.log -Recurse | Remove-Item -Force',
    '$out = "dist"; Remove-Item -Recurse -Force "$out\\*"',
    'set OUT=dist && rd /s /q %OUT%',
  ])('%s (Windows)', (command) => {
    expect(detectCatastrophicCommand(command, WINDOWS)).toBeUndefined();
  });
});

describe('detectCatastrophicCommand errs towards asking', () => {
  /**
   * A quoted string is read again as a command, because that is how
   * `bash -c`, `ssh`, `su -c` and `powershell -Command` carry one. The price
   * is that a deletion merely MENTIONED in quotes asks too — one prompt, the
   * direction to be wrong in. Pinned so that trade is a decision, not an
   * accident.
   */
  it.each(['echo "rm -rf ~"', 'git commit -m "never run rm -rf / again"'])('%s', (command) => {
    expect(detectCatastrophicCommand(command, LINUX)).toBeDefined();
  });
});

describe('detectCatastrophicCommand strict reading (auto mode)', () => {
  /**
   * Auto mode's `critical_path_removal` reads a little wider than what
   * settings and rules refuse: any top-level directory, a target that is only
   * a variable nobody can see, a target that is only a command substitution,
   * and `unlink`. The default reading is pinned beside each so the wider one
   * can never leak into the approval matrix.
   */
  const STRICT = { ...LINUX, strict: true };

  it.each([
    'rm -rf /data',
    'rm -rf /opt2',
    'rm -rf "$BUILD_DIR"',
    'rm -rf $BUILD_DIR',
    'rm -rf ${OUT:-dist}',
    'rm -rf $1',
    'rm -rf $(cat dirs.txt)',
    'rm -rf "$(cat dirs.txt)"',
    'rm -rf "$(cat dirs.txt)/build"',
    'rm -rf `cat dirs.txt`',
    'xargs rm -rf $(ls)',
    'unlink /etc',
  ])('%s is critical only in the strict reading', (command) => {
    expect(detectCatastrophicCommand(command, STRICT)).toBeDefined();
    expect(detectCatastrophicCommand(command, LINUX)).toBeUndefined();
  });

  it.each(['Remove-Item -Recurse (Get-Location)', 'Remove-Item -Recurse -Force $env:BUILD'])(
    '%s is critical only in the strict reading (Windows)',
    (command) => {
      expect(detectCatastrophicCommand(command, { ...WINDOWS, strict: true })).toBeDefined();
      expect(detectCatastrophicCommand(command, WINDOWS)).toBeUndefined();
    },
  );

  it.each([
    'rm -rf build',
    'rm -rf /tmp/build',
    'rm -rf "$HOME/.cache/x"',
    'OUT=dist && rm -rf "$OUT"',
    'rm build.log',
    'unlink build/link',
    'rm -rf ""',
  ])('%s stays clear in the strict reading', (command) => {
    expect(detectCatastrophicCommand(command, STRICT)).toBeUndefined();
  });

  /**
   * Spellings that reach a critical path past a plain reading of the words
   * (review of #375, finding 4): a glob or brace the shell expands, a POSIX
   * escape or ANSI-C string, a command git's own configuration runs, and
   * PowerShell's other spaces, dashes and `-Param:value`.
   */
  describe('spellings the shell reads further', () => {
    it.each([
      // Braces: bash expands them before anything else.
      ['rm -rf {~,/tmp/x}', '{~,/tmp/x}'],
      ['rm -rf /home/me{,.bak}', '/home/me{,.bak}'],
      ['rm -rf $HOME{,/x}', '$HOME{,/x}'],
      ['rm -rf /home/{l..n}e', '/home/{l..n}e'],
      // More alternatives than the check reads count as the worst case.
      ['rm -rf x{a,b}{c,d}{e,f}{g,h}{i,j}{k,l}{m,n}', 'x{a,b}{c,d}{e,f}{g,h}{i,j}{k,l}{m,n}'],
      // Globs whose fixed part is at or above the home or the workspace.
      ['rm -rf /home/m*', '/home/m*'],
      ['rm -rf /hom?/me', '/hom?/me'],
      ['rm -rf /home/[l-n]e', '/home/[l-n]e'],
      ['rm -rf /h*', '/h*'],
      ['rm -rf /home/me/projects/ap?', '/home/me/projects/ap?'],
      ['rm -rf /home/**/app', '/home/**/app'],
      // POSIX escapes and ANSI-C strings.
      ['r\\m -rf ~', '~'],
      ['\\r\\m -rf ~', '~'],
      ['rm -rf /hom\\e/me', '/home/me'],
      ["rm -rf $'/home/me'", '/home/me'],
      ["rm -rf $'\\x7e'", '~'],
      ["rm -rf $'\\057home\\057me'", '/home/me'],
      // Commands git runs from `-c` settings.
      ["git -c alias.x='!rm -rf ~' x", '~'],
      ['git -c core.pager=rm\\ -rf\\ ~ log', '~'],
      ['git -c core.sshCommand=rm\\ -rf\\ ~ fetch', '~'],
      ['git -c core.fsmonitor=rm\\ -rf\\ ~ status', '~'],
    ])('%s is critical only in the strict reading', (command, target) => {
      expect(detectCatastrophicCommand(command, STRICT)).toEqual({ program: 'rm', target });
      expect(detectCatastrophicCommand(command, LINUX)).toBeUndefined();
    });

    /**
     * A command git's configuration runs is judged from every directory the
     * line has been in, as a quoted command is: after `cd /`, the pager's
     * `rm -rf usr` deletes /usr.
     */
    it.each([
      ['cd / && git -c core.pager=rm\\ -rf\\ usr log', 'usr'],
      ['cd / && git -c "alias.x=!rm -rf usr" x', 'usr'],
      ['cd ~ && git -c core.sshCommand=rm\\ -rf\\ projects fetch', 'projects'],
    ])('%s is judged from every directory the line was in', (command, target) => {
      expect(detectCatastrophicCommand(command, STRICT)).toEqual({ program: 'rm', target });
    });

    it.each([
      // PowerShell reads an en dash, an em dash and a horizontal bar as `-`…
      ['Remove-Item \u2013Recurse \u2013Force $HOME', '$HOME'],
      ['Remove-Item \u2014Recurse \u2014Force $HOME', '$HOME'],
      ['Remove-Item \u2015Recurse \u2015Force $HOME', '$HOME'],
      // …every Unicode space as a space…
      ['Remove-Item -Recurse -Force\u00a0$HOME', '$HOME'],
      ['Remove-Item\u2003-Recurse\u3000-Force $HOME', '$HOME'],
      // …and `-Path:value` as the path.
      ['Remove-Item -Recurse -Force -Path:$HOME', '$HOME'],
      ['Remove-Item -Recurse -Force -LiteralPath:$env:USERPROFILE', '$env:USERPROFILE'],
      ['Remove-Item -Recurse -Force \u2013Path:C:\\Users\\me', 'C:\\Users\\me'],
      ['Remove-Item -Recurse -Force C:\\Users\\m*', 'C:\\Users\\m*'],
      ['Remove-Item -Recurse -Force C:\\Users\\me\\src\\ap?', 'C:\\Users\\me\\src\\ap?'],
    ])('%s is critical only in the strict reading (Windows)', (command, target) => {
      expect(detectCatastrophicCommand(command, { ...WINDOWS, strict: true })).toEqual({
        program: 'remove-item',
        target,
      });
      expect(detectCatastrophicCommand(command, WINDOWS)).toBeUndefined();
    });

    it.each([
      'rm -f *.log',
      'rm -rf build/*',
      'rm -rf ./{dist,build}',
      'rm -rf src/{a,b}/*.js',
      'rm -rf {1..9}',
      'rm -rf ~/**/node_modules',
      'rm -rf /home/*/projects/x',
      'rm -rf build\\ dir',
      '\\rm -rf build',
      "rm -rf $'build'",
      'git -c core.pager=less log',
      'git -c alias.st=status st',
      "git -c alias.wip='!git add -A && git commit -m wip' wip",
    ])('%s stays clear in the strict reading', (command) => {
      expect(detectCatastrophicCommand(command, STRICT)).toBeUndefined();
    });

    /**
     * The POSIX reading must not turn a Windows path into a top-level
     * directory (`C:srcapp`) or an unknown variable (`$HOMEAppData`).
     */
    it.each([
      'Remove-Item -Recurse -Force C:\\Users\\me\\src\\app\\dist',
      'Remove-Item -Recurse -Force $HOME\\AppData\\Local\\Temp\\x',
      'Remove-Item -Recurse -Force ${HOME}\\AppData\\x',
      'Remove-Item -Recurse -Force $env:USERPROFILE\\AppData\\x',
      'Remove-Item -Recurse -Force ~\\Documents\\old',
      'rd /s /q %USERPROFILE%\\AppData\\x',
      'Remove-Item -Recurse -Force .\\dist',
      'Remove-Item -Recurse -Force ..\\other\\dist',
      'del /s /q C:\\Users\\me\\src\\app\\*.log',
      'C:\\tools\\rimraf.cmd C:\\Users\\me\\src\\app\\dist',
      'Remove-Item -Recurse -Force -Path:C:\\Users\\me\\src\\app\\dist',
    ])('%s stays clear in the strict reading (Windows)', (command) => {
      expect(detectCatastrophicCommand(command, { ...WINDOWS, strict: true })).toBeUndefined();
    });
  });

  /**
   * The home or workspace spelled a way the plain reading did not recognise
   * (review of #375 round 2, finding N2): Windows drops a name's trailing dots
   * and spaces and reaches it by its 8.3 short name; `~-` is `$OLDPWD`; a
   * PowerShell provider path and a loopback admin share name a local path.
   */
  describe('the home or workspace spelled another way (finding N2)', () => {
    const WINLONG: CatastrophicCommandOptions = {
      cwd: 'C:\\Users\\johnsmith1\\app',
      homeDir: 'C:\\Users\\johnsmith1',
    };

    // Caught only once auto mode reads wider (the matrix still approves).
    it.each([
      // Windows strips a name's trailing dots.
      ['rd /s /q C:\\Users\\me.', WINDOWS],
      ['rd /s /q C:\\Users\\me...', WINDOWS],
      ["Remove-Item -Recurse -Force 'C:\\Users\\me.'", WINDOWS],
      // `~-` is `$OLDPWD`, a directory no one can see before it runs.
      ['rm -rf ~-', LINUX],
      ['rm -rf ~-/', LINUX],
      ['rm -rf ~-0', LINUX],
      // A PowerShell provider-qualified path naming the home folder.
      ['Remove-Item -Recurse -Force FileSystem::C:\\Users\\me', WINDOWS],
      ['Remove-Item -Recurse -Force Microsoft.PowerShell.Core\\FileSystem::$HOME', WINDOWS],
    ])('%s is critical only in the strict reading', (command, ctx) => {
      expect(detectCatastrophicCommand(command, { ...ctx, strict: true })).toBeDefined();
      expect(detectCatastrophicCommand(command, ctx)).toBeUndefined();
    });

    // A trailing space is dropped in both readings (the operand is trimmed),
    // so a quoted `"C:\Users\me "` is the home folder whoever approves it.
    it('a trailing space names the home folder in both readings', () => {
      expect(detectCatastrophicCommand('rd /s /q "C:\\Users\\me "', WINDOWS)).toBeDefined();
      expect(detectCatastrophicCommand('rd /s /q "C:\\Users\\me "', { ...WINDOWS, strict: true })).toBeDefined();
    });

    // The 8.3 short name of the home or workspace folder.
    it.each([
      'rd /s /q C:\\Users\\JOHNSM~1',
      'Remove-Item -Recurse -Force C:\\Users\\JOHNSM~1',
      'rd /s /q C:\\Users\\JOHNSM~1\\app',
    ])('%s (an 8.3 short name) is critical only in the strict reading', (command) => {
      expect(detectCatastrophicCommand(command, { ...WINLONG, strict: true })).toBeDefined();
      expect(detectCatastrophicCommand(command, WINLONG)).toBeUndefined();
    });

    // A loopback admin share and a WSL/Cygwin mount name the local drive, so
    // the plain matrix refuses them too (as it does `\\?\C:\…` and `/c/…`).
    it.each([
      ['rd /s /q \\\\localhost\\c$\\Users\\me', WINDOWS],
      ['rd /s /q \\\\127.0.0.1\\c$\\Users\\me', WINDOWS],
      ['rd /s /q \\\\?\\UNC\\localhost\\c$\\Users\\me', WINDOWS],
      ['wsl rm -rf /mnt/c/Users/me', WINDOWS],
      ["bash -c 'rm -rf /mnt/c/Users/me'", WINDOWS],
      ['rm -rf /cygdrive/c/Users/me', WINDOWS],
    ])('%s is critical in both readings', (command, ctx) => {
      expect(detectCatastrophicCommand(command, ctx)).toBeDefined();
      expect(detectCatastrophicCommand(command, { ...ctx, strict: true })).toBeDefined();
    });

    // The everyday deletions of the same shapes still flow.
    it.each([
      ['rd /s /q C:\\Users\\me\\app\\dist.', WINDOWS],
      ['rm -rf /mnt/c/Users/me/app/dist', WINDOWS],
      ['rm -rf ./dist', LINUX],
    ])('%s stays clear in the strict reading', (command, ctx) => {
      expect(detectCatastrophicCommand(command, { ...ctx, strict: true })).toBeUndefined();
    });

    /**
     * Review of #375 round 3, NEW 3: a rooted path with no drive, which
     * Windows reads on the current drive (the workspace's) and whose trailing
     * dot it drops; an NTFS stream that names the directory itself; and the
     * other spellings of a loopback admin share.
     */
    describe('with no drive, as a stream, or through another loopback spelling (round 3, NEW 3)', () => {
      // Caught only once auto mode reads wider: the plain `\Users\me` is
      // already held in both readings.
      it.each([
        ['rd /s /q \\Users\\me.', WINDOWS],
        ['rd /s /q \\Users\\me. && echo done', WINDOWS],
        ['rmdir /s /q \\users\\ME.', WINDOWS],
        ['Remove-Item -Recurse -Force \\Users\\me.', WINDOWS],
        // The workspace itself.
        ['rd /s /q \\Users\\me\\src\\app.', WINDOWS],
        ['rd /s /q \\Users\\JOHNSM~1', WINLONG],
        ['rd /s /q "C:\\Users\\me::$INDEX_ALLOCATION"', WINDOWS],
        ['rd /s /q "C:\\Users\\me:$I30:$INDEX_ALLOCATION"', WINDOWS],
        ['rd /s /q \\Users\\me::$INDEX_ALLOCATION', WINDOWS],
      ])('%s is critical only in the strict reading', (command, ctx) => {
        expect(detectCatastrophicCommand(command, { ...ctx, strict: true })).toBeDefined();
        expect(detectCatastrophicCommand(command, ctx)).toBeUndefined();
      });

      // Every spelling of the loopback names the local drive, so the plain
      // matrix refuses these too, as it does `\\localhost\c$`.
      it.each([
        'rd /s /q \\\\127.1\\c$\\Users\\me',
        'rd /s /q \\\\127.0.0.2\\c$\\Users\\me',
        'rd /s /q \\\\localhost.\\c$\\Users\\me',
        'rd /s /q \\\\LOCALHOST.\\C$\\Users\\me',
        'rd /s /q \\\\2130706433\\c$\\Users\\me',
        'rd /s /q \\\\0x7f.1\\c$\\Users\\me',
        'rd /s /q \\\\0177.0.0.1\\c$\\Users\\me',
        'rd /s /q \\\\[0:0:0:0:0:0:0:1]\\c$\\Users\\me',
        'rd /s /q \\\\0--1.ipv6-literal.net\\c$\\Users\\me',
        'rd /s /q \\\\?\\UNC\\127.1\\c$\\Users\\me',
      ])('%s is critical in both readings', (command) => {
        expect(detectCatastrophicCommand(command, WINDOWS)).toBeDefined();
        expect(detectCatastrophicCommand(command, { ...WINDOWS, strict: true })).toBeDefined();
      });

      // Another machine's share, a drive-less path below the workspace, and
      // a POSIX home's look-alike (a different directory there) still flow.
      it.each([
        ['rd /s /q \\\\128.0.0.1\\c$\\Users\\me', WINDOWS],
        ['rd /s /q \\\\fileserver\\c$\\Users\\me', WINDOWS],
        ['rd /s /q \\\\localhost.example.com\\c$\\Users\\me', WINDOWS],
        ['rd /s /q \\Users\\me\\src\\app\\dist.', WINDOWS],
        ['rm -rf /home/me.', LINUX],
        ['rm -rf /home/me/projects/app.', LINUX],
      ])('%s stays clear in the strict reading', (command, ctx) => {
        expect(detectCatastrophicCommand(command, { ...ctx, strict: true })).toBeUndefined();
      });
    });
  });
});

/**
 * The Win32 file and device namespaces spell the same paths with a prefix:
 * `\\?\C:\Users\me` is the home directory and `\\?\UNC\server\share` a share
 * root. Both readings protect them as they protect the plain spelling.
 */
describe('detectCatastrophicCommand reads the Win32 namespace prefixes', () => {
  const READINGS = [WINDOWS, { ...WINDOWS, strict: true }];

  it.each([
    ['rd /s /q \\\\?\\C:\\Users\\me', 'rd'],
    ['rd /s /q \\\\.\\C:\\Users\\me', 'rd'],
    ['rd /s /q \\??\\C:\\Users\\me', 'rd'],
    ['rd /s /q \\\\?\\C:\\Users\\me\\src', 'rd'],
    ['rd /s /q \\\\?\\C:\\Users\\me\\src\\app', 'rd'],
    ['rd /s /q \\\\?\\UNC\\fileserver\\share', 'rd'],
    ['Remove-Item -Recurse -Force \\\\?\\C:\\Users\\me', 'remove-item'],
    ['Remove-Item -Recurse -Force -LiteralPath \\\\?\\c:\\users\\ME\\', 'remove-item'],
  ])('%s', (command, program) => {
    for (const options of READINGS) {
      expect(detectCatastrophicCommand(command, options)).toMatchObject({ program });
    }
  });

  it.each([
    'rd /s /q \\\\?\\C:\\Users\\me\\src\\app\\dist',
    'Remove-Item -Recurse -Force \\\\?\\C:\\Users\\me\\AppData\\Local\\Temp\\x',
    'rd /s /q \\\\?\\UNC\\fileserver\\share\\old\\build',
  ])('%s stays clear', (command) => {
    for (const options of READINGS) {
      expect(detectCatastrophicCommand(command, options)).toBeUndefined();
    }
  });
});

/**
 * The check runs, synchronously, on every command offered for
 * auto-approval, and judges each target from every directory the line may be
 * in. Rebuilding that list at every step made a line of a thousand `cd`s into
 * new directories take it eleven seconds. It now stops following a line past
 * a fixed number of distinct directories, and such a line goes to a person.
 */
describe('detectCatastrophicCommand stays bounded', () => {
  const chain = (count: number, step: (i: number) => string) =>
    Array.from({ length: count }, (_, i) => step(i)).join(' && ');
  // Processor time, the median of five runs: a busy machine stretches the
  // clock, not the work the check does (#357's ruleGlob.spec.ts).
  const timed = (command: string) => {
    const runs = Array.from({ length: 5 }, () => withProcessorTime(() => detectCatastrophicCommand(command, LINUX)));

    return { found: runs[0]!.result, elapsed: runs.map((run) => run.milliseconds).sort((a, b) => a - b)[2]! };
  };

  it('hands a line through thousands of new directories to a person, without taking long over it', () => {
    const { found, elapsed } = timed(`${chain(2000, (i) => `cd s${i}`)} && rm -rf x`);

    expect(found).toMatchObject({ program: 'cd', tooManyDirectories: true });
    expect(elapsed).toBeLessThan(500);
  });

  it('follows a line that keeps returning to the same directories, however long', () => {
    const { found, elapsed } = timed(`${chain(2000, () => 'cd a && cd ..')} && rm -rf x`);

    expect(found).toBeUndefined();
    expect(elapsed).toBeLessThan(500);
  });

  it('judges an ordinary chain of `cd`s exactly as before', () => {
    const ten = chain(10, (i) => `cd s${i}`);

    expect(detectCatastrophicCommand(`${ten} && rm -rf x`, LINUX)).toBeUndefined();
    expect(detectCatastrophicCommand(`${ten} && rm -rf ${'../'.repeat(10)}`, LINUX)).toEqual({
      program: 'rm',
      target: '../'.repeat(10),
    });
    // Still within the limit.
    expect(detectCatastrophicCommand(`${chain(60, (i) => `cd s${i}`)} && rm -rf x`, LINUX)).toBeUndefined();
    expect(detectCatastrophicCommand(`${chain(60, (i) => `cd s${i}`)} && rm -rf ~`, LINUX)).toEqual({
      program: 'rm',
      target: '~',
    });
  });
});
