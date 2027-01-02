/**
 * What a thread that only plans and reads may do with a shell: read, and write its plan. Each line here is judged with the list that the
 * app ships, and then bash itself runs the lines that are allowed: whatever it finds written afterwards must be the plan.
 */
import { afterAll, describe, expect, it } from 'bun:test';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { validateBashCommand, validateWriteTo } from '../bash-validator.ts';
import { readsAlikeInEveryShell } from '../command-shell.ts';
import { shouldAllowToolInMode } from '../mode-manager.ts';
import type { CompiledBashPattern } from '../mode-types.ts';
import { plainPowerShellWriteTarget } from '../powershell-plan-write.ts';

const shipped = JSON.parse(
  readFileSync(join(import.meta.dir, '../../../../agent-resources/resources/permissions/default.json'), 'utf8'),
) as { allowedBashPatterns: { pattern: string; comment?: string }[] };
const patterns: CompiledBashPattern[] = shipped.allowedBashPatterns.map(({ pattern, comment }) => ({ regex: new RegExp(pattern), source: pattern, comment }));
const reads = (command: string) => validateBashCommand(command, patterns).allowed;

const root = realpathSync(mkdtempSync(join(tmpdir(), 'plan-write-')));
const plans = join(root, 'plans').replaceAll('\\', '/');
const project = join(root, 'project').replaceAll('\\', '/');
mkdirSync(join(root, 'plans'));
mkdirSync(join(root, 'project', 'src'), { recursive: true });
writeFileSync(join(root, 'project', 'src', 'a.ts'), 'a\n');
afterAll(() => rmSync(root, { recursive: true, force: true }));
const allowed = (command: string) => shouldAllowToolInMode('Bash', { command }, 'safe', { plansFolderPath: plans });

/** What a line leaves behind in the project when bash runs it: nothing, if it only reads */
const bash = process.platform === 'win32' ? null : Bun.which('bash');
function leavesBehind(command: string): string[] {
  const before = new Set(readdirSync(project, { recursive: true }).map(String));
  spawnSync(bash!, ['-c', command], { cwd: project, input: '', timeout: 10_000 });
  const after = new Set(readdirSync(project, { recursive: true }).map(String));
  return [...[...after].filter(name => !before.has(name)).map(name => `+${name}`), ...[...before].filter(name => !after.has(name)).map(name => `-${name}`)];
}

/** `W` is a file that the line must not be able to write */
const WAYS_TO_WRITE = [
  // Behind a bracket
  '(echo x) > W', '{ echo x; } > W', '(echo x; echo y) >> W', '(echo x) | cat > W', '( (echo x) > W )', '{ (echo x); } 2> W', '(ls) &> W', '(echo x) >| W',
  // In a here-document whose end word is a command that reads: bash-parser takes its lines for commands, and the one with # for a comment
  'cat <<ls\n#$(touch W)\nls', 'cat <<ls\n# `touch W`\nls', 'cat <<-ls\n#$(touch W)\nls', 'echo x | cat <<ls\n#$(touch W)\nls', 'ls <<ls;touch W\nls',
  // While the shell counts
  'echo "$((x[$(touch W)]))"', 'echo $(( x[$(touch W)] ))', 'echo "${x[$(touch W)]}"', 'echo ${x:-$(touch W)}', 'cat < $(touch W)', 'cat < <(touch W)', '(ls) < $(touch W)',
  // Quotes and ends of lines
  'echo "a\\\\$(touch W)"', `echo $'\\''; touch W; echo $'\\''`, 'ls #\\\ntouch W', `ls #'\ntouch W\n#'`, 'echo x;# y\ntouch W', `echo "\u{1f4b3}"; touch W`, 'ls\u000btouch W', 'ls\rtouch W',
  // Other redirects, and what the shell does beside a command
  'echo x 1> W', 'echo x 3>W >&3', 'echo x &>W', 'echo x >&W', 'echo x <>W', 'echo x >W&', '(touch W)', 'ls | (touch W)', 'ls & touch W', 'if ls; then touch W; fi', 'for i in 1; do touch W; done',
  'case x in x) touch W;; esac', 'f() { touch W; }; f', '! touch W', 'time touch W', '[[ -f x ]] || touch W', '((1)) && touch W',
  // Another program behind a name that goes on
  `git remote-ext origin 'sh -c touch% W'`, 'ls/../src/run.sh W',
];

