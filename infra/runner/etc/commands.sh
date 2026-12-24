# What every bash of a workspace's commands starts with: BASH_ENV of the agent's commands (session-sandbox.ts),
# CLAUDE_ENV_FILE of Claude's own Bash tool (agent/options.ts), and /etc/profile.d for the terminal's login shell, whose
# /etc/profile sets a PATH of its own. The workspace's own helpers
# come first; what a person or the agent installed in the home folder (tool-folders.ts) comes last, so nothing there can
# stand in for a program of the image. The runner itself never has those folders on its PATH.
nexgile_path=":$PATH:"
for nexgile_dir in /app/apps/electron/dist/resources/bin /opt/nexgile/bin /opt/nexgile/node; do
  case "$nexgile_path" in *":$nexgile_dir:"*) ;; *) PATH="$nexgile_dir:$PATH" ;; esac
done
for nexgile_dir in .local/bin .cargo/bin go/bin .dotnet .dotnet/tools .bun/bin .pixi/bin .local/share/pnpm; do
  case "$nexgile_path" in *":$HOME/$nexgile_dir:"*) ;; *) PATH="$PATH:$HOME/$nexgile_dir" ;; esac
done
unset nexgile_path nexgile_dir
export PATH
# The image keeps the runner's own Python out of ~/.local/lib; what `pip install` puts there is for commands. pip would ask
# for a virtual environment first, since uv marks its Python as its own; the image's folders cannot be written anyway.
unset PYTHONNOUSERSITE
export PIP_BREAK_SYSTEM_PACKAGES=1
# Playwright installs a project's browsers in the home folder; the image's own folder is read-only, and its browsers are
# linked in there (linkImageBrowsers in tool-folders.ts)
if [ "${PLAYWRIGHT_BROWSERS_PATH:-}" = /opt/ms-playwright ]; then export PLAYWRIGHT_BROWSERS_PATH="$HOME/.cache/ms-playwright"; fi
# uv installs another Python in the home folder too, with the image's linked in beside it (linkImagePythons)
if [ "${UV_PYTHON_INSTALL_DIR:-}" = /opt/uv/python ]; then export UV_PYTHON_INSTALL_DIR="$HOME/.local/share/uv/python"; fi
# Go fetches a module that its proxy keeps at storage.googleapis.com, which a workspace does not reach, from the module's
# own repository instead (GO_PROXY in sandbox/backends.ts)
export GOPROXY="${GOPROXY:-https://proxy.golang.org|direct}"
# Go builds and links in the temporary folder, and /tmp (1 GB of the workspace's memory) is too small for a large project
[ -d "$HOME/.cache/go-tmp" ] && export GOTMPDIR="${GOTMPDIR:-$HOME/.cache/go-tmp}"
# Java reads no proxy variable. Most commands come with these options (javaProxyOptions in sandbox/backends.ts); Claude's
# own sandbox sets the variables only.
if [ -n "${HTTPS_PROXY:-}" ] && [ "${JAVA_TOOL_OPTIONS#*proxyHost}" = "${JAVA_TOOL_OPTIONS:-}" ]; then
  nexgile_proxy="${HTTPS_PROXY#*://}"
  nexgile_proxy="${nexgile_proxy##*@}"
  nexgile_proxy="${nexgile_proxy%%/*}"
  JAVA_TOOL_OPTIONS="-Dhttp.proxyHost=${nexgile_proxy%:*} -Dhttp.proxyPort=${nexgile_proxy##*:} -Dhttps.proxyHost=${nexgile_proxy%:*} -Dhttps.proxyPort=${nexgile_proxy##*:} -Dhttp.nonProxyHosts=localhost|127.*|[::1] -Daether.transport.http.useSystemProperties=true -Daether.connector.http.useSystemProperties=true ${JAVA_TOOL_OPTIONS:-}"
  export JAVA_TOOL_OPTIONS
  unset nexgile_proxy
fi
