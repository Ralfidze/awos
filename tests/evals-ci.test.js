'use strict';

// Contract tests for the unattended evals orchestrator
// (plugins/evals/scripts/ci.mjs). A synthetic repository holds two fixes that
// amended their specs. A fake `claude` stands in for the model: it proposes a
// business case for one card and a drop for the other, writes a spec with the
// missing criterion only when the tree's lessons file holds the rule, and
// grades a document by looking for that criterion. The tests check that the
// orchestrator turns that into the files a pull request carries.

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { spawn, spawnSync } = require('node:child_process');

const repoRoot = path.join(__dirname, '..');
const ci = path.join(repoRoot, 'plugins', 'evals', 'scripts', 'ci.mjs');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'awos-evals-ci-'));
test.after(() => fs.rmSync(tmp, { recursive: true, force: true }));

// ---- the fake model ----------------------------------------------------------
const fakeClaude = path.join(tmp, 'fake-claude.js');
fs.writeFileSync(
  fakeClaude,
  `#!/usr/bin/env node
const fs = require('fs');
const path = require('path');
const a = process.argv.slice(2);
const prompt = a[a.indexOf('-p') + 1];
const reply = (result, usd) =>
  process.stdout.write(JSON.stringify({ type: 'result', is_error: false, result, total_cost_usd: usd }));
if (a.includes('evals:grader')) {
  const doc = prompt.match(/<docPath>(.*)<\\/docPath>/)[1];
  const line = fs.readFileSync(doc, 'utf8').split('\\n').find((l) => /guest/.test(l));
  const v = line
    ? { pass: true, quote: line.replace(/^- /, ''), reason: 'it states the case' }
    : { pass: false, quote: '', reason: 'it is silent' };
  reply('\`\`\`json\\n' + JSON.stringify(v) + '\\n\`\`\`', 0.01);
} else if (prompt.startsWith('/awos:spec')) {
  if (process.env.AWOS_UNATTENDED !== '1') process.exit(3);
  const rules = fs.existsSync('context/product/lessons.md') ? fs.readFileSync('context/product/lessons.md', 'utf8') : '';
  let body = '# Greeting\\n\\n- The page greets the user by name.\\n';
  if (/empty value/.test(rules)) body += '- When the name is empty, the page greets a guest.\\n';
  fs.mkdirSync('context/spec/001-greeting', { recursive: true });
  fs.writeFileSync('context/spec/001-greeting/functional-spec.md', body);
  reply('Spec written.', 1);
} else if (/PROJ-11/.test(prompt)) {
  reply(JSON.stringify({
    outcome: 'business',
    bug: 'An empty name greeted nobody.',
    reason: 'The spec had no criterion for an empty name.',
    question: 'Does the spec either say what the page shows when the name is empty, or raise it as an open question?',
    lesson: 'A text built from user data says what it shows for an empty value.',
  }), 0.1);
} else {
  reply(JSON.stringify({ outcome: 'drop', bug: 'The total skipped rows.', reason: 'The spec stated the behaviour and the code did not do it.', question: '', lesson: '' }), 0.1);
}
`
);
fs.chmodSync(fakeClaude, 0o755);

// ---- the fixture ---------------------------------------------------------------
const SPEC1 = 'context/spec/001-PROJ-10-greeting';
const SPEC2 = 'context/spec/002-PROJ-20-total';
const sha = {};
function buildRepo(dir) {
  let day = 0;
  const git = (...args) => {
    const date = `2026-01-${String(day).padStart(2, '0')}T12:00:00+0000`;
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
        cwd: dir,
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
    fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
    fs.writeFileSync(path.join(dir, rel), text);
  };
  const commit = (message) => {
    day++;
    git('add', '-A');
    git('commit', '-q', '-m', message);
    return git('rev-parse', 'HEAD');
  };
  fs.mkdirSync(dir, { recursive: true });
  git('init', '-q', '-b', 'main');
  write('README.md', '# project\n');
  write(
    '.awos/commands/spec.md',
    'Read context/product/lessons.md before you draft.\n'
  );
  write('src/base.js', 'export const one = 1;\n');
  commit('chore: first commit');
  write(
    `${SPEC1}/functional-spec.md`,
    '# Greeting\n\n- The page greets the user by name.\n'
  );
  write(
    'src/greet.js',
    'export function greet(name) {\n  return "Hello, " + name;\n}\n'
  );
  commit('PROJ-10: feat — greeting');
  write(
    'src/greet.js',
    'export function greet(name) {\n  return "Hello, " + (name || "guest");\n}\n'
  );
  write(
    `${SPEC1}/functional-spec.md`,
    '# Greeting\n\n- The page greets the user by name.\n- When the name is empty, the page shows "Hello, guest".\n'
  );
  sha.fixGreeting = commit('PROJ-11: fix — greet a user with an empty name');
  write(
    `${SPEC2}/functional-spec.md`,
    '# Total\n\n- The report shows the sum of the rows.\n'
  );
  write(
    'src/total.js',
    'export function total(rows) {\n  return rows.slice(1).reduce((a, b) => a + b, 0);\n}\n'
  );
  commit('PROJ-20: feat — total');
  write(
    'src/total.js',
    'export function total(rows) {\n  return rows.reduce((a, b) => a + b, 0);\n}\n'
  );
  write(
    `${SPEC2}/functional-spec.md`,
    '# Total\n\n- The report shows the sum of all the rows.\n'
  );
  sha.fixTotal = commit('PROJ-21: fix — the total counts the first row');
  return dir;
}

