# 案件のファイル

[English](project-files.md)

tadori が案件のフォルダで読む・書くものを、1 か所にまとめます。ファイルごとに、無くてもよいか・誰が書くか・tadori が読む列（YAML はキー）をすべて書きます。使い方は手引き（`tadori how-to <話題>`）にあり、このページは引くための一覧です。

## どのファイルにも通じること

- TSV はタブ区切りで、1 行目が見出しです。`#` で始まる行は注釈として飛ばします。値の無いセルは空のままにします（`—` や `N/A` で埋めない）。
- 列は名前で探すので、並び順は問いません。tadori の知らない列は読みません。ただし `ledger/items.tsv` と `ledger/wbs.tsv` では、ルールが見られる追加の欄として読みます。
- 「無くてもよい」ファイルが無ければ、tadori の既定で動きます。「無いと困る」ファイルが無いときは、空として読まずに問題として知らせます（台帳が空だと、漏れが 0 件に見えるため）。
- tadori が書いたものは、案件が git のリポジトリなら commit します。push は人がします。
- **版をまたいだ約束：**ここに書いた列は、後の版でも意味を変えません。新しい列は、無くてもよい列として足します。tadori が使うのをやめた古い形も読みます（「古い形」の節）。前の版で作った案件を開いて同じに読めるかを、試験で確かめます。

## 案件の設定

### `.tadori/project.tsv`

無くてもよい。1 行。人（か `tadori init`）が書きます。

| 列 | 意味 |
|---|---|
| `name` | 画面に出す案件の名前 |
| `brief_columns` | 朝のまとめ（`tadori brief`）に入れる WBS の列。`\|` で区切る（例 `note\|version`） |
| `schedule_label` | 画面で `ledger/wbs.tsv` を何と呼ぶか（例：工程表・マイルストーン） |

### `.tadori/phases.tsv`

無いと困る。案件の工程の並び。人か設定の画面が書きます。

| 列 | 意味 |
|---|---|
| `id` | 工程の ID。ルールと WBS のタスクが使う |
| `name` | 画面に出す名前 |
| `order` | 数。小さい順に並べる |

### `.tadori/statuses.tsv`

無いと困る。WBS のステータス。1 行目は「まだ始めていない」、tone が `ok` のものは「済み」と読みます。人か設定の画面が書きます。

| 列 | 意味 |
|---|---|
| `id` | `ledger/wbs.tsv` に書くステータスの ID |
| `name` | 画面に出す名前（WBS に名前で書いても読める） |
| `tone` | `none`・`wait`・`hole`・`ok` のどれか |

### `.tadori/kinds.tsv`

無くてもよい。台帳の種類の読み方。

| 列 | 意味 |
|---|---|
| `id` | 台帳の種類（例 `DD`） |
| `name` | 読み方（例：詳細設計の節） |
| `work` | この種類の行が作業そのものなら印（`yes`・`○`・`1`・`true`）。1 日の進行で、台帳の整備でなく「やったこと」に数える |

### `.tadori/columns.tsv`

無くてもよい。台帳の追加の列の読み方。

| 列 | 意味 |
|---|---|
| `id` | `ledger/items.tsv` の列の名前 |
| `name` | 読み方 |

### `.tadori/members.tsv`

無くてもよい。人の表。WBS の担当・git の作者・役割を突き合わせます。

| 列 | 意味 |
|---|---|
| `name` | 担当として書く名前 |
| `git` | git の作者名（空でもよい） |
| `roles` | 役割。`・` か `,` で区切る（例：設計担当） |

### `.tadori/links.tsv`

無くてもよい。ほかの道具を開く URL の雛形。

| 列 | 意味 |
|---|---|
| `tool` | 道具の名前 |
| `url` | URL の雛形。命令が動く形（`javascript:` など）は止める |

### `.tadori/sources.tsv`

無くてもよい。台帳の行が指す正本。

| 列 | 意味 |
|---|---|
| `name` | 台帳の行の `source` の頭と突き合わせる名前 |
| `url` | 正本の URL |
| `locator` | 正本の中の場所の雛形（無くてもよい）。`{url}` を置き換える |
| `stale_days` | 何日反映していなければ古いと出すか（既定 14） |

### `.tadori/sheets.tsv`

無くてもよい。md-business の検証シートを、写さずに台帳の行として読みます。tadori はシートに書きません。

| 列 | 意味 |
|---|---|
| `path` | シートの場所（案件のフォルダの中） |
| `kind` | その行の台帳の種類（例 `TC`） |
| `id` | 行の ID に使うシートの列（空なら md-business の行 ID） |
| `title` | 名前に使うシートの列 |
| `refs` | 元にした ID を書いたシートの列 |

### `.tadori/human-logs.tsv`

無くてもよい。人が日付ごとに書いた記録（`YYYY-MM-DD.md`）のフォルダ。`find_items` と `trace` が、写さずにその場で読みます。

| 列 | 意味 |
|---|---|
| `path` | フォルダ（案件からの相対か絶対） |
| `label` | 当たった行に添える名前 |

### `.tadori/howto/<topic>.md`

