import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { cwd, exit, stderr } from 'node:process';

import { createSourceFile, isJSDoc, ScriptTarget, SyntaxKind } from 'typescript';

const root = cwd();
const sourceExtensions = new Set(['.cjs', '.cts', '.js', '.jsx', '.mjs', '.mts', '.ts', '.tsx']);
const ignoredDirectories = new Set(['.git', 'node_modules']);
// Generated output sits at the project root; the same name deeper is source.
const generatedDirectories = new Set([
  '.scratch',
  '.stryker-tmp',
  'artifacts',
  'build',
  'coverage',
  'dist',
  'out',
  'reports',
]);

// The Effect language service reads its directives from raw source text, so one
// takes effect wherever it appears: in a string, mid-comment, or inside a reason.
const effectDirective = /@effect-diagnostics(?:-next-line)?\s(?:[a-zA-Z0-9/]+|\*):/gu;
const effectSuppressionForm = 'use only // @effect-diagnostics-next-line <rule>:off -- <reason>';

async function sourceFiles(target) {
  const entries = await readdir(target, { withFileTypes: true });
  const files = [];

  for (const entry of entries) {
    const entryPath = path.join(target, entry.name);
    if (entry.isDirectory()) {
      if (!ignoredDirectories.has(entry.name) && !(target === root && generatedDirectories.has(entry.name))) {
        files.push(...(await sourceFiles(entryPath)));
      }
    } else if (entry.isFile() && sourceExtensions.has(path.extname(entry.name))) {
      files.push(entryPath);
    }
  }

  return files;
}

function directiveViolation({ type, value }) {
  const isLineComment = type === 'Line';
  const body = value.trim();
  const isOxlintDirective = /^oxlint-(?:disable(?:-line|-next-line)?|enable)(?=\s|$)/u.test(body);
  const isEslintDirective = isLineComment
    ? /^eslint-(?:disable(?:-line|-next-line)?|enable)(?=\s|$)/u.test(body)
    : /^(?:eslint-(?:disable(?:-line|-next-line)?|enable|env)|exported|globals?)(?=\s|$)/u.test(body) ||
      /^eslint\s+[^\s,:]+(?:\s*,\s*[^\s,:]+)*\s*:/u.test(body);

  if (isOxlintDirective) {
    return 'use the shared // eslint-disable-next-line <rule>[, <rule>] -- <reason> form';
  }

  if (isEslintDirective) {
    const match = isLineComment
      ? /^eslint-disable-next-line\s+([^\s,]+(?:\s*,\s*[^\s,]+)*)\s+--\s+(\S.*)$/u.exec(body)
      : null;
    if (match === null) {
      return 'use only // eslint-disable-next-line <rule>[, <rule>] -- <reason>';
    }

    return undefined;
  }

  // TypeScript also honors `/// @ts-…` and a block comment whose last line
  // opens with `@ts-…` after any `/` or `*`.
  const typeDirective = isLineComment
    ? body.replace(/^\/\s*/u, '')
    : value.slice(value.lastIndexOf('\n') + 1).replace(/^[\s/*]*/u, '');
  if (typeDirective.startsWith('@ts-')) {
    return isLineComment && /^@ts-expect-error\s+--\s+\S.*$/u.test(body)
      ? undefined
      : 'use only // @ts-expect-error -- <reason>';
  }

  if (body.startsWith('@effect-diagnostics')) {
    return isLineComment && /^@effect-diagnostics-next-line (?:effect\/)?[a-zA-Z0-9]+:off\s+--\s+\S.*$/u.test(body)
      ? undefined
      : effectSuppressionForm;
  }

  if (/^Stryker\s+(?:disable|restore)(?=\s|$)/u.test(body)) {
    const mutators = isLineComment
      ? /^Stryker disable next-line ([a-zA-Z]+(?:, [a-zA-Z]+)*):\s+\S.*$/u.exec(body)?.[1]?.split(', ')
      : undefined;
    // Stryker reads `all`, in any case, as every mutator.
    return mutators?.every((mutator) => mutator.toLowerCase() !== 'all') === true
      ? undefined
      : 'use only // Stryker disable next-line <mutator>[, <mutator>]: <reason>, naming each mutator';
  }

  return undefined;
}

/**
 * Every comment in the file, found as the trivia before each token of the
 * compiler's syntax tree, so comment-like text inside strings, templates,
 * regular expressions, and JSX text is never mistaken for one.
 */
function commentsIn(source, fileName) {
  const sourceFile = createSourceFile(fileName, source, ScriptTarget.Latest, true);
  const comments = [];
  const visit = (node) => {
    // JSX text holds no comments, even where its text looks like one.
    if (node.kind === SyntaxKind.JsxText) {
      return;
    }
    // A JSDoc node restates a comment that is already the trivia of the token it documents.
    const children = node.getChildren(sourceFile).filter((child) => !isJSDoc(child));
    if (children.length > 0) {
      for (const child of children) {
        visit(child);
      }
      return;
    }

    const trivia = source.slice(node.pos, node.getStart(sourceFile));
    for (const { 0: text, index } of trivia.matchAll(/\/\/[^\n\r\u{2028}\u{2029}]*|\/\*[\s\S]*?\*\//gu)) {
      const start = node.pos + index;
      comments.push({
        line: sourceFile.getLineAndCharacterOfPosition(start).line + 1,
        start,
        type: text.startsWith('//') ? 'Line' : 'Block',
        value: text.startsWith('//') ? text.slice(2) : text.slice(2, -2),
      });
    }
  };
  visit(sourceFile);

  return comments;
}

function violationsFor(source, fileName) {
  const violations = [];

  const commentBodyStarts = new Set();

  for (const comment of commentsIn(source, fileName)) {
    const violation = directiveViolation(comment);
    if (violation !== undefined) {
      violations.push(`${fileName}:${String(comment.line)}: ${violation}`);
    }
    commentBodyStarts.add(comment.start + 2 + comment.value.search(/\S/u));
  }

  for (const { index } of source.matchAll(effectDirective)) {
    if (!commentBodyStarts.has(index)) {
      const line = source.slice(0, index).split('\n').length;
      violations.push(
        `${fileName}:${String(line)}: the Effect language service honors this directive anywhere in the file; ${effectSuppressionForm}`,
      );
    }
  }

  return violations;
}

const violations = [];
for (const file of (await sourceFiles(root)).toSorted()) {
  violations.push(...violationsFor(await readFile(file, 'utf8'), path.relative(root, file)));
}

if (violations.length > 0) {
  stderr.write(`${violations.join('\n')}\n`);
  exit(1);
}
