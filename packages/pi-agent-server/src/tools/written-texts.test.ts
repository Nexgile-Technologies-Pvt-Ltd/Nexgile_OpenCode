import { expect, test } from 'bun:test';
import { homedir } from 'node:os';
import { resolve } from 'node:path';
import { writtenTexts } from './written-texts';

const CWD = resolve('/work/shop');
const written = (command: string) => writtenTexts(command, CWD);

test('a text in the command goes into a file, in each way to write it', () => {
  for (const command of [
    "cat > menu/a.txt <<'EOF'\ntea\nEOF", 'cat <<EOF > menu/a.txt\ntea\nEOF', 'cat <<-"THE END" >menu/a.txt\n\ttea\n\tTHE END', 'cat << \\EOF > "menu/a.txt"\ntea\nEOF', "cat >| 'menu/a.txt' <<EOF\nEOF",
    "tee menu/a.txt <<'EOF'\ntea\nEOF", "tee menu/a.txt > /dev/null <<'EOF'\ntea\nEOF", "cat <<'EOF' | tee menu/a.txt\ntea\nEOF", "mkdir -p menu && cat > menu/a.txt <<'EOF'\ntea\nEOF",
    "cd menu && cat > a.txt <<'EOF'\ntea\nEOF", "cd '/work' ; cd shop/menu\ncat > ../menu/a.txt <<'EOF'\ntea\nEOF", "if true; then cat > menu/a.txt <<'EOF'\ntea\nEOF\nfi", `cat > ${CWD}/menu/a.txt <<EOF\nEOF`,
    'cd "$HOME" && cat > /work/shop/menu/a.txt <<EOF\nEOF',
  ]) expect([command, written(command)]).toEqual([command, [resolve(CWD, 'menu/a.txt')]]);
  expect(written('cat > ~/a.txt <<EOF\nEOF')).toEqual([resolve(homedir(), 'a.txt')]);
});

test('several in one command, and none of what stands in the texts', () => {
  expect(written("cat > a.sh <<'EOF'\ncat > inside.txt <<'X'\nX\nEOF\ncat > b.txt <<'END'\ncd /elsewhere\nEOF\nEND\ncat > c.txt <<EOF\nEOF")).toEqual(['a.sh', 'b.txt', 'c.txt'].map((name) => resolve(CWD, name)));
  expect(written("grep -c a <<< 'a b'\ncat > a.txt <<EOF\nEOF")).toEqual([resolve(CWD, 'a.txt')]);
});

test('what a program writes, what is added, and what only the shell knows are not in it', () => {
  for (const command of [
    'bun test > log.txt', 'echo "{}" > a.json', "cat >> a.txt <<'EOF'\ntea\nEOF", "tee -a a.txt <<'EOF'\ntea\nEOF", "python3 - <<'EOF' > out.txt\nprint(1)\nEOF", "cat <<'EOF' | sort > a.txt\nb\nEOF",
    'cat > "$FILE" <<EOF\nEOF', 'cat > $FILE <<EOF\nEOF', 'cat > `name` <<EOF\nEOF', 'cd "$DIR" && cat > a.txt <<EOF\nEOF', 'cd - && cat > a.txt <<EOF\nEOF', "cat <<'EOF' 2> errors.txt\nEOF", 'cat a.txt > b.txt', "psql <<< 'select 1' > a.txt", '', 'cat > a.txt',
  ]) expect([command, written(command)]).toEqual([command, []]);
});
