/**
 * Pure (vscode-free) logic for finding Obsidian-style links in Markdown text
 * and resolving them to files the way Obsidian does.
 *
 * All paths here are POSIX-style absolute paths (as in `vscode.Uri.path`).
 */
import * as path from 'path';

const posix = path.posix;

export type LinkKind = 'wiki' | 'markdown';

export interface ParsedLink {
  kind: LinkKind;
  /** `![[...]]` / `![...](...)` */
  embed: boolean;
  /** Offset (inclusive) of the clickable range in the text. */
  start: number;
  /** Offset (exclusive) of the clickable range in the text. */
  end: number;
  /** Link path without subpath, decoded. Empty string means "this file". */
  linkpath: string;
  /** Heading (`Heading`, `Heading#Sub`) or block (`^id`) reference, without the leading `#`. */
  subpath?: string;
}

/**
 * Replace fenced code blocks and inline code spans with spaces, preserving
 * offsets, so that links inside code are ignored.
 */
export function maskCode(text: string): string {
  const out = text.split('');
  const blank = (from: number, to: number) => {
    for (let i = from; i < to; i++) {
      if (out[i] !== '\n' && out[i] !== '\r') out[i] = ' ';
    }
  };

  // Fenced code blocks (``` or ~~~), line by line.
  let offset = 0;
  let fence: { char: string; len: number } | undefined;
  for (const line of text.split('\n')) {
    const lineEnd = offset + line.length;
    const open = /^ {0,3}(`{3,}|~{3,})/.exec(line);
    if (fence) {
      blank(offset, lineEnd);
      const close = /^ {0,3}(`{3,}|~{3,})\s*$/.exec(line);
      if (close && close[1][0] === fence.char && close[1].length >= fence.len) fence = undefined;
    } else if (open) {
      fence = { char: open[1][0], len: open[1].length };
      blank(offset, lineEnd);
    }
    offset = lineEnd + 1;
  }

  // Inline code spans (on the text with fences already removed).
  const masked = out.join('');
  const re = /(`+)(?!`)[^\n]*?(?<!`)\1(?!`)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(masked))) blank(m.index, m.index + m[0].length);
  return out.join('');
}

function splitSubpath(target: string): { linkpath: string; subpath?: string } {
  const i = target.indexOf('#');
  if (i < 0) return { linkpath: target.trim() };
  const subpath = target.slice(i + 1).trim();
  return { linkpath: target.slice(0, i).trim(), subpath: subpath || undefined };
}

function safeDecode(s: string): string {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
}

/** True if the target looks like an external URL (`https:`, `mailto:`, `obsidian:`...). */
export function isExternal(target: string): boolean {
  // Two+ letter scheme so Windows drive letters (`C:`) don't count.
  return /^[a-zA-Z][a-zA-Z0-9+.-]+:/.test(target) || target.startsWith('//');
}

