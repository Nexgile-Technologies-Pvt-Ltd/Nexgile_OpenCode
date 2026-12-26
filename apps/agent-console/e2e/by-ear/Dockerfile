# The browsers of Playwright with Orca, the screen reader of Linux, for `bun run test:by-ear` (docs/agents/console.md). It is no part of what is delivered.
ARG PLAYWRIGHT
FROM mcr.microsoft.com/playwright:v${PLAYWRIGHT}-noble
RUN apt-get update \
  && DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends at-spi2-core dbus-x11 openbox orca speech-dispatcher xvfb \
  && rm -rf /var/lib/apt/lists/*
# Not in the script: the buses start before it, and the one for accessibility gives no events without the screen
ENV DISPLAY=:1 XDG_RUNTIME_DIR=/tmp/runtime GTK_A11Y=atspi NO_AT_BRIDGE=0 ACCESSIBILITY_ENABLED=1 GNOME_ACCESSIBILITY=1
COPY session.sh start-orca.py /by-ear/
CMD ["dbus-run-session", "--", "bash", "/by-ear/session.sh"]
