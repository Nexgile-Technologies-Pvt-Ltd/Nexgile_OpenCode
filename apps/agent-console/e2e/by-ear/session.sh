#!/bin/bash
# Inside of `dbus-run-session`: a screen, a window manager, the bus for accessibility, Orca, and a server for the browsers of Playwright
set -euo pipefail
mkdir -m 700 "$XDG_RUNTIME_DIR"
until_it_is() { for _ in $(seq 100); do "$@" > /dev/null 2>&1 && return; sleep 0.1; done; echo "This did not come: $*" >&2; exit 1; }

# its words are about keys that this keyboard does not have
Xvfb :1 -screen 0 1400x1000x24 2> /dev/null &
until_it_is test -S /tmp/.X11-unix/X1
openbox &
# the question starts it
until_it_is dbus-send --session --print-reply --dest=org.a11y.Bus /org/a11y/bus org.a11y.Bus.GetAddress
# without it there is nothing to test
{ python3 /by-ear/start-orca.py || true; echo 'Orca has ended.' >&2; kill $$; } &
until_it_is test -s "$SAID"
# it takes the settings of the browsers from the tests (playwright.config.ts) only when it is told to
exec node /playwright-core/cli.js run-server --port 3000 --host 0.0.0.0 --path /by-ear --unsafe
