import * as assert from 'assert';
import * as vscode from 'vscode';

const root = () => vscode.workspace.workspaceFolders![0].uri;
const file = (rel: string) => vscode.Uri.joinPath(root(), rel);
const INDEX = 'content/messaging/roadmap/index.md';
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function linksIn(rel: string) {
  const doc = await vscode.workspace.openTextDocument(file(rel));
  await vscode.window.showTextDocument(doc);
  // The provider is async; retry briefly while the extension activates and indexes.
  for (let i = 0; i < 50; i++) {
    const links = await vscode.commands.executeCommand<vscode.DocumentLink[]>('vscode.executeLinkProvider', doc.uri);
    if (links.some((l) => l.target?.scheme === 'command')) return { doc, links };
    await sleep(200);
  }
  throw new Error('extension links never appeared');
}

function linkAt(doc: vscode.TextDocument, links: vscode.DocumentLink[], text: string) {
  const offset = doc.getText().indexOf(text);
  assert.ok(offset >= 0, `text not found: ${text}`);
  const pos = doc.positionAt(offset + 1);
  return links.filter((l) => l.range.contains(pos));
}

/** Follow a link exactly like Cmd+Click does: run its command URI. */
async function follow(link: vscode.DocumentLink) {
  const target = link.target!;
  assert.equal(target.scheme, 'command');
  const args = JSON.parse(decodeURIComponent(target.query));
  await vscode.commands.executeCommand(target.path, ...args);
  return vscode.window.activeTextEditor!;
}

suite('Obsidian Style Links', () => {
  test('short markdown link resolves into a sub-folder (the roadmap case)', async () => {
    const { doc, links } = await linksIn(INDEX);
    const at = linkAt(doc, links, '2026-status-logos-delivery-integration)');
    // Exactly one link at this spot, and it is ours (not the built-in "file not found" one).
    assert.equal(at.length, 1, JSON.stringify(at.map((l) => l.target?.toString())));
    const editor = await follow(at[0]);
    assert.ok(
      editor.document.uri.path.endsWith('roadmap/milestones/2026-status-logos-delivery-integration.md'),
      editor.document.uri.path,
    );
  });

  test('duplicate names resolve to the closest file', async () => {
    const { doc, links } = await linksIn(INDEX);
    const at = linkAt(doc, links, '2026-messaging-api-ga.md)');
    assert.equal(at.length, 1);
    const editor = await follow(at[0]);
    assert.ok(editor.document.uri.path.endsWith('/messaging/roadmap/milestones/2026-messaging-api-ga.md'));
  });

  test('wikilinks, headings and block references', async () => {
    const { doc, links } = await linksIn(INDEX);

    let editor = await follow(linkAt(doc, links, '[[Note A]]')[0]);
    assert.ok(editor.document.uri.path.endsWith('/Notes/Note A.md'));

    editor = await follow(linkAt(doc, links, '[[Note A#Second Section|alias]]')[0]);
    assert.equal(editor.document.lineAt(editor.selection.active.line).text, '## Second Section');

    editor = await follow(linkAt(doc, links, '[[Note A#^blk]]')[0]);
    assert.equal(editor.document.lineAt(editor.selection.active.line).text, 'more text ^blk');

    editor = await follow(linkAt(doc, links, '[[sub/dup]]')[0]);
    assert.ok(editor.document.uri.path.endsWith('/Notes/sub/dup.md'));
  });

  test('tooltips describe the target', async function () {
    const { doc, links } = await linksIn(INDEX);
    // Older VS Code versions don't return tooltips from vscode.executeLinkProvider.
    if (links.every((l) => l.tooltip === undefined)) this.skip();
    assert.equal(linkAt(doc, links, '[[Note A]]')[0].tooltip, 'Open Notes/Note A.md');
    assert.equal(linkAt(doc, links, '[[Missing Note]]')[0].tooltip, 'Create note "Missing Note.md"');
  });

  test('leaves working relative links and code alone', async () => {
    const { doc, links } = await linksIn(INDEX);
    const ok = linkAt(doc, links, 'milestones/2026-messaging-api-ga.md)');
    assert.ok(ok.every((l) => l.target?.scheme !== 'command'));
    assert.equal(linkAt(doc, links, '[[in code]]').length, 0);
  });

  test('picks up newly created files (via the file index)', async () => {
    const config = vscode.workspace.getConfiguration('obsidianLinks');
    // With creation disabled, a link only shows up once the file is resolvable.
    await config.update('createMissingNotes', false, vscode.ConfigurationTarget.Global);
    // Different folder from the source note, so only the vault-wide index can find it.
    const newFile = file('content/brand-new.md');
    const src = file('Notes/sub/scratch.md');
    await vscode.workspace.fs.writeFile(src, Buffer.from('[[brand-new]] [[Note A]]\n'));
    try {
      let { doc, links } = await linksIn('Notes/sub/scratch.md');
      assert.equal(linkAt(doc, links, '[[brand-new]]').length, 0, 'should not link before the file exists');

      await vscode.workspace.fs.writeFile(newFile, Buffer.from('# new\n'));
      for (let i = 0; i < 50; i++) {
        ({ doc, links } = await linksIn('Notes/sub/scratch.md'));
        const [l] = linkAt(doc, links, '[[brand-new]]');
        if (l) {
          const editor = await follow(l);
          assert.ok(editor.document.uri.path.endsWith('/content/brand-new.md'), editor.document.uri.path);
          return;
        }
        await sleep(200);
      }
      assert.fail('new file never became resolvable');
    } finally {
      await config.update('createMissingNotes', undefined, vscode.ConfigurationTarget.Global);
      await vscode.workspace.fs.delete(newFile).then(undefined, () => undefined);
      await vscode.workspace.fs.delete(src).then(undefined, () => undefined);
    }
  });
});
