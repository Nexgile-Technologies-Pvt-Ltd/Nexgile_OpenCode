import { describe, expect, it } from 'bun:test';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import shipped from '../../../../agent-resources/resources/permissions/default.json';
import { getPowerShellRefusal, type PowerShellNode } from '../powershell-rules.ts';
import { isPowerShellAvailable } from '../powershell-validator.ts';

const patterns = shipped.allowedBashPatterns.map(({ pattern, comment }) => ({ regex: new RegExp(pattern), source: pattern, comment }));

const REFUSED: Record<string, string[]> = {
  'a cmdlet that writes or runs': [
    'Get-Date; Remove-Item x', 'Get-Date\nRemove-Item x', 'Get-Content x | Out-File y', 'Get-Content x | Tee-Object y', 'Get-Content x | Set-Clipboard',
    'Get-Process | Stop-Process', 'Find-Module x | Install-Module', 'Find-Package x -ForceBootstrap', 'New-Object IO.StreamWriter x', 'Set-Variable x 5',
    'Invoke-Command -ScriptBlock {1}', 'Get-Item-Evil x', 'Get-Date; sal ls rm; ls x',
  ],
  'a cmdlet inside another part of the line': [
    'Get-Content (Remove-Item x)', 'Test-Path (New-Item y)', 'if ($true) { Remove-Item x }', 'if (Test-Path x) { Get-Content x } else { Remove-Item x }',
    'if (Test-Path x) { Get-Content x } elseif (Remove-Item x) { 1 }', '@(Remove-Item x) | Select-Object y', '@(Get-Date; Remove-Item x)', '@{a=(Remove-Item x)}',
    '"$(Remove-Item x)"', 'Get-Date -Format (Remove-Item x)', 'Get-Content x -ErrorAction (Remove-Item x)', '$x[(Remove-Item y)]', ',(Remove-Item x)',
    '-join (Remove-Item x)', '!(Remove-Item x)', 'Get-Date && Remove-Item x', 'Get-Date || Remove-Item x', '$true ? (Remove-Item x) : 1',
    'begin { Remove-Item x } end { Get-Date }', `Get-Date; ${'('.repeat(21)}Remove-Item x${')'.repeat(21)}`, `Get-Date; ${'('.repeat(60)}Remove-Item x${')'.repeat(60)}`,
  ],
  'a statement that has no rule': [
    'foreach ($i in 1) { Remove-Item x }', 'while ($true) { Remove-Item x }', 'do { Remove-Item x } while ($false)', 'for (;;) { Remove-Item x }', 'switch (1) { 1 { Remove-Item x } }',
    'try { Remove-Item x } catch {}', 'function f { Remove-Item x }; f', 'Get-Date; trap { Remove-Item x }', 'return Remove-Item x', 'throw (Remove-Item x)',
    'param($x = (Remove-Item y)); Get-Date', 'dynamicparam { Remove-Item x } end { Get-Date }', 'using namespace System.IO; Get-Date', '#requires -Modules x',
    'class A { A() { Remove-Item x } }; Get-Date', 'exit',
  ],
  'a script block': [
    'Get-ChildItem | Where-Object { Remove-Item y }', 'Get-ChildItem | ForEach-Object { $_.Delete() }', 'Get-ChildItem | Sort-Object { Remove-Item x }', 'Format-Table @{e={Remove-Item x}}',
    "Select-Object @{n='x';e={Remove-Item x}}", 'Get-ChildItem | Sort-Object -Property:@{e={Remove-Item x}}', 'Measure-Command { Remove-Item x }', '@{a={Remove-Item x}}',
    "[regex]::Replace('a','b',{Remove-Item x})", "'a' -replace 'b',{Remove-Item x}", 'Get-Content x | & { Remove-Item y }', 'Get-Content x | . { Remove-Item y }',
    'Get-Date; & "rm" x', 'Get-Date; . ./evil.ps1',
  ],
  'a method that writes, or that is not known': [
    'Get-Date; [IO.File]::Delete("x")', 'Get-Date; [IO.File]::WriteAllText("x","y")', "[IO.File]::Create('x')", '[System.IO.Path]::GetTempFileName()', '(Get-Item x).Delete()',
    "(Get-Item a).Replace('b','c')", "(Get-Item a | Select-Object -First 1).CopyTo('b')", "[scriptblock]::Create('rm x').Invoke()", "[Environment]::SetEnvironmentVariable('a','b')",
    "[Diagnostics.Process]::Start('calc')", "'x'.GetType().Assembly.GetType('System.IO.File').GetMethod('Delete')", '$x?.Delete()', '$x::Delete()', "$x.$('Delete')()", "$x.'Delete'()",
    '$x."$y"()', 'Get-ChildItem | ForEach-Object Delete', 'Get-ChildItem | ForEach-Object -MemberName Delete', 'ForEach-Object -MemberName:Delete', 'Get-Process | ForEach-Object Kill',
    'Get-ChildItem | % Delete', 'Get-Item x | ForEach-Object MoveTo y', 'ForEach-Object $x',
  ],
  'a conversion that opens a file or finds a type': [
    "[IO.StreamWriter]'x'", "'x' -as [IO.StreamWriter]", "[type]'System.IO.File'", "[IO.DirectoryInfo]'x'",
  ],
  'a variable that changes what comes after': [
    '$x = 5', "${env:PATH} = 'x'", "$env:PATH = 'x'; git status", '$x.Foo = 1', 'Get-Date; $x++', 'Get-Content x -OutVariable PATH', 'Get-Content x -ov PATH', 'Get-Content x -OutV PATH',
    'gc x -pv y', 'Get-Content x -ErrorVariable:(Remove-Item y)',
  ],
  'a file behind an arrow': ['Get-Content x > y', 'git log *> x', 'git log 2>&1 3>x', "'a' > x", 'Get-Date >> x'],
  'a line that runs on by itself': ['Get-Date &', 'Get-Date & git push'],
  'a program that does more than read': [
    'Get-Date; git branch -D main', 'find . -delete | Select-Object x', 'Get-Date; find . -exec rm {} +', 'git diff --output=x | Select-Object x', 'rg --pre ./evil x | Select-Object -First 1',
    'gh api repos/x/y -X DELETE | Select-Object x', 'sort -o x y | Select-Object x', "sed -n 'w x' f | Select-Object x", 'Get-Date && git push', 'Get-Date; git cherry-pick x',
    'Get-Date; ruby -v evil.rb', 'Get-Date; evil.exe x --help', 'Get-Date; ./evil.ps1 --help', "Get-Date; bash -c 'rm x' --help", 'cmd /c del x', 'powershell -c "rm x"', 'GIT push', 'host/x.ps1',
  ],
  'a word that the program gets in another way than it looks': [
    `git log '--format=a" --output=x "b'`, "git log 'a b\\' ' --output=f '", "sed -n '' 'w x'", 'git log @args', 'git log $x', 'git log (Get-Content x)', 'git log a,b', 'git --% log --output=x',
    'git log --% --output=x', 'git log "--output=x"', 'git log --out`put=x', 'git log --out"put"=x', "sort -'o' x y", "npm ls 'a&calc'", "yarn why 'x|y'",
  ],
  // PowerShell takes the quotes of a printed text for quotes too
  'a text that ends earlier than it looks': ['Get-Content \'a\u2019; Remove-Item x; \u2018b\'', 'Get-Content \u201ca\u201d; Remove-Item x', "@'\nGet-Date\n'@\nRemove-Item x"],
  'a line that PowerShell itself cannot read': ['Get-Date; @"', 'Get-Content `', 'Get-Date <# x', "'rm' x"],
};

