# Project files

[日本語](project-files.ja.md)

Everything tadori reads or writes in a project folder, in one place: each file, whether it is required, who writes it, and every column (or YAML key) tadori reads. How to use each one is in the guide (`tadori how-to <topic>`); this page is the reference.

## Rules that apply to every file

- TSV files are tab-separated with a header line. Lines starting with `#` are comments. A cell with no value stays empty (not `—` or `N/A`).
- Columns are found by name, not by position, so their order does not matter. Columns tadori does not know are ignored, except in `ledger/items.tsv` and `ledger/wbs.tsv`, where they are read as extra fields that rules can check.
- Files marked *optional* may be missing; tadori then uses its defaults. A *required* file that is missing is reported as a problem rather than read as empty (an empty ledger would look like zero gaps).
- tadori commits what it writes when the project is a git repository. A person pushes.
- **Compatibility:** a column listed here keeps its meaning in later versions. New columns are added as optional. Older forms that tadori moved away from are still read (see "Older forms"). A test opens a project made with an earlier version and checks it reads the same.

## Project settings

### `.tadori/project.tsv`

Optional. One row. Written by a person (or `tadori init`).

| Column | Meaning |
|---|---|
| `name` | The project name shown on the screen |
| `brief_columns` | WBS columns to include in the morning summary (`tadori brief`), separated by `\|` (e.g. `note\|version`) |
| `schedule_label` | What to call `ledger/wbs.tsv` on the screen (e.g. schedule, milestones) |

### `.tadori/phases.tsv`

Required. The phases of the project, in order. Written by a person or from the Settings screen.

| Column | Meaning |
|---|---|
| `id` | Phase ID, used by rules and WBS tasks |
| `name` | Display name |
| `order` | A number; phases are shown from the smallest |

### `.tadori/statuses.tsv`

Required. WBS statuses. The first row means "not started"; a status with tone `ok` means "done". Written by a person or from the Settings screen.

| Column | Meaning |
|---|---|
| `id` | Status ID written in `ledger/wbs.tsv` |
| `name` | Display name (writing the name in the WBS also works) |
| `tone` | `none`, `wait`, `hole` or `ok` |

### `.tadori/kinds.tsv`

Optional. How to read ledger kinds.

| Column | Meaning |
|---|---|
| `id` | A ledger kind (e.g. `DD`) |
| `name` | How to read it (e.g. detailed design section) |
| `work` | A mark (`yes`, `○`, `1`, `true`) when rows of this kind are the work itself; adding them counts as work done, not ledger upkeep, in the daily progress |

### `.tadori/columns.tsv`

Optional. How to read extra ledger columns.

| Column | Meaning |
|---|---|
| `id` | A column name in `ledger/items.tsv` |
| `name` | How to read it |

### `.tadori/members.tsv`

Optional. People, for matching WBS owners, git authors and roles.

| Column | Meaning |
|---|---|
| `name` | The person's name as used for owners |
| `git` | Their git author name (may be empty) |
| `roles` | Roles they hold, separated by `・` or `,` (e.g. design owner) |

### `.tadori/links.tsv`

Optional. URL templates for opening other tools.

| Column | Meaning |
|---|---|
| `tool` | Tool name |
| `url` | URL template. Forms that run commands (such as `javascript:`) are refused |

### `.tadori/sources.tsv`

Optional. The sources of truth that ledger rows point to.

| Column | Meaning |
|---|---|
| `name` | Prefix matched against the start of a ledger row's `source` |
| `url` | URL of the source |
| `locator` | Optional template for the place inside the source; `{url}` is replaced |
| `stale_days` | Days after which a row not synced is shown as stale (default 14) |

### `.tadori/sheets.tsv`

Optional. md-business verification sheets read as ledger rows without copying. tadori never writes to the sheets.