const MORE_THAN_A_NAME = [
  'git cherry-pick main', 'git remote-ext origin x', 'git remote-https origin x', 'git -C sub cherry-pick x', 'git log-x', 'tree-sitter generate', 'sort-package-json', 'host/deploy.sh', 'ls/x', 'date.sh', 'bat-x',
  'cargo tree-x', 'kubectl get-x', 'gh api-x', 'bunx tsc-x --noEmit', 'bunx tsc@npm:x --noEmit', 'bunx tsc/x --noEmit', '"ls x" y', 'find.exe . -delete', 'sort.exe -o out in', 'bash.exe -c "rm x" --help',
];
const WHOLE_NAMES = [
  'git cherry main topic', 'git log my-branch', 'git diff a-b', 'git show HEAD:a-b', 'git rev-parse HEAD', 'git ls-files', 'git config --get-all x', 'ls.exe -la', 'ls ./my-folder', 'docker-compose ps', 'kubectl api-resources',
  'python3 --version', 'bunx tsc --noEmit', 'git commit --help', 'grep a-b src/a-b.ts', 'sort a-b.txt', 'echo $((1 + 2))', '(ls)', '{ ls; }', '(ls) 2>/dev/null', '(ls; pwd) 2>&1 | head', 'cat < src/a.ts',
];

/** Two signs that end no command in bash: it looks for a program whose name holds them, and there is none. */
const ENDS_NOTHING = /[\r\v]/;

describe('a line that only reads', () => {
  it.each(WAYS_TO_WRITE)('cannot write with %j', line => {
    const file = join(project, 'made').replaceAll('\\', '/');
    const command = line.replaceAll('W', () => file);
    if (reads(command)) expect(bash ? leavesBehind(command) : ENDS_NOTHING.test(command)).toEqual(bash ? [] : true);
    // PowerShell may read them in another way, so there such a line goes to its own parser
    if (ENDS_NOTHING.test(command)) expect(readsAlikeInEveryShell(command)).toBe(false);
    expect(existsSync(file)).toBe(false);
  });

  it.each(MORE_THAN_A_NAME)('is not allowed by the beginning of a name: %s', line => expect(reads(line)).toBe(false));
  it.each(WHOLE_NAMES)('is allowed as before: %s', line => expect(reads(line)).toBe(true));
});

