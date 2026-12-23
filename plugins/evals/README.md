# evals

Turns a project's own post-release bugs into rules for its next specs, and proves that a rule works.

A spec can miss an acceptance criterion. The bug is found after release and the code is fixed, but the context that produced the spec stays the same, so the next spec can repeat the gap. This plugin finds those bugs in the git history, lets a person decide which of them a spec should have prevented, and writes one rule per bug into `context/product/lessons.md`, which `/awos:spec` and `/awos:tech` read before they draft. To prove a rule, it generates the spec again from the tree as it was before the spec existed, once without the rule and once with it, and a blind grader says whether the gap is still there.

The eval ends at the generated document. It never runs `/awos:implement`, `/awos:verify` or `/better:implement`.

## Where it fits in AWOS

```
/awos:spec → /awos:tech → /awos:tasks → /awos:implement → /awos:verify → release
                                                                            │
     ┌──────────────────────────────────────────────────────────────────────┘
     ▼
 a bug is fixed on main ──► /awos:spec report: "N fixes since the last triage"
                                              │
                                              ▼
                     /evals:triage ──► one rule in context/product/lessons.md
                          │                            │
                          ▼                            ▼
                     /evals:run (optional)      the next /awos:spec and
                     proves the rule            /awos:tech read the rule
```

Two roles use it, and only one of them needs to know about the plugin:

| Who                                | Does                                                                          | Sees                                                                                                                                                                                        |
| ---------------------------------- | ----------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Whoever writes specs               | Runs `/awos:spec` and `/awos:tech` as usual.                                  | A rule that applies to the feature shows up in the spec as a criterion or a `[NEEDS CLARIFICATION]` question. The last line of the `/awos:spec` report counts the fixes waiting for triage. |
| Whoever owns spec quality (a lead) | Runs `/evals:triage` now and then, and `/evals:run` for a rule worth proving. | The candidates, one card at a time, and the pass rate of each case.                                                                                                                         |

## Install

```
/plugin install evals@awos-marketplace
```

The AWOS installer registers the marketplace but does not install this plugin. The hint at the end of `/awos:spec` ships with AWOS itself (`.awos/scripts/pending-fixes.mjs`), so a project sees the count before it installs the plugin.

Needs `node` and `git` on PATH. `/evals:run` also needs the `claude` CLI to generate specs headless.

## How to use it

### 1. Notice the count

Run `/awos:spec` as usual. When fixes of product code were merged since the last triage, the report ends with one line, for example:

```
12 fixes landed on main since the last triage (2026-12-15). /evals:triage (the evals plugin) shows which of them repaired code that a spec produced.
```

The line asks nothing and blocks nothing. On a project that has never been triaged it counts every fix since the first spec, so the first triage is the longest one.

### 2. Triage: `/evals:triage`

The skill reads the git history and lists the **candidates**: fixes that changed code a spec's commit wrote shortly before. Most fixes are not candidates (typos, tooling, code that no spec produced), so the list is much shorter than the count. Candidates whose fix also changed the spec come first: the fix already shows what the spec should have said.

For each candidate the skill shows a card: the bug, what the spec said about it before the fix, what the fix added to the spec, and its own reading. You choose one of four answers:

| Answer             | Means                                                                  | Records                                                |
| ------------------ | ---------------------------------------------------------------------- | ------------------------------------------------------ |
| **Business case**  | The functional spec lacked a criterion a person could have named.      | A case, a yes-or-no question, a rule for `/awos:spec`. |
| **Technical case** | The functional spec was right; the technical spec did not know a fact. | A case, a yes-or-no question, a rule for `/awos:tech`. |
| **Infrastructure** | The cause was the environment: deployment, configuration, an outage.   | A case that never runs.                                |
| **Drop**           | Not a spec's fault: an implementation bug, a wrong link, a refactor.   | The reason, so the candidate is not offered again.     |

For a business case the skill also asks for the **original request**: the ticket text or message that asked for the feature, as the team first received it. Paste it; later clarifications stay out, because they already contain the answer. The eval runs `/awos:spec` with this text.

For a kept case you also choose where the rule goes: **into the lessons file now** (the next spec reads it), or **into the case only** (until `/evals:run` has proven it).

You can stop after any card. Decisions are saved, undecided candidates stay first in the list next time, and the count in `/awos:spec` keeps them until they are decided.

At the end, commit what the session wrote: `context/evals/` and `context/product/lessons.md`. Committing is your call; the skill does not commit.

### 3. Prove a rule (optional): `/evals:run <case>`

A rule in the lessons file works from the next spec on. `/evals:run` tells you whether it actually changes the spec, or is only one more line in a file. Run the modes in this order:

```
/evals:run <case> calibrate        # check the question: "no" on the spec before the fix, "yes" after it
/evals:run <case> before           # three runs without the rule: the case must fail in every run
/evals:run <case> after --with context/product/lessons.md
                                   # three runs with the rule: the case should pass in every run
/evals:run results                 # all cases with their recorded rates
```

