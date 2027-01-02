import { describe, expect, it } from 'bun:test';
import { resolve } from 'node:path';
import { getAlwaysAskMatch, shellDeletionTargets } from '../always-ask.ts';
import { shellPaths } from '../folder-scope.ts';
import { acceptsEditWithoutAsking, type PreToolUseInput } from '../pre-tool-use.ts';
import { collectShellCommands, commandBaseName, nestedScript, unwrapCommand } from '../shell-commands.ts';

const RM = 'rm -rf /x/y';
/** Each of these runs `rm -rf /x/y` in bash */
const HIDDEN: Record<string, string[]> = {
  'behind brackets and words of the shell': [
    `(${RM})`, `{ ${RM}; }`, `! ${RM}`, `time ${RM}`, `time (${RM})`, `if ${RM}; then :; fi`, `if false; then :; elif ${RM}; then :; fi`, `while ${RM}; do break; done`, `case x in (x) ${RM} ;; esac`,
    `for ((i=0;i<1;i++)); do ${RM}; done`, `select x in a; do ${RM}; done`, `coproc ${RM}`, `coproc { ${RM}; }`, `f() (${RM}); f`, `function f { ${RM}; }; f`,
    `a=(1 2); (${RM})`, `a=(1 2); { ${RM}; }`, `[[ $a =~ ^(a|b)$ ]] && (${RM})`, `a=(1 2)\n${RM}`, `a=(1 2) # don't\n${RM} # it's`,
  ],
  'inside another word': [
    `a=($(${RM}))`, `echo "$(${RM})"`, `echo "$(cat <(${RM}))"`, `echo \${A:-$(${RM})}`, `echo \${a[$(${RM})]}`, `echo $((1+$(${RM})))`, `cat <(${RM})`, `diff <(ls) <(${RM})`, `tee >(${RM}) < a`, `cat <<< "$(${RM})"`, `cat <<< x$(${RM})`,
  ],
  'as a text that a shell reads': [
    `bash <<< '${RM}'`, `echo '${RM}' | bash`, `echo -n '${RM}' | sh -s`, `printf '%s\\n' '${RM}' | sh`, `printf '${RM}\\n' | sh`, `source <(echo '${RM}')`, `. <(echo '${RM}')`, `bash <(echo '${RM}')`, `cat <<< '${RM}' | sh`, `cat <<E | sh\n${RM}\nE`,
    `bash <<'E'\n${RM}\nE`, `echo '${RM}' | tee >(bash)`, `echo '${RM}' > >(bash)`,
  ],
  'in the script of a shell': [
    `bash -c '${RM}'`, `bash -lc '${RM}'`, `bash -ce '${RM}'`, `bash -c -e '${RM}'`, `bash -c -- '${RM}'`, `bash -o pipefail -c '${RM}'`, `bash --norc -c '${RM}'`, `zsh -xc '${RM}'`, `dash -c '${RM}'`, `sh -c "bash -c '${RM}'"`,
    `sh -c 'cat <<E | sh\n${RM}\nE'`, `eval '${RM}'`, `eval -- ${RM}`, `trap '${RM}' EXIT`, `find . -name x -exec sh -c '${RM}' \\;`, `fd x -x sh -c '${RM}'`,
  ],
  'behind a program that starts another': [
    `timeout 60 bash -c '${RM}'`, `timeout -k 5 $T ${RM}`, `nohup sh -c '${RM}' &`, `env A=1 bash -c '${RM}'`, `env -S '${RM}'`, `env --split-string='${RM}'`, `env -i -u B ${RM}`, `sudo A=1 ${RM}`, `sudo -u a -- ${RM}`, `sudo sh -c '${RM}'`,
    `su -c '${RM}'`, `su a -c '${RM}'`, `script -qc '${RM}' /dev/null`, `script -q /dev/null ${RM}`, `flock /tmp/l ${RM}`, `flock /tmp/l -c '${RM}'`, `watch -n 1 '${RM}'`, `busybox ${RM}`, `strace -f -o log ${RM}`, `setpriv --reuid 1 ${RM}`, `unshare -r ${RM}`,
    `chroot / ${RM}`, `taskset 1 ${RM}`, `ionice -c 2 -n 7 ${RM}`, `stdbuf -o L ${RM}`, `exec -a x ${RM}`, `xargs -I{} sh -c '${RM}' < a`, `echo /x/y | xargs -P 4 rm -rf`, `parallel rm -rf ::: /x/y`, `systemd-run --user ${RM}`,
  ],
  'written in another way': [`\\rm -rf /x/y`, `r""m -rf /x/y`, `$'rm' -rf /x/y`, `$'\\x72m' -rf /x/y`, `$'\\162m' -rf /x/y`, `$"rm" -rf /x/y`, `/bin/rm -rf /x/y`, `((i++)); r"m" -rf /x/y`],
  'in PowerShell and the Command Prompt': [`powershell -Command "${RM}"`, `powershell -nop -c "${RM}"`, `pwsh -com "${RM}"`, `powershell -enc ${Buffer.from(RM, 'utf16le').toString('base64')}`, `cmd /c "${RM}"`, `cmd.exe /d /c ${RM}`],
};

