import { test, describe } from 'node:test';
import * as assert from 'node:assert/strict';
import { findLinks, resolveLinkPath, findSubpathLine, maskCode, FileLookup } from '../../src/resolver';

function lookupOf(files: string[]): FileLookup {
  const set = new Set(files);
  return {
    exists: (p) => set.has(p),
    byName: (n) => files.filter((f) => f.slice(f.lastIndexOf('/') + 1).toLowerCase() === n),
  };
}

function texts(src: string) {
  return findLinks(src).map((l) => ({ ...l, text: src.slice(l.start, l.end) }));
}

describe('findLinks', () => {
  test('markdown short link from the logos roadmap', () => {
    const src =
      '- [ ] [Status: Logos Delivery Integration](2026-status-logos-delivery-integration)\n' +
      '- [ ] [Messaging API — General Availability](2026-messaging-api-ga.md)\n';
    const links = texts(src);
    assert.equal(links.length, 2);
    assert.equal(links[0].kind, 'markdown');
    assert.equal(links[0].linkpath, '2026-status-logos-delivery-integration');
    assert.equal(links[0].text, '2026-status-logos-delivery-integration');
    assert.equal(links[1].linkpath, '2026-messaging-api-ga.md');
  });

  test('wikilinks with alias, heading, block and embed', () => {
    const links = texts(
      'See [[Note A]], [[Note B|alias]], [[Note C#Some Heading]], [[Note D#^abc123]] and ![[pic.png]].',
    );
    assert.deepEqual(
      links.map((l) => [l.linkpath, l.subpath, l.embed, l.text]),
      [
        ['Note A', undefined, false, '[[Note A]]'],
        ['Note B', undefined, false, '[[Note B|alias]]'],
        ['Note C', 'Some Heading', false, '[[Note C#Some Heading]]'],
        ['Note D', '^abc123', false, '[[Note D#^abc123]]'],
        ['pic.png', undefined, true, '![[pic.png]]'],
      ],
    );
  });

  test('same-note heading wikilink', () => {
    const [l] = findLinks('[[#Intro]]');
    assert.equal(l.linkpath, '');
    assert.equal(l.subpath, 'Intro');
  });

  test('escaped pipe inside tables', () => {
    const [l] = findLinks('| [[Note\\|alias]] | x |');
    assert.equal(l.linkpath, 'Note');
  });

  test('markdown link: percent-encoding, angle brackets, titles, anchors', () => {
    const links = findLinks(
      '[a](My%20Note) [b](<Other Note.md>) [c](note "Title") [d](note#Some%20Heading) [e](#local)',
    );
    assert.deepEqual(
      links.map((l) => [l.linkpath, l.subpath]),
      [
        ['My Note', undefined],
        ['Other Note.md', undefined],
        ['note', undefined],
        ['note', 'Some Heading'],
      ],
    );
  });

  test('ignores external URLs', () => {
    assert.deepEqual(findLinks('[a](https://x.com) [b](mailto:a@b.c) [c](obsidian://open?x) [d](//cdn/x)'), []);
    assert.deepEqual(findLinks('[video]([https://x.com/a](https://x.com/a))'), []);
  });

  test('ignores links in code', () => {
    const src = '`[[nope]]` and\n```\n[[nope]] [x](nope)\n```\n~~~md\n[[nope]]\n~~~\n[[yes]]';
    assert.deepEqual(
      findLinks(src).map((l) => l.linkpath),
      ['yes'],
    );
  });

  test('maskCode preserves length', () => {
    const src = 'a `b` c\n```\nd\n```\ne';
    assert.equal(maskCode(src).length, src.length);
  });
});

