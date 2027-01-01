#!/bin/bash
# What the SSH server of a person's shells runs for each session (CLI-4, door.mjs): a command, a copy of files, or a shell.
# The server gives a session almost no variables, so the ones of the workspace's terminals come from the door's file.
. /tmp/.nexgile-ssh/env.sh
cd "$NEXGILE_SSH_START" 2>/dev/null || cd "$HOME"
unset NEXGILE_SSH_START
# The prompt says the workspace's name: the machine has the one of its container, which the runner's security profile lets nobody change
export PROMPT_COMMAND="${PROMPT_COMMAND:+$PROMPT_COMMAND; }"'PS1=${PS1//\\[hH]/$NEXGILE_SSH_HOST}'
if [ -n "${SSH_ORIGINAL_COMMAND+set}" ]; then
  command=$SSH_ORIGINAL_COMMAND
  unset SSH_ORIGINAL_COMMAND
  exec /bin/bash -c "$command"
fi
exec /bin/bash -l