const ALLOWED = [
  'Get-ChildItem | Sort-Object Length | Select-Object -First 5', 'Get-ChildItem -Recurse -Filter *.ts | Select-Object FullName', 'Get-Content x | Select-String "foo"', 'Get-Content x 2>&1',
  'Get-Process | Sort-Object CPU -Descending | Select-Object -First 5 | Format-Table Name, CPU', '(Get-Item x).Length', '(Get-Content x | Measure-Object -Line).Lines',
  'Get-Content "$env:USERPROFILE\\x"', 'Get-Date -Format "yyyy-MM-dd"', '$PSVersionTable.PSVersion', 'Get-Content x -TotalCount 20; Get-Content y', 'Get-Date; git log --oneline -5',
  '(Get-Date).ToString("yyyy")', '(Get-Date).AddDays(-1)', '(Get-Content package.json -Raw | ConvertFrom-Json).dependencies.react', 'Get-ChildItem | Group-Object Extension | Select-Object Count, Name',
  'Test-Path x; Test-Path y', 'Get-Content x | Select-Object -Index (10..20)', 'Get-Content x | Where-Object Length -gt 5', 'if (Test-Path x) { Get-Content x }', "[IO.Path]::Combine('a','b')",
  "(Get-Item a).Name.Replace('b','c')", "[Environment]::GetEnvironmentVariable('PATH')", "[regex]::Replace('a','b','c')", "'a' -replace 'b','c'", "'{0}' -f (Get-Date)", '"a $x b"', '@(1,2,3)',
  '@{a=1;b=(Get-Date)}', "[int]'5'", 'ForEach-Object ToString', "git log --format='%h ' -5", 'git log -p -- src', 'git log > $null', "rg 'foo|bar' src", 'npm ls a', 'cat x | Sort-Object', 'get-content x',
  'Get-Date # rm x', 'Get-Content "a`"; Remove-Item x; `"b"', "Get-Content 'a''; Remove-Item x; ''b'",
];

