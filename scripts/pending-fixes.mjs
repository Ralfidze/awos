#!/usr/bin/env node
// One line for the /awos:spec report: how many fixes landed on the default
// branch since the project last triaged its fixes, and how many candidates
// that triage left undecided. It is a count, not a judgment: /evals:triage
// (the evals plugin) blames each fix and shows which of them repaired code
// that a spec produced.
//
// Prints nothing when there is nothing to say (no git, no context/spec, no
// fix since the last triage and no candidate it left undecided). Never fails the caller: every error ends in a
// silent exit 0.
//
// Usage: node pending-fixes.mjs [<repo>]
//
// The two patterns and the exclude list are the ones the evals plugin's
// `find` uses (plugins/evals/scripts/evals.mjs); a lint keeps them equal.

import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const FIX = /(^|[^a-z])(fix(es|ed)?|bug ?fix|hotfix|regression)([^a-z]|$)/i;
const TOOLING =
  /agent-config|\bci\b|github actions|dependabot|renovate|eslint/i;
// Paths that are not product code: specs, docs, agent config, lockfiles.
const EXCLUDE = [
  ':(exclude)context/**',
  ':(exclude).claude/**',
  ':(exclude).awos/**',
  ':(exclude,glob)**/*.md',
  ':(exclude,glob)**/package-lock.json',
  ':(exclude,glob)**/pnpm-lock.yaml',
  ':(exclude,glob)**/yarn.lock',
  ':(exclude,glob)**/*.lockfile',
  ':(exclude,glob)**/*.snap',
];

function main() {
  const repo = path.resolve(process.argv[2] || '.');
  const git = (...a) =>
    execFileSync('git', ['-C', repo, ...a], {
      encoding: 'utf8',
      maxBuffer: 1 << 26,
      stdio: ['ignore', 'pipe', 'ignore'],
    });
  const tryGit = (...a) => {
    try {
      return git(...a);
    } catch {
      return '';
    }
  };

  let branch = tryGit('symbolic-ref', '--short', 'refs/remotes/origin/HEAD')
    .trim()
    .replace(/^origin\//, '');
  if (!branch || !tryGit('rev-parse', '--verify', '-q', branch))
    branch =
      ['main', 'master'].find((b) =>
        tryGit('rev-parse', '--verify', '-q', b)
      ) || tryGit('rev-parse', '--abbrev-ref', 'HEAD').trim();
  if (!branch) return;

  // The window starts where the last triage ended, or at the first spec.
  let state = null;
  try {
    state = JSON.parse(
      fs.readFileSync(path.join(repo, 'context/evals/state.json'), 'utf8')
    );
  } catch {
    // no triage yet
  }
  const mark =
    state &&
    tryGit(
      'rev-parse',
      '--verify',
      '-q',
      `${state.triagedThrough}^{commit}`
    ).trim();
  let range;
  if (mark) range = [`${mark}..${branch}`];
  else {
    const firstSpec = tryGit(
      'log',
      '--first-parent',
      branch,
      '--format=%cs',
      '--',
      'context/spec'
    )
      .trim()
      .split('\n')
      .pop();
    if (!firstSpec) return;
    range = [branch, `--since=${firstSpec} 00:00:00`];
  }

  // Only commits that changed product code are listed.
  const out = tryGit(
    'log',
    '--first-parent',
    '-m',
    '--format=%x1e%s%x1f%b%x1f',
    '--name-only',
    ...range,
    '--',
    '.',
    ...EXCLUDE
  );
  let n = 0;
  for (const rec of out.split('\x1e')) {
    if (!rec.trim()) continue;
    const [subject, body = ''] = rec.split('\x1f');
    // A merge commit's title is the first line of its body.
    const merge = /^Merge (pull request|branch)/.test(subject);
    const title =
      (merge &&
        body
          .split('\n')
          .find((l) => l.trim())
          ?.trim()) ||
      subject;
    const from = (subject.match(/from \S+?\/(\S+)$/) ||
      subject.match(/Merge branch '([^']+)'/) || [, ''])[1];
    if (/^Revert /.test(title) || TOOLING.test(title)) continue;
    if (FIX.test(`${title} ${from}`)) n++;
  }

  // Candidates the last triage found and left undecided stay in the count
  // until a case or a drop records them.
  const left = mark ? undecided(repo, state) : 0;
  if (!n && !left) return;
  const when = state?.date ? ` (${state.date})` : '';
  const fixes = `${n} ${n === 1 ? 'fix' : 'fixes'} landed on ${branch}`;
  const open = `${left} ${left === 1 ? 'candidate' : 'candidates'}`;
  const line = !mark
    ? `${fixes} since the first spec, and none has been triaged.`
    : !left
      ? `${fixes} since the last triage${when}.`
      : !n
        ? `${open} that the last triage${when} found ${left === 1 ? 'is' : 'are'} still undecided.`
        : `${fixes} since the last triage${when}, and ${open} it found ${left === 1 ? 'is' : 'are'} still undecided.`;
  process.stdout.write(
    `${line} /evals:triage (the evals plugin) shows which of them repaired code that a spec produced.\n`
  );
}

// The `undecided` fixes of state.json that no case and no drop records yet.
function undecided(repo, state) {
  const list = Array.isArray(state.undecided) ? state.undecided : [];
  if (!list.length) return 0;
  const root = path.join(repo, 'context/evals');
  const read = (f) => {
    try {
      return JSON.parse(fs.readFileSync(f, 'utf8'));
    } catch {
      return null;
    }
  };
  const decided = new Set();
  const cases = path.join(root, 'cases');
  for (const id of fs.existsSync(cases) ? fs.readdirSync(cases) : []) {
    const c = read(path.join(cases, id, 'case.json'));
    if (c?.fix) decided.add(c.fix);
  }
  for (const d of read(path.join(root, 'dropped.json')) || [])
    if (d?.fix) decided.add(d.fix);
  return list.filter((f) => !decided.has(f)).length;
}

try {
  main();
} catch {
  // A hint must never break the command that prints it.
}
