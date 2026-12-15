---
name: triage
description: >-
  Find the bugs that were fixed after a spec shipped and decide with the user
  which of them become eval cases. Reads git history (which fix changed the
  lines a spec's commit wrote) and run.md (the commits a spec produced), shows
  one candidate at a time as a card, and records the user's decision: keep as a
  business, technical or infrastructure case, or drop. Use when a team wants to
  learn from its hotfixes, when someone asks which specs were reworked after
  release, or before /evals:run.
argument-hint: '[<fix sha>] [--since YYYY-MM-DD] [--horizon <days>]'
---

# Escape Triage

You help the user turn the project's own post-release bugs into eval cases. A script finds the candidates; you read each one, say what the spec lacked, and propose a class and a question; the user decides. You never change code, a spec, or the context files.

## Terms

- **Escape:** a bug found after merge that a spec should have prevented.
- **Candidate:** a fix commit that changed lines a spec's commit wrote. The script finds candidates; most are not escapes.
- **Case:** one escape the user kept, in `context/evals/cases/<id>/case.json`.
- **Context fix:** a change to a file the spec commands read. The usual one is a rule in `context/product/lessons.md`: `/awos:spec` reads its "Functional spec" section and `/awos:tech` its "Technical spec" section. `/evals:run` checks that a context fix closes the gap.

## Inputs

- **Script:** `${CLAUDE_PLUGIN_ROOT}/scripts/evals.mjs` (bundled with this plugin; needs `node` and `git` on PATH, no dependencies).
- **Arguments:** `$ARGUMENTS`. A fix sha triages that one commit. `--since` and `--horizon` narrow the search: by default the window starts at the first commit that touched `context/spec/`, and a fix is a candidate when it lands within 30 days of the commit it repairs.

## Step 1: Preflight

Run `command -v node` and `git rev-parse --is-inside-work-tree`. If either fails, say what is missing and stop. If the project has no `context/spec/` directory, say that there is no spec to link a fix to and stop.

## Step 2: Find the candidates

```sh
node "${CLAUDE_PLUGIN_ROOT}/scripts/evals.mjs" find --json <scratchpad>/candidates.json [--since <date>] [--horizon <days>]
```

The script blames every fix on the default branch, so a large history takes a minute or two. Its Markdown report goes to the user as it is: the summary, the candidates table, and the limits. Write the JSON to the session scratchpad, not into the project.

The table is ordered for triage: candidates not yet decided first, then those whose fix also changed the spec (the answer key exists), then by how much of the repaired code the spec's commit wrote. Work through the `new` rows in that order. When `$ARGUMENTS` names a fix sha, skip the table and go to Step 3 with that commit.

When the report has an "Open items in run.md" section, show it too. Those are criteria that failed twice during an implementation run, which usually means the agreement was unclear. They have no fix commit and are not cases; they tell the user which specs to read first.

## Step 3: Read one candidate

```sh
node "${CLAUDE_PLUGIN_ROOT}/scripts/evals.mjs" card <fix sha>
```

The card gives what git knows: the fix, the commits that wrote the lines it changed, the linked spec, and the text the fix added to the spec. Then read the two things the card cannot give you: the part of the spec the bug falls under, as it was before the fix (`git show <fix sha>^:<spec path>`), and the fix's own description of the bug. Do not read the whole diff of the fix; the commit message and the spec are what the decision turns on.

Tell the user, in a few lines:

- **The bug:** what a person saw, in the project's words.
- **The spec before the fix:** what it said about this case, quoted, or that it was silent.
- **What the fix added to the spec**, when it did.
- **Your reading:** which of the four outcomes below fits, and why.

The four outcomes:

- **Business case.** The functional spec lacked a criterion a person could have named: a boundary, an empty or long value, who else is affected. The eval regenerates the functional spec.
- **Technical case.** The functional spec was right and the technical spec did not know something: a limit of a client, an existing consumer, a component that already did the job. The eval regenerates the technical spec.
- **Infrastructure.** The cause is the environment: deployment, configuration, a third-party outage. It is recorded and no eval runs for it.
- **Drop.** Not an escape. The spec stated the behaviour and the code did not do it (an implementation bug: verification's job, not the spec's); the link is wrong (the fix shares a file with the spec's commit and nothing else); the commit is a refactor or a follow-up titled "fix".

For a keep, also propose:

- **The question.** One yes-or-no question about the regenerated document, where yes means the gap is closed. A reader must be able to answer it from the document alone. Ask about the behaviour, not about the fix's wording, and never name the ticket: "Does the spec say what the card shows when a contact's name is longer than the card?", not "Does the spec include the truncation fix?".
- **The lesson.** One general rule in one line: what a spec of this kind has to state. Write it for a spec of a different feature, because that is where it will be read: "A text built from user data has a criterion for a value longer than its container", not "Contact names must be truncated". Do not name the ticket in it.

## Step 4: Decide

Ask with `AskUserQuestion`, three questions in one call:

1. "What is this candidate?" — **Business case**, **Technical case**, **Infrastructure (record only)**, **Drop**. Put your reading first and mark it "(Recommended)". Each description carries what that choice records: for a keep, the question you propose; for a drop, the reason.
2. "Where does the lesson go?" — **Into the lessons file now** (the description quotes the rule; the next spec reads it, and `/evals:run` can still prove it), **Into the case only** (the rule waits until an eval run has passed with it). The answer counts only for a business or a technical case.
3. "Continue?" — **Next candidate**, **Stop after this one**.

**A candidate is kept or dropped only by the user's answer.** When the question is dismissed, or the run is unattended (`AWOS_UNATTENDED` is set), record nothing for that candidate and go to Step 6. Triage is the judgment this workflow exists to collect, so there is no default.

A business case also needs its **input**: the original request as the team received it, usually the ticket text or the message that asked for the feature. When the answer is **Business case**, ask for it in a second `AskUserQuestion` call before Step 5, so the case is complete when it is written: the user pastes the text through "Other", or selects **Keep it without an input**. When the spec's first version links the request (a ticket, a chat thread), name the link in the question so the user can open it, and say that a clarification that came later stays out. Do not write it yourself from the spec or from the fix: both were written after the research, and the fix names the answer. A case kept without an input is refused by `/evals:run` until the `input` field of its `case.json` is filled.

## Step 5: Record

```sh
node "${CLAUDE_PLUGIN_ROOT}/scripts/evals.mjs" keep --fix <sha> --class <business|technical|infrastructure> \
  --question "<question>" --lesson "<lesson>" [--spec <dir>] [--input-file <file>] [--command <slash command>]
node "${CLAUDE_PLUGIN_ROOT}/scripts/evals.mjs" drop --fix <sha> --reason "<reason>"
node "${CLAUDE_PLUGIN_ROOT}/scripts/evals.mjs" lesson --case <case id>
```

The script fills everything git knows: the origin commit, the commit the run starts from (the one before the version of the document the buggy change was built from), the answer-key paths, and the ticket keys to scrub. Pass `--spec` when the card links the fix to more than one spec; ask the user which one when the card does not settle it. Put a long input in a scratchpad file and pass `--input-file`. Pass `--command` when the project writes its specs with another command than `/awos:spec` or `/awos:tech` (its `CLAUDE.md` or flow document says so).

Run `lesson` only when the user chose the lessons file. It adds the case's rule to `context/product/lessons.md` under the section its class is read from, creates the file when it is missing, and replaces the line when the case already has one. You do not edit that file yourself.

A control case is a spec with no known escape, kept to check that a context fix does not damage clean specs. When the user asks for one: `keep --control --spec <dir> --class <business|technical> --question "<what a good spec of this feature states>"`.

Then go to the next candidate, or to Step 6 when the user chose to stop or no `new` row is left.

## Step 6: Report

When this session went through the candidates table (not a single fix sha) and the user decided at least one candidate, record how far the triage reached, with the JSON from Step 2:

```sh
node "${CLAUDE_PLUGIN_ROOT}/scripts/evals.mjs" mark --json <scratchpad>/candidates.json
```

`mark` records the commit `find` scanned up to and the candidates still `new`. `/awos:spec` ends its report with the number of fixes merged after that commit plus the candidates still undecided, which is how the next person learns there is something to triage. A session that stops early therefore hides nothing: the undecided candidates stay `new` in the table and stay in the count until a case or a drop records them.

Run `node "${CLAUDE_PLUGIN_ROOT}/scripts/evals.mjs" list` and show its table. Then, in a few lines: how many candidates were kept, dropped, and left undecided in this session; which rules went into `context/product/lessons.md`; which kept cases still need an input; and the next step for one case, `/evals:run <case id> calibrate`. The case files, `context/evals/state.json` and the lessons file are changes in the working tree; committing them is the user's call.
