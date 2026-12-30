# Obsidian Style Links for VS Code

Cmd+Click (Ctrl+Click on Windows/Linux) Obsidian-style links in Markdown to open the right file — resolved exactly the way Obsidian does, so notes written in Obsidian (or published with Quartz, Obsidian Publish, etc.) are navigable in VS Code.

```markdown
- [ ] [Status: Logos Delivery Integration](2026-status-logos-delivery-integration)
- [ ] [Messaging API — General Availability](2026-messaging-api-ga.md)

See [[Some Note]], [[Some Note#A Heading|alias]], [[Some Note#^block-id]] and ![[diagram.png]].
```

VS Code on its own can't follow `2026-status-logos-delivery-integration` above: the file has no `.md` extension in the link and lives in a `milestones/` sub-folder, not next to the note. Obsidian finds it anyway — and now so does VS Code.

## Install

From the [VS Code Marketplace](https://marketplace.visualstudio.com/items?itemName=igor-sirotin.obsidian-style-links), or from a terminal:

```sh
code --install-extension igor-sirotin.obsidian-style-links
```

## Features

- **Short Markdown links** — `[text](note)` / `[text](note.md)` where the target is *not* next to the current file.
- **Wikilinks** — `[[note]]`, `[[folder/note]]`, `[[note|alias]]`, embeds `![[image.png]]`.
- **Headings and blocks** — `[[note#Heading]]`, `[[note#Parent#Child]]`, `[[#Heading in this note]]`, `[[note#^block-id]]`, and `[text](note#heading-slug)`; the target opens scrolled to that line.
- **Obsidian's resolution rules**:
  1. relative to the current note's folder,
  2. relative to the vault root (the nearest folder containing `.obsidian/`, otherwise the workspace folder),
  3. anywhere in the vault by file name / path suffix ("shortest path when possible"), case-insensitive. When several files match, the one closest to the current note wins,
  4. as a last resort (a bit more forgiving than Obsidian), by file name alone when exactly one file has that name — so links with a stale folder path still work after notes were moved.
- `.md` is implied when a link has no extension; attachments (`.png`, `.pdf`, `.canvas`, …) open in the matching VS Code editor.
- **Missing notes** — following a link to a note that doesn't exist offers to create it, in the location configured in `.obsidian/app.json` (vault root, current folder, or a fixed folder), just like Obsidian.
- Hover tooltips show where a link goes.
- Links inside code spans and fenced code blocks are ignored; external URLs and ordinary relative links that already work are left to VS Code's built-in Markdown support.
- Works in multi-root workspaces and uses only VS Code file-system APIs, so it also runs in remote (SSH / WSL / Dev Containers) workspaces. The file index is kept up to date as files are created, renamed, or deleted.

## Settings

| Setting | Default | Description |
| --- | --- | --- |
| `obsidianLinks.createMissingNotes` | `true` | Offer to create a note when following a link to a file that doesn't exist. When `false`, unresolved links are not underlined. |

## Development

```sh
npm install
npm run test:unit          # fast, pure resolver tests
npm run test:integration   # runs the extension inside a real VS Code (needs a display; use xvfb-run on Linux)
./scripts/test-integration-docker.sh   # same, inside Docker, for headless machines
npm run package            # builds obsidian-style-links-<version>.vsix
```

Press <kbd>F5</kbd> in VS Code to launch an Extension Development Host.

### Publishing

Publishing a GitHub release whose tag matches `package.json` (`v<version>`) runs `.github/workflows/publish.yml`, which publishes to the VS Code Marketplace with Trusted Publishing (OIDC, no token).

The icon is rendered from `images/icon.svg` with `npm run icon`.

## Links

- Project page: [igorsirotin.dev/projects/obsidian-style-links](https://igorsirotin.dev/projects/obsidian-style-links/)
- Issues: [GitHub](https://github.com/igor-sirotin/vscode-obsidian-links/issues)

## License

[MIT](LICENSE)

*Not affiliated with Obsidian (Dynalist Inc.).*
