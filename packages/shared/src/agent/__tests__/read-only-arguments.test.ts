/**
 * The Plan level's read-only list against the options that write or run a program (issue #1116): the
 * commands are judged with the patterns the app ships, permissions/default.json.
 */
import { describe, expect, it } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { validateBashCommand } from '../bash-validator.ts';
import type { CompiledBashPattern } from '../mode-types.ts';
import { getUnsafeAwkProgramReason } from '../read-only-arguments.ts';

const shipped = JSON.parse(
  readFileSync(join(import.meta.dir, '../../../../agent-resources/resources/permissions/default.json'), 'utf8'),
) as { allowedBashPatterns: { pattern: string; comment?: string }[] };
const patterns: CompiledBashPattern[] = shipped.allowedBashPatterns.map(({ pattern, comment }) => ({ regex: new RegExp(pattern), source: pattern, comment }));
const allowed = (command: string) => validateBashCommand(command, patterns).allowed;

const CHANGING = [
  // awk
  `awk '{print > "out"}' f`, `awk '{print >> "out"}' f`, `awk '{ print $1, $2 > $3 ".txt" }' f`, `awk '{printf("%s", $1) > "out"}' f`,
  `awk 'BEGIN{print "x"\n > "y"; print "a",\n "b" > "out"}'`, `awk -i inplace '{print}' f`, `awk -f prog.awk f`, `gawk --fil=prog.awk f`,
  `awk 'BEGIN{c="id"; print "x" | c}'`, `awk 'BEGIN{printf "x" |& "sh"}'`, `awk 'BEGIN{"id" | getline}'`, `gawk '@load "filefuncs"; BEGIN{}' f`,
  `gawk 'BEGIN{f="system"; @f("id")}'`, `gawk -o out '{print}' f`, `gawk --pretty-print=out '{print}'`, `awk -v x=1 '{print > "out"}' f`,
  `gawk -e '{print > "out"}' f`, `awk 'BEGIN{system("id")}'`,
  // A quote in a pattern must not hide what follows it
  `awk '/"/ {print > "out"}' f`, `awk '{ if (1) /"/; print > "out"; if (1) /"/; }' f`, `awk '/[]/]"/ {print > "out"} /"/' f`,
  `awk '/[[:alpha:]/"]/ {print > "out"} /"/' f`, `awk '{ x = "\\\\"; print > "out" }' f`, `awk '# it"s\n{print > "out"} # "' f`,
  // find, fd, rg and the others that search
  'find . -fprint out', 'find . -fprintf out %p', 'find . -fls out', 'find . -exec rm {} +', 'fd -x rm', 'fd . --exec rm', 'fd -HX rm',
  'rg --pre ./tool.sh x', 'rg x --hostname-bin=./tool.sh', 'ag --pager ./tool x', 'ack --pager=./tool x', `fzf --bind 'start:execute(touch x)'`, 'fzf --preview ./tool',
  // Pagers and viewers
  'bat --pager=./tool f', 'bat cache --build', 'less -o out f', 'less --log-file=out f', `less '+!touch x' f`, 'man -P ./tool ls', 'man --pager=./tool ls',
  'tree -o out', 'tree -ao out', 'file -C -m magic',
  // A second name is the file that is written
  'uniq in out', 'uniq -f 1 in out', 'python -m json.tool in out',
  // Data tools
  `yq -i '.a = 1' f.yaml`, `yq -Pi f.yaml`, `yq eval --inplace '.a = 1' f.yaml`, `yq -s .name f.yaml`, 'xq -i . f', 'xmllint --output out f.xml', 'xmllint --shell f.xml',
  'sort -o out in', 'sort --outp=out in', 'sort --compress-prog=./tool in', 'sed -n --in-pl p f',
  // A sed script is read command by command: an address with the letter s or y in it hides no command behind it
  `sed -n '/s/w/etc/x' f`, `sed -n '/s/w/tmp/x\n/s/w/b/p' f`, `sed -n '\\,s,w out' f`, `sed -n 's/[/]/w/' f`, `sed -n '/a/,/b/w out' f`, `sed -n '1e touch x' f`, `sed -n '1!{p;w out\n}' f`,
  `sed -n 's/a/b/gw out' f`, `sed -n 's/a/b/;s/c/touch x/e' f`, `sed -n '1r /etc/shadow' f`,
  // The machine
  'date -s 2020-01-01', 'date --set=2020-01-01', 'date 010100002030', 'hostname night', 'ip link set eth0 down', 'ip addr add 10.0.0.1/8 dev eth0', 'ip route del default', 'ifconfig eth0 down',
  // git
  'git branch -D main', 'git branch night', 'git branch -v night', 'git branch -m old new', 'git branch --edit-description', 'git branch -u origin/main', 'git tag v9', 'git tag -d v9', 'git tag -a v9 -m x',
  'git remote add x y', 'git remote remove origin', 'git remote set-url origin y', 'git reflog expire --all', 'git history reword HEAD~2', `git ls-remote --upload-pack=./tool .`,
  'git grep --open=./tool x', 'git -C sub branch -D main',
  // Packages and compilers
  'npm audit fix', 'npm audit --fix', 'pnpm audit --fix', 'pip list --log out', 'pip --help --python ./tool list', 'go list -toolexec ./tool ./...', 'go list -mod=mod -m all', 'cargo metadata --config x.toml',
  'tsc --noEmit --generateTrace out', 'tsc --noEmit false', 'bunx tsc --init --noEmit', 'docker compose config -o out', 'docker compose config --output=out',
  // Another server gets the sign-in of the cluster, and another settings file can name a program
  'kubectl get pods --kubeconfig x', 'kubectl get pods --server=x', 'kubectl get pods -s x', 'kubectl get pods -sx', 'kubectl get pods -As x', 'kubectl logs x -fs y', 'kubectl describe pod x --kuberc=x', 'kubectl version --kubeconfig=x --help',
  'kubectl logs x --profile=cpu --profile-output=y', 'kubectl get pods --cache-dir=y', 'kubectl cluster-info dump --output-directory=out',
  // The app's own tools
  'markitdown f.docx -o out.md', 'pdf-tool extract f.pdf -o out.txt', 'doc-diff a b --output out',
  // --help says nothing about what comes before it
  `bash -c 'touch x' --help`, `sh -c "rm x" --help`, 'python tool.py --help', 'python3 -c "print(1)" -h', 'node tool.js --help', './tool --help', 'rm -rf x --help', 'rm x -h', 'touch x -h', 'chown me f -h',
  // A question for help that first runs something: in a container, a tool of the module, a script of the project
  'docker compose run web tool --help', 'docker compose exec web tool --help', 'docker container exec web tool --help', 'go tool x --help', 'yarn build --help', 'yarn test --help', 'yarn workspace app build --help', 'yarn workspaces foreach build --help',
  'pnpm build --help', 'pnpm start --help', 'pnpm recursive exec x --help', 'dotnet tool run x --help',
  // ruby goes on after it said its version
  'ruby -v tool.rb', `ruby -v -e 'x'`, 'ruby --version -e x', 'node --version tool.js', 'python3 --version tool.py', 'yarn -v build', 'bun -v run build',
  // One letter of a long option is enough for GNU programs
  'sort --o=out in', 'sort --o out in', 'sed --i -n p f', 'sed -n --i=.bak p f', 'date --s=2020-01-01',
  // Connections and logs
  'ss -K dst 10.0.0.1', 'ss -tK', 'ss --kill', 'ss --k', 'ss -D out', 'ss -tD out', 'ss --diag=out', 'pip list --local-log out', 'pip list --local-l=out', `yq --security-enable-system-operator '.a = system("x")' f.yaml`,
  'shutdown -h', 'env touch x --help', 'sudo rm x --help', 'npm run build --help', 'docker run image --help', 'make build --help', 'git commit -m x --help',
];

