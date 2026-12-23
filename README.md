# gemini-desktop-plugins

Standalone external plugins for `gemini-desktop-ctl` (core stays lightweight and decoupled):

- **`gemini-desktop-ctl-tui`** — Interactive Terminal UI for chatting with Gemini Desktop from Orca terminal panes, macOS Terminal, Ghostty, tmux, or SSH.
- **`gemini-desktop-ctl-acp`** — Agent Client Protocol (ACP) JSON-RPC 2.0 stdio server for connecting Gemini Desktop into ACP-compatible native chat UIs (such as Orca Native Chat).

## How Plugin Discovery Works

`gemini-desktop-ctl` automatically discovers any executable named `gemini-desktop-ctl-<name>` in `~/.config/gemini-desktop-ctl/plugins/` or on your `PATH` (the same pattern as `git` and `kubectl` plugins):

```bash
gemini-desktop-ctl plugins   # list installed plugins
gemini-desktop-ctl tui       # launches gemini-desktop-ctl-tui
gemini-desktop-ctl acp       # launches gemini-desktop-ctl-acp
```

## Using with Orca

- **In Orca Terminal:** Open any terminal tab and run `gemini-desktop-ctl tui`.
- **In Orca Native Chat UI (experimental):** Open `Settings → Agents`, pick an ACP-backed slot (e.g. Hermes), and set `Command` to `~/.local/bin/gemini-desktop-ctl-acp`.

## Testing

```bash
npm test
```

## License

MIT