| Column | Meaning |
|---|---|
| `path` | The sheet, inside the project folder |
| `kind` | Ledger kind for its rows (e.g. `TC`) |
| `id` | Sheet column used as the row ID (empty uses md-business's row ID) |
| `title` | Sheet column used as the name |
| `refs` | Sheet column holding the IDs the row is based on |

### `.tadori/human-logs.tsv`

Optional. Folders of dated human notes (`YYYY-MM-DD.md`), read in place by `find_items` and `trace`. Never copied.

| Column | Meaning |
|---|---|
| `path` | The folder (relative to the project or absolute) |
| `label` | Name shown with the hits |

### `.tadori/howto/<topic>.md`

Optional. Project-specific how-to pages, listed by `tadori how-to` and the `how_to` tool. The file name is the topic and the first line is the title. Written by a person.

## Ledger

### `ledger/items.tsv`

Required. The ledger: design sections, commits, viewpoints, test cases, test records, findings and so on. Agents write it with `item_add` / `item_update`; people may edit it by hand.

| Column | Meaning |
|---|---|
| `id` | Row ID, unique across the ledger and the WBS |
| `kind` | Kind of row (e.g. `BD`, `DD`, `TC`, `RUN`, `F`) |
| `title` | Name |
| `source` | Where the original is (location only, not content) |
| `refs` | IDs of the rows this row is based on, separated by `、` or `,` |

Any other column is an extra field (e.g. `change`, `result`) that rules can check with `field` and `only`.

### `ledger/wbs.tsv`

Optional. The plan. Each task can also be traced as a ledger row of kind `W`.

| Column | Meaning |
|---|---|
| `id` | Task ID (starts with W) |
| `phase` | Phase ID |
| `name` | Task name |
| `start` | Start date, `YYYY-MM-DD` |
| `end` | End date, `YYYY-MM-DD` |
| `status` | Status ID (or name) from `.tadori/statuses.tsv` |
| `owner` | Who does it |
| `issue` | The ledger ID of the issue this work is for |
| `url` | http(s) URL of this task's row in the source WBS |
| `links` | Links to deliverables: `display name URL > word`, separated by ` \| ` |

Other columns are kept as extra fields (shown by `brief_columns`).

### `ledger/approvals.tsv`

Optional. Approvals, **written only by the person who approved**. Agents never write it.

| Column | Meaning |
|---|---|
| `rule` | ID of an `approval` rule |
| `status` | `承認` / `差し戻し` / `待ち`, or `approved` / `sent back` / `pending` |
| `who` | Who approved |
| `when` | Date, or date and time with offset |

## Rules and checks

### `.tadori/rulesets/*.tsv`

Required (the folder). Rules, one file per phase or however you like. `rules.local.tsv` holds rules of `local` categories and is kept out of git.

| Column | Meaning |
|---|---|
| `id` | Rule ID |
| `phase` | Phase ID (may be empty only for `note` and `grounded`) |
| `kind` | `covered`, `refers`, `filled`, `allowed`, `forbidden`, `grounded`, `approval` or `note` |
| `from` | Kind of rows checked |
| `to` | Kind of rows they must link to (`covered`, `refers`) |
| `field` | Column checked (`filled`, `allowed`, `forbidden`), or `source` / `screen` for `grounded` |
| `only` | Narrows rows: `column=value`, `column=a\|b`, `column!=value` |
| `values` | Allowed values or words, separated by `\|` |
| `group` | Category ID from `.tadori/rule-groups.tsv` |
| `owner` | Who fixes the gap |
| `label` | One sentence for people |
| `at` | Checkpoints where the rule is asked, separated by `\|` |
| `check` | The question asked at those checkpoints (empty uses `label`) |
| `source` | Ledger rows the rule was born from, separated by `\|` |
| `merged_from` | Older rule IDs this rule merges, separated by `\|` |

### `.tadori/rule-groups.tsv`

Optional. Categories of rules.

| Column | Meaning |
|---|---|
| `id` | Category ID |
| `name` | Display name |
| `order` | Sort order |
| `color` | `none`, `wait`, `hole`, `ok`, `blue`, `green`, `yellow`, `red`, `purple` or `gray` |
| `scope` | `team` (in git) or `local` (only this person; kept out of git) |

### `.tadori/checkpoints.tsv`

Optional. The project's checkpoints. Without it, the defaults are `sheet-start`, `cases-written`, `before-judge`, `before-post` and `before-commit`.

| Column | Meaning |
|---|---|
| `id` | Checkpoint ID, used in a rule's `at` |
| `name` | Display name |
| `nudge` | `block` to block in hooks; `notify` or empty only notifies |
| `enter` | Regular expression matching the command that starts this stage (e.g. `^git push`) |

### `.tadori/checkpoint-log.tsv`

Written by tadori (`checkpoint_record`), append only. Do not edit.

| Column | Meaning |
|---|---|
| `run` | Record ID, shared by the rows of one record |
| `when` | Date and time |
| `who` | Who recorded it |
| `at` | Checkpoint ID |
| `target` | What was checked (a ledger ID, or the staged change) |
| `ruleset` | Commit of the rulesets used |
| `rule` | Rule ID |
| `result` | `ok`, `na`, `fixed` or `open` |
| `where` | Where it was checked (ID, file:line or URL) |
| `note` | What was missing and what was done |
| `issue` | Issue ID the record belongs to |

### `.tadori/checkpoint-seen.tsv`

Written from the screen only, append only: a person looked at the evidence of a record.

| Column | Meaning |
|---|---|
| `run` | Record ID |
| `rule` | Rule ID in that record |
| `who` | Who looked |
| `when` | When |

### `.tadori/checks.tsv`

Written by `tadori check --log`, append only. The check log in 5W1H.

| Column | Meaning |
|---|---|
| `when` | Date and time |
| `who` | Who checked |
| `what` | Rule and its label |
| `where` | Place checked |
| `why` | Why it was checked |
| `how` | How (e.g. `tadori check`) |
| `result` | The result |

## Daily progress and calendar

### `.tadori/daily/YYYY-MM-DD.tsv`

One file per day. Written by tadori (`daily_add`, `daily_update`, the screen).

| Column | Meaning |
|---|---|
| `id` | Line ID |
| `who` | Whose line |
| `section` | `today`, `next`, `consult`, `upkeep`, `summary`, `remain` or `lead` (the day in a word; one per person per day) |
| `text` | The line |
| `wbs` | WBS IDs, separated by `,` |
| `issue` | Issue ID |
| `note` | Note read when asked |
| `origin` | `auto`, `edited`, `manual` or `removed` |
| `key` | What an automatic line came from (e.g. `wbs:today:W-01`) |
| `tag` | `done`, `doing`, `plan`, `wait`, `upkeep` or `checked` |
| `links` | Links: `display name URL > word`, separated by ` \| ` |
| `badges` | Small badges with a tone |
| `updated` | When the line was last changed |
| `checks` | Checkpoint record IDs, separated by `,` |
| `thread` | URL of the chat post being waited on |
| `highlights` | Marked words (point or caution) |

### `.tadori/daily-format.tsv`

Optional. The text form of the daily progress, as `key` / `value` rows. Write only what you change. Defaults are in the guide (`tadori how-to daily`).

Keys: `today`, `next`, `consult`, `notes`, `wbs`, `continued`, `numbering`, `today_label`, `next_label`, `consult_label`, `group_after`, `intro`, `upkeep`, `upkeep_mode`, `remain`, `lead`, `remain_reason`, `remain_due`, `tag_done`, `tag_doing`, `tag_plan`, `tag_wait`, `tag_upkeep`, `tag_checked`, `issue_link_field`, `issue_link_label`, `tag_format`, `who_format`, `badge_format`, `stale_hours`, `wait_words`, `check_tags`, `check_ok`, `check_open`, `check_missing`, `check_format`, `issue_order`.

### `.tadori/calendar/recurring.yaml`

Optional. Regular events, under `recurring:`.

| Key | Meaning |
|---|---|
| `recurring` | The list of events |
| `id` | Event ID |
| `title` | Name |
| `days` | Days (`mon`, `tue-fri`, `weekdays`, `月〜水・金` …) |
| `start` | Start time, `HH:MM` |
| `end` | End time |
| `kind` | `work`, `meeting`, `break` or `other` (default `meeting`) |
| `where` | Place |
| `note` | Note |
| `remind` | Minutes before the start to remind (`0` for none) |

### `.tadori/calendar/YYYY/MM/DD.yaml`

Optional. One file per day. Written by `event_add` / `event_update` / `event_remove` or by hand.

| Key | Meaning |
|---|---|
| `events` | The list of that day's events |
| `skip` | Names of regular events that do not happen that day |
| `id` | Event ID |
| `start` | Start time, `HH:MM` |
| `end` | End time |
| `title` | Name |
| `kind` | `work`, `meeting`, `break` or `other` |
| `issue` | Issue ID |
| `who` | Whose event |
| `where` | Place |
| `note` | Note |
| `remind` | Minutes before the start to remind |

## Wiki

### `.tadori/wiki/<name>.md`

Optional. One Markdown page per file. Names use letters, digits, `-` and `_`. Written by `wiki_write` or by hand.

## Older forms

Still read; when tadori writes, it moves them to the calendar YAML and removes the old file.

### `.tadori/meetings.tsv`

The 0.3.0 regular meetings.

| Column | Meaning |
|---|---|
| `name` | Name |
| `days` | Days |
| `date` | A single date (a one-off meeting, or a day off when `time` is empty) |
| `time` | Start time |
| `end` | End time |
| `note` | Note |

### `.tadori/daily/YYYY-MM-DD.plan.tsv`

The 0.3.0 plan for the day.

| Column | Meaning |
|---|---|
| `id` | ID |
| `time` | Start time |
| `end` | End time |
| `text` | What to do |
| `issue` | Issue ID |
| `who` | Whose plan |
