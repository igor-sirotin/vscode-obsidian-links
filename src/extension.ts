import * as vscode from 'vscode';
import * as path from 'path';
import {
  candidateNames,
  findLinks,
  findSubpathLine,
  FileLookup,
  resolveLinkPath,
} from './resolver';

const posix = path.posix;
const FOLLOW_COMMAND = 'obsidianLinks.follow';
const EXCLUDE = '**/{node_modules,.git,.obsidian,.trash}/**';

interface FollowArgs {
  source: string;
  linkpath: string;
  subpath?: string;
}

/**
 * A URI's path with the Windows drive letter lower-cased. VS Code hands out
 * both `/D:/x` and `/d:/x` for the same file, which breaks path comparisons.
 */
function pathOf(uri: vscode.Uri): string {
  return uri.path.replace(/^\/([A-Za-z]):/, (_, d: string) => `/${d.toLowerCase()}:`);
}

/** In-memory index of workspace files, kept up to date by a file watcher. */
class FileIndex implements FileLookup, vscode.Disposable {
  private readonly paths = new Set<string>();
  private readonly names = new Map<string, Set<string>>();
  private readonly disposables: vscode.Disposable[] = [];
  readonly ready: Promise<void>;

  constructor() {
    const watcher = vscode.workspace.createFileSystemWatcher('**/*');
    this.disposables.push(
      watcher,
      watcher.onDidCreate((u) => this.add(u)),
      watcher.onDidDelete((u) => this.remove(u)),
      vscode.workspace.onDidChangeWorkspaceFolders(() => this.rebuild()),
    );
    this.ready = this.rebuild();
  }

  private async rebuild(): Promise<void> {
    const uris = await vscode.workspace.findFiles('**/*', EXCLUDE);
    this.paths.clear();
    this.names.clear();
    for (const u of uris) this.add(u);
  }

  private add(u: vscode.Uri) {
    if (this.paths.has(pathOf(u))) return;
    this.paths.add(pathOf(u));
    const key = posix.basename(pathOf(u)).toLowerCase();
    let set = this.names.get(key);
    if (!set) this.names.set(key, (set = new Set()));
    set.add(pathOf(u));
  }

  private remove(u: vscode.Uri) {
    // A deleted folder only fires one event: drop everything under it too.
    const prefix = pathOf(u).endsWith('/') ? pathOf(u) : pathOf(u) + '/';
    for (const p of [...this.paths]) {
      if (p === pathOf(u) || p.startsWith(prefix)) {
        this.paths.delete(p);
        this.names.get(posix.basename(p).toLowerCase())?.delete(p);
      }
    }
  }

  exists(p: string): boolean {
    return this.paths.has(p);
  }

  byName(nameLower: string): Iterable<string> {
    return this.names.get(nameLower) ?? [];
  }

  dispose() {
    this.disposables.forEach((d) => d.dispose());
  }
}

async function isDirectory(uri: vscode.Uri): Promise<boolean> {
  try {
    return ((await vscode.workspace.fs.stat(uri)).type & vscode.FileType.Directory) !== 0;
  } catch {
    return false;
  }
}

async function isFile(uri: vscode.Uri): Promise<boolean> {
  try {
    return ((await vscode.workspace.fs.stat(uri)).type & vscode.FileType.File) !== 0;
  } catch {
    return false;
  }
}

/**
 * The vault root: the nearest ancestor folder (within the workspace folder)
 * that contains `.obsidian/`, otherwise the workspace folder itself.
 */
async function vaultRootFor(doc: vscode.Uri): Promise<string> {
  const folder = vscode.workspace.getWorkspaceFolder(doc);
  const stop = (folder ? pathOf(folder.uri) : posix.dirname(pathOf(doc)));
  let dir = posix.dirname(pathOf(doc));
  while (true) {
    if (await isDirectory(doc.with({ path: posix.join(dir, '.obsidian') }))) return dir;
    if (dir === stop || dir === '/' || !dir.startsWith(stop)) break;
    dir = posix.dirname(dir);
  }
  return stop;
}

/** Index lookups, falling back to the file system for files outside the index. */
function lookupFor(index: FileIndex, fsFallback: Set<string>): FileLookup {
  return {
    exists: (p) => index.exists(p) || fsFallback.has(p),
    byName: (n) => index.byName(n),
  };
}

/** Collect existing-file facts the index can't know about (excluded/outside-workspace files). */
async function directCandidatesOnDisk(
  source: vscode.Uri,
  linkpath: string,
  vaultRoot: string,
): Promise<Set<string>> {
  const found = new Set<string>();
  if (!linkpath) return found;
  const dir = posix.dirname(pathOf(source));
  for (const name of candidateNames(linkpath)) {
    for (const p of name.startsWith('/')
      ? [posix.join(vaultRoot, name)]
      : [posix.join(dir, name), posix.join(vaultRoot, name)]) {
      if (await isFile(source.with({ path: p }))) found.add(p);
    }
  }
  return found;
}

async function resolve(index: FileIndex, source: vscode.Uri, linkpath: string, knownVaultRoot?: string) {
  await index.ready;
  const vaultRoot = knownVaultRoot ?? (await vaultRootFor(source));
  const onDisk = await directCandidatesOnDisk(source, linkpath, vaultRoot);
  const target = resolveLinkPath(linkpath, pathOf(source), vaultRoot, lookupFor(index, onDisk));
  return { vaultRoot, target: target ? source.with({ path: target }) : undefined };
}