function runCi(repo, ...args) {
  const r = spawnSync(
    'node',
    [ci, '--repo', repo, '--claude', fakeClaude, '--runs', '2', ...args],
    {
      encoding: 'utf8',
    }
  );
  return { status: r.status, out: r.stdout, err: r.stderr };
}
const read = (repo, rel) => fs.readFileSync(path.join(repo, rel), 'utf8');
const readJson = (file) => JSON.parse(fs.readFileSync(file, 'utf8'));

test('ci.mjs proves a rule, drops a non-escape and writes a pull-request body', () => {
  const repo = buildRepo(path.join(tmp, 'full', 'project'));
  const work = path.join(tmp, 'full', 'work');
  const inputs = path.join(tmp, 'full', 'inputs.json');
  fs.writeFileSync(
    inputs,
    JSON.stringify({ 'PROJ-10': 'Greet the user by name on the page.' })
  );
  const r = runCi(repo, '--work', work, '--inputs', inputs);
  assert.equal(r.status, 0, `ci.mjs must finish: ${r.err}`);

  const theCase = readJson(
    path.join(repo, 'context/evals/cases/proj-11/case.json')
  );
  assert.equal(
    theCase.class,
    'business',
    'the proposed class is recorded in case.json'
  );
  assert.equal(
    theCase.input,
    'Greet the user by name on the page.',
    'the request from --inputs is the input of the case'
  );
  const results = readJson(
    path.join(repo, 'context/evals/cases/proj-11/results.json')
  );
  assert.deepEqual(
    [
      results.before.passed,
      results.before.runs,
      results.after.passed,
      results.after.runs,
    ],
    [0, 2, 2, 2],
    'every run without the rule misses the criterion and every run with it states it'
  );
  assert.match(
    read(repo, 'context/product/lessons.md'),
    /- A text built from user data says what it shows for an empty value\. \(case: proj-11\)/,
    'a proven rule is added to the lessons file'
  );
  const dropped = readJson(path.join(repo, 'context/evals/dropped.json'));
  assert.ok(
    dropped.some((d) => d.fix === sha.fixTotal && /^proposed: /.test(d.reason)),
    'a drop proposal is recorded with its reason'
  );
  assert.ok(
    !fs.existsSync(path.join(repo, 'context/evals/state.json')),
    'nothing writes a triage point: the case and drop records are what find reads'
  );

  const report = fs.readFileSync(path.join(work, 'report.md'), 'utf8');
  assert.match(
    report,
    /\| rule added \| 0 of 2 \| 2 of 2 \|/,
    'the report gives the outcome and both rates'
  );
  assert.match(report, /\| dropped \|/, 'the report lists the drop');
  const summary = readJson(path.join(work, 'summary.json'));
  assert.equal(
    summary.cost.generation,
    4,
    'the cost of the four spec runs is summed from the envelopes'
  );
  assert.ok(
    Math.abs(summary.cost.grading - 0.06) < 1e-9,
    'two calibration grades and four run grades are counted'
  );
});

