# How to use tadori

tadori is a ledger in git that links one sentence of a spec, through test cases and test run records, to findings and the measures that stop them from recurring, all by ID.
Rules for each phase show "where the gaps are". **Only a person can confirm a gap.**
Look up the meaning of a word with the `glossary` tool (gap, phase gate, remaining work, task and so on).

## start Getting started

1. Pick one folder for the project. It can be inside the project's repository (where the design documents and test sheets live) or a separate folder outside it.
   For a project you cannot show to outsiders, keep it outside the project's repository and use a git repository with no push target.
2. Put tadori's settings and the ledger in place. Either:
   - Desktop app: "File › Start new…", choose the folder, and press "Start"
   - Command: `tadori init <folder> --name <project name>`
   Existing files are not overwritten. Nothing is committed.
3. What gets created:
   - `.tadori/phases.tsv` phases (the starting draft is design, implementation, test, release; rewrite them to fit your company or project)
   - `.tadori/statuses.tsv` statuses of WBS tasks
   - `.tadori/rulesets/*.tsv` rules for each phase (at first only examples, as comments)
   - `ledger/items.tsv` the ledger (rows for design document chapters, test cases, findings and so on, and how they link)
   - `ledger/wbs.tsv` WBS tasks
   - `ledger/approvals.tsv` the record of approvals by people
4. To use tadori from an agent, register it with MCP:
   `claude mcp add tadori -- node <tadori>/packages/cli/dist/main.js mcp <project folder>`
   **After registering, restart Claude Code.** A session that is already running does not get the tools (they do not show in `/mcp` either).
   Until MCP is available, you can read the same guide with `tadori how-to [topic]`.
5. Write phases → WBS → ledger → rules in that order (topic: ledger, rules), then see the gaps with `tadori check` (topic: check).
   A phase with no rules shows as "No rules (not checked yet)". That does not mean it passed.

Read next: `playbook` (starting from zero, growing the rules, before a meeting).

## ledger Writing the ledger

The files are TSV (tab-separated). Lines starting with `#` are comments and are skipped. Leave a cell empty when it has no value (do not fill it with `—` or `N/A`).

Columns of `ledger/items.tsv`:
- `id` the row's ID. Keep it short enough to say out loud in a meeting (e.g. DD-2.3, TC-07, F-02). Duplicates are rejected
- `kind` the kind of row (e.g. BD = basic design chapter, DD = detailed design section, TC = test case, RUN = test run record, F = finding). You can write how to read them in `.tadori/kinds.tsv`
- `title` the name
- `source` where the original is (e.g. `docs/detail-design.md §2.3`, `qa/test-spec.tsv`). **Write only the location, not the content** (do not create a second source of truth)
- `refs` IDs of the rows this row is based on. Separate several with `、` or `,`
- Other columns can be used by a rule's `field` (filled) or `only` (e.g. `change` with changes / no change). Write how to read them in `.tadori/columns.tsv`

The plan table is `ledger/wbs.tsv`. To call it something else on the screen (e.g. schedule, milestones), write `schedule_label` in `.tadori/project.tsv`. Without it, the Product screen shows each phase with its rules, ledger rows, gaps and pending approvals.

Columns of `ledger/wbs.tsv`: `id` (starts with W), `phase` (phase ID), `name`, `start`, `end` (YYYY-MM-DD), `status` (an ID from `.tadori/statuses.tsv`; a name from there also works).