function relativeLabel(uri: vscode.Uri): string {
  return vscode.workspace.asRelativePath(uri, false);
}

class ObsidianLinkProvider implements vscode.DocumentLinkProvider {
  constructor(private readonly index: FileIndex) {}

  async provideDocumentLinks(
    document: vscode.TextDocument,
    token: vscode.CancellationToken,
  ): Promise<vscode.DocumentLink[]> {
    const links = findLinks(document.getText());
    if (!links.length) return [];
    await this.index.ready;
    if (token.isCancellationRequested) return [];

    const createMissing = vscode.workspace
      .getConfiguration('obsidianLinks', document.uri)
      .get<boolean>('createMissingNotes', true);
    const sourceDir = posix.dirname(pathOf(document.uri));
    const vaultRoot = await vaultRootFor(document.uri);
    const result: vscode.DocumentLink[] = [];

    for (const link of links) {
      // Plain relative Markdown links that already point at a real file are
      // handled by VS Code's built-in Markdown support; leave them alone.
      if (
        link.kind === 'markdown' &&
        (await isFile(document.uri.with({ path: posix.join(sourceDir, link.linkpath) })))
      ) {
        continue;
      }

      const { target } = await resolve(this.index, document.uri, link.linkpath, vaultRoot);
      if (!target && !createMissing) continue;

      const args: FollowArgs = {
        source: document.uri.toString(),
        linkpath: link.linkpath,
        subpath: link.subpath,
      };
      const commandUri = vscode.Uri.parse(
        `command:${FOLLOW_COMMAND}?${encodeURIComponent(JSON.stringify([args]))}`,
      );
      const range = new vscode.Range(document.positionAt(link.start), document.positionAt(link.end));
      const dl = new vscode.DocumentLink(range, commandUri);
      const suffix = link.subpath ? ` › ${link.subpath}` : '';
      dl.tooltip = target
        ? `Open ${relativeLabel(target)}${suffix}`
        : `Create note "${candidateNames(link.linkpath)[0]}"`;
      result.push(dl);
    }
    return result;
  }
}

/** Where Obsidian would create a new note, honouring `.obsidian/app.json`. */
async function newNoteLocation(source: vscode.Uri, vaultRoot: string, linkpath: string): Promise<vscode.Uri> {
  const name = candidateNames(linkpath)[0].replace(/^\/+/, '');
  if (name.includes('/')) return source.with({ path: posix.join(vaultRoot, name) });

  let folder = vaultRoot;
  try {
    const raw = await vscode.workspace.fs.readFile(
      source.with({ path: posix.join(vaultRoot, '.obsidian', 'app.json') }),
    );
    const cfg = JSON.parse(Buffer.from(raw).toString('utf8'));
    if (cfg.newFileLocation === 'current') folder = posix.dirname(pathOf(source));
    else if (cfg.newFileLocation === 'folder' && typeof cfg.newFileFolderPath === 'string') {
      folder = posix.join(vaultRoot, cfg.newFileFolderPath);
    }
  } catch {
    // No vault config: Obsidian's default is the vault root.
  }
  return source.with({ path: posix.join(folder, name) });
}

async function openTarget(target: vscode.Uri, subpath?: string) {
  let selection: vscode.Range | undefined;
  if (subpath && target.path.toLowerCase().endsWith('.md')) {
    const text = Buffer.from(await vscode.workspace.fs.readFile(target)).toString('utf8');
    const line = findSubpathLine(text, subpath);
    if (line !== undefined) selection = new vscode.Range(line, 0, line, 0);
  }
  if (selection || target.path.toLowerCase().endsWith('.md')) {
    const editor = await vscode.window.showTextDocument(target, { selection, preview: false });
    if (selection) editor.revealRange(selection, vscode.TextEditorRevealType.AtTop);
  } else {
    // Images, PDFs, canvases... let VS Code pick the right editor.
    await vscode.commands.executeCommand('vscode.open', target);
  }
}

async function follow(index: FileIndex, args: FollowArgs) {
  const source = vscode.Uri.parse(args.source);
  const { vaultRoot, target } = await resolve(index, source, args.linkpath);
  if (target) return openTarget(target, args.subpath);

  const createMissing = vscode.workspace
    .getConfiguration('obsidianLinks', source)
    .get<boolean>('createMissingNotes', true);
  const newUri = await newNoteLocation(source, vaultRoot, args.linkpath);
  if (!createMissing) {
    vscode.window.showWarningMessage(`No file found for link "${args.linkpath}".`);
    return;
  }
  const choice = await vscode.window.showInformationMessage(
    `"${args.linkpath}" doesn't exist yet. Create ${relativeLabel(newUri)}?`,
    { modal: true },
    'Create',
  );
  if (choice !== 'Create') return;
  await vscode.workspace.fs.createDirectory(newUri.with({ path: posix.dirname(newUri.path) }));
  await vscode.workspace.fs.writeFile(newUri, new Uint8Array());
  await openTarget(newUri);
}

export function activate(context: vscode.ExtensionContext) {
  const index = new FileIndex();
  context.subscriptions.push(
    index,
    vscode.languages.registerDocumentLinkProvider({ language: 'markdown' }, new ObsidianLinkProvider(index)),
    vscode.commands.registerCommand(FOLLOW_COMMAND, (args: FollowArgs) => follow(index, args)),
  );
}

export function deactivate() {}
