# patchbay

An AI coder that is connected to your live web page and your files. Works with HTML, CSS, JavaScript, React, TypeScript and anything else with a dev server.

You run one connector in your project. Then either chat in patchbay itself, or use Claude Code, Claude, Codex, Cursor, VS Code or Gemini CLI over MCP. The AI sees the elements on screen, the React component and file each one comes from, the console and network requests. It edits your files, watches the page reload and checks its work.

## Start it

Needs Node 22.18 or newer.

```sh
npm install
npm run build
npm start          # http://localhost:4000
```

The built-in chat needs an Anthropic API key, and uses it for everyone with an account on your server. MCP works without one.

```sh
ANTHROPIC_API_KEY=... npm start
```

## Connect a project

1. Sign up, press **Get my command** and run it in your project folder. It looks like this:
   `npx -y http://localhost:4000/connect-….tgz --token … --app 5173`
2. `--app` is your dev server's port. Leave it out for plain HTML, and patchbay serves the folder and reloads it when files change.
3. Open the address it prints (http://localhost:7331). It's your own page, now connected.

## Connect an AI app

```sh
claude mcp add --transport http patchbay http://localhost:4000/mcp
```

Other apps are on the `/mcp` page. They log in through your browser with OAuth.

| Tools | |
|---|---|
| Page | `page_tree` `inspect_element` `run_js` `read_console` `read_network` |
| Files | `list_files` `read_file` `search_files` `edit_file` `write_file` `delete_file` |
| Safety | `recent_changes` `undo_change` `run_check` |
| Memory | `save_script` `find_scripts` `remember` |
| Other | `status` `lookup_docs` (MDN and npm) |

## What an AI can reach

- Only the folder you ran the connector in. Never `.env` files, private keys or `.git`.
- It can run any JavaScript in the connected page, with whatever that page is logged in to.
- It runs `package.json` scripts only if you add `--allow-scripts`.
- It can edit code your dev server runs, including config files. Treat it like any coding agent: connect AI apps you trust, and use git.
- **Access** in the app lists every connector and AI app, and removes them.

## Settings

| Variable | Default | |
|---|---|---|
| `PUBLIC_URL` | `http://localhost:4000` | The address people use. Has to be https if it isn't localhost. |
| `HOST`, `PORT` | `127.0.0.1`, `4000` | Use `HOST=0.0.0.0` behind a proxy that handles https. |
| `DATA_DIR` | `data` | Where the SQLite database lives. |
| `SIGNUPS` | on | `off` closes sign-ups. |
| `PATCHBAY_MODEL` | newest Opus | Model for the built-in chat. |

Run it as one process: live connections are kept in memory.

## Work on it

`server/tools.ts` has every tool, shared by the chat and MCP. `connector/` is what runs next to a project, `web/` is the site.

`npm run typecheck` and `npm test`. The test drives a real React app, connector, browser and MCP client; set `CHROMIUM` to a Chromium or Chrome program if it can't find one.