describe('a command is found wherever a line hides it', () => {
  for (const [where, lines] of Object.entries(HIDDEN)) {
    it.each(lines)(`${where}: %s`, line => {
      expect(collectShellCommands(line).map(cmd => commandBaseName(unwrapCommand(cmd.argv).argv[0] ?? ''))).toContain('rm');
      expect(getAlwaysAskMatch('Bash', { command: line }, { workingDirectory: '/w' })?.kind).toBe('deletion');
      expect(shellDeletionTargets(line)).not.toBeNull();
    });
  }

  it.each([
    `echo '${RM}'`, `git commit -m '${RM}'`, `git log --grep '$(${RM})'`, `cat <<'E'\n${RM}\n$(${RM})\nE`, `cat <<< '$(${RM})'`, `python3 - <<'E'\nprint("${RM}")\nE`, `ls # ${RM}`, `a=(1 2) # ${RM}`, `echo '${RM}' | grep rm`, `echo '${RM}' | bash check.sh`,
    `trap - EXIT`, `trap '' INT`, `bash check.sh -c '${RM}'`, `printf '%s' "${RM}" > notes.txt`, `watch ls`, `find . -exec cat {} +`, `env -u A ls`, `timeout 5 ls`,
  ])('a text stays a text: %s', line => {
    expect(getAlwaysAskMatch('Bash', { command: line }, { workingDirectory: '/w' })).toBeNull();
  });

  it('code that an interpreter reads counts like code in its arguments', () => {
    const asks = (command: string) => getAlwaysAskMatch('Bash', { command }, { workingDirectory: '/w' })?.kind ?? null;
    const code = 'import shutil; shutil.rmtree("/x/y")';
    for (const command of [`python3 -c '${code}'`, `python3 - <<'E'\n${code}\nE`, `python3 <<E\n${code}\nE`, `python3 <<< '${code}'`, `echo '${code}' | python3 -u -`, `cat <<'E' | python3\n${code}\nE`, `sudo python3 - <<'E'\n${code}\nE`,
      `node <<'E'\nfs.rmSync("/x/y")\nE`]) expect({ command, asks: asks(command) }).toEqual({ command, asks: 'deletion' });
    // Here it is what a program works on
    for (const command of [`python3 check.py <<'E'\n${code}\nE`, `python3 -m json.tool <<'E'\n${code}\nE`, `python3 -c 'print(1)' <<'E'\n${code}\nE`, `cat > a.py <<'E'\n${code}\nE`]) expect({ command, asks: asks(command) }).toEqual({ command, asks: null });
  });
});

describe('a file that a line writes is found wherever the arrow stands', () => {
  const ARROWS = ['echo x > F', '(echo x) > F', '{ echo x; } > F', '> F', 'A=1 > F', 'for i in 1; do echo x; done > F', 'if true; then echo x; fi >> F', 'while false; do :; done > F', 'case x in x) echo;; esac > F', '(echo x) &> F', 'f() { echo x; } > F; f',
    'echo x | (cat) > F', 'echo "$(echo x > F)"', 'cat <(echo x > F)', "bash -c '(echo x) > F'", 'echo x | tee a > F', '(cd /etc; echo x) > F', '(cd /etc) > F', 'cd /w 2> F', 'a=(1 2); (echo x) > F', "cat <<'E' > F\nx\nE", "(cat <<'E'\nx\nE\n) > F", '{ } > F', "cat <<< '(x' > F"];

  it.each(ARROWS)('%s', line => {
    expect(getAlwaysAskMatch('Bash', { command: line.replaceAll('F', '.git/hooks/pre-commit') }, { workingDirectory: '/w' })).toMatchObject({ kind: 'protected_path', targets: expect.arrayContaining([resolve('/w/.git/hooks/pre-commit')]) });
    expect(shellPaths(line.replaceAll('F', '/srv/out'), '/w', 'linux')).toContainEqual({ path: '/srv/out', access: 'write' });
    expect(shellPaths(line.replaceAll('F', 'out'), '/w', 'linux')).toContainEqual({ path: '/w/out', access: 'write' });
  });

  it('Accept edits lets a line make a folder of the project, and asks when the line writes outside too', () => {
    const runs = (command: string) => acceptsEditWithoutAsking({ toolName: 'Bash', input: { command }, workingDirectory: '/w' } as unknown as PreToolUseInput);
    expect(runs('mkdir src/a')).toBe(true);
    for (const command of ['mkdir src/a > /etc/x', '(mkdir src/a) > /etc/x', '{ mkdir src/a; } > /etc/x', 'mkdir src/a; > /etc/x', 'mkdir src/a <(rm y)']) expect({ command, runs: runs(command) }).toEqual({ command, runs: false });
  });

  it('a folder that the line goes to is followed, also when that line says where its errors go', () => {
    for (const line of ['cd /etc 2>/dev/null && echo x > hosts', 'cd /etc >/dev/null 2>&1; echo x > hosts', '(cd /etc && echo x > hosts) 2>/dev/null', '{ cd /etc; echo x > hosts; } &>/dev/null']) {
      expect({ line, paths: shellPaths(line, '/w', 'linux') }).toEqual({ line, paths: expect.arrayContaining([{ path: '/etc/hosts', access: 'write' }]) });
    }
  });
});

describe('nestedScript', () => {
  it('names the words behind a script too: they are its $1, $2, …', () => {
    expect(nestedScript(['sh', '-c', 'rm "$@"', '_', '/x'])).toBe('rm "$@" _ /x');
    expect(nestedScript(['bash', 'run.sh', '-c', 'x'])).toBeNull();
    expect(nestedScript(['ls', '-c'])).toBeNull();
  });
});