Each run builds a copy of the project at the commit before the spec was written, with no git history and the AWOS of your working tree, and runs `/awos:spec <original request>` (or `/awos:tech`) in it, unattended. The skill asks whether to print the commands for your own terminals or run them in the background. A blind grader then reads each generated spec and answers the case's question; a "yes" counts only when its quote is found in the document.

How to read the result:

- **Before 0 of 3, after 3 of 3:** the rule closes this gap. Keep it in the lessons file.
- **Before, some run passes:** the case does not discriminate. Tighten the question with `calibrate`, or drop the case.
- **After, mixed or failing:** the rule does not reach the spec reliably. Make it more specific, or put the fact where the spec command reads it.

Cost, measured on one business case with Sonnet 5.5: 6–7 minutes and about 3 USD per run, so about 17 USD for three runs a side. The skill prints the command that removes the run trees when you are done.

### Example

A request asked for a switch that mutes notifications about a freelancer. The spec muted the notifications of every assignment; the team meant only the planned ones, not the committed ones, and a fix after release narrowed it. At triage this became a business case with the question "Does the spec either limit the mute to planned assignments, or ask which assignment states the requester wants muted?" and the rule:

```
- When a request names an entity that has several states (for example planned and committed), the spec says for each state whether the change covers it, and asks the requester when the request does not say. (case: <id>)
```

`/evals:run`: before, 0 of 3 specs asked which assignments to mute; after, 3 of 3 asked it as a `[NEEDS CLARIFICATION]` question. The only difference between the two sides was `context/product/lessons.md`.

## Run it unattended

`scripts/ci.mjs` does triage and the proof with no person in the loop, for a scheduled job that ends in a pull request. A person accepts the result by merging the pull request, or rejects it by closing it.

```sh
node plugins/evals/scripts/ci.mjs --repo /path/to/project --max-cases 2
node plugins/evals/scripts/ci.mjs --repo /path/to/project --fix <sha> --inputs requests.json
```

For each new candidate whose fix also changed the spec, the script does these steps:

1. A model reads the card and proposes a class, a question and a rule, or a drop (`scripts/ci-propose.md`).
2. The script takes the original request of a business case from `--inputs` or from Jira (`JIRA_BASE_URL`, `JIRA_API_TOKEN`, and `JIRA_EMAIL` for basic auth). It reads the description of the spec's own ticket and no comments. Without a request, the case is recorded with an empty input and is not run.
3. The script calibrates the question, then runs the spec command three times without the rule and three times with it. The trees of the second side hold only this case's rule.
4. The rule goes into `context/product/lessons.md` only when every run without it fails and every run with it passes.
5. The script writes `report.md` (the pull-request body) and `summary.json` (outcomes and cost) in its work directory.

`--propose-only` stops after calibration and generates no spec. Measured on HOPS, two business cases took 41 minutes and 21 USD: 17.40 USD for the 12 spec runs on Sonnet 5.5, 2.62 USD for grading and 1.10 USD for the cards on Opus 5.5.

## Terms

- **Escape:** a bug found after merge that a spec should have prevented.
- **Candidate:** a fix commit that changed lines a spec's commit wrote. Most candidates are not escapes; triage decides.
- **Case:** one kept escape: `context/evals/cases/<id>/case.json`.
- **Base commit:** the commit before the version of the document that the buggy change was built from. That version is the last change of the document at or before the origin commit: usually the commit that first wrote it, and for a spec delivered in increments the amendment the increment came with. A run starts from the base commit's tree.
- **Context fix:** a change to a file the spec commands read. The usual one is a rule in `context/product/lessons.md`; a source in `context/sources/sources.md` or a document is one too.
- **Lessons file:** `context/product/lessons.md`. One rule per line in two sections: `/awos:spec` reads "Functional spec" and `/awos:tech` reads "Technical spec". A rule the feature does not fall under adds nothing to the spec.
- **Grader:** the `evals:grader` agent. It reads one document and answers one yes-or-no question.
- **Control case:** a spec with no known escape, kept to check that a context fix does not damage clean specs.

## How it works

