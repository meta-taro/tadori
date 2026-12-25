# tadori

**English** | [日本語](README.ja.md)

> Under active development (the desktop app, CLI and MCP server work today).
> Direction: [PRD.md](PRD.md) (Japanese). Decisions and the reasons behind them: [docs/decisions.md](docs/decisions.md) (Japanese).
> Website and downloads: https://meta-taro.github.io/tadori/

**A ledger on git that links every sentence of a spec to its test cases, test evidence, findings and preventive actions — by ID.**
Each project phase has its own ruleset, and tadori shows *where the links are missing* ("gaps"). Deciding that a gap was really a gap is always left to a person.

## Why

When a defect slips through, explaining "could we have caught it back then?" and "why didn't testing find it?" means digging through four or five places: design documents, test specs, issue tickets, reviews and chat logs.
**The records exist. The links between them only live in people's heads.**

The more development is delegated to AI agents, the more you need to be able to trace, after the fact, what an agent based its "I checked it" on.

## Run it

You need Node.js 22+ and pnpm.

```bash
pnpm install
pnpm dev:en       # build, then open the screen on the fictional sample project (English) → http://127.0.0.1:4870/
pnpm dev          # the same sample, written in Japanese
```

To open it as a desktop app (Tauri) you also need Rust.

```bash
pnpm --filter @tadori/desktop dev   # a window opens; pick a project folder (one that contains .tadori). Next time it reopens the last project
```

The window just starts `tadori serve` in the background and shows its screen (the checks run on the same core as the CLI).

Installers (macOS Apple silicon / Intel, Windows x64 / ARM) are built by GitHub Actions when you push a tag starting with `v` (e.g. `v0.1.0`), and attached to a draft release. Check the contents before publishing. To build locally: `pnpm --filter @tadori/desktop bundle`.

Before tagging, run `pnpm release:check`. Besides the tests, it checks that this README and the website (`site/`) match the version about to ship: the version numbers (CHANGELOG, "Next" and "Done" here and on the roadmap), the Node.js version in the install steps, download links not pinned to an older version, every MCP tool described in the guide, and the screenshots (each one can be retaken with `packages/ui/e2e/shots.spec.ts`, and a MINOR version needs new ones). If anything is out of date, the check fails and the version is not shipped (`harness/docs-sync.ts`). It also checks that each feature section on the website is wrapped correctly, so the two-column layout does not break at desktop width.

