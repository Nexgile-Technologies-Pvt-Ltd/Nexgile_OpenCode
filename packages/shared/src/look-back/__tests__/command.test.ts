import { describe, expect, it } from 'bun:test'
import { commandWork } from '../command.ts'

const READS = [
  'cat a.ts', 'git diff --stat', 'which bun', 'bun --version', "sed -n '1,40p' a.ts", "grep -rn 'cat > x; rm y' src | head -5", 'gh pr view 4',
  'ls -R src test 2>/dev/null; echo ---; cat package.json; echo ---; git status --short',
  'cat README.md; echo ---; ls docs; for f in docs/*; do echo "== $f"; cat "$f"; done; cat .gitignore',
  'cd /data/x && ls -la && git log --oneline -5 && find . -path ./node_modules -prune -o -type f -print | grep -v \'^./.git/\' | head -50',
  "grep -rn \"cheapest\\|priceOf\" --exclude-dir=.git .", 'cat a > /dev/null', 'find . -name "*.ts" | xargs -n 1 wc -l', 'if [ -f a ]; then cat a; else echo "no > file"; fi',
  'LC_ALL=C sort a.txt 2>&1 | uniq -c', 'git log --format="%h -> %s" > /tmp/log.txt',
]
const WRITES = [
  "cat >> src/prices.ts <<'EOF'\n\n/** x */\nexport function cheapest() {\n  return run(1) && 2\n}\nEOF",
  "cat > a.ts <<EOF\nnpm test\nEOF\ncat a.ts", "sed -i 's/a/b/' a.ts", 'sed -E -i.bak "s/a/b/" a.ts', 'perl -pi -e "s/a/b/" a.ts', 'mkdir -p src && cp a b', 'echo "x" > a.ts', 'printf "%s" x >> a.ts',
  "python3 - <<'EOF'\np='a.ts'\ns=open(p).read()\nopen(p,'w').write(s)\nEOF", 'node -e "require(\'fs\').writeFileSync(\'a\', \'b\')"', 'echo x | tee a.ts', 'cat > a.ts <<EOF\nno end of it',
]
const RUNS = [
  'bun test', 'make', 'cd app && npm test 2>&1 | tail -30', 'npm test > out.log; cat out.log', 'python3 - <<EOF\nprint(1)\nEOF', 'node server.js &', './run.sh', 'time make -j4', 'timeout 60 bun test', 'for i in 1 2; do npm test; done',
  'CI=1 npm test', 'bun test && git status --short', 'sleep 5', 'echo hello', '', 'curl -s http://127.0.0.1:3000 | jq .', 'git commit -m "cat a"', 'env FOO=1 npm test', "bash -c 'cat a'",
]

describe('what a command does', () => {
  it.each(READS)('looks: %s', command => { expect(commandWork(command)).toEqual({ does: 'read', isEdit: false }) })
  it.each(WRITES)('writes: %s', command => { expect(commandWork(command)).toEqual({ does: 'write', isEdit: true }) })
  it.each(RUNS)('runs: %s', command => { expect(commandWork(command)).toEqual({ does: 'run', isEdit: false }) })
  it('knows that files were changed before something ran', () => {
    for (const command of ["cat > a.ts <<'EOF'\nx\nEOF\nbun test", "sed -i 's/a/b/' a.ts && npm test", 'npx prettier --write src', 'npx eslint --fix']) expect(commandWork(command)).toEqual({ does: 'run', isEdit: true })
  })
  it('takes no time over long ones', () => {
    const from = performance.now()
    for (const part of ['<<A\n', "'", '"\\', 'a=', 'x -a ', 'do ', '> ', '-e ', 'node a ', 'timeout -a ', 'xargs -n 1 ']) for (const text of [part.repeat(20_000), ` ${' '.repeat(600)}${part}`.repeat(30)]) commandWork(text)
    expect(performance.now() - from).toBeLessThan(2_000)
  })
})