describe('resolveLinkPath', () => {
  const root = '/vault';
  const files = [
    '/vault/content/messaging/roadmap/index.md',
    '/vault/content/messaging/roadmap/milestones/2026-status-logos-delivery-integration.md',
    '/vault/content/messaging/roadmap/milestones/2026-messaging-api-ga.md',
    '/vault/content/storage/roadmap/milestones/2026-messaging-api-ga.md',
    '/vault/Notes/Note A.md',
    '/vault/Notes/sub/dup.md',
    '/vault/Other/dup.md',
    '/vault/Notes/here.md',
    '/vault/assets/pic.png',
    '/vault/v1.2 notes.md',
    '/elsewhere/outside.md',
  ];
  const lookup = lookupOf(files);
  const src = '/vault/content/messaging/roadmap/index.md';

  test('resolves extensionless short link in a subfolder (the roadmap case)', () => {
    assert.equal(
      resolveLinkPath('2026-status-logos-delivery-integration', src, root, lookup),
      '/vault/content/messaging/roadmap/milestones/2026-status-logos-delivery-integration.md',
    );
  });

  test('prefers the match closest to the current note', () => {
    assert.equal(
      resolveLinkPath('2026-messaging-api-ga.md', src, root, lookup),
      '/vault/content/messaging/roadmap/milestones/2026-messaging-api-ga.md',
    );
    assert.equal(
      resolveLinkPath('2026-messaging-api-ga', '/vault/content/storage/x.md', root, lookup),
      '/vault/content/storage/roadmap/milestones/2026-messaging-api-ga.md',
    );
    assert.equal(resolveLinkPath('dup', '/vault/Notes/here.md', root, lookup), '/vault/Notes/sub/dup.md');
    assert.equal(resolveLinkPath('dup', '/vault/Other/x.md', root, lookup), '/vault/Other/dup.md');
  });

  test('relative, vault-absolute and partial paths', () => {
    assert.equal(resolveLinkPath('../Other/dup', '/vault/Notes/here.md', root, lookup), '/vault/Other/dup.md');
    assert.equal(resolveLinkPath('/Notes/Note A', src, root, lookup), '/vault/Notes/Note A.md');
    assert.equal(resolveLinkPath('Notes/Note A', src, root, lookup), '/vault/Notes/Note A.md');
    assert.equal(resolveLinkPath('sub/dup', src, root, lookup), '/vault/Notes/sub/dup.md');
  });

  test('case-insensitive, attachments, dotted names', () => {
    assert.equal(resolveLinkPath('note a', src, root, lookup), '/vault/Notes/Note A.md');
    assert.equal(resolveLinkPath('pic.png', src, root, lookup), '/vault/assets/pic.png');
    assert.equal(resolveLinkPath('v1.2 notes', src, root, lookup), '/vault/v1.2 notes.md');
  });

  test('stale folder path falls back to a unique file name only', () => {
    assert.equal(resolveLinkPath('/old/place/Note A.md', src, root, lookup), '/vault/Notes/Note A.md');
    assert.equal(resolveLinkPath('wrong/folder/dup', src, root, lookup), undefined); // ambiguous
  });

  test('stays inside the vault and returns undefined when missing', () => {
    assert.equal(resolveLinkPath('outside', src, root, lookup), undefined);
    assert.equal(resolveLinkPath('does-not-exist', src, root, lookup), undefined);
  });

  test('empty linkpath means the current note', () => {
    assert.equal(resolveLinkPath('', src, root, lookup), src);
  });
});

describe('findSubpathLine', () => {
  const doc = [
    '---',
    'title: x',
    '---',
    '# Title',
    '',
    '## Some Heading',
    'text ^block-1',
    '```',
    '## Fake Heading',
    '```',
    '### Child: with *style*',
    'more',
    '- item ^item2',
  ].join('\n');

  test('headings, nested headings and slugs', () => {
    assert.equal(findSubpathLine(doc, 'Some Heading'), 5);
    assert.equal(findSubpathLine(doc, 'some heading'), 5);
    assert.equal(findSubpathLine(doc, 'Title#Some Heading'), 5);
    assert.equal(findSubpathLine(doc, 'some-heading'), 5);
    assert.equal(findSubpathLine(doc, 'Child with style'), 10);
    assert.equal(findSubpathLine(doc, 'Fake Heading'), undefined);
  });

  test('block references', () => {
    assert.equal(findSubpathLine(doc, '^block-1'), 6);
    assert.equal(findSubpathLine(doc, '^item2'), 12);
    assert.equal(findSubpathLine(doc, '^missing'), undefined);
  });
});