const READING = [
  'ss -tanp', 'ss -f inet -F filter.txt', 'ss --family=inet --no-header', 'ruby -v', 'ruby --version', 'node -v', 'python3 --version', 'java -version', 'sort --r in', 'sort --key=2 in', 'pip list --local',
  'yarn add --help', 'yarn run --help', 'yarn workspaces --help', 'pnpm install --help', 'docker compose run --help', 'docker compose exec --help', 'go tool --help', 'dotnet tool --help', 'npm exec --help',
  `awk '{print $1}' f`, `awk -F: '$3 > 100 { print $1 }' /etc/passwd`, `awk -F ',' -v min=3 'NR > min && $2 >= 7 { n++ } END { print n, (n > 3) }' f`, `awk 'NR==1, /x>y/ { print FILENAME ": " $0 }' a b`,
  `awk '{ print ($1 > $2) ? "a" : "b" }' f`, `awk '{ printf "%s\\n", $1 / 2 }' f`, `awk '/^[[:space:]]*#/ { next } { total += $2 } END { print total / NR }' f`, `awk 'length > 80 { print FILENAME ":" FNR; } # long > lines' f`,
  `awk '{ if ($1 > 3) print $1; else print "less" > "/dev/stderr" }' f`, `awk '{ a[$1 > 2]++ } END { for (k in a) print k, a[k] }' f`, `awk '$1 ~ /"/ || $2 > 1' f`, `awk "NR>1 {print \\$2}" f`,
  `find . -name '*.py' -newer x -print`, 'fd -e py -t f rules', 'fd --exclude node_modules x', 'rg -n --pretty x src', `rg -g '!x' --pre-glob '*.pdf' x`, 'ag -l x', 'bat --paging=never f', 'less f', 'less +12 f', 'man ls', 'man 5 crontab',
  'tree -L 2 -I node_modules', 'file -b f', 'file f1 f2 f3', 'uniq -c', 'uniq -f 1 in', 'python -m json.tool in', `yq '.a' f.yaml`, `yq -o json -P e '.a' f.yaml`, 'xmllint --noout f.xml', `xmllint --xpath '//a' f.xml`,
  'sort -k 2 -t : f', 'sort -rn f1 f2', `sed -n '1,20p' f`, `sed -n '/directly/,/^$/p' f`, `sed -n '/files/,/^};/{/yes/!p}' f`, `sed -n ':a;N;$!ba;s/\\n/ /gp' f`,
  `sed -n -E 's/[[:space:]]+$//;s|/usr|/opt|gp' f`, `sed -n '1~2d;/x/I,+3{=;p};$!{h;d}' f`, `sed -n 'y/abc/xyz/;p # note\n5q1' f`, 'date', `date -d 'yesterday' +%F`, 'date -u', `date -j -f %Y 2020 +%s`, 'hostname', 'hostname -I', 'ip addr', 'ip addr show eth0', 'ip route get 1.1.1.1', 'ifconfig', 'ifconfig eth0',
  'git branch', 'git branch -a', 'git branch -vv', `git branch --list 'night/*'`, 'git branch --contains HEAD~3', 'git branch -r --sort=-committerdate', 'git branch --show-current', 'git --no-pager branch --merged main',
  'git tag', `git tag -l 'v1.*'`, 'git tag --points-at HEAD', 'git tag -n5', 'git remote -v', 'git remote show origin', 'git remote get-url origin', 'git reflog', 'git reflog show main', 'git ls-remote origin', 'git log --oneline --author x', 'git diff --stat',
  'kubectl get pods', 'kubectl get pods -A -o wide', 'kubectl logs x -n shop -f --since=1h', 'kubectl describe pod x --context prod', 'kubectl get -fservice.yaml', 'kubectl get pods -lapp=shops', 'kubectl config view',
  'npm audit', 'npm audit --json', 'npm ls --depth 0', 'pip list --outdated', 'go list ./...', 'go list -m all', 'cargo metadata --no-deps', 'tsc --noEmit -p tsconfig.json', 'bunx tsc --noEmit', 'docker compose config', 'docker logs -f x', 'kubectl get pods -o yaml',
  'markitdown f.docx', 'pdf-tool extract f.pdf', 'doc-diff a b',
  'rm --help', 'tar --help', 'python3 --help', 'git commit --help', 'docker compose up --help', 'npm run --help', 'ls -h', 'ls --help', 'du -sh x', 'df -h', 'psql -h',
];

describe('Plan level: what a reading command writes through its options', () => {
  for (const command of CHANGING) it(`refuses ${JSON.stringify(command)}`, () => expect(allowed(command)).toBe(false));
});

describe('Plan level: what only reads stays allowed', () => {
  for (const command of READING) it(`allows ${JSON.stringify(command)}`, () => expect(validateBashCommand(command, patterns)).toMatchObject({ allowed: true }));
});

describe('getUnsafeAwkProgramReason', () => {
  it('says what the program does', () => {
    expect(getUnsafeAwkProgramReason('{print > "out"}')).toBe('awk print > writes to a file');
    expect(getUnsafeAwkProgramReason('BEGIN{system("id")}')).toBe('awk system() executes arbitrary shell commands');
    expect(getUnsafeAwkProgramReason('BEGIN{print "x" | "sh"}')).toBe('awk print-to-command pipes execute external commands');
    expect(getUnsafeAwkProgramReason('$1 > 3')).toBeNull();
  });
});
