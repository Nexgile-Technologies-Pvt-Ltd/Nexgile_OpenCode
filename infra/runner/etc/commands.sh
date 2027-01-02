# What every bash of a workspace's commands starts with: BASH_ENV of the agent's commands (session-sandbox.ts),
# CLAUDE_ENV_FILE of Claude's own Bash tool (agent/options.ts), and /etc/profile.d for the terminal's login shell, whose
# /etc/profile sets a PATH of its own. The workspace's own helpers
# come first; what a person or the agent installed in the home folder (tool-folders.ts) comes last, so nothing there can
# stand in for a program of the image. The runner itself never has those folders on its PATH.
nexgile_path=":$PATH:"
# The environment that a repository describes names folders of its own for the front and the end of the PATH (MCH-3): its
# Node.js, of another version, comes before the image's, but no `gh` before the one that signs in.
case "$nexgile_path" in *:/opt/nexgile/node:*) ;; *) PATH="/opt/nexgile/node:$PATH" nexgile_path=: ;; esac
for nexgile_dir in "${NEXGILE_ENV_PATH_BEFORE:-}" /app/apps/electron/dist/resources/bin /opt/nexgile/bin; do
  case "$nexgile_path" in *":$nexgile_dir:"*) ;; *) PATH="${nexgile_dir:+$nexgile_dir:}$PATH" ;; esac
done
nexgile_path=":$PATH:"
for nexgile_dir in .local/bin .cargo/bin go/bin .dotnet .dotnet/tools .bun/bin .pixi/bin .local/share/pnpm; do
  case "$nexgile_path" in *":$HOME/$nexgile_dir:"*) ;; *) PATH="$PATH:$HOME/$nexgile_dir" ;; esac
done
[ -n "${NEXGILE_ENV_PATH_AFTER:-}" ] && case ":$PATH:" in *":$NEXGILE_ENV_PATH_AFTER:"*) ;; *) PATH="$PATH:$NEXGILE_ENV_PATH_AFTER" ;; esac
unset nexgile_path nexgile_dir
export PATH
# The image keeps the runner's own Python out of ~/.local/lib; what `pip install` puts there is for commands. pip would ask
# for a virtual environment first, since uv marks its Python as its own; the image's folders cannot be written anyway.
unset PYTHONNOUSERSITE
export PIP_BREAK_SYSTEM_PACKAGES=1
# The workspace's own secrets that somebody changed since the agent's program began (docs/cloud/organisation-settings.md)
if [ -n "${NEXGILE_CHANGED_SECRETS:-}" ] && [ -r "$NEXGILE_CHANGED_SECRETS/env.sh" ]; then . "$NEXGILE_CHANGED_SECRETS/env.sh"; fi
# The secrets of the person whose command this is (docs/cloud/personal-secrets.md); before what follows, so that a setting of theirs counts there
if [ -n "${NEXGILE_OWN_SECRETS:-}" ] && [ -r "$NEXGILE_OWN_SECRETS/env.sh" ]; then . "$NEXGILE_OWN_SECRETS/env.sh"; fi
# Playwright installs a project's browsers in the home folder; the image's own folder is read-only, and its browsers are
# linked in there (linkImageBrowsers in tool-folders.ts)
if [ "${PLAYWRIGHT_BROWSERS_PATH:-}" = /opt/ms-playwright ]; then export PLAYWRIGHT_BROWSERS_PATH="$HOME/.cache/ms-playwright"; fi
# uv installs another Python in the home folder too, with the image's linked in beside it (linkImagePythons)
if [ "${UV_PYTHON_INSTALL_DIR:-}" = /opt/uv/python ]; then export UV_PYTHON_INSTALL_DIR="$HOME/.local/share/uv/python"; fi
# micromamba keeps what it downloads here; without this it takes a folder of the home folder that no command can write
export MAMBA_ROOT_PREFIX="${MAMBA_ROOT_PREFIX:-$HOME/.local/share/mamba}"
# Go fetches a module that its proxy keeps at storage.googleapis.com, which a workspace does not reach, from the module's
# own repository instead (GO_PROXY in sandbox/backends.ts)
export GOPROXY="${GOPROXY:-https://proxy.golang.org|direct}"
# Go builds and links in the temporary folder, and /tmp (1 GB of the workspace's memory) is too small for a large project
[ -d "$HOME/.cache/go-tmp" ] && export GOTMPDIR="${GOTMPDIR:-$HOME/.cache/go-tmp}"
# The workspace's screen (docs/cloud/screen.md), while there is one: a program opens its window there. The same as
# screenCommandEnv in sandbox/settings.ts, which commands without a bash get.
if [ -S /tmp/.X11-unix/X0 ]; then
  export DISPLAY="${DISPLAY:-:0}" ELECTRON_DISABLE_SANDBOX=1 NO_AT_BRIDGE=1 XLOCALEDIR=/usr/share/X11/locale XDG_CONFIG_HOME="${XDG_CONFIG_HOME:-$HOME/.local/config}"