無くてもよい。案件の手順。`tadori how-to` と `how_to` に話題として並びます。ファイル名が話題、1 行目が見出しです。人が書きます。

## 台帳

### `ledger/items.tsv`

無いと困る。台帳：設計書の章・節、commit、観点、試験ケース、試験の記録、指摘など。エージェントは `item_add`・`item_update` で書き、人が手で直してもかまいません。

| 列 | 意味 |
|---|---|
| `id` | 行の ID。台帳と WBS を通して重ねない |
| `kind` | 行の種類（例 `BD`・`DD`・`TC`・`RUN`・`F`） |
| `title` | 名前 |
| `source` | 原本の場所（場所だけ。中身は写さない） |
| `refs` | 元にした行の ID。`、` か `,` で区切る |

ほかの列は追加の欄（例 `change`・`result`）で、ルールの `field` と `only` で見られます。

### `ledger/wbs.tsv`

無くてもよい。工程表。タスクは種類 `W` の台帳の行としても辿れます。

| 列 | 意味 |
|---|---|
| `id` | タスクの ID（W で始める） |
| `phase` | 工程の ID |
| `name` | タスクの名前 |
| `start` | 始める日 `YYYY-MM-DD` |
| `end` | 終える日 `YYYY-MM-DD` |
| `status` | `.tadori/statuses.tsv` のステータスの ID（か名前） |
| `owner` | 担当 |
| `issue` | この作業の課題の、台帳の ID |
| `url` | 正本の WBS のこの行の http(s) URL |
| `links` | 成果物へのリンク：`表示名 URL > 語` を ` \| ` で区切る |

ほかの列は追加の欄として持ちます（`brief_columns` で出せる）。

### `ledger/approvals.tsv`

無くてもよい。承認の記録。**承認した人だけが書きます。**エージェントは書きません。

| 列 | 意味 |
|---|---|
| `rule` | `approval` のルールの ID |
| `status` | `承認`・`差し戻し`・`待ち`、か `approved`・`sent back`・`pending` |
| `who` | 承認した人 |
| `when` | 日付、か時差つきの日時 |

## ルールと確かめた記録

### `.tadori/rulesets/*.tsv`

無いと困る（フォルダ）。ルール。工程ごとなど、好きに分けてよい。`rules.local.tsv` は `local` の分類のルールで、git に入れません。

| 列 | 意味 |
|---|---|
| `id` | ルールの ID |
| `phase` | 工程の ID（空にしてよいのは `note` と `grounded` だけ） |
| `kind` | `covered`・`refers`・`filled`・`allowed`・`forbidden`・`grounded`・`approval`・`note` |
| `from` | 見る行の種類 |
| `to` | つながっているべき行の種類（`covered`・`refers`） |
| `field` | 見る列（`filled`・`allowed`・`forbidden`）。`grounded` では `source` か `screen` |
| `only` | 行を絞る：`列=値`・`列=a\|b`・`列!=値` |
| `values` | 書いてよい値・語。`\|` で区切る |
| `group` | `.tadori/rule-groups.tsv` の分類の ID |
| `owner` | 漏れを直す人 |
| `label` | 人が読む 1 文 |
| `at` | このルールを問う節目。`\|` で区切る |
| `check` | その節目で問うこと（空なら `label`） |
| `source` | このルールが生まれた台帳の行。`\|` で区切る |
| `merged_from` | このルールに束ねた前のルールの ID。`\|` で区切る |

### `.tadori/rule-groups.tsv`

無くてもよい。ルールの分類。

| 列 | 意味 |
|---|---|
| `id` | 分類の ID |
| `name` | 画面に出す名前 |
| `order` | 並び順 |
| `color` | `none`・`wait`・`hole`・`ok`・`blue`・`green`・`yellow`・`red`・`purple`・`gray` |
| `scope` | `team`（git に入れる）か `local`（この人だけ。git に入れない） |

### `.tadori/checkpoints.tsv`

無くてもよい。案件の節目。無ければ既定の `sheet-start`・`cases-written`・`before-judge`・`before-post`・`before-commit`。

| 列 | 意味 |
|---|---|
| `id` | 節目の ID。ルールの `at` に書く |
| `name` | 画面に出す名前 |
| `nudge` | `block` ならフックで止める。`notify` か空なら知らせるだけ |
| `enter` | この段に入った合図。エージェントが打つ命令に合わせる正規表現（例 `^git push`） |

### `.tadori/checkpoint-log.tsv`

tadori（`checkpoint_record`）が追記だけします。手で直さないこと。

| 列 | 意味 |
|---|---|
| `run` | 記録の ID。1 回の記録の行で同じ |
| `when` | 日時 |
| `who` | 記録した人 |
| `at` | 節目の ID |
| `target` | 確かめたもの（台帳の ID か、stage した変更） |
| `ruleset` | 使ったルールセットの commit |
| `rule` | ルールの ID |
| `result` | `ok`・`na`・`fixed`・`open` |
| `where` | 確かめた場所（ID・ファイル:行・URL） |
| `note` | 何が足りず、何をしたか |
| `issue` | この記録の課題の ID |