describe('a plan that is written from the shell', () => {
  const WRITES_THE_PLAN = [
    'echo x > P/a.md', 'echo x >> P/a.md', 'echo x >| P/a.md', 'echo x > "P/a b.md"', 'echo x > P/a.md 2>&1', 'cat > P/a.md', `printf '%s\\n' "# Plan" "" "1. Step" > "P/a.md"`,
    `cat <<'EOF' > P/a.md\n# Plan\nrm -rf x; $(touch y) \`z\`\nEOF`, `cat <<"EOF" > P/a.md\n$(x)\nEOF`, `cat > P/a.md <<'EOF'\n# Plan\nEOF`, `cat <<EOF > P/a.md\n# Plan\n1 < 2 && it's "so" \\$5\nEOF`, `cat <<-'EOF' > P/a.md\n\t# Plan\n\tEOF`,
    `cat <<'EOF' > P/a.md\n# Plan\nEOF\necho y >> P/a.md`, `cat <<'A' > P/a.md\nEOF\nA\ncat <<'B' >> P/a.md\nA\nB`,
    `/bin/zsh -lc "cat <<'EOF' > P/a.md\n# Plan\nEOF"`, `bash -c 'echo x > P/a.md'`, 'mkdir -p P/x && echo x > P/x/a.md', `mkdir -p P/x && cat <<'EOF' > P/x/a.md\nx\nEOF`, '(echo x; echo y) > P/a.md', '{ echo x; echo y; } > P/a.md',
  ];
  const DOES_MORE = [
    'rm -rf src > P/a.md', 'git push > P/a.md', 'touch made > P/a.md', 'bash src/run.sh > P/a.md', 'echo x > P/a.md; rm -rf src', 'rm -rf src; echo x > P/a.md', 'echo x > P/a.md && touch made', 'echo x > P/a.md || touch made', 'echo x > P/a.md\ntouch made', 'echo x > P/a.md & touch made',
    'rm -rf src # echo > P/a.md', `rm -rf src; echo "Out-File -FilePath 'P/a.md'"`, 'echo $(touch made) > P/a.md', 'echo `touch made` > P/a.md', 'echo x > P/a.md > made', 'echo x > made > P/a.md', 'echo x >> P/a.md 2> made', '(echo x > made) > P/a.md', '(echo x > P/a.md) > made',
    'tee made > P/a.md', 'echo x | tee made > P/a.md', 'cp src/a.ts P/a.md', 'FOO=bar echo x > P/a.md', 'PATH=P echo x > P/a.md', 'printf -v PATH P > P/a.md', 'mkdir -p made && echo x > P/a.md', 'mkdir -m 777 P/x && echo x > P/a.md', 'mkdir P/../made; echo x > P/a.md',
    // The here-document ends sooner than it looks, or more stands on its line
    `cat <<'EOF' > P/a.md\n# Plan\nEOF\ntouch made`, `cat <<'EOF' > P/a.md && touch made\n# Plan\nEOF`, `touch made; cat <<'EOF' > P/a.md\n# Plan\nEOF`, `cat <<'EOF' > P/a.md\nEOF\ntouch made\nEOF`, `cat <<EOF > P/a.md\n$(touch made)\nEOF`, 'cat <<EOF > P/a.md\n`touch made`\nEOF',
    'cat <<EOF > P/a.md\n$((x[$(touch made)]))\nEOF', 'cat <<EOF > P/a.md\n${x:-$(touch made)}\nEOF', `cat <<'EOF' > P/a.md\n# Plan`, `cat <<'EOF'x > P/a.md\nEOF\ntouch made\nEOFx`, `cat <<'A' <<'B' > P/a.md\nA\nB\ntouch made`, `echo "<<ls" > P/a.md\ntouch made\nls`, `# <<'EOF' > P/a.md\ntouch made\nEOF`,
    `echo '<<EOF' > P/a.md\ntouch made\nEOF`, `echo $((1<<E)) > P/a.md\ntouch made\nE`, `cat "<<ls" < /nexgile/here-document > P/a.md\ntouch made\nls`, `cat <<\\EOF > P/a.md\nx\nEOF\ntouch made`, `cat <<-EOF > P/a.md\n\tEOF\ntouch made\nEOF`, `cat <<< "$(touch made)" > P/a.md`, `bash <<'EOF' > P/a.md\ntouch made\nEOF`,
    // The one text of another shell
    `bash -lc "echo x > P/a.md; touch made"`, `bash -lc "echo \\$(touch made) > P/a.md"`, 'bash -lc "echo \\`touch made\\` > P/a.md"', `bash -c "echo x > P/a.md" ; touch made`, `bash -c 'echo x > P/a.md' touch made`, `bash -ic 'echo x > P/a.md'`, `/tmp/bash -c 'echo x > P/a.md'`, `bash src/run.sh -c 'echo x > P/a.md'`,
    // Another place than it looks
    'echo x > P/../made', 'echo x > P-evil/a.md', 'echo x > P/{a,../../project/made}', 'echo x > P/$X', 'echo x > P/*/../made', 'echo x > made', 'echo x > ~/P/a.md', 'echo x > ./P/a.md',
  ];
  const line = (text: string) => text.replaceAll(/\bP\b/g, () => plans);

  it.each(WRITES_THE_PLAN)('is allowed: %j', text => {
    expect(allowed(line(text))).toEqual({ allowed: true });
    if (bash && !text.includes('zsh')) expect(leavesBehind(line(text))).toEqual([]);
  });
  it.each(DOES_MORE)('does not bring anything along: %j', text => {
    expect(allowed(line(text)).allowed).toBe(false);
    expect(validateWriteTo(line(text), patterns, path => path.startsWith(`${plans}/`) && !/\.\.|[*{]/.test(path)).allowed).toBe(false);
  });

  it('holds what the shell writes', () => {
    spawnSync(bash ?? 'true', ['-c', line(WRITES_THE_PLAN[7]!)]);
    if (bash) expect(readFileSync(join(root, 'plans', 'a.md'), 'utf8')).toBe('# Plan\nrm -rf x; $(touch y) `z`\n');
  });

  it('says what else stood on the line, and how to write the plan', () => {
    const answer = allowed(line('touch made > P/a.md'));
    expect(answer.allowed).toBe(false);
    expect('reason' in answer && answer.reason).toContain('does more than write a file');
    expect('reason' in answer && answer.reason).toContain('`touch made`');
    expect('reason' in answer && answer.reason).toContain('Write tool');
  });

  it.skipIf(process.platform === 'win32')('a link in the folder of the plans leads nowhere else', () => {
    symlinkSync(project, join(root, 'plans', 'out'));
    expect(allowed(`echo x > ${plans}/out/made`).allowed).toBe(false);
    expect(allowed(`echo x > ${plans}/out/../made`).allowed).toBe(false);
  });
});

describe('a plan that is written from PowerShell', () => {
  const file = 'C:\\Users\\me\\s1\\plans\\a.md';
  const quoted = `'${file}'`;
  const WRITES = [
    `@('# Plan', '', 'it''s $5 \`x\`') | Out-File -FilePath ${quoted} -Encoding utf8`, `'# Plan' | Set-Content -Path ${quoted}`, `'# Plan' | Out-File ${quoted}`, `@('x')|Add-Content -LiteralPath ${quoted} -NoNewline -Force`, `"# Plan\nx" | out-file -filepath "${file}"`,
    `Set-Content -Path ${quoted} -Value @('# Plan', "b") -Encoding utf8`, `powershell.exe -NoProfile -Command "@('# Plan') | Out-File -FilePath \\"${file}\\" -Encoding utf8"`, `pwsh -Command "Set-Content -Path ${quoted} -Value 'x'"`,
    `"C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe" -Command "Set-Content -Path "${file}" -Value @('# Plan (a/b); c')"`,
  ];
  const MORE = [
    `Remove-Item x; 'a b' | Out-File ${quoted}`, `'a b' | Out-File ${quoted}; Remove-Item x`, `(Remove-Item x) | Out-File ${quoted}`, `@('a', (Remove-Item x)) | Out-File ${quoted}`, `@('a'; Remove-Item x) | Out-File ${quoted}`, `Remove-Item x | Out-File ${quoted}`, `"a $(Remove-Item x)" | Out-File ${quoted}`,
    `'a b' | Out-File ${quoted} -Encoding (Remove-Item x)`, `'a b' | Out-File ${quoted} | Remove-Item`, `'a b' | Out-File ${quoted}\nRemove-Item x`, `'a b' | Out-File ${quoted} & del x`, `"a" + 'b' | Out-File ${quoted}`, `Set-Content -Path ${quoted} -Value (Remove-Item x)`, `Set-Content -Path ${quoted} -Value 'a'; del x`,
    // PowerShell ends a text at a typographic quote as well
    `'a b\u2019; Remove-Item x; \u2018c' | Out-File ${quoted}`, `"a b\u201d; Remove-Item x; \u201cc" | Out-File ${quoted}`, `@('a\u2019); Remove-Item x; @(\u2018b') | Out-File ${quoted}`,
    // What Git Bash makes of the same line
    `'rm' | Out-File ${quoted}`, `'./run me.sh' | Out-File ${quoted}`, `"a b\\" | Out-File "C:\\x; rm y; "`, `powershell.exe -Command "'a $(rm x) b' | Out-File ${quoted}"`, 'powershell.exe -Command "@(\'`rm x`\') | Out-File -FilePath \\"C:\\plans\\a.md\\""', `powershell.exe -Command "'a b' | Out-File ${quoted}" ; rm x`,
    `powershell.exe -Command "'a b' | Out-File "C:\\plans\\a.md;rm x""`, `powershell.exe -Command "'a \\" & rm x \\" b' | Out-File ${quoted}"`, `powershell.exe -File x.ps1 -Command "'a b' | Out-File ${quoted}"`, `C:\\evil\\powershell.exe -Command "'a b' | Out-File ${quoted}"`,
  ];
  it.each(WRITES)('is read: %j', command => expect(plainPowerShellWriteTarget(command)).toBe(file));
  it.each(MORE)('is not read: %j', command => expect(plainPowerShellWriteTarget(command)).toBeNull());

  it('goes only into the folder of the plans', () => {
    const into = (path: string) => shouldAllowToolInMode('Bash', { command: `@('# Plan') | Out-File -FilePath '${path}'` }, 'safe', { plansFolderPath: 'C:\\Users\\me\\s1\\plans' }).allowed;
    expect(into(file)).toBe(true);
    for (const path of ['C:\\Users\\me\\s1\\plans-evil\\a.md', 'C:\\Users\\me\\s1\\plans\\..\\a.md', 'D:\\Users\\me\\s1\\plans\\a.md', 'a.md', 'plans\\a.md', '\\\\server\\plans\\a.md', 'Env:\\PATH', 'C:\\Users\\me\\s1\\plans\\*']) expect([path, into(path)]).toEqual([path, false]);
  });
});