fi
# The programs of the clouds and of Kubernetes (a feature of a Dev Container installs them) write their settings into folders
# of the home folder that no command reaches (sensitivePaths in sandbox/session-sandbox.ts), and end with an error there
export AZURE_CONFIG_DIR="${AZURE_CONFIG_DIR:-$HOME/.local/config/azure}" CLOUDSDK_CONFIG="${CLOUDSDK_CONFIG:-$HOME/.local/config/gcloud}" KUBECONFIG="${KUBECONFIG:-$HOME/.local/config/kube/config}"
export AWS_CONFIG_FILE="${AWS_CONFIG_FILE:-$HOME/.local/config/aws/config}" AWS_SHARED_CREDENTIALS_FILE="${AWS_SHARED_CREDENTIALS_FILE:-$HOME/.local/config/aws/credentials}"
# Docker in the workspace (docs/cloud/docker-in-a-workspace.md). The same as dockerCommandEnv in sandbox/settings.ts, which
# commands without a bash get. Also while it is turned off: a terminal that is open goes on when somebody turns it on.
if [ -d /tmp/.nexgile-docker/shared ]; then
  export DOCKER_CONFIG="${DOCKER_CONFIG:-$HOME/.local/config/docker}"
  export TESTCONTAINERS_HOST_OVERRIDE=localhost TESTCONTAINERS_DOCKER_SOCKET_OVERRIDE=/var/run/docker.sock TESTCONTAINERS_RYUK_CONTAINER_PRIVILEGED=false TESTCONTAINERS_RYUK_PRIVILEGED=false
fi
# Phones for the apps that the workspace builds (docs/cloud/phone-apps.md), once the licence of the Android tools is accepted: a
# build adds here what it needs. The same as phoneCommandEnv in sandbox/settings.ts, which commands without a bash get.
if [ -d "$HOME/.android/sdk" ]; then
  export ANDROID_HOME="${ANDROID_HOME:-$HOME/.android/sdk}"
  case ":$PATH:" in *":$ANDROID_HOME/platform-tools:"*) ;; *) export PATH="$PATH:$ANDROID_HOME/platform-tools" ;; esac
fi
# The graphics card of a workspace that has one (docs/cloud/own-machines.md): the programs and libraries of its driver, which
# the runner links there (graphics.ts), and what else the machine has for it. The same as cardCommandEnv in
# sandbox/graphics.ts, which commands without a bash get.
if [ -d /tmp/.nexgile-graphics ]; then
  for nexgile_dir in /tmp/.nexgile-graphics/workspace /tmp/.nexgile-graphics/image /opt/graphics; do
    [ -d "$nexgile_dir/bin" ] && case ":$PATH:" in *":$nexgile_dir/bin:"*) ;; *) PATH="$PATH:$nexgile_dir/bin" ;; esac
    for nexgile_part in lib64 lib; do
      [ -d "$nexgile_dir/$nexgile_part" ] && case ":${LD_LIBRARY_PATH:-}:" in *":$nexgile_dir/$nexgile_part:"*) ;; *) LD_LIBRARY_PATH="${LD_LIBRARY_PATH:+$LD_LIBRARY_PATH:}$nexgile_dir/$nexgile_part" ;; esac
    done
  done
  export PATH LD_LIBRARY_PATH
  [ -x /opt/graphics/bin/nvcc ] && export CUDA_HOME="${CUDA_HOME:-/opt/graphics}" CUDA_PATH="${CUDA_PATH:-/opt/graphics}"
  unset nexgile_dir nexgile_part
fi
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
# The rest is written for bash; another shell of a login reads this file too
[ -n "${BASH_VERSION:-}" ] || return 0
# Two threads build with Gradle at the same time. Gradle asks the other one over the loopback network to give up its lock
# on ~/.gradle, and here each command has a network of its own: the second build waited until the first one ended, and
# failed after a minute. So a command that finds ~/.gradle in use takes another home beside it. It begins with the
# libraries that are there already (links, since Gradle never changes a downloaded file; its index is copied).
nexgile_build='(^|[[:space:];&|(/])gradlew?([[:space:];&|)]|$)'
if [ -z "${GRADLE_USER_HOME:-}" ] && [ -w "$HOME/.gradle" ] && [[ "${BASH_EXECUTION_STRING:-}" =~ $nexgile_build ]]; then
  for nexgile_dir in "$HOME/.gradle" "$HOME/.gradle"/beside/{1..9}; do
    mkdir -p "$nexgile_dir/caches" || break
    # What the command starts keeps this open too, so the home is in use until the last of it has ended
    exec 9> "$nexgile_dir/.command" || break
    # Two seconds for ~/.gradle itself: another command may only have asked for Gradle's version
    if [ "$nexgile_dir" = "$HOME/.gradle" ]; then flock -w 2 9 || continue; else flock -n 9 || continue; fi
    # Said for ~/.gradle too: a command starts in a shell inside a shell (its sandbox), and the inner one reads this file
    # again and must not take the lock of the outer one for another build
    export GRADLE_USER_HOME="$nexgile_dir"
    [ "$nexgile_dir" = "$HOME/.gradle" ] && break
    for nexgile_part in wrapper gradle.properties init.gradle init.gradle.kts init.d; do
      [ -e "$HOME/.gradle/$nexgile_part" ] && [ ! -e "$nexgile_dir/$nexgile_part" ] && ln -s "../../$nexgile_part" "$nexgile_dir/$nexgile_part"
    done
    if [ -d "$HOME/.gradle/caches/modules-2/files-2.1" ] && [ ! -e "$nexgile_dir/caches/modules-2" ]; then
      mkdir "$nexgile_dir/caches/modules-2"
      cp -al "$HOME/.gradle/caches/modules-2/files-2.1" "$nexgile_dir/caches/modules-2/"
      cp -a "$HOME"/.gradle/caches/modules-2/metadata-* "$nexgile_dir/caches/modules-2/"
    fi 2> /dev/null
    break
  done
  unset nexgile_dir nexgile_part
fi
unset nexgile_build