The order of `.tadori/statuses.tsv` matters: the 1st row means "not started yet", and a status with tone `ok` means "done". Every other status counts as started and not done (so it can show days late). A status that is not in the table counts the same way, and `tadori check` and the Product screen list it. The daily progress reads it the same way: when a step that has not started has rows marked in progress or done, or a finished step has rows marked planned or in progress, the screen shows one caution line at the top (to catch a status left unchanged in the ledger; people decide which to fix).
Optional columns: `owner`, `issue` (the ID of the issue this work is for) and `url` (the URL of this work's row in the source WBS). They are used for each person's daily progress (topic: daily). Work with a `url` links from the WBS tag in the daily progress to that row in the source WBS. When some work has a `url`, work without one is shown as assumed (not in the source WBS).

The optional `links` column holds links to this work's deliverables (a test-case sheet, a pattern PDF, a folder), written like the links of a daily row: `display name URL > word`, separated by ` | ` (for example `Test cases https://… > Test cases | Pattern PDF https://…`). With `> word`, that word in the step heading of the per-issue daily view becomes the link. Links whose word is not in the work name, or that have no `> word`, are shown after the heading as "display name ↗". When the word appears more than once, `> word #2` picks which one. Only http and https URLs are read. "Copy text" adds them after the step as " ― display name: URL".
WBS tasks can also be traced as ledger rows (kind `W`). Do not copy them into the ledger.

**md-business verification sheets are read directly.** List them in `.tadori/sheets.tsv` (columns `path kind id title refs`) and each row of the sheet becomes a ledger row, without copying:
- `path` the sheet inside the project folder (a file whose first line is `#! md-business:test-spec-tsv/v1`)
- `kind` the ledger kind of its rows (e.g. `TC`)
- `id` `title` `refs` the names of the sheet's columns to use as the row ID, the name and the IDs it is based on (e.g. `Case ID`, `Item`, `Spec`). A row with no ID uses md-business's row ID (`r` + 12 hex digits)
- The other columns can be used by rules like any ledger column. Rows hidden in md-business are not read
- tadori never writes to the sheet. `item_update` / `item_remove` refuse these rows; change them in md-business

Columns of `ledger/approvals.tsv`: `rule` (the ID of an approval rule), `status` (`承認` (approved), or sent back and so on), `who`, `when`.
**This file is written by the person who approved. Agents do not write it.**

Links are decided only by the IDs written in the ledger. Nothing is linked by guessing.

## rules Writing rules

TSV files in `.tadori/rulesets/` (you may split them by phase). The columns are `id phase kind from to field only values group owner label` (`values` and `group` can be left out when no rule uses them).

There are 5 check kinds for `kind`, and `note`:
- `covered` every row of the from kind has a row of the to kind based on it (e.g. every viewpoint V has a test case TC)
- `refers` every row of the from kind is based on a row of the to kind (e.g. every basic design chapter BD is tied to a WBS task W)
- `filled` every row of the from kind has a value in the field column (e.g. every detailed design section DD has change written)
- `allowed` every row of the from kind holds one of `values` in the field column (`a|b`, e.g. a test run RUN has `OK|NG` as its result). Empty cells are left to `filled`
- `forbidden` no row of the from kind contains any of the words in `values` (`a|b`) in the field column (`title` for the row name), e.g. a test case's expected result must not name functions or implementation terms. Words match regardless of case; wrap one in `/.../` (optionally followed by `i`) for a regular expression. `|` cannot be used inside a regular expression, so list the alternatives separately. Keep the word list in the project's own rules. A hit is listed as a **suspicion** among the gaps and is not necessarily wrong; if the row is fine, record `na` with the reason at the checkpoint
- `grounded` a line in the daily progress (today and the 6 days before) that contains any of the words in `values` (such as "cannot", "not mine", "/\S+ will handle it/") needs grounds in the line (text, note or link). `field` says which: `source` = the place in the source you read (a file with `:line` or `#Lline`), `screen` = the file of the screen you tried (an image or video). A line without them is listed among the gaps, so “it cannot be done” is written only after reading the branch in the source and trying the screen. tadori does not judge whether it really cannot be done; it only checks that the grounds are written. `phase` may be empty
- `approval` needs approval by a person. tadori only reads `ledger/approvals.tsv` and never approves on anyone's behalf
  - Write a kind in `from` (e.g. `BD`) and the rule also watches the files in the `source` of those rows. If one of them is committed after the approval, the rule is pending again and shows which file and commit changed. The approver looks at the change and rewrites `when` to the day they looked. With a date only in `when`, commits on the same day count as before the approval; write a time (e.g. `2026-10-20T15:00+09:00`) to compare by time
- `note` a written agreement that is **read, not checked** (how to write a meeting report, how to reply in chat, a promise between people and agents). Write it in `label`. It never makes a gap and does not count as a rule of its phase. `phase` may be empty (only for `note`)

Other columns:
- `only` narrows the target rows by `column=value` (e.g. require a commit only for sections with `change=変わる` (changes)). `column=a|b` matches any of them, `column!=value` (or `column!=a|b`) matches the other rows
- `group` the category of the rule. Categories (their names and how many) are set per project in `.tadori/rule-groups.tsv` (columns `id name order color scope`). The screen and `list_rules` show rules by category
  - `color` the band color on the screen: none, wait, hole, ok, blue, green, yellow, red, purple or gray (empty for the default)
  - `scope` who the rules apply to: `team` (shared with the team, kept in git) or `local` (only between this person and the agents). Rules added to a `local` category go in `.tadori/rulesets/rules.local.tsv`, which is kept out of git (`.tadori/rulesets/.gitignore`) and never committed
- `owner` who fixes the gap (e.g. design owner, verification owner). Shown on the screen and in `list_leaks`
- `label` one sentence for people to read (e.g. every viewpoint has a test case)
- `at` the checkpoints where this rule is put to the agent as a check item, separated by `|` (e.g. `cases-written|before-judge`). See `checkpoint`
- `check` the check item to put at those checkpoints (a question answered by looking). Empty uses `label`
- `source` the ledger rows this rule was born from (e.g. failures), separated by `|` (e.g. `FL-3|FL-5`). Only rows in the ledger
- `merged_from` when this rule merges older rules, their IDs separated by `|`. Remove the older rules from the rulesets first; their checkpoint misses are counted under this rule

Example:
```
id	phase	kind	from	to	field	only	owner	label
R8	it	covered	V	TC			Verification owner	Every viewpoint has a test case
R4	dd	filled	DD		change		Design owner	Each detailed design section states what changes after the update
R2	bd	approval					Review owner	The review owner approved the basic design document
```
If refs contains an ID that is not in the ledger, the built-in rule `ID` reports it as a gap.

Agents read the rules with `list_rules` (filter with `group` or `kind`). Read the `note` agreements before writing, and follow them.

## check Checking

- `tadori check <folder>` gaps and pending approvals for each phase. Exit code 1 if there is a gap (works in CI too)
- `tadori check <folder> --log --who <name> --why <reason>` adds the result to the check log (`.tadori/checks.tsv`, 5W1H) and commits if the project is a git repository. A person pushes
- `tadori why <ID> <folder>` traces up and down from one row and shows where the line is broken
- `tadori projects [folder...]` lists, per project, gaps, pending approvals, late tasks and tasks due today (for a morning notice across projects)
- MCP tools: `get_remaining` (remaining work), `list_leaks` (gaps, owners and how to fix), `trace` (trace), `find_items` (find rows), `list_rules` (rules and written agreements)

Each gap comes with an "owner" and "how to fix" (which column of which line in which file to write what, so the gap goes away).
After fixing, run check again and make sure the gap is gone.

## checkpoint Checking at checkpoints

Written agreements are easy to forget at the moment they matter. A checkpoint puts the rules that apply there in front of the agent as check items, and keeps a record that every one was checked.

- Checkpoints: `sheet-start` (before starting a test sheet or a task: ask, through rules with `at`, whether the sheet started earlier still has empty cases, or whether cases that depend on time were set up on the first day), `cases-written` (test cases written), `before-judge` (before a verdict), `before-post` (before posting outside), `before-commit`. A project can define its own in `.tadori/checkpoints.tsv` (columns `id name nudge`), including ones that come once or several times a day, such as before a regular meeting (`before-meeting`)
  - Stages of the work flow (an MR was opened, a push was made, and so on) can be checkpoints too. Write the signal that the stage has started in the `enter` column, as a regular expression that matches the command the agent types (for example `^git push`). With `tadori stage <project> --hook PostToolUse` in a hook, when a command matches, the rules at that stage go to the agent as steps in order (the person's screen only shows the name of the stage). If the previous stage has steps but no record today, that is added too
  - Morning summary: `tadori brief <project> [--days 3] [--at <morning checkpoint>] --hook SessionStart` gives the agent the tasks past or near their end date, what is left per issue, the WBS columns named in `brief_columns` of `project.tsv` (for example `note|version`), and the rules at the morning checkpoint (known pitfalls and what to do). The person's screen shows one line of counts. No scores or percentages
  - What the steps actually are (which service, how to operate it) belongs in the project's rules and in `.tadori/howto/<topic>.md`. how_to (MCP) and `tadori how-to` (typed in the project folder) list the project's topics too; open one by its name or as `howto:<topic>`. Point to one from a rule's check as `howto:<topic>`
- Make a rule apply at a checkpoint with its `at` column, and write the check item in `check`
- At the checkpoint, read the items with `checkpoint` (MCP, `at` and `target`) or `tadori checkpoint <folder> --at <checkpoint>`. A rule that had misses at checkpoints in the last 30 days shows the count and the last date (including the rules in `merged_from`), and a rule born from failures shows the titles of those failure rows and of the rows they refer to. These are facts, not a score
- Check each item by looking, then record with `checkpoint_record`: for every item, a result (`ok` checked and met / `na` does not apply / `fixed` found a miss and fixed it / `open` found a miss, not fixed yet) and where you checked (file:line or ledger ID). For `ok` and `fixed`, `where` must point at something real: tadori checks that the ledger or WBS ID exists, or that the file exists and has that line (relative to the project, to `repo`, or an absolute path); an http(s) URL also counts, since a person can open it. It refuses the record otherwise, so a self-reported `ok` cannot pass. Separate several places with commas. `fixed` and `open` need a `note` on what was missing and what you did. If any item is missing, nothing is written. On success it returns the record ID; link it to the daily progress line for that work with `checks`
- The target is the WBS task ID or ledger ID. For a checkpoint that comes once a day, the date (YYYY-MM-DD). For one that comes more than once a day, the date with a slot (`2026-11-16-1`, `2026-11-16-2` and so on; up to 12 letters or digits). For `before-commit` it is the staged change: record after staging, and do not change what is staged afterwards
  - When you commit to a repository other than the project folder (the ledger lives in one repository, the code in another), pass that repository's absolute path as `repo` (MCP) or `--repo` (CLI). The target becomes `<folder name of the repository>@<git write-tree of its staged change>`, for example `app@4b825dc…`. A hook in that repository can compute the same value with `git write-tree` just before the commit and look for a `before-commit` row with that target and no `open` result in `.tadori/checkpoint-log.tsv`
  - A record made with `repo` gets **Show the diff** on the screen. Pressing it makes tadori read the recorded change from that repository on the spot, and say whether it is still staged, changed after the record, or committed as is. The diff is not saved. The repository location is remembered only on the PC that recorded it, and the project record keeps no path, so other PCs cannot show it. URLs written in `where` or `note` (an MR, a review result) become links on the screen
  - Pass `issue` (optional, a ledger or WBS ID; unknown IDs are refused) to tag the record with the issue it is for. The check log can then be narrowed by **Task / issue**, and `#log?issue=ID` opens it narrowed to that issue. If the log file has no `issue` column yet, the next record adds it (past rows keep their content)
- The record goes to `.tadori/checkpoint-log.tsv` (append only, committed). Each record keeps the ruleset version at that time (the last commit of the rule files), so a later defect can be told apart: a rule was missing, or a rule was not applied
- The rules screen and `list_rules` show, per rule, how many times a checkpoint found a miss in the last 30 days (`fixed` and `open`) and the last date, as facts (no ratios or scores), so the rules that slip most often are read first
- `tadori checkpoint verify <folder> --at <checkpoint> [--target ID] [--repo path]` exits with 1 when the last record does not cover every rule that applies now (rules added later count), or has an `open` miss. Call it from git pre-commit (`--at before-commit`) or from an agent hook before posting. Installing hooks is up to the person who owns the setup
- The check log shows a **signal** per rule. 🔴 is a miss not fixed, or a rule that applies at this checkpoint now but is not in the record. 🟡 is only the agent saying it checked. ⚪ is the agent saying it does not apply. When a person opens the evidence (where it was checked, the diff, the MR) and presses **Seen**, it turns 🔵, and who pressed it and when go into `.tadori/checkpoint-seen.tsv`. Choose your name at the top of the screen before pressing Seen. 🔴 does not turn blue when seen (fix it and record again). Seen exists only on the screen, not in MCP. tadori report counts 🔵 too
- `tadori nudge <folder> --at <checkpoint> [--target ID] [--stale-waits] [--hook <event>]` answers whether a checkpoint is being passed without a record (call it from agent hooks or on a timer; tadori never starts by itself). It reports a shortfall when staged changes have no `before-commit` record, the target has no record, or a checkpoint without a target has no record that day. `--since HH:MM` counts only records from that time on for a checkpoint without a target (so for a checkpoint that comes more than once a day, an earlier record does not count for a later one). `--stale-waits` also looks at stale waiting lines in that day's daily progress
- Without `--at`, it summarizes the day's records (count per checkpoint and the last time). Show it at the start or end of a session
- `--hook` takes a Claude Code hook event (`SessionStart`, `UserPromptSubmit`, `PreToolUse`, `PostToolUse`, `Stop` and so on) and prints JSON the hook reads as is when something is missing (nothing when all is in place; the exit code is always 0). Whether to block or only notify is set per checkpoint in the `nudge` column of `checkpoints.tsv` (`block` blocks; `notify` or empty only notifies)
  - Notify: `hookSpecificOutput.additionalContext` (`systemMessage`, shown to the person, for `Stop`)
  - Block: `permissionDecision: deny` for `PreToolUse`, `decision: block` with `reason` for `PostToolUse` and `Stop`. It never blocks `UserPromptSubmit` or `SessionStart`, so the person's message is not thrown away
- Without `--hook` it answers in text and exits with 1 when something is missing

**Hook examples.** Whether to install them, and how much to block, is up to the person who owns those settings (neither tadori nor the agent installs them on its own). `<tadori>` is where tadori lives and `<project>` is the project folder.

- git pre-commit (`.git/hooks/pre-commit`): blocks the commit when the staged change has no `before-commit` record, misses a rule, or still has an `open` miss

  ```sh
  #!/bin/sh
  node <tadori>/packages/cli/dist/main.js checkpoint verify <project> --at before-commit
  ```

- Claude Code hooks (`.claude/settings.json`): show the day's records at session start, and at the end of a turn say so when the before-the-meeting checkpoint has no record (an example where that checkpoint is `before-meeting`; it counts only records from 16:00 on and also looks at stale waiting lines)

  ```json
  {
    "hooks": {
      "SessionStart": [{ "hooks": [{ "type": "command", "command": "node <tadori>/packages/cli/dist/main.js nudge <project> --hook SessionStart" }] }],
      "Stop": [{ "hooks": [{ "type": "command", "command": "node <tadori>/packages/cli/dist/main.js nudge <project> --at before-meeting --since 16:00 --stale-waits --hook Stop" }] }]
    }
  }
  ```

- At the end of each turn, tadori itself tells the person about the checkpoint records written meanwhile (`tadori report`). What an agent says about its checks is its own claim, so this skips the agent's words and prints, from the records, the counts per signal (🟡 the agent says it checked, 🔴 a miss not fixed or no record, ⚪ the agent says it does not apply) and where to look on the screen (`#log-<record ID>`). With no new records it prints nothing

  ```json
  { "hooks": { "Stop": [{ "hooks": [{ "type": "command", "command": "node <tadori>/packages/cli/dist/main.js report <project> --hook Stop" }] }] } }
  ```

  The agent only says in the terminal what it did and where to look in tadori; the results are read on the tadori screen (the `checkpoint_record` reply also carries the link)

- You can also block `before-commit` with Claude Code's `PreToolUse`, but it can only match by tool name, so any other command run while changes are staged is blocked too. The git pre-commit hook is the surer place to stop a commit

This is the agent's own record, not a human approval. It never marks a gap as filled.

## daily Daily progress per person

Apart from the remaining work per product, tadori shows "daily progress" **per person** (what was done today, what to do on the next working day, things to discuss).

- Screen: "Daily progress" on the left (choose the owner and the date. The text can be edited in place. "Make a draft", "Add", "Remove", "Copy text")
- Command: `tadori daily <folder> --who <owner> --date <YYYY-MM-DD>` (read only)
- MCP: `daily` (read; also shows each line's [ID]), `daily_generate` (make a draft and save it), `daily_add`, `daily_update`, `daily_remove`, and for the plan for the day and the calendar `daily_plan`, `calendar`, `event_add`, `event_update`, `event_remove`, `meetings`, `meeting_set`, `meeting_remove`
- Attach the location of the source of truth you touched in that work with `links` on `daily_add` / `daily_update` (`[{ "label": "QA sheet", "url": "https://…" }]`, http and https only, up to 8). On the screen it shows as "QA sheet ↗" at the end of the line and opens when pressed. It is not part of the text read out, and appears in the notes as "QA sheet: URL". To change them, pass all of them again
- Put small badges on a line with `badges` on `daily_add` / `daily_update` (`[{ "text": "late", "tone": "hole" }]`, up to 8; tone is none, wait, hole or ok). **You decide what they say** (late, waiting for review, due 11/12 …); tadori does not judge them, and they work without a WBS. The screen shows them apart from the text in the tone color; the text shows them after the line. To change them, pass all of them again (an empty array clears them)
- Link the check records made for a line's work with `checks` on `daily_add` / `daily_update` (an array of the record IDs that `checkpoint_record` returns, up to 8). This becomes the line's **mark**, showing the work was checked by the rules. There are three marks: the linked records are all clear (check recorded) / a linked record has a miss not fixed yet (check has open misses) / the line should have a record but has none (no check record). Lines that should have a record are those with a tag listed in the project's `check_tags` (default `done`). The screen shows the mark as a chip that opens that record in the check log; the text shows it after the line, and the notes show the record's summary. Unknown IDs are refused. To change them, pass all of them again (an empty array clears them). Lines carried over from the previous working day do not carry their records
- A waiting line can carry the URL of the chat post you are waiting for an answer on, with `thread` on `daily_add` / `daily_update` (only Slack, Discord, Google Chat, Teams, Chatwork or Mattermost post URLs; any other URL is refused as a likely mix-up). Only the URL is kept, not the text. The screen shows it as a link such as "Slack thread ↗", and the notes name the chat and the URL. `nudge --stale-waits` adds, for stale waiting lines with a thread, that whether the answer came has not been checked because tadori is not connected to the chat (readers are plugged in per chat, and none is plugged in yet, so a person or agent opens the thread to check; a chat with a reader shows "replied (name, time)", "no answer yet" or "could not read (reason)"). Lines carried over from the previous working day keep their thread. An empty string removes it
- **Checking Slack replies**: when a person puts a Slack bot token in the environment variable `TADORI_SLACK_TOKEN`, the screen, MCP `daily` and `nudge --stale-waits` check read-only whether a reply came in the thread (replied (display name, time) / no reply yet / could not read (reason); without the token, "reply not checked"). Only who replied first (other than the original poster) and when are read; the text is not kept. The bot needs `channels:history` (public channels), `groups:history` (only for private channels) and `users:read` (display names; without it the user ID is shown), and no write scopes. Invite the bot to the channels it should read (otherwise it shows "could not read (not_in_channel)"). The token is never written to TSVs, logs or the screen
- **Checking Discord replies**: likewise, a Discord bot token in `TADORI_DISCORD_TOKEN` lets tadori check read-only whether someone other than the poster replied. If a thread was opened from the post, the messages in that thread count; otherwise replies to the post in the channel count. Bot messages are not counted. The bot needs "View Channel" and "Read Message History" in the channels it reads, and no privileged intents (the text is not read). The token is never written to TSVs, logs or the screen
- To turn a word in the text itself into a link, add `anchor` (the word in the text) to the links element, and `nth` (which occurrence) if the same word appears more than once. In the "text form" on the screen that word becomes a link and nothing is added at the end of the line. If the word is not found in the text, it shows as "label ↗" at the end of the line and the tool's reply tells you. It still appears in the notes as "label: URL"
- Links can also point to a folder or file on this PC (not shared): write a file: URL such as `file:///C:/work/pattern/pdf` or a Windows path such as `C:\work\pattern\pdf` in the URL position (the links column of wbs.tsv works the same). Non-ASCII paths can be written as they are, and percent-encoded file: URLs are read too. Spaces separate the parts, so write a path with spaces as a file: URL with %20. Clicking it makes tadori ask the OS to open it (Explorer on Windows, Finder on Mac). Only folders and these kinds of files are opened: pdf, Office documents and sheets, csv, tsv, txt, md, png, jpg. Executables and network paths (\\server\…) are never opened. The screen only sends which link of which row in the ledger to open. "Copy text" leaves local links out (they do not open on other people's PCs)
- To mark the part of a long line that people should say when reading out (the point) or watch out for (a caution), pass `highlights` with words from the text: `[{ "kind": "key", "anchor": "finish today" }, { "kind": "note", "anchor": "due tomorrow" }]`. key = the point (a marker on screen), note = a caution (underlined); kind defaults to key. Pass the word exactly as written, with `nth` if it appears more than once. The text itself is not changed. Keep marks few (one or two per line). On screen the words are marked in the text form, in the per-issue summary and current line, and in the tree (the row's text box itself cannot be colored, so look at the text form below it). "Copy text" stays plain (so formatting does not break where it is pasted). Words not found in the text are reported in the tool's reply. When editing, pass all of them again; an empty array clears them. People can also select words on the screen and right-click to draw a marker or underline. Their marks appear in daily with by: "person". Passing highlights again (or an empty array) does not remove them; they are removed only when you edit the text so the word is gone, and daily_update says so in its reply (re-mark it with your own highlight if it still matters). Agents cannot set by
- For a ledger row whose source location is written as a plain URL (e.g. `Issue tracker https://…`), that URL becomes the link to the source of truth without going through the locator in sources.tsv
- A line given an `issue`, whether added or edited, starts with "issue number short title" just like the automatic lines

**The plan for the day** is a separate list from the lines: the order to work in, with times, written in the morning (e.g. 09:00 read the test results → 10:30 fix the screen layout → 18:00 evening meeting).
- It lives in the project **calendar**, `.tadori/calendar/`: each day in `YYYY/MM/DD.yaml` (e.g. `.tadori/calendar/2026/12/15.yaml`) and regular events in `recurring.yaml`. People may edit the files by hand; writes go into git. An event has `id`, `start`, `end`, `title`, `kind` (`work`, `meeting`, `break`, `other`), `issue`, `who`, `where`, `note` and `remind` (minutes before the start to remind; `0` for none). The 0.3.0 `meetings.tsv` and `.plan.tsv` files are still read and move to YAML when written
- One event at a time: `event_add` (returns its [ID]), `event_update` (changes only the fields passed), `event_remove`. To see a week or a month, `calendar` (`from`, `to`, up to 42 days)
- An agent writes the morning plan with `daily_plan` (`items: [{ time: "09:00", text: "…", issue?, who?, end?, kind?, where? }]`, up to 40). It replaces every event of that day except meetings; an empty array clears it
- Regular meetings live in `recurring.yaml`. `meeting_set` adds a regular meeting with days (`mon`, `tue-fri`, `weekdays`, `月〜水・金`; one row per time, so a meeting that starts later on Mondays has its own row) or a one-off meeting with `date`. A `date` row with no `time` means that regular meeting does not happen that day (a holiday or a cancellation). `meeting_remove` removes a row; `meetings` reads them
- The Calendar screen shows a week or a month. Click an empty time to add an event; click an event to edit or remove it
- Reminders: on any screen, 10 minutes before the start (change it with Remind on the Calendar screen; an event's `remind` comes first) a card appears at the bottom right and the OS shows a notification (the desktop app; in a browser only if notifications are allowed)
- The screen shows the plan and the meetings together in time order at the top of daily progress, with a line at the current time when you look at today. `daily` returns the same list after the lines
- For a plan item with `issue`, the screen shows the times lines for that issue were added or edited that day. **tadori does not decide whether a plan item is done or late**; how the day went is read from those times and from the lines
- A timer that reminds people before a meeting can read the day's meetings with `tadori meetings --date YYYY-MM-DD --json`

**The material for the draft** is only the records inside the project's repository (it does not sync with outside tools).
- Changes in WBS status
- Ledger diffs (rows added or edited that day)
- That day's check log (`.tadori/checks.tsv`)

Adding or editing ledger rows normally shows under a separate heading, **ledger upkeep**, apart from today's work (so it is not mistaken for finishing the deliverable).
For kinds where adding a row is itself "the work done", such as response records or test records, add a `work` column to `.tadori/kinds.tsv` and mark it (`yes`); then they show as today's work.
For ledger diffs, the commit author is taken as the owner. If the WBS owners and git names do not match, write the mapping in `.tadori/members.tsv` (columns `name` (owner) and `git` (git author name)).

**Remaining (empty cells left in a test sheet).** When the source of truth for testing (a sheet) still has empty cells, the agent writes one line per sheet with `daily_add` (`section: remain`): the sheet name and the empty No.s in the text, "Reason: …" and "Due: …" (when it should be done) in the text or note, and the sheet URL in `links`. tadori does not count the empty cells (the sheet is the source of truth). It shows these lines first, in the text and on the screen, and marks lines with no reason, no due date, no edit on that day, or no http(s) link (`daily` also lists them with their IDs at the end). A remaining line is carried to the next working day until it is removed, together with its edit time, so a line not edited every day shows "not updated today".

**The day in a word (the point of the report).** Apart from the list of lines, write what the day came to as one spoken paragraph of about 300 characters with `daily_add` (`section: lead`, `who` required, one per person per day; for a second one, edit the existing line with `daily_update`). Do not make it a list: for each issue, start with whether it is done or how much is left and whether there are problems, then add only the caution that affects a decision. tadori does not write it; an agent or a person does. On the screen it sits right under the plan for the day, large, and can be edited in place (with an owner picked and no line yet, writing in the empty box adds one). In the text (read-out, details and by issue) it also comes first. Example: "The lending limit is almost checked and has no problems so far. The return screen still needs a little more checking."

**A summary per issue (to read out).** When an issue has many lines for Today, add one short summary for it with `daily_add` (`section: summary`, `issue` required, one per issue per day). tadori does not write the summary; an agent or a person does. A good shape is: what happened → which phase it is in now → whether it finishes today → what comes after (end with a question if there is something to confirm). Example: "A spec change came in; we are in the middle of integration testing. It will not finish today. After that we prepare the release."
On the screen, **Read out** shows the summary at the top of Today instead of that issue's detailed lines, and **Details** shows the lines as before. `daily` with `read: true` returns the read-out text. Issues without a summary keep their lines either way.

On the screen, **By issue** groups the daily progress per issue: the issue number and short name, its source WBS row, its WBS work and status, the latest line (the summary, or the most recently edited line), and that issue's Today, Next working day and Questions lines together. Use it when several issues run in parallel. **By section** returns to the usual layout. In By issue you can also choose **Bullets** or **Numbers**. Numbers is the default: the tree in the text form and "Copy text" carry the same numbers (steps = 1, 2, 3… running across issues, their rows = 1-1, 1-2; the waiting block is numbered like a step), so you can point at "the line 2-1". Choosing Bullets is remembered on that PC.

**They are stored** in one file per day, `.tadori/daily/YYYY-MM-DD.tsv` (committed on every save; a person pushes).
Lines that a person or an agent edited, added or removed are not overwritten when the draft is made again. Only automatic lines nobody touched are rebuilt from new material.

Lines a person added or edited under "Next workday" on the previous workday (the latest earlier day that has a daily file) also appear under "Today" as plans. The previous day keeps its own lines. On the new day these lines behave like automatic lines: edit or remove them and the change stays.

The WBS (`ledger/wbs.tsv`) and the ledger have optional columns.
- WBS `owner`: the owner. For 2 or more people, separate them (any of ・、, /. You can filter by either name)
- WBS `issue`: the ID of the issue this work is for (a ledger row). Work for the same issue is merged into one line. Nothing is merged by guessing
  - When a WBS mixes rows of different issues, the Product screen shows the issues with their task counts under the project heading. Click one to filter by that issue, or use the Issue select. Switch to "By issue" to see a tree of issue → phase → task
  - On the Remaining work screen, each gap row shows which issue its row belongs to. tadori follows refs up from that row until it reaches the issue row or a WBS task that has an issue. The same Issue select filters it, and the chosen issue is shared by both screens
- `short` on the ledger's issue row: a short name. The text uses `short`, and the formal name (title) goes in the notes

The day a status changed is read from the WBS git history (the content of each commit). Edits not committed yet count as today's changes.
**Changes from before tadori was introduced (before the WBS was put in git) do not show.** That is why you see "0 today" right after introducing it. Commit status changes on the same day.

**The text form can be decided per project.** In `.tadori/daily-format.tsv` (columns `key`, `value`), write only what you want to change. Anything not written uses the default form. The defaults follow the language (English below; in Japanese they are `今日（{date}）{count} 件`, `［{tag}］` and so on — see guide.ja.md). Values you write are never translated.

| key | default | meaning |
|---|---|---|
| `today` | `Today ({date}): {count}` | heading for today ({date} = M/D weekday, {count} = number of items) |
| `next` | `Next working day ({date})` | heading for the next working day |
| `consult` | `Questions` | heading for things to discuss |
| `notes` | `Notes` | heading for the notes |
| `wbs` | `{id}` | how to write a WBS number ({id} = the ID as is, {num} = without the leading W and separators) |
| `continued` | (empty) | mark put in front of work that continues on the next working day (if it has no separator, add one space) |
| `numbering` | `continuous` | how lines are numbered. `continuous` = one sequence across headings, `per-section` = from 1 under each heading (notes are split by heading name) |
| `today_label`, `next_label`, `consult_label` | `Today`, `Next working day`, `Questions` | names used to split the notes when `per-section` |
| `upkeep` | `Ledger upkeep` | heading for adding or editing ledger rows (after things to discuss, before the notes; kept apart from today's work) |
| `upkeep_mode` | `show` | whether to show ledger upkeep (`show`, `hide`) |
| `lead` | `The day in a word` | heading for the day in a word (shown first, only on days that have it) |
| `remain` | `Remaining: {count}` | heading for remaining lines (shown before Today, only on days that have them) |
| `remain_reason`, `remain_due` | `Reason`, `Due` | words read as the reason and the due date in remaining lines (written as "word: content"; separate with "・" or ",") |
| `issue_link_field`, `issue_link_label` | (empty), `WBS` | the ledger column holding the URL of an issue's row in the source WBS, and the link's name. When set, lines with that issue and the issue's summary show "WBS ↗", and issues without a URL are reported on the screen and in `tadori nudge` (summary) |
| `tag_done`, `tag_doing`, `tag_plan`, `tag_wait`, `tag_upkeep`, `tag_checked` | `Done`, `In progress`, `Planned`, `Waiting`, `Upkeep`, `Checked` | words for the mark at the start of a line (empty means that mark is not shown). The mark follows where the line came from: changed to done today = done, changed to an in-between status = doing, next working day = plan, ledger upkeep = upkeep, check log = checked. For a line waiting on someone else's reply or review, a person or agent sets wait (it then counts as a waiting line, including the staleness check). People and agents can change it per line |
| `tag_format` | `[{tag}] ` | how the mark is written |
| `who_format` | `{who}: ` | how the owner name is written at the start of a line in text not filtered by owner (everyone's). Empty means it is not added |
| `badge_format` | ` <{badge}>` | how a line badge is written after the text (once per badge). Empty means badges are left out of the text (the screen still shows them) |
| `stale_hours` | `3` | after how many hours since its last edit a waiting line is marked as a stale wait. 0 turns it off. Only lines with a badge of tone wait, or whose text contains one of `wait_words`, count as waiting |
| `wait_words` | (empty) | words that make a line count as waiting when its text contains them (e.g. `checking,waiting for reply`). Empty means only badges are looked at |
| `issue_order` | (empty) | the order of issues on the daily screen (issue IDs separated by `,`). Listed issues come first in that order; unlisted ones go where `*` is, in the order they were written (at the end if there is no `*`). E.g. `ISS-4, ISS-2, *, ISS-1` puts a stalled ISS-1 at the bottom. Empty keeps the written order |
| `check_tags` | `done` | tags of the lines that should have a check record (a mark), separated by `,`. Empty means no line needs one |
| `check_ok` / `check_open` / `check_missing` | `Check recorded` / `Check has open misses` / `No check record` | words for the marks. Leave one empty to keep that mark out of the text |
| `check_format` | ` <{mark}>` | how the mark is written after the line (after the badges). Empty keeps it out of the text (the screen still shows it) |
| `intro` | (empty) | explanation shown at the top of the "Daily progress" screen (empty means tadori's default explanation) |
| `group_after` | `3` | on a day when more ledger rows of the same kind than this were added or edited, they are merged per kind into one line, "added N rows of …" (the IDs go to the notes) |

Work is merged into one line only when lines with the same issue, the same owner and the same continuation (work that continues, or work that starts) are next to each other. So when you filter by owner, other people's work does not get mixed in.

Only the skeleton is fixed: headings go today → next working day → things to discuss → notes, numbering is continuous, no locations inside the text, and formal names and locations go in the notes under the same number.
**This is a draft.** Rewording the text so the content is clear, reordering it and writing things to discuss are for a person or an agent.

## wiki My wiki (notes for the project)

Notes that people and agents keep together: test accounts, local and shared development environments, reminders.

- Pages live in `.tadori/wiki/`, one Markdown file per page (`.tadori/wiki/<name>.md`). Names use letters, digits, `-` and `_` only. Writes go into git (a person pushes)
- MCP: `wiki_pages` (list; with `query`, only the pages with the words, with the matching lines), `wiki_read`, `wiki_write` (writes the whole page; read it first with `wiki_read` to keep what others wrote), `wiki_remove` (git keeps the earlier versions)
- People read and write the same pages on the My wiki screen (the list and search on the left, reading and editing on the right, with a preview while editing)
- **Never write the value of a password, token or key.** Write where it is kept (for example, the shared vault). A page with a value like `password: …` or `token = …`, a value in a "password" column of a table, or a common token or key format is not saved; the reply says which line (a "where the password is kept" column and vault names are fine)
- Tables read well: `| Account | Role | Environment | Where the password is kept |`

## views The screens

`tadori serve` (or the desktop app) opens these screens. Each one has its own address after `#`, so you can pass a link in a meeting. Screens that open one row take its ID after a hyphen (for example `#trace-F-02`, `#calendar-2026-09-24`).

| Screen | Address | What it shows |
|---|---|---|
| Product | `#browse` | Each phase with its WBS tasks, rules, ledger rows, gaps and pending approvals. `#browse-W-03` opens a task |
| Remaining work to release | `#phases` | What is left in each phase before release: gaps and approvals still pending, as counts and the rows themselves |
| Daily progress | `#daily` | Each person's day: today, the next working day, things to discuss, ledger upkeep and what is left, as text to read out and as a tree per issue (topic: daily) |
| Calendar | `#calendar` | The week and month of events and regular meetings; people add, edit and remove events here. `#calendar-2026-09-24` opens a day |
| My wiki | `#wiki` | The project's notes in `.tadori/wiki/` (topic: wiki). `#wiki-<name>` opens a page |
| Rulesets | `#rules` | The rules by category, with how often each checkpoint found a miss in the last 30 days (topic: rules). Below them, failures without a rule and the findings that came back (the same as `repeat`) |
| Check log | `#log` | Checkpoint records and the check log, with a signal per rule and **Seen** for people (topic: checkpoint). `#log-<record ID>` opens a record, `#log?issue=<ID>` narrows to an issue |
| Trace | `#trace` | One ledger row and everything linked to it, up and down, with the source of truth. `#trace-<ID>` starts from that row. If there are past findings to read before changing that row (the same as `before`), they are listed with their preventive rows |
| Document versions | `#doc` | The git history of a document named in the ledger's `source`, and the diff between two versions. `#doc-<path>` opens a document |
| Projects | `#projects` | Projects opened on this PC; open another one from here |
| Settings | `#settings` | Phases and WBS statuses of the project, and the look of the screen on this PC (color scheme). Below, "Import from CSV or TSV": choose an exported file, pick the kind and the columns, preview, and add the rows to the ledger after checking (the same as `tadori import`; the text itself is not copied) |
| Glossary | `#glossary` | The words tadori uses on its screens, with what they mean |

## write Writing tools (MCP)

Do not edit the ledger or setting TSVs directly; write with the tools below. Each one checks the shape and the IDs before writing, reads the project again after writing, and reverts and refuses any write that would make it unreadable. Once written, it commits (a person pushes).

- Ledger: `item_add`, `item_update`, `item_remove` (refs only to IDs in the ledger. A row other rows point to cannot be removed)
- Record of syncing from the source of truth: after checking the source of truth and fixing the local row, add `synced_by` (who synced) to `item_update`. If you only confirmed "it matches the current source of truth" without changing anything, use `item_synced` (`id`, `who`). The tool fills in the time (`synced_at` and `synced_by` columns)
- WBS: `task_add`, `task_update` (status, dates, owner, issue. It commits right away, so "the day a status changed" in daily progress does not drift)
- Rules: `rule_add`, `rule_update`, `rule_remove`
- Grow rules from a failure: `lesson_add` (`failure`, the failure row; `rule`, the agreement put to the agent at a checkpoint from now on; optionally `pattern`, words that must not be written). It adds the failure to the ledger (kind `FL` by default), a note rule and, when words can spot it, a forbidden rule, all in one commit. The rules get the failure ID in their `source` column, so the rules screen links to the failure and the trace screen lists the rules born from it. `rule.at` is required (an agreement that is not read at a checkpoint does not take effect). Set where an existing rule came from with `source` on `rule_update` (only rows in the ledger)
- See which failures have become rules: `list_lessons` (optional `kind`, default `FL`). It lists each failure row with the rules whose `source` is that row and counts the rows with no rule yet. It only lists; whether a failure needs a rule is for a person to decide. On screen, "Failures without a rule" appears below the rules list
- Read before starting a change: `before` (`ids` = the IDs of the change; on the CLI, `tadori before W-07`). It lists the past findings (kinds `F` and `FL`) downstream of the change row or of a row it is directly based on, with the preventive rows (kind `R`) and the rules grown from each. Only links written as IDs in the ledger count. A finding with no preventive row is listed as such; whether that is enough is for a person to decide
- See the same leak repeat: `repeat` (no arguments; on the CLI, `tadori repeat`). It lists the findings (kinds `F` and `FL`) whose refs name an earlier finding, its preventive row (kind `R`) or a rule grown from it, under the first finding with its preventive rows and rules. A repeat of a repeat goes under the first finding too. Findings that only come from the same place are not counted as repeats. When a new finding is the same leak as an earlier one, write that ID in its refs. Whether the prevention was enough is for a person to decide
- Import from another ledger (CLI only): `tadori import review.csv --kind F --title subject --refs source`. Export review notes, finding memos or issue tickets from a spreadsheet or an issue tracker as CSV or TSV, and turn them into ledger rows. Only the ID (the `--id` column, or the next number of the kind), kind, title, the place and line of the record (`source`) and refs (the `--refs` column) are written; bodies are not copied. Without `--write` it only shows the rows. Rows whose refs are not in the ledger, and IDs already in it, are skipped, so running it again adds nothing twice. Writing commits once
- Document versions and diff: `doc_versions` (`id` is a row ID or the document path written in source; optional `from` and `to` are commit IDs). It lists the versions of the document a ledger row points to, newest first, from git, and by default returns the diff from the last approved version to the latest commit. On screen, open it from "Versions and diff" on a row of the trace screen. Only documents in the source column of ledger rows can be read
- Rules added in a period: choose a period on the checkpoint records screen, and the summary for a report lists the rules that entered the rulesets in that period and the failures they came from (the date is the commit where the rule's row first appeared; uncommitted rules are not listed)
- People table: `member_set`, `member_remove` (each person's roles and git author name)
- Phases: `phase_set` (a phase in use cannot be removed)
- Check: `run_check` (with `log`, adds to the check log in 5W1H)
- Project: `list_projects` (`counts: true` adds gaps, pending approvals, late tasks and tasks due today per project), `open_project` (switch the project this MCP connection handles)
- Exceptions in the server behind the screen: `server_errors` (when the screen says "Something went wrong inside the server", read where and what failed, newest first. The record is kept locally on the PC, not in the project folder)
- Which tadori this MCP is: `version` (the version, the commit it was built from and when, and whether it needs `pnpm build` and reconnecting with /mcp). Use it when a fix does not seem to show. The first line of `how_to` with no topic, and the version the MCP gives when it connects, also show the version and the commit (e.g. `0.0.1+7a08b11`), in case your session does not see tools added after it started
- Owner filter on the screen: `filter` of `screen`
- What the person sees now: `capture` of `screen` (returns the open view, pressed toggles, selected values and the text; `area` limits it to one part; add `capture: true` to another action to get the screen after it). To check how it looks (markers, underlines, broken lines, spacing), add `image: true` to also get a PNG of the same part (returned as an MCP image; the file is in tadori-captures in the local temp folder. Pseudo-elements and external images are not drawn, and local fonts are used)

**There is no tool that writes approvals by people.** Approvals (`ledger/approvals.tsv`) are written by the person who approved.

## screen Guiding while showing the screen

You can operate a person's screen (the tadori desktop app or browser) with the **agent cursor inside the screen** to show them things. The person's mouse is not used (not taken over).
Pass one of the following to the `screen` tool:
- `{ "action": "point", "target": "Ruleset", "message": "The rules are here" }` point at it and outline it in yellow
- `{ "action": "click", "target": "Ruleset" }` press it
- `{ "action": "type", "target": "Find", "value": "DD-2.3" }` type into a field
- `{ "action": "go", "hash": "#trace-F-02" }` move to a view (`#phases` `#rules` `#log` `#trace-<ID>` `#browse` `#settings` `#glossary`)
- `{ "action": "say", "message": "This is the gap" }` show a short message only
- `{ "action": "filter", "value": "Design owner" }` narrow every view to that person (or role). An empty `value` goes back to everyone

`target` is found by the text or button name shown on the screen (exact matches first).
You can only press what a person can press on the screen. Windows dialogs (such as choosing a folder) cannot be operated, so ask the person.
The desktop app is at `http://127.0.0.1:4873`. If it is open on another port, start MCP with `--screen http://127.0.0.1:<port>`.

## links Opening other tools

Write URL templates in `.tadori/links.tsv` (columns `tool url`) and the md / qa icons next to a gap become clickable.
Values you can insert: `{path}` (location from the project folder), `{repopath}` (location from the top of the git repository), `{abspath}`, `{line}`, `{id}`, `{rowid}` (the md-business row ID of a verification sheet row). A parameter whose inserted value is empty is left out of the link.
Example: `md-business	md-business://open?repo=github.com/<owner>/<repository>&path={repopath}&line={line}&id={rowid}` (md-business uses `id=` before `line=`, and opens the sheet with that row selected)
Templates such as `javascript:` `data:` `file:` are rejected when loading.

## human-logs Searching human logs

If you keep what people said (pasted from chat, what was posted, what was said in meetings) in dated md files (`YYYY-MM-DD.md`), list the folders in `.tadori/human-logs.tsv` (columns `path label`). `path` is relative to the project folder or absolute. tadori does not copy the logs; it reads them where they are (the place that keeps them is the source of truth).
- `find_items`: besides ledger rows, returns the log lines that contain all the words, newest first, as "date label file:line text" (even a word not in the ledger is found if a log has it)
- `trace`: after the links, shows the log lines that mention the ID (an ID followed or preceded by a letter, digit, `-` or `_` is read as a different ID). Logs are never used to judge links
- A folder that cannot be read is reported as a note, not skipped silently

## sources Links to the source of truth, and when it was synced

The ledger is a local copy; the source of truth (documents, sheets, issues) lives in outside tools. Write the sources of truth in `.tadori/sources.tsv` (columns `name url locator stale_days`), and rows whose ledger `source` column starts with that name get a link to the source of truth (the trace card on the screen, daily progress, `find_items`, `trace`, `tadori why`).
- `locator`: URL template that jumps to the exact place. `{url}` = the URL, `{loc}` = the text after the name, `{num}` = the first number in it. Empty means the URL as is
- `stale_days`: how many days after syncing from the source of truth a row is shown as "stale" (default 14). Rows with no sync record (`synced_at`) are also shown as stale
- Example: with `Issue sheet	https://issues.example.com/p	{url}/{num}	7`, a row whose `source` is `Issue sheet #12` opens `https://issues.example.com/p/12`

tadori does not sync with the source of truth. For a row shown as stale, a person or an agent compares it with the source of truth; if they fixed it, record it with `item_update` (with `synced_by`), and if it is fine as is, with `item_synced`.
Write URLs only in the project's `.tadori/sources.tsv` (never in tadori itself).

## playbook How to work (starting from zero, growing the rules, before a meeting)

A way of working for a person and an agent setting up a project for the first time. How each tool works is in its own topic (`start`, `daily`, `checkpoint`, `write` and so on).

### Starting from zero

Do not try to write a complete ruleset up front. Run the daily work, and add one rule each time a failure shows up. In the first one or two weeks, go in this order:

1. Create the project (`start`). Put the WBS and the issues in the ledger, and write the links to the source of truth in `.tadori/sources.tsv` (`sources`). Do not copy the contents of the source into the ledger
2. Write daily progress every day (`daily`). In the morning, the plan for the day with `daily_plan`; during the work, add and edit lines as things happen; in the evening, the day in a word (`section: lead`). That is enough at first
3. Choose checkpoints (`checkpoint`). Two are enough at first: before posting outside (`before-post`) and before a regular meeting (for example `before-meeting`, added in `.tadori/checkpoints.tsv`). Also decide the meeting time, and that preparation starts an hour before it
4. Keep the human logs. Keep what people told you and what you posted in chat, as is, in one md per day, and write where they are in `.tadori/human-logs.tsv` (`human-logs`). Later you can find "was this said?" with `find_items` and `trace`
5. When a finding or a failure shows up, add it to the ledger and the rules in the way described under "Growing the rules" below. In the first month, one or two new rules a day is normal
6. From the failures that happened twice, stop them with hooks or checking tools (`tadori checkpoint verify`, `tadori nudge`). Rely less on people paying attention
7. Once a week, look at failures without a rule with `list_lessons`, and at the rules that are often missed (how many misses checkpoints found) on the rules screen and in `list_rules`, and fix them together with a person

### Growing the rules (failure → mechanism)

- When a finding or a failure shows up, use `lesson_add` on the spot. It adds the failure row to the ledger (kind `FL` by default) and the rule born from it, with `source`. Do not end with "I will be careful"
- Attach a rule to the checkpoint where it should work (`at`). A rule placed where nobody reads it does not work
- Before adding a rule, write one bad example the rule should stop, and check that it stops it (write the failing example first, for rules too)
- When the same failure happens a second time, turn it into a machine stop (a hook or a checking tool), not only a written rule. Do not rely on attention for the third time
- Add where you checked (file:line, a ledger ID or a URL) to every statement you make firmly. Write "(checking)" for what you have not checked. `checkpoint_record` does not accept a "checked" that is only your own word either
- Apply what people tell you to the way work is done now (the columns of the sheet, how results are judged), not word for word. Do not change the way of working on your own

### Before a regular meeting or a report

- Start preparing about an hour before the meeting, without being told. tadori does not start on its own, so call `tadori nudge --at <the before-meeting checkpoint>` from a scheduled start or a hook. Starting just before is too late
- The order: read the source of truth again → fix the daily progress lines → read the before-meeting checkpoint with `checkpoint` and record it with `checkpoint_record` → hand over the text from `daily` with `read: true` as it is. Do not write your own separate notes
- Put the day in a word at the top of the notes: about 300 characters of spoken words a person can read out as is. It is "what the day came to", apart from the list, and the most important part of the report
- The first line of a report is "done / not yet, how much is left (estimate) / problems or not". Do not start with the details. Example: "Almost all checked, no problems. The return screen is still being checked and needs half a day more."
- Before the meeting, read waiting lines again to see whether an answer came. Do not report an old screen state as a fact (`daily` can check whether a waited-for thread has an answer)
- Raise another owner's delay as a question, without blame (`section: consult`)

### Before asking a person, before posting outside

- Before asking a person, follow the ledger, My wiki and the human logs (`find_items`, `trace`, `wiki_read`). If the answer is there, go on without asking. If you ask, say in a word what you followed and what was missing
- Before saying "it cannot be done", show the evidence of what you tried (a screen, an output file). Do not say "it cannot be done" without evidence
- Show text that goes outside (chat, issue comments, merge requests) to a person first; the person posts it. After it is out, check the contents on the source screen before saying "it is in"
- Identifiers in text that goes outside (commit numbers and so on) must be ones the reader can see

### When a person's hands are needed

- When you reach a step that needs a person (working on a real device, typing a password), do not only write it: call them in a way they notice, such as a sound (they may be away from the desk)
- Keep the call to one line: what to do and where. People type passwords themselves

### What not to do

- Same as `agent-rules`: do not judge that a gap is filled, do not approve, do not fill in test results for people
- Do not make "almost done" out of ratios or scores. Say it with counts and facts

## agent-rules What agents must follow

- **Do not decide that a gap has been filled.** tadori only goes as far as listing the gaps. Only a person can say "yes, that really was a gap" or "it is fixed"
- **Do not approve.** `ledger/approvals.tsv` is written by the person who approved. MCP has no way to approve either
- **Do not fill in test result fields for someone else.** Pass or fail is written by the person who saw the real thing
- **Do not make percentages or scores.** Report only facts: what the gaps are and how many, pending approvals, statuses, and days late
- **Do not copy the content of originals into the ledger.** source holds only the location. The source of truth is in the original's tool (md-business, git-qa and so on)
- **Do not add links by guessing.** refs holds only the IDs of rows you know it is based on
- **Commit, but do not push. A person pushes after checking the content.**
- When explaining the screen to a person, use the words from `glossary` (gap, phase gate, remaining work, task, trace)
- Read next: `playbook` (starting from zero, growing the rules, before a meeting)
