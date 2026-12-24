# What every bash of a workspace's commands starts with: BASH_ENV of the agent's commands (session-sandbox.ts), and
# /etc/profile.d for the terminal's login shell, whose /etc/profile sets a PATH of its own. The workspace's own helpers
# come first; what a person or the agent installed in the home folder (tool-folders.ts) comes last, so nothing there can
# stand in for a program of the image. The runner itself never has those folders on its PATH.
nexgile_path=":$PATH:"
for nexgile_dir in /app/apps/electron/dist/resources/bin /opt/nexgile/bin; do
  case "$nexgile_path" in *":$nexgile_dir:"*) ;; *) PATH="$nexgile_dir:$PATH" ;; esac
done
for nexgile_dir in .local/bin .cargo/bin go/bin .dotnet .dotnet/tools .bun/bin .pixi/bin .local/share/pnpm; do
  case "$nexgile_path" in *":$HOME/$nexgile_dir:"*) ;; *) PATH="$PATH:$HOME/$nexgile_dir" ;; esac
done
unset nexgile_path nexgile_dir
export PATH
# node-gyp builds native add-ons with the headers of the image's Node.js; a workspace does not reach nodejs.org
export npm_config_nodedir="${npm_config_nodedir:-/opt/node}"
