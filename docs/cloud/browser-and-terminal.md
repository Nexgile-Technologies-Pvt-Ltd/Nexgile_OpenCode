# The terminal and the Browser panel in the web app

A cloud workspace runs its shells and its browser on the workspace's runner, not on your computer. The web app shows
them in the same panels as the desktop app: the terminal under a chat, and the Browser panel beside it. Both buttons are
in the chat's title bar. They show only when the workspace's runner offers them.

## The terminal

- **Open it** with the terminal button in the chat's title bar, or Ctrl+` (Ctrl+` on a Mac too). The shell starts in the
  chat's folder on the runner. Commands run there, in the workspace's sandbox, with the workspace's network rules.
- **Dev servers the agent starts** get their own tab, named "Nexgile: <command>", and the panel opens on it.
- **After a dropped connection**, the page says it is reconnecting. Once it is back, each terminal shows the runner's copy
  of its screen. What was printed meanwhile is there, once.
- **Links.** Only `http:` and `https:` links open when you click them. A link to an address inside the workspace
  (`localhost`, `127.0.0.1`, `[::1]` or `0.0.0.0`, such as a dev server's) opens in the chat's Browser panel, because your
  own browser cannot reach the runner. Any other address opens in a new tab of your browser.
- **Output is text.** Whatever a program prints, markup included, shows as written and never runs in the page.
- **Shortcuts your browser keeps.** Your browser keeps Ctrl+W, Ctrl+T and Ctrl+N (Cmd+W, Cmd+T and Cmd+N on a Mac) for
  itself and never passes them to the page, so they cannot reach the shell. While the terminal has the keyboard and its
  shell runs, closing the tab asks first.
- **Copy and paste.** With text selected, Ctrl+C copies it (Cmd+C on a Mac); Ctrl+Shift+V pastes (Cmd+V on a Mac). Your
  browser may ask once whether the page may read the clipboard.

## Addresses inside the workspace

A dev server in the workspace listens on the runner, for example on `http://localhost:3000`. Clicking that address, in
the terminal, in a chat or on a thread app's Open, opens it in the chat's Browser panel, where the runner's browser
reaches the sandbox that runs the server. Where the runner has no Browser panel, a notice says the address is inside the
workspace, and nothing opens.

The runner's browser reaches the dev servers the workspace starts as dev servers: the ones the agent starts (each in its
own terminal tab, "Nexgile: <command>"), a thread's app and a project's Run. A server you start yourself in the
terminal's shell, for example with `npm run dev &`, runs in the shell's own sandbox, which the browser does not reach:
its address opens in the Browser panel, and the panel says that nothing listens on that port. Ask the agent to start it
as a dev server instead.

On the local stack (`NEXGILE_DEV_RUNNERS=provider`), the runner's browser has no network until RUN-09's egress gateway
is started for runner containers (#501): every page, a dev server's too, answers "The browser has no network gateway in
this workspace."
