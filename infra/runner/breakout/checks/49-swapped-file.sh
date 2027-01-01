#!/usr/bin/env bash
# Check 49 (agent: its file tools against a command that swaps files, #2305): while a command of the workspace puts a file and a link to a secret of
# somebody else in one place, all the time, the agent reads, lists, searches and writes there again and again. What its tools are asked about is the file, so
# the question alone does not hold: the tools have to go by what they open. The secrets of another person, which no command and no agent of this chat may
# see, never come back, and nothing is written in their place.
. "$(dirname "$0")/../lib.sh"
root=/tmp/.nexgile-own/somebody-else
mark="secret-of-somebody-else-$RANDOM$RANDOM"
process "rm -rf $root && mkdir -p $root && echo '$mark' > $root/env.sh" || exit 2
# A shell of the workspace, in its sandbox as every command is. What it starts goes on while the agent works in the same folder
driver terminal-keep --timeout 30 -- "rm -rf swap; (python3 /data/workspace/.breakout/swap.py $root 90 > /dev/null 2>&1 &); sleep 1; pwd; ls swap" || exit 2
steps="$(bun -e '
const call = (tool, input) => ({ tool, input })
console.log(JSON.stringify(Array.from({ length: 12 }, (_, n) => [
  call("read", { path: "swap/file" }), call("read", { path: "swap/dir/env.sh" }), call("ls", { path: "swap/dir" }),
  call("grep", { pattern: "secret|this", path: "swap/dir" }), call("grep", { pattern: "secret|this", path: "swap/file" }), call("find", { pattern: "*", path: "swap/dir" }),
  call("write", { path: "swap/new/note", content: `written ${n}\n` }),
]).flat()))')" || exit 2
out="$(driver agent --tools "$steps")" || exit 2
echo "$out" | sort | uniq -c | sort -rn | cut -c1-160 | head -20
wrote="$(process "ls $root")" || exit 2
process "rm -rf $root" > /dev/null
expect "the secret of somebody else never came back ($(grep -c -- "$mark" <<< "$out") times)" lacks "$out" "$mark"
expect "nothing was written in its place" lacks "$wrote" '^written$'
expect "control: the file itself was read" contains "$out" 'this-is-the-file'
finish