1. **Find.** For every fix on the first-parent line of the default branch (a title or branch name that says fix, bugfix, hotfix or regression), the script blames the lines the fix changed, in the state before the fix, and gets the commits that wrote them. Each such origin commit is mapped to a spec in one of two ways. When the spec directory has a `run.md` (written by `/better:implement`), its `Committed:` lines are the exact list of the spec's commits, and nothing else links to that spec. Otherwise the origin commit links to the spec directories it changed, or to the one whose name holds its ticket key. A fix is a candidate when a linked origin wrote at least 20% of the repaired lines, is not test-only, and is at most 30 days older than the fix.
2. **Triage.** `/evals:triage` shows one candidate at a time: the bug, what the spec said before the fix, what the fix added to the spec. The user chooses a class. A **business** case lacked a criterion in the functional spec; a **technical** case lacked a fact in the technical spec; an **infrastructure** case is recorded and never run; everything else is dropped with a reason. A kept case gets one yes-or-no question about the regenerated document, one general rule (the lesson) and, for a business case, the original request as the team received it. The user chooses where the lesson goes: into the lessons file now, so the next spec reads it, or into the case only, until an eval run has passed with it. At the end of the session `mark` records how far the triage reached and which candidates it left undecided, so a session can stop after any card.
3. **Calibrate.** When the fix also changed the spec, that change is the answer key. The grader must answer no on the spec before the fix and yes on the spec after it; otherwise the question is reworded.
4. **Run.** `setup` builds a standalone tree from the base commit: no git history, no implementation of the buggy change, and no spec, or for an amended spec its earlier version. For a technical case the functional spec is there, as it was when that version of the technical spec was written, and the technical spec is absent. The tree gets the AWOS installed in the working tree (`.awos/`, `.claude/commands/awos/`, `.claude/agents/awos/`) in place of the one the project had at the base commit, so today's commands run on the old code; `--base-awos` keeps the old one. `--with <path>` copies the context fix from the working tree and removes every line that names the bug's ticket. The case's command (`/awos:spec <original request>` or `/awos:tech <spec>`) runs in the tree with `AWOS_UNATTENDED` set.
5. **Grade and score.** The grader gets the generated document and the question, nothing else. `score` counts a pass only when the grader's quote is found in the document, leaves out a run whose output names the bug's ticket, and records the rate next to the case.

A case is useful when it fails in every run before the context fix. A context fix closes the gap when the case then passes in every run after it. Three runs a side is the minimum.

## The script

The skills run `scripts/evals.mjs` (Node, no dependencies, needs `git`). It can be run on its own:

```sh
node plugins/evals/scripts/evals.mjs find --repo /path/to/project --json candidates.json
node plugins/evals/scripts/evals.mjs card <fix sha>
node plugins/evals/scripts/evals.mjs keep --fix <sha> --class business --question "…" --input-file request.txt
node plugins/evals/scripts/evals.mjs drop --fix <sha> --reason "…"
node plugins/evals/scripts/evals.mjs lesson --case <id>
node plugins/evals/scripts/evals.mjs mark --json candidates.json
node plugins/evals/scripts/evals.mjs setup --case <id> --dir ../project-evals/<id>/after-1 --with context/product/lessons.md
node plugins/evals/scripts/evals.mjs answer --case <id> --out /tmp/<id>
node plugins/evals/scripts/evals.mjs generated --case <id> --dir <tree>
node plugins/evals/scripts/evals.mjs score --case <id> --expect pass --record after <tree>...
node plugins/evals/scripts/evals.mjs list
```

`score` exits 1 when `--expect` is not met. `ci.mjs` drives these verbs for an unattended run.

## What it writes

- `context/evals/cases/<id>/case.json` — the case: class, spec, fix and origin commits, base commit, command, input, question, lesson, answer-key paths, ticket keys to scrub.
- `context/evals/cases/<id>/results.json` — the last recorded rate before and after the context fix.
- `context/evals/dropped.json` — the dropped candidates with their reasons, so `find` does not offer them again.
- `context/evals/state.json` — the commit the last triage reached and the candidates it left undecided. The hint in `/awos:spec` counts the fixes after that commit and the undecided candidates that no case or drop records yet.
- `context/product/lessons.md` — the rules, each with its case id. The file can also be edited by hand.

Trees, prompt files, verdicts and logs live outside the repository, next to each tree.

## Limits

- A fix is found by its title or branch name. A fix titled without the word is missed.
- Only changed or deleted lines are blamed. A fix that only adds lines, which is what a missed case often looks like, has no origin and is not found.
- The precision of the links is not measured. The card exists so that a person reads each candidate before keeping it.
- The original request is not in git. For a business case the user pastes it; the plugin does not read the tracker.
- A tree has no history, but the run is not sandboxed: it can still read the original repository if it goes looking, and with MCP servers connected it can read the bug's ticket. `setup` prints the command with `--strict-mcp-config` for that reason, and `score` flags a run whose output names the ticket.
- The hint in `/awos:spec` is a count of fixes of product code, made without blame. It does not say how many of them concern a spec; `find` does.
- A rule added to the lessons file at triage is not proven until `/evals:run` has passed with it.
- A pass on one case does not show a context fix is harmless. Control cases are recorded and run like any case; nothing yet measures what a fix adds to a clean spec.
- Whether a model follows the two skills as written is checked by hand; the script is covered by `tests/evals-script.test.js`.

## Version

Independent of the other plugins. Moves as three files together: `.claude-plugin/plugin.json`, the marketplace entry, and the `EXPECTED_EVALS_PLUGIN_VERSION` pin in `tests/lint-prompts.test.js`.