### `.tadori/checkpoint-seen.tsv`

画面からだけ、追記だけします。人が記録の証拠を見た印です。

| 列 | 意味 |
|---|---|
| `run` | 記録の ID |
| `rule` | その記録のルールの ID |
| `who` | 見た人 |
| `when` | 見た日時 |

### `.tadori/checks.tsv`

`tadori check --log` が追記だけします。チェックの記録（5W1H）。

| 列 | 意味 |
|---|---|
| `when` | 日時 |
| `who` | 確かめた人 |
| `what` | ルールとその 1 文 |
| `where` | 確かめた場所 |
| `why` | なぜ確かめたか |
| `how` | どう確かめたか（例 `tadori check`） |
| `result` | 結果 |

## 1 日の進行とカレンダー

### `.tadori/daily/YYYY-MM-DD.tsv`

1 日 1 ファイル。tadori（`daily_add`・`daily_update`・画面）が書きます。

| 列 | 意味 |
|---|---|
| `id` | 行の ID |
| `who` | 誰の行か |
| `section` | `today`・`next`・`consult`・`upkeep`・`summary`・`remain`・`lead`（今日の一言。担当ごとに 1 日 1 つ） |
| `text` | 本文 |
| `wbs` | WBS の ID。`,` で区切る |
| `issue` | 課題の ID |
| `note` | 聞かれたら読む補足 |
| `origin` | `auto`・`edited`・`manual`・`removed` |
| `key` | 自動の行がどの材料から来たか（例 `wbs:today:W-01`） |
| `tag` | `done`・`doing`・`plan`・`wait`・`upkeep`・`checked` |
| `links` | リンク：`表示名 URL > 語` を ` \| ` で区切る |
| `badges` | 色つきの小さな札 |
| `updated` | 最後に直した日時 |
| `checks` | 節目の記録の ID。`,` で区切る |
| `thread` | 返事を待っているチャットの投稿の URL |
| `highlights` | 印を付けた語（要点か注意） |

### `.tadori/daily-format.tsv`

無くてもよい。1 日の進行の文の形。`key`・`value` の行で、変えたいものだけ書きます。既定は手引き（`tadori how-to daily`）にあります。

key：`today`・`next`・`consult`・`notes`・`wbs`・`continued`・`numbering`・`today_label`・`next_label`・`consult_label`・`group_after`・`intro`・`upkeep`・`upkeep_mode`・`remain`・`lead`・`remain_reason`・`remain_due`・`tag_done`・`tag_doing`・`tag_plan`・`tag_wait`・`tag_upkeep`・`tag_checked`・`issue_link_field`・`issue_link_label`・`tag_format`・`who_format`・`badge_format`・`stale_hours`・`wait_words`・`check_tags`・`check_ok`・`check_open`・`check_missing`・`check_format`・`issue_order`

### `.tadori/calendar/recurring.yaml`

無くてもよい。定例。`recurring:` の下に並べます。

| キー | 意味 |
|---|---|
| `recurring` | 定例の並び |
| `id` | 予定の ID |
| `title` | 名前 |
| `days` | 曜日（`mon`・`tue-fri`・`weekdays`・`月〜水・金` など） |
| `start` | 始まり `HH:MM` |
| `end` | 終わり |
| `kind` | `work`・`meeting`・`break`・`other`（既定 `meeting`） |
| `where` | 場所 |
| `note` | 補足 |
| `remind` | 何分前に知らせるか（`0` なら知らせない） |

### `.tadori/calendar/YYYY/MM/DD.yaml`

無くてもよい。1 日 1 ファイル。`event_add`・`event_update`・`event_remove` か人が書きます。

| キー | 意味 |
|---|---|
| `events` | その日の予定の並び |
| `skip` | その日だけ開かない定例の名前 |
| `id` | 予定の ID |
| `start` | 始まり `HH:MM` |
| `end` | 終わり |
| `title` | 名前 |
| `kind` | `work`・`meeting`・`break`・`other` |
| `issue` | 課題の ID |
| `who` | 誰の予定か |
| `where` | 場所 |
| `note` | 補足 |
| `remind` | 何分前に知らせるか |

## wiki

### `.tadori/wiki/<name>.md`

無くてもよい。1 ページ 1 ファイルの Markdown。名前は英数字・`-`・`_`。`wiki_write` か人が書きます。

## 古い形

いまも読みます。tadori が書くときに、カレンダーの YAML へ移して古いファイルを消します。

### `.tadori/meetings.tsv`

0.3.0 の定例。

| 列 | 意味 |
|---|---|
| `name` | 名前 |
| `days` | 曜日 |
| `date` | 1 日だけの日付（臨時の会。`time` が空ならその日は休み） |
| `time` | 始まり |
| `end` | 終わり |
| `note` | 補足 |

### `.tadori/daily/YYYY-MM-DD.plan.tsv`

0.3.0 のその日の予定。

| 列 | 意味 |
|---|---|
| `id` | ID |
| `time` | 始まり |
| `end` | 終わり |
| `text` | やること |
| `issue` | 課題の ID |
| `who` | 誰の予定か |
