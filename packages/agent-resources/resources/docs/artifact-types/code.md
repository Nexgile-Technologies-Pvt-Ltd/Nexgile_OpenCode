# Code artifacts (`code`)

A code artifact is source handed over as a deliverable the person keeps: a script, a config file, a module, a query. It opens in a code view with line numbers, a language badge, word wrap, Copy and Download with the right extension.

Code you are changing in the person's project is not an artifact: edit the files. Make a code artifact when the person asks for a file they can keep ("give me a bash script that backs up ~/Documents as a file I can keep") and the code does not belong in the project in front of you.

## Content format

- `content`: the whole source text, exactly as it should be saved. No Markdown fence around it.
- `language`: the language id (`bash`, `python`, `typescript`, `javascript`, `json`, `yaml`, `toml`, `sql`, `go`, `rust`, `powershell`, `dockerfile`, `html`, `css` …). It picks the highlighting and the extension the download is saved with.
- The name is what the file does ("Documents backup script"), not its file name.

## Rules

- **Complete and runnable.** The file runs as saved: a shebang for scripts, imports at the top, no "…" or "rest of the code here".
- **A short header comment** saying what the file does, how to run it and what it needs (for example `Usage: ./backup.sh [destination]`).
- **Safe by default.** Destructive steps ask or have a dry-run flag; paths and secrets come from arguments or environment variables, never written in.
- **One file per artifact.** Several files are several artifacts, or a doc that explains how they fit together.
- **Comments explain why, not what.** Keep them where a reader would otherwise stop.

## Examples

### 1. A backup script (`bash`)

```bash
#!/usr/bin/env bash
# Back up ~/Documents into a dated, compressed archive.
# Usage: ./backup-documents.sh [destination-folder]   (default: ~/Backups)
set -euo pipefail

dest="${1:-$HOME/Backups}"
stamp="$(date +%Y-%m-%d_%H%M)"
mkdir -p "$dest"
tar -czf "$dest/documents-$stamp.tar.gz" -C "$HOME" Documents
echo "Saved $dest/documents-$stamp.tar.gz"
```

### 2. A CI config (`yaml`)

```yaml
# Run the test suite on every push and pull request.
name: test
on: [push, pull_request]
jobs:
  test:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - run: npm ci
      - run: npm test
```

### 3. A query (`sql`)

```sql
-- Monthly active customers for the last 12 months, by plan.
SELECT date_trunc('month', seen_at) AS month,
       plan,
       count(DISTINCT customer_id) AS active_customers
FROM   customer_activity
WHERE  seen_at >= now() - interval '12 months'
GROUP  BY 1, 2
ORDER  BY 1, 2;
```