The HTML of the website and of the app screen is linted with [html-validate](https://html-validate.org/) (`pnpm lint:html`, settings in `.htmlvalidate.mjs`). It runs in `pnpm verify`, so before every commit and before shipping.

To run the type check, tests, placement check and the personal/client-name check before every commit (once per clone). The name list cannot be public, so it lives outside the repository in `~/.claude/deny-words.txt` (or `~/.config/oss-guard/deny-words.txt`), one regular expression per line. If the list is empty, commits and pushes stop. A commit message needs a body that says why the change is needed, and when you add code comments it needs a `コメントの意図:` section with one line per comment saying why that comment is needed (`.githooks/commit-msg.mjs`). In Claude Code the same list is also checked before each file write (`.claude/hooks/deny-write.mjs`):

```bash
git config core.hooksPath .githooks
```

No environment variables or secrets are needed (no `.env`).

If an exception happens inside the background server, tadori keeps the time, the API and a summary of the error on your machine (Windows: `%LOCALAPPDATA%\tadori\logs`, macOS: `~/Library/Logs/tadori`; override with `TADORI_LOG_DIR`). Request bodies (your project's content) are never recorded. Agents can read the log with the MCP tool `server_errors`.

Update check: *Help › Version and updates* and, once a day at startup, tadori looks up the latest public release on GitHub — nothing about your project is sent. Turn it off with `TADORI_UPDATE_CHECK=off` in offline environments. When a newer version exists, the desktop app offers *Update and restart* (a signed update; it only installs when you press it). Opened in a browser, tadori only offers the download page.

## Language

English and Japanese. The app's screens, messages, the CLI, the MCP tools and the usage guide follow your OS / browser language (Japanese → Japanese, anything else → English). Switch it from the desktop app's *View* menu, with `--lang en|ja` on the CLI, or with `TADORI_LANG=en|ja`. Everything you write in a project (phase names, column names, the daily-report wording, …) is kept exactly as you wrote it.

## Commands

| Command | What it does |
|---|---|
| `tadori init [project] [--name name]` | Puts a minimal configuration (`.tadori/`) and ledger (`ledger/`) into a project repository. Existing files are never overwritten. Rules are only added as commented examples (a phase without rules shows "no rules", never "passed") |
| `tadori check [project]` | Gaps and pending human approvals per phase. Exits with code 1 when there are gaps (usable in CI). `--log` appends a who/what/when/where/why/how record to the check log |
| `tadori meetings [project] [--date date] [--json]` | The meetings on a day from the project calendar (`.tadori/calendar/`: regular events in `recurring.yaml`, each day in `YYYY/MM/DD.yaml`). `--json` is for a timer that reminds before a meeting |
| `tadori daily [project] [--who person] [--date date]` | Per-person daily progress (today, next working day, questions, notes). The wording is configurable per project. Same content as the *Daily* screen and the MCP tool `daily`. On the screen it can also be read per issue (issue → summary → step → line, numbered; the issue order is set with `issue_order` in `.tadori/daily-format.tsv`), with waiting lines, links on words, highlights (people can also select words and right-click to draw a marker or underline) and chat threads. At the top, the plan for the day (written by an agent with `daily_plan` in the morning) and the regular events from the calendar are shown as the flow of the day. The *Calendar* screen shows a week or a month, where people add and edit events; reminders appear before each event. The *My wiki* screen holds project notes (test accounts, environments, reminders) in `.tadori/wiki/`, also read and written by agents with `wiki_*` |
| `tadori checkpoint [project] [--at checkpoint]` | The rules that apply at a checkpoint (e.g. before a commit), as check items. `checkpoint verify` exits with 1 when the last record does not cover every applicable rule (for git pre-commit or an agent hook). `--repo` checks the staged change of another repository |
| `tadori nudge` / `tadori report` / `tadori stage` / `tadori brief` | For agent hooks: tell the agent it passed a checkpoint without a record (`nudge`), tell the person what was recorded since the last report with a signal per record (`report`), hand over the steps of a stage when it begins (`stage`), and the morning summary of late and near tasks (`brief`) |
| `tadori how-to [topic]` | Usage guide (same as the MCP tool `how_to`). Topics: start, ledger, rules, check, daily, write, screen, links, sources, agent-rules |
| `tadori why <ID> [project]` | Everything upstream and downstream of one item, and where the chain breaks |
| `tadori before <ID>[,<ID>...] [project]` | Before starting a change, the past findings linked to it, with their preventive rows and rules. The Trace screen shows the same when you trace from that row |
| `tadori repeat [project]` | The same leak coming back: findings whose refs name an earlier finding, its preventive row or its rule, under the first finding. Also below the Rulesets screen |
| `tadori import <CSV or TSV> --kind <kind> --title <column> [--id <column>] [--refs <column>] [--write] [project]` | Turn records exported from another ledger into ledger rows (ID, kind, title, place and line of the record, refs; bodies are not copied). Without `--write` it only shows the rows. The Settings screen does the same: choose a file, preview, then add |
| `tadori projects [project...]` | For each project: gaps, pending approvals, late tasks (days, owner) and tasks due today. No totals or ranking. Without folders, the desktop app's recent projects |
| `tadori serve [project]` | Opens the screen locally (127.0.0.1): remaining work to release (timeline / cards), WBS (split by issue when it mixes issues), rulesets, daily progress, check log (checkpoint records with a signal: red = not fixed or no record, yellow = the agent's own report, blue = a person looked at the evidence and pressed *Seen*), document versions and diffs, trace, projects (the open one and recent ones), settings |
| `tadori mcp [project]` | MCP server over stdio. Tools: usage (`how_to`), glossary, remaining work (`get_remaining`), gaps (`list_leaks`), trace, `find_items`, the in-app agent cursor (`screen`), daily progress (`daily`, `daily_add`, `daily_update`, …), checkpoints (`checkpoint`, `checkpoint_record`), lessons (`lesson_add` grows a rule from a failure, `list_lessons`), document versions (`doc_versions`), write tools (ledger, WBS, rules, people, phases, logged check, project switching — see `how_to write`), and `server_errors`. There is deliberately **no tool that records a human approval**, and none that presses *Seen* on a checkpoint record. `--screen` changes which screen the cursor drives |

```bash
node packages/cli/dist/main.js check examples/lend-v12
node packages/cli/dist/main.js why F-02 examples/lend-v12
node packages/cli/dist/main.js serve examples/lend-v12 --port 4870
```

Changes made on the screen (settings, WBS status, rules, daily progress) are written back to the TSV files, and committed if the project folder is its own git repository.
**tadori never pushes.** Each person checks the contents in their own clone and pushes.

### Use it from an agent (MCP)

With Claude Code, after building, connect it with one line (adjust the paths):

```bash
claude mcp add tadori -- node /path/to/tadori/packages/cli/dist/main.js mcp /path/to/your-project
```

A connected agent first reads `how_to` → `start` and `agent-rules` (the rules it must follow). The guide itself is [packages/cli/guide.md](packages/cli/guide.md).
With `screen`, the agent can operate the tadori screen a person has open, using its own cursor inside the app (it never takes over the person's mouse).

## Project folder layout

The whole ledger is TSV on git. People can read it without tadori. Every file and every column, with what it means: [docs/project-files.md](docs/project-files.md).

```text
.tadori/project.tsv        project name
.tadori/phases.tsv         order of phases (differs per company / product)
.tadori/statuses.tsv       WBS status settings
.tadori/kinds.tsv          display names of ledger kinds (optional, e.g. TC → test case)
.tadori/columns.tsv        display names of ledger columns (optional)
.tadori/sources.tsv        URLs of the sources of truth (external docs, sheets, issues) and when a synced row counts as stale (optional; see `tadori how-to sources`)
.tadori/links.tsv          URL templates for opening other tools (optional; placeholders {path}, {repopath}, {abspath}, {line}, {id}, {rowid}; javascript: etc. are rejected)
.tadori/sheets.tsv         md-business verification sheets read as ledger rows, without copying (optional; tadori how-to ledger)
.tadori/rulesets/*.tsv     rulesets per phase (checks: covered / refers / filled / allowed / approval; note = a written agreement that is read, not checked; owner = role responsible)
.tadori/rule-groups.tsv    rule categories (optional; id, name, order). A rule's group column points here
.tadori/checks.tsv         check log (who, what, when, where, why, how)
.tadori/checkpoints.tsv    checkpoints (optional; e.g. before-commit) and the command that starts each stage
.tadori/checkpoint-log.tsv checkpoint records (which rules were checked, the evidence, misses)
.tadori/checkpoint-seen.tsv who pressed *Seen* on a checkpoint record, and when (written from the screen only)
.tadori/members.tsv        people and roles (optional)
.tadori/daily/*.tsv        daily progress, one file per day
.tadori/daily-format.tsv   daily-progress wording and options per project (optional; tadori how-to daily)
.tadori/human-logs.tsv     folders of dated human logs (YYYY-MM-DD.md: chat posts, what was said in meetings), read where they are and found with find_items and trace (optional; tadori how-to human-logs)
ledger/items.tsv           the ledger (design sections, commits, test viewpoints, test cases, test runs, findings, preventive actions)
ledger/wbs.tsv             WBS tasks
ledger/approvals.tsv       human approvals (written by people)
```

The samples are [examples/lend-v12-en](examples/lend-v12-en) (a fictional "Equipment Lending App v1.2", in English) and the same project written in Japanese, [examples/lend-v12](examples/lend-v12).
**Real project data never goes into this repository.** Keep a real project's ledger in that project's own repository.

## Repository layout

```text
packages/core     the checking core (reads the ledger, finds gaps, phase gates, traces). No runtime dependencies
packages/cli      the tadori command and the local server
packages/ui       the screen (served as-is by tadori serve)
packages/desktop  the desktop app (Tauri 2). Starts tadori serve in the background and shows its screen
site/             the website (GitHub Pages, plain HTML, no build step)
examples/         the fictional sample project
```

```bash
pnpm verify       # type check and tests
pnpm e2e          # screen tests (Playwright; opens the sample project. On Windows it uses the installed Edge)
pnpm harness      # pre-release checks: runs the built CLI, MCP (a real stdio process) and serve (real HTTP) the way users do
pnpm harness:bundle  # the same checks against the copy that goes into the installers (packages/desktop/src-tauri/tadori)
pnpm release:check  # all of the above. Runs before every push (.githooks/pre-push) and before installers are built
# website screenshots of the fictional sample (site/img). Run in packages/ui:
#   TADORI_SHOTS=ja npx playwright test shots
#   TADORI_SHOTS=en TADORI_E2E_EXAMPLE=lend-v12-en npx playwright test shots
```

## Out of scope

- Issue tracking, running tests, or editing documents (use the tools you already have)
- Quality scores or percentages
- Syncing with external tools (GitHub, GitLab, issue trackers)

## Works with

- [md-business](https://github.com/meta-taro/md-business) — specs and verification sheets
- [git-qa](https://github.com/meta-taro/git-qa) — running tests and keeping evidence

## Roadmap

https://meta-taro.github.io/tadori/roadmap.html

## Versions

From 0.3.0, each part of the version number means something (versions already released keep their numbers):

- **PATCH** (0.3.1): bug fixes only
- **MINOR** (0.4.0): the theme chosen in advance is complete
- **MAJOR** (1.0.0): every condition for 1.0 is met
- Trial builds are pre-releases such as `v0.3.0-rc.1` and are not offered as automatic updates

**Done — 0.12.0:** the same leak coming back, and records from other ledgers. `tadori repeat` and MCP `repeat` list findings whose refs name an earlier finding, its preventive row or a rule grown from it, under the first finding; findings that only come from the same place are not guessed to be repeats. `tadori import` turns review notes, finding memos and issue tickets exported from a spreadsheet or an issue tracker as CSV or TSV into ledger rows (ID, kind, title, place and line of the record, refs; bodies are not copied).

**Done — 0.11.0:** read the past before a change. `tadori before <ID>` and MCP `before` list the past findings linked by ID to a change (a WBS task or a design section), with their preventive rows and the rules grown from them. A finding with no preventive row is listed as such; whether that is enough is for a person to decide. Daily progress also stops re-reading every past commit each time it opens.

**Done — 0.10.0:** a playbook in the guide. `how_to` (and `tadori how-to playbook`) has a `playbook` topic for a person and an agent setting up a project from zero: the order of the first weeks, how to grow rules from failures, what to do before a regular meeting or a report, before asking a person or posting outside, and when a person's hands are needed. `start` and `agent-rules` point to it.

**Next — 1.0.0:** the remaining conditions below need people: use on two real projects, a signed Windows installer, and the automatic update checked on real macOS and Windows machines.

**Conditions for 1.0:**

1. Used on two real projects, where people confirmed that gaps tadori reported were real gaps
2. The ledger columns and the files under `.tadori/` are documented, and a project made with the last 0.x version opens in 1.0 unchanged (checked by a test)
3. Installers code-signed on both macOS and Windows
4. Automatic update from the last 0.x version to 1.0 checked on macOS and Windows
5. Every MCP tool and screen described in the guide, in English and Japanese

What each version is about: [CHANGELOG.md](CHANGELOG.md).

## License

MIT

## How this repository is developed

People and AI agents develop it together. The rules are in [CLAUDE.md](CLAUDE.md) and [`.claude/rules/product-baseline.md`](.claude/rules/product-baseline.md) (Japanese).