const WIKI_RE = /(!?)\[\[([^\[\]\n]+?)\]\]/g;
// [text](target "title") — target may be <bracketed> or contain one level of balanced parens.
const MD_RE =
  /(!?)\[((?:[^\[\]\n]|\[[^\[\]\n]*\])*)\]\(\s*(?:<([^<>\n]+)>|((?:[^()\s]|\([^()\s]*\))+))(?:\s+(?:"[^"\n]*"|'[^'\n]*'|\([^()\n]*\)))?\s*\)/g;

/** Find all Obsidian-style links in a Markdown document. */
export function findLinks(text: string): ParsedLink[] {
  const src = maskCode(text);
  const links: ParsedLink[] = [];

  let m: RegExpExecArray | null;
  WIKI_RE.lastIndex = 0;
  while ((m = WIKI_RE.exec(src))) {
    let inner = m[2];
    // `[[note|alias]]`, also `[[note\|alias]]` inside tables.
    const pipe = inner.indexOf('|');
    if (pipe >= 0) inner = inner.slice(0, pipe).replace(/\\$/, '');
    const { linkpath, subpath } = splitSubpath(inner);
    if (!linkpath && !subpath) continue;
    links.push({
      kind: 'wiki',
      embed: m[1] === '!',
      start: m.index,
      end: m.index + m[0].length,
      linkpath,
      subpath,
    });
  }

  MD_RE.lastIndex = 0;
  while ((m = MD_RE.exec(src))) {
    const raw = m[3] ?? m[4];
    // `[` start: malformed nested links like `[x]([url](url))`.
    if (!raw || isExternal(raw) || raw.startsWith('[')) continue;
    const { linkpath, subpath } = splitSubpath(raw);
    if (!linkpath) continue; // pure `#anchor` — the built-in Markdown support handles those.
    const tStart = src.indexOf(raw, m.index + m[0].indexOf('](') + 2);
    const tEnd = tStart + raw.length;
    // Skip anything overlapping a wikilink.
    if (links.some((l) => l.kind === 'wiki' && l.start < tEnd && tStart < l.end)) continue;
    links.push({
      kind: 'markdown',
      embed: m[1] === '!',
      start: tStart,
      end: tEnd,
      linkpath: safeDecode(linkpath),
      subpath: subpath ? safeDecode(subpath) : undefined,
    });
  }

  return links.sort((a, b) => a.start - b.start);
}

export interface FileLookup {
  /** Does a file exist at this exact absolute path? */
  exists(p: string): boolean;
  /** All indexed files whose basename (lower-cased) equals `nameLower`. */
  byName(nameLower: string): Iterable<string>;
}

function hasExtension(p: string): boolean {
  return /\.[A-Za-z0-9]{1,10}$/.test(posix.basename(p));
}

function isWithin(child: string, parent: string): boolean {
  const rel = posix.relative(parent, child);
  return rel === '' || (!rel.startsWith('..') && !posix.isAbsolute(rel));
}

function sharedSegments(a: string, b: string): number {
  const as = a.split('/');
  const bs = b.split('/');
  let n = 0;
  while (n < as.length && n < bs.length && as[n] === bs[n]) n++;
  return n;
}

/** Candidate file names for a link path: `.md` is implied when there's no extension. */
export function candidateNames(linkpath: string): string[] {
  const clean = linkpath.replace(/\\/g, '/');
  return hasExtension(clean) ? [clean, clean + '.md'] : [clean + '.md', clean];
}

/**
 * Resolve a link path relative to the note folder or the vault root only
 * (no vault-wide search).
 */
export function resolveDirect(
  linkpath: string,
  sourcePath: string,
  vaultRoot: string,
  lookup: FileLookup,
): string | undefined {
  if (!linkpath) return sourcePath;
  const sourceDir = posix.dirname(sourcePath);
  for (const name of candidateNames(linkpath)) {
    if (name.startsWith('/')) {
      const abs = posix.join(vaultRoot, name);
      if (lookup.exists(abs)) return abs;
      continue;
    }
    const rel = posix.join(sourceDir, name);
    if (lookup.exists(rel)) return rel;
    const fromRoot = posix.join(vaultRoot, name);
    if (lookup.exists(fromRoot)) return fromRoot;
  }
  return undefined;
}

/**
 * Resolve a link path to a file, following Obsidian's rules:
 *  1. relative to the current note's folder,
 *  2. relative to the vault root,
 *  3. "shortest path when possible": any file in the vault whose path ends
 *     with the link path; if several match, the one closest to the current note.
 *
 * `.md` is implied when the link has no extension. Matching in step 3 is
 * case-insensitive, like Obsidian.
 */
export function resolveLinkPath(
  linkpath: string,
  sourcePath: string,
  vaultRoot: string,
  lookup: FileLookup,
): string | undefined {
  const direct = resolveDirect(linkpath, sourcePath, vaultRoot, lookup);
  if (direct) return direct;

  const sourceDir = posix.dirname(sourcePath);
  for (const name of candidateNames(linkpath)) {
    // Strip leading `/`, `./`, `../` so the remainder can be matched as a path suffix.
    const suffix = posix
      .normalize(name)
      .replace(/^(\.\.?\/|\/)+/, '')
      .toLowerCase();
    if (!suffix || suffix === '.' || suffix === '..') continue;
    const base = posix.basename(suffix);
    const matches: string[] = [];
    for (const p of lookup.byName(base)) {
      if (isWithin(p, vaultRoot) && p.toLowerCase().endsWith('/' + suffix)) matches.push(p);
    }
    if (matches.length) {
      matches.sort((a, b) => {
        const byCloseness =
          sharedSegments(posix.dirname(b), sourceDir) - sharedSegments(posix.dirname(a), sourceDir);
        if (byCloseness) return byCloseness;
        const byDepth = a.split('/').length - b.split('/').length;
        if (byDepth) return byDepth;
        return a < b ? -1 : a > b ? 1 : 0;
      });
      return matches[0];
    }
  }

  // Last resort for stale folder paths (`old/folder/note.md` after a move):
  // fall back to the file name, but only when it is unambiguous.
  for (const name of candidateNames(linkpath)) {
    const base = posix.basename(name).toLowerCase();
    const matches = [...lookup.byName(base)].filter((p) => isWithin(p, vaultRoot));
    if (matches.length === 1) return matches[0];
    if (matches.length > 1) return undefined;
  }
  return undefined;
}

function normalizeHeading(s: string): string {
  return s
    .replace(/[#|^:%\[\]\\*_`]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

/** GitHub-style heading slug, as used in `[x](note.md#my-heading)`. */
export function slugify(s: string): string {
  return s
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s_-]/gu, '')
    .replace(/\s/g, '-');
}

/**
 * Find the 0-based line a subpath points at: `Heading`, `Parent#Child`,
 * `my-heading` (slug) or `^block-id`. Returns undefined if not found.
 */
export function findSubpathLine(text: string, subpath: string): number | undefined {
  const lines = text.split(/\r?\n/);
  const sub = subpath.trim();

  if (sub.startsWith('^')) {
    const id = sub.slice(1).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const re = new RegExp(`(^|\\s)\\^${id}\\s*$`);
    const i = lines.findIndex((l) => re.test(l));
    return i >= 0 ? i : undefined;
  }

  // `A#B#C` → look for C (the last heading in the chain).
  const parts = sub.split('#').filter(Boolean);
  const wanted = parts[parts.length - 1] ?? sub;
  const wantedNorm = normalizeHeading(wanted);
  const wantedSlug = slugify(wanted);

  let inFence = false;
  let slugMatch: number | undefined;
  for (let i = 0; i < lines.length; i++) {
    if (/^ {0,3}(`{3,}|~{3,})/.test(lines[i])) inFence = !inFence;
    if (inFence) continue;
    const m = /^ {0,3}#{1,6}\s+(.*?)\s*#*\s*$/.exec(lines[i]);
    if (!m) continue;
    if (normalizeHeading(m[1]) === wantedNorm) return i;
    if (slugMatch === undefined && slugify(m[1]) === wantedSlug) slugMatch = i;
  }
  return slugMatch;
}
