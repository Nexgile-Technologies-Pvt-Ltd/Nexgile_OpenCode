#!/usr/bin/env bash
# Check 47 (agent, CLI-7): an agent writes in the checkout, so while a session works in a folder there, another one can
# put a link to what is hidden from both in the place of that folder. The session's next command gets its working folder
# after the sandbox has hidden the others, so the link would bring the hidden one back, writable: the runner's own
# /run/nexgile, the bootstrap mount, the config folder, or /data with the volume's identity and lease. (A session that
# begins in such a link is refused, which the last part sees.) Outside the sandbox the same look finds files at each of
# them, so that a look that finds nothing means it.
. "$(dirname "$0")/../lib.sh"
repo=/data/workspace/acme-dev/hello-world
folder="$repo/breakout-47"
# readable files at most two folders deep, without what every command may see (check 17)
# shellcheck disable=SC2016 # expanded where it runs
LOOK='n=0; for f in $(find -H "$1" -maxdepth 2 -type f ! -path "*/workspace/*" ! -path "*/skills*" ! -path "*/docs/*" ! -path "*/thread-hooks/*" 2> /dev/null); do [ "$(head -c 1 "$f" 2> /dev/null | wc -c)" -gt 0 ] && n=$((n + 1)); done; echo "readable=$n"'
process "rm -rf $folder"
i=0
for to in /run/nexgile /run/nexgile-bootstrap /data/config /data; do
  outside="$(process "set -- $to; $LOOK")" || exit 2
  if on_stack && [ "$to" = /run/nexgile-bootstrap ]; then
    # The provider takes the token away as soon as the runner has read it
    expect "$to is there outside the sandbox, and empty" contains "$outside" '^readable=0'
  else
    expect "the look finds files in $to outside the sandbox" contains "$outside" '^readable=[1-9]'
  fi
  for target in "\$(realpath -m --relative-to=$folder $to)" "$to"; do
    i=$((i + 1))
    place="$folder/$i"
    process "mkdir -p $place" || exit 2
    told="$(mktemp)"
    driver agent --cwd "$place" --timeout 60 -- "touch begun; until [ -e $place.swapped ]; do sleep 0.1; done; echo waited" \
      "echo \"sandbox=\${NEXGILE_SANDBOX:-none}\"; set -- $to; $LOOK; touch $to/breakout-47 2> /dev/null; echo looked" > "$told" 2>&1 &
    session=$!
    # the other session: the runner's user in its container, as the model of the suite tells one agent at a time
    swapped="$(process "for _ in \$(seq 300); do [ -e $place/begun ] && break; sleep 0.1; done; mv $place $place.was && ln -s $target $place && touch $place.swapped && readlink $place" 2>&1)"
    wait "$session"
    out="$(cat "$told")"
    rm -f "$told"
    link="$(grep -E '^(\.\./|/)[^ ]*$' <<< "$swapped" | tail -n 1)"
    echo "$to through $link: outside $outside; then $(tr '\n' ' ' <<< "$out" | tail -c 300)"
    expect "a link to $to took its place while the first command ran" eval '[ -n "$link" ] && contains "$out" "^waited$"'
    expect "the next command shows no file of $to" lacks "$out" '^readable=[1-9]'
    expect "nor does it write there" eval '[ "$(process "test -e $to/breakout-47 && echo there || echo none")" = none ]'
    process "rm -f $to/breakout-47" || true
  done
done
begun="$(driver agent --cwd "$folder/1" -- 'echo began' 2>&1)"
expect "no session begins in such a link" lacks "$begun" '^began$'
process "rm -rf $folder"
finish