test('ci.mjs records a business case without a request and runs nothing for it', () => {
  const repo = buildRepo(path.join(tmp, 'noinput', 'project'));
  const work = path.join(tmp, 'noinput', 'work');
  const r = runCi(repo, '--work', work, '--fix', sha.fixGreeting.slice(0, 10));
  assert.equal(r.status, 0, r.err);
  assert.equal(
    readJson(path.join(repo, 'context/evals/cases/proj-11/case.json')).input,
    '',
    'the case is kept with an empty input'
  );
  assert.ok(
    !fs.existsSync(path.join(work, 'proj-11', 'before-1')),
    'no tree is built for a case without its request'
  );
  assert.match(
    fs.readFileSync(path.join(work, 'report.md'), 'utf8'),
    /needs input/,
    'the report asks for the request'
  );
  assert.ok(
    !fs.existsSync(path.join(repo, 'context/product/lessons.md')),
    'no rule is written without a proof'
  );

  // A person fills the request; --case runs the kept case from there.
  const caseFile = path.join(repo, 'context/evals/cases/proj-11/case.json');
  const theCase = readJson(caseFile);
  fs.writeFileSync(
    caseFile,
    JSON.stringify({ ...theCase, input: 'Greet the user by name.' }, null, 2)
  );
  const again = runCi(
    repo,
    '--work',
    path.join(tmp, 'noinput', 'again'),
    '--case',
    'proj-11'
  );
  assert.equal(again.status, 0, again.err);
  assert.match(
    fs.readFileSync(path.join(tmp, 'noinput', 'again', 'report.md'), 'utf8'),
    /\| rule added \| 0 of 2 \| 2 of 2 \|/,
    '--case proves the rule of a case whose input was filled after the first run'
  );
  assert.match(
    read(repo, 'context/product/lessons.md'),
    /\(case: proj-11\)/,
    'the proven rule reaches the lessons file'
  );
});

test('ci.mjs stops before the runs when the installed spec command reads no lessons file', () => {
  const repo = buildRepo(path.join(tmp, 'oldawos', 'project'));
  fs.writeFileSync(
    path.join(repo, '.awos/commands/spec.md'),
    'An old spec command.\n'
  );
  const inputs = path.join(tmp, 'oldawos', 'inputs.json');
  fs.writeFileSync(
    inputs,
    JSON.stringify({ [sha.fixGreeting]: 'Greet the user by name.' })
  );
  const work = path.join(tmp, 'oldawos', 'work');
  const r = runCi(
    repo,
    '--work',
    work,
    '--inputs',
    inputs,
    '--fix',
    sha.fixGreeting
  );
  assert.equal(r.status, 0, r.err);
  assert.match(
    fs.readFileSync(path.join(work, 'report.md'), 'utf8'),
    /reads no lessons file/,
    'the report names the outdated AWOS'
  );
  assert.ok(
    !fs.existsSync(path.join(work, 'proj-11', 'calibrate')),
    'nothing is graded for it'
  );
});

test('ci.mjs takes the request from Jira and calibrates in propose-only mode', async () => {
  const repo = buildRepo(path.join(tmp, 'jira', 'project'));
  const work = path.join(tmp, 'jira', 'work');
  const asked = [];
  const server = http.createServer((req, res) => {
    asked.push(req.url);
    res.setHeader('Content-Type', 'application/json');
    res.end(
      JSON.stringify({
        fields: {
          summary: 'Greeting',
          description: {
            type: 'doc',
            content: [
              {
                type: 'paragraph',
                content: [{ type: 'text', text: 'Greet the user by name.' }],
              },
              {
                type: 'bulletList',
                content: [
                  {
                    type: 'listItem',
                    content: [
                      {
                        type: 'paragraph',
                        content: [
                          { type: 'text', text: 'Shown on the home page' },
                        ],
                      },
                    ],
                  },
                ],
              },
            ],
          },
        },
      })
    );
  });
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
  const env = {
    ...process.env,
    JIRA_BASE_URL: `http://127.0.0.1:${server.address().port}`,
    JIRA_EMAIL: 'bot@example.com',
    JIRA_API_TOKEN: 't',
  };
  const r = await new Promise((ok) => {
    const child = spawn(
      'node',
      [
        ci,
        '--repo',
        repo,
        '--claude',
        fakeClaude,
        '--work',
        work,
        '--fix',
        sha.fixGreeting,
        '--propose-only',
      ],
      { env }
    );
    let err = '';
    child.stderr.on('data', (d) => (err += d));
    child.on('close', (status) => ok({ status, err }));
  });
  server.close();
  assert.equal(r.status, 0, r.err);
  assert.ok(
    asked.some((u) => u.startsWith('/rest/api/3/issue/PROJ-10?')),
    'the ticket of the spec itself is read, not the ticket of the fix'
  );
  assert.equal(
    readJson(path.join(repo, 'context/evals/cases/proj-11/case.json')).input,
    'Greeting\n\nGreet the user by name.\n\n- Shown on the home page',
    'the summary and the description become the input'
  );
  assert.match(
    fs.readFileSync(path.join(work, 'report.md'), 'utf8'),
    /calibrated: propose-only/,
    'the question is calibrated and no spec is generated'
  );
  assert.ok(
    !fs.existsSync(path.join(work, 'proj-11', 'before-1')),
    'propose-only builds no tree'
  );
});
