# Changelog

One line per version: what the version is about. From 0.3.0, version numbers follow the rules in the README ("Versions"). Trial builds (`-rc.N`) are not listed here.

## 0.12.0

The same leak coming back, and records from other ledgers: `tadori repeat` and MCP `repeat` list findings whose refs name an earlier finding, its preventive row or its rule, under the first finding; `tadori import` turns review notes, finding memos and issue tickets exported as CSV or TSV into ledger rows (ID, kind, title, place and line, refs; bodies are not copied).

## 0.11.0

Read the past before a change: `tadori before` and MCP `before` list the past findings linked by ID to a change (a WBS task or a design section), with their preventive rows and the rules grown from them; daily progress no longer re-reads every past commit of the ledger and WBS each time it opens.

## 0.10.0

A playbook in the guide: `how_to` and `tadori how-to` have a `playbook` topic for setting up a project from zero (the order of the first weeks, growing rules from failures, what to do before a regular meeting or a report, before asking a person or posting outside); `start` and `agent-rules` point to it.

## 0.9.0

The day in a word: daily progress takes one spoken paragraph per person per day (`section: lead`, apart from the list of lines) saying what the day came to; it sits right under the plan for the day on the screen, can be edited in place, and comes first in the read-out and copied text. tadori does not write it.

## 0.8.0

Usable by keyboard, at any text size, without relying on colour: all 12 screens (light and dark) and every page of the website pass the axe-core check for WCAG 2.2 AA in the release check; text colours meet AA contrast, keyboard focus is always visible, reduced motion stops animation, screens do not overflow at 200% text, and lateness is written in words as well as colour.

## 0.7.0

Every tool and screen in the guide: all MCP tools and the 12 screens, with their `#` addresses, are described in the English and Japanese guides (`tadori how-to views`), and the release check stops when one is missing.

## 0.6.0

Project files you can rely on across versions: every file and column tadori reads or writes is described in `docs/project-files.md` (and the Japanese version), with a test that fails when one is left out; and a project written in the 0.5.0 form is kept frozen, with a test that the new version reads it the same.

## 0.5.1

The screen redraws at once when calendar events (`.tadori/calendar/*.yaml`) or wiki pages (`.tadori/wiki/*.md`) change, as it already did for TSV files, so events an agent adds with `event_add` show without reloading.

## 0.5.0

Agent judgments a person can check: a checkpoint `ok` must point at a ledger or WBS ID, a file and line, or a URL; `grounded` rules flag daily lines that say something cannot be done without the source read and the screen tried; remaining work in test sheets (`section: remain`) comes first in the daily progress, with marks for a missing reason, due date, same-day update or sheet link; a default `sheet-start` checkpoint; and dated human logs found with `find_items` and `trace`.

## 0.4.1

Fixes: the current-time marker in the flow of the day is easier to read (red text on a light pill with a red border, in both themes); an event dialog opened while the calendar was reloading no longer disappears; and wiki headings and table headings are no longer upper-cased in English.

## 0.4.0

A calendar and a project wiki: the plan for the day and the regular meetings live as YAML in `.tadori/calendar/`, shown on a week and month calendar where people add and edit events, with reminders before each event (OS notifications in the desktop app); notes such as test accounts live as Markdown pages in `.tadori/wiki/`, and pages with what looks like a password or token are not saved.

## 0.3.0

A plan for the day: an agent writes the order to work in, with times, in the morning; meetings come from a meeting calendar (regular and one-off); the screen shows them together in time order.

## 0.2.x (up to 0.2.44)

Working together with agents: MCP read and write tools, the desktop app with automatic updates, rules edited from the screen, and daily progress per issue. Each 0.2.x release added or fixed something; the details are on the [releases page](https://github.com/meta-taro/tadori/releases).

## 0.1.x

The first local version: the checking core, the CLI (`check`, `why`, `serve`, `init`), the screens, and a fictional sample project.
