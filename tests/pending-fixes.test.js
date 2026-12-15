'use strict';

// Contract tests for scripts/pending-fixes.mjs, the one-line hint /awos:spec
// ends its report with. A synthetic repository is built in a temp dir, and
// the script is run as the command runs it. The script must count only fixes
// of product code, start at the last triage when one is recorded, and stay
// silent — exit 0, no output — whenever it has nothing to say.

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const repoRoot = path.join(__dirname, '..');
const script = path.join(repoRoot, 'scripts', 'pending-fixes.mjs');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'awos-pending-'));
test.after(() => fs.rmSync(tmp, { recursive: true, force: true }));

function makeRepo(name) {
  const repo = path.join(tmp, name);
  fs.mkdirSync(repo, { recursive: true });
  let day = 0;
  const git = (...args) => {
    const date = `2026-02-${String(day).padStart(2, '0')}T12:00:00+0000`;
    const r = spawnSync(
      'git',
      [
        '-c',
        'user.name=Test',
        '-c',
        'user.email=test@example.com',
        '-c',
        'commit.gpgsign=false',
        '-c',
        'core.hooksPath=/dev/null',
        ...args,
      ],
      {
        cwd: repo,
        encoding: 'utf8',
        env: {
          ...process.env,
          GIT_AUTHOR_DATE: date,
          GIT_COMMITTER_DATE: date,
        },
      }
    );
    assert.equal(
      r.status,
      0,
      `fixture: git ${args.join(' ')} failed: ${r.stderr}`
    );
    return r.stdout.trim();
  };
  const write = (rel, text) => {
    const file = path.join(repo, rel);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, text);
  };
  const commit = (message) => {
    day++;
    git('add', '-A');
    git('commit', '-q', '-m', message);
    return git('rev-parse', 'HEAD');
  };
  git('init', '-q', '-b', 'main');
  return { repo, write, commit };
}
const hint = (repo) => {
  const r = spawnSync('node', [script, repo], { encoding: 'utf8' });
  return { status: r.status, out: r.stdout.trim() };
};

test('pending-fixes counts the fixes of product code since the first spec', () => {
  const { repo, write, commit } = makeRepo('counted');
  write('src/a.js', 'export const a = 1;\n');
  commit('fix: before any spec existed');
  write('context/spec/001-a/functional-spec.md', '# A\n');
  write('src/a.js', 'export const a = 2;\n');
  commit('feat: a');
  write('src/a.js', 'export const a = 3;\n');
  commit('fix: a is three');
  write('src/a.js', 'export const a = 4;\n');
  commit('hotfix: a is four');
  write('README.md', '# readme\n');
  commit('fix: typo in the readme');
  write('.eslintrc.json', '{}\n');
  commit('fix(ci): eslint config');
  write('src/a.js', 'export const a = 5;\n');
  commit('feat: a prefix for the label');

  const r = hint(repo);
  assert.equal(r.status, 0, 'the hint script always exits 0');
  assert.equal(
    r.out,
    '2 fixes landed on main since the first spec, and none has been triaged. /evals:triage (the evals plugin) shows which of them repaired code that a spec produced.',
    'the count holds the two fixes of product code after the first spec — not the fix older than every spec, the docs-only fix, the tooling fix, or the feature whose title contains "fix" inside a word'
  );
});

test('pending-fixes starts at the last triage and is silent when nothing is new', () => {
  const { repo, write, commit } = makeRepo('triaged');
  write('context/spec/001-a/functional-spec.md', '# A\n');
  write('src/a.js', 'export const a = 1;\n');
  commit('feat: a');
  write('src/a.js', 'export const a = 2;\n');
  const triaged = commit('fix: a is two');
  write(
    'context/evals/state.json',
    JSON.stringify({ triagedThrough: triaged, date: '2026-02-02' })
  );
  commit('chore: triage record');

  assert.deepEqual(
    hint(repo),
    { status: 0, out: '' },
    'with no fix after the recorded triage the script prints nothing'
  );

  write('src/a.js', 'export const a = 3;\n');
  commit('fix: a is three');
  assert.equal(
    hint(repo).out,
    '1 fix landed on main since the last triage (2026-02-02). /evals:triage (the evals plugin) shows which of them repaired code that a spec produced.',
    'only fixes after `triagedThrough` of context/evals/state.json are counted, and the line names the triage date'
  );
});

test('pending-fixes keeps counting the candidates the last triage left undecided', () => {
  const { repo, write, commit } = makeRepo('undecided');
  write('context/spec/001-a/functional-spec.md', '# A\n');
  write('src/a.js', 'export const a = 1;\n');
  commit('feat: a');
  write('src/a.js', 'export const a = 2;\n');
  const kept = commit('fix: a is two');
  write('src/a.js', 'export const a = 3;\n');
  const dropped = commit('fix: a is three');
  write('src/a.js', 'export const a = 4;\n');
  const open = commit('fix: a is four');
  write(
    'context/evals/state.json',
    JSON.stringify({
      triagedThrough: open,
      date: '2026-02-04',
      undecided: [kept, dropped, open],
    })
  );
  commit('chore: triage record');

  assert.equal(
    hint(repo).out,
    '3 candidates that the last triage (2026-02-04) found are still undecided. /evals:triage (the evals plugin) shows which of them repaired code that a spec produced.',
    'a triage that stopped early leaves its undecided candidates in the line, so the rest of the table is not hidden by the triage point'
  );

  write(
    'context/evals/cases/a-two/case.json',
    JSON.stringify({ id: 'a-two', fix: kept })
  );
  write(
    'context/evals/dropped.json',
    JSON.stringify([{ fix: dropped, reason: 'cosmetic' }])
  );
  write('src/a.js', 'export const a = 5;\n');
  commit('fix: a is five');
  assert.equal(
    hint(repo).out,
    '1 fix landed on main since the last triage (2026-02-04), and 1 candidate it found is still undecided. /evals:triage (the evals plugin) shows which of them repaired code that a spec produced.',
    'a candidate decided later — a case.json names its fix, or dropped.json does — leaves the count; a new fix joins it'
  );
});

test('pending-fixes is silent outside a project it can read', () => {
  const noGit = path.join(tmp, 'no-git');
  fs.mkdirSync(noGit);
  assert.deepEqual(
    hint(noGit),
    { status: 0, out: '' },
    'a directory that is not a git repository gives no line and no error'
  );

  const { repo, write, commit } = makeRepo('no-specs');
  write('src/a.js', 'export const a = 1;\n');
  commit('feat: a');
  write('src/a.js', 'export const a = 2;\n');
  commit('fix: a is two');
  assert.deepEqual(
    hint(repo),
    { status: 0, out: '' },
    'a repository with no context/spec history gives no line: there is no spec a fix could count against'
  );
});