/** The trees of all lines from one start of PowerShell: each start takes up to a second */
function treesOf(lines: string[]): { ast?: PowerShellNode; parseErrors?: unknown[] }[] {
  const folder = mkdtempSync(join(tmpdir(), 'powershell-trees-'));
  try {
    const [script, input, output] = ['all.ps1', 'lines.json', 'trees.txt'].map(name => join(folder, name)) as [string, string, string];
    writeFileSync(input, JSON.stringify(lines));
    writeFileSync(script, `param([string]$Parser, [string]$In, [string]$Out)
$lines = [IO.File]::ReadAllText($In) | ConvertFrom-Json
$trees = foreach ($line in $lines) { & $Parser -Command $line }
[IO.File]::WriteAllLines($Out, [string[]]$trees)`);
    const shell = ['pwsh', 'powershell'].find(name => spawnSync(name, ['-NoProfile', '-NonInteractive', '-Command', 'exit 0']).status === 0)!;
    const run = spawnSync(shell, ['-NoProfile', '-NonInteractive', '-File', script, '-Parser', join(import.meta.dir, '..', 'powershell-parser.ps1'), '-In', input, '-Out', output], { encoding: 'utf8' });
    if (run.status !== 0) throw new Error(`PowerShell did not read the lines: ${run.stdout}${run.stderr}`);
    return readFileSync(output, 'utf8').split(/\r?\n/).filter(Boolean).map(line => JSON.parse(line));
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
}

describe.skipIf(!isPowerShellAvailable())('lines of PowerShell, read by PowerShell itself', () => {
  const lines = [...Object.values(REFUSED).flat(), ...ALLOWED];
  let trees: ReturnType<typeof treesOf> | undefined;
  const refusalOf = (line: string) => {
    trees ??= treesOf(lines);
    expect(trees).toHaveLength(lines.length);
    const tree = trees[lines.indexOf(line)]!;
    return tree.parseErrors?.some(Boolean) ? 'not read' : getPowerShellRefusal(tree.ast, patterns);
  };
  for (const [what, refused] of Object.entries(REFUSED)) {
    describe(`refuses ${what}`, () => {
      it.each(refused)('%s', line => { expect(refusalOf(line)).not.toBeNull(); }, 60_000);
    });
  }
  describe('lets what only reads run', () => {
    it.each(ALLOWED)('%s', line => { expect(refusalOf(line)).toBeNull(); }, 60_000);
  });
});

// Without PowerShell: trees as the parser script gives them
describe('a tree of PowerShell', () => {
  const word = (Value: string): PowerShellNode => ({ Type: 'StringConstantExpressionAst', Text: Value, Value });
  const command = (...words: (string | PowerShellNode)[]): PowerShellNode => ({ Type: 'CommandAst', Text: '', CommandElements: words.map(one => typeof one === 'string' ? word(one) : one), Redirections: [] });
  const line = (...PipelineElements: PowerShellNode[]): PowerShellNode => ({
    Type: 'ScriptBlockAst', EndBlock: { Type: 'NamedBlockAst', Statements: [{ Type: 'PipelineAst', PipelineElements }] },
  });
  const isAllowed = (tree: PowerShellNode | undefined) => getPowerShellRefusal(tree, patterns) === null;

  it('runs when each part of it only reads', () => {
    expect(isAllowed(line(command('Get-Content', 'x')))).toBe(true);
    expect(isAllowed(line(command('git', 'log'), command('Sort-Object')))).toBe(true);
    expect(isAllowed(line(command('git', 'push')))).toBe(false);
    expect(isAllowed(line(command('Get-Content', 'x'), command('Remove-Item')))).toBe(false);
  });

  it('does not run with a part that the script cut off or does not know', () => {
    expect(isAllowed(undefined)).toBe(false);
    expect(isAllowed(line(null as unknown as PowerShellNode))).toBe(false);
    expect(isAllowed(line({ Type: 'SomethingNewAst', Text: 'x' }))).toBe(false);
    expect(isAllowed(line(command('Get-Content', { Type: 'SomethingNewAst', Text: 'x' })))).toBe(false);
    expect(isAllowed(line(command('Get-Content', { Type: 'ParenExpressionAst', Text: '(…)' })))).toBe(false);
    expect(isAllowed({ ...line(command('Get-Date')), Other: true })).toBe(false);
  });

  it('holds a cmdlet on the read-only list back all the same', () => {
    const everything = [{ regex: /^/, source: '^', comment: 'all' }];
    expect(getPowerShellRefusal(line(command('Get-Foo', 'x')), everything)).toBeNull();
    expect(getPowerShellRefusal(line(command('Remove-Item', 'x')), everything)).not.toBeNull();
    expect(getPowerShellRefusal(line(command('iex', 'x')), everything)).not.toBeNull();
  });
});
