# tadori（辿り）

[English](README.md) | **日本語**

> 開発中です（デスクトップアプリ・CLI・MCP が動きます）。
> 方向性は [PRD.md](PRD.md)、決めたことと理由は [docs/decisions.md](docs/decisions.md)、
> 画面と文書で使う言葉は [用語集（glossary.tsv）](packages/ui/static/glossary.tsv) にあります。
> 紹介とダウンロードのページ：https://meta-taro.github.io/tadori/

**仕様の 1 文から、試験ケース・実施の証跡・指摘・再発防止までを ID でつなぐ、git 上の台帳。**
工程ごとにルールセットを持ち、「どこが漏れているか」を出します。漏れを認めるのは人です。

## なぜ作るか

不具合が出たとき、「当時気づけたのか」「なぜ試験で拾えなかったのか」を説明するには、
設計書・試験書・課題票・レビュー・会話ログの 4〜5 か所を掘り返すことになります。
**記録はあります。記録どうしのつながりが人の頭の中にしかありません。**

AI に開発を任せる比率が上がるほど、AI が何を根拠に「確かめた」と言ったのかを
後から辿れることが要ります。

## 動かす

Node.js 22 以上と pnpm が要ります。

```bash
pnpm install
pnpm dev          # ビルドして、架空の見本の案件で画面を開く → http://127.0.0.1:4870/
```

デスクトップアプリ（Tauri）として開くには、Rust も要ります。

```bash
pnpm --filter @tadori/desktop dev   # 窓が開き、案件のフォルダ（.tadori のあるフォルダ）を選ぶ。次からは前回の案件を開く
```

窓は裏で `tadori serve` を起こし、その画面を映すだけです（判定は CLI と同じ核）。

インストーラー（macOS の Apple シリコン・Intel、Windows の x64・ARM）は、`v` で始まるタグ（例：`v0.1.0`）を push すると GitHub Actions が作り、下書きのリリースに付けます。中身を確かめてから公開してください。手元で作るなら `pnpm --filter @tadori/desktop bundle` です。

タグを付ける前に `pnpm release:check` を流します。試験のほかに、この README と紹介ページ（`site/`）が出す版に追いついているかを見ます。版数（CHANGELOG・ここ・ロードマップの「次」「済み」）・入れ方の Node.js の版・古い版に固定したダウンロードのリンクが無いこと・MCP の道具がすべて手引きに載っていること・画面の写真（どれも `packages/ui/e2e/shots.spec.ts` で撮り直せ、主題の版では撮り直してあること）です。外れていれば検査が落ち、その版は出しません（`harness/docs-sync.ts`）。紹介ページの機能の節の囲みが崩れていないか（PC の幅で 2 段組みが崩れないか）も見ます。

紹介ページと画面の HTML は [html-validate](https://html-validate.org/) で検査します（`pnpm lint:html`・設定は `.htmlvalidate.mjs`）。`pnpm verify` の中で走るので、commit の前と出す前の両方で止まります。

commit の前に型の検査・テスト・置き場所の検査、個人や委託先の名前の検査を走らせるには（このリポジトリで 1 回だけ）。
名前の一覧は公開できないので、リポジトリの外の `~/.claude/deny-words.txt`（か `~/.config/oss-guard/deny-words.txt`）に 1 行 1 語の正規表現で書きます。一覧が空なら commit も push も止まります。commit の文は、題の下に「なぜ要るか」の本文が要り、コメントを足したときは `コメントの意図:` の節に、コメント 1 つにつき「どのコメント → なぜ要るか」を 1 行書きます（`.githooks/commit-msg.mjs`）。Claude Code で開くと、書き込む前にも同じ一覧で止めます（`.claude/hooks/deny-write.mjs`）:

```bash
git config core.hooksPath .githooks
```

環境変数・秘密情報は要りません（`.env` は使いません）。

画面の裏の server の中で例外が起きたら、時刻・API・例外の要点を PC の手元に残します（Windows は `%LOCALAPPDATA%\tadori\logs`、macOS は `~/Library/Logs/tadori`、`TADORI_LOG_DIR` で変えられます）。送られてきた本文（案件の中身）は残しません。エージェントは MCP の `server_errors` で読めます。

新しい版の確認：ヘルプの「バージョンと更新」と、起動したとき（1 日に 1 回）に、GitHub の公開リリースの最新の版だけを見に行きます。案件の中身は送りません。外へ出られない環境では `TADORI_UPDATE_CHECK=off` で切れます。新しい版があれば、デスクトップアプリは「更新して再起動」を出します（署名した更新で、押したときだけ入れ替えます）。ブラウザで開いた画面では、配布のページを開けるようにするだけです。

## 言語

英語と日本語。画面・文・CLI・MCP の道具・使い方は、OS／ブラウザの言語に合わせます（日本語なら日本語、それ以外は英語）。デスクトップアプリの「表示」メニュー、CLI の `--lang en|ja`、`TADORI_LANG=en|ja` で切り替えられます。案件の中で人が書いた言葉（工程の名前・列の名前・1 日の進行の文など）は、書いたまま出します。

## するもの

| コマンド | 出すもの |
|---|---|
| `tadori init [案件] [--name 名前]` | 試す案件のリポジトリに、最小の設定（`.tadori/`）と台帳（`ledger/`）を置く。あるファイルは書き換えない。ルールは例をコメントで置くだけ（ルールが無い工程は「ルールなし」と出し、通ったようには見せない） |
| `tadori check [案件]` | 工程ごとの漏れと人の承認待ち。漏れがあれば終了コード 1（CI でも使える）。`--log` でチェックの記録に 5W1H で足す |
| `tadori meetings [案件] [--date 日付] [--json]` | 案件のカレンダー（`.tadori/calendar/`。定例は `recurring.yaml`、日ごとは `年/月/日.yaml`）から、その日の会を出す。`--json` は会の前に知らせる定時の起動が読む形 |
| `tadori daily [案件] [--who 担当] [--date 日付]` | 人単位の 1 日の進行（今日・次の作業日・相談・補足）。形は案件ごとに設定できる。画面の「1 日の進行」と MCP の `daily` も同じもの。画面では課題ごと（課題 → 要約 → 工程 → 行・番号つき。課題の並びは `.tadori/daily-format.tsv` の `issue_order`）にも読め、待ちの行・本文の語のリンク・印（人も文字を選んで右クリックでマーカー・下線を引ける）・チャットのスレッドを持てる。頭には、朝にエージェントが `daily_plan` で置いたその日の予定と、カレンダーの定例が 1 日の流れとして並ぶ。画面の「カレンダー」で週・月を見て、人も予定を足し・直せ、予定の前に知らせが出る。画面の「マイwiki」には、案件の覚え書き（試験用アカウント・環境・備忘メモ）を `.tadori/wiki/` に置き、エージェントも `wiki_*` で読み書きする |
| `tadori checkpoint [案件] [--at 節目]` | 節目（コミットの前など）で効くルールを、チェック項目として出す。`checkpoint verify` は、最後の記録が効くルールを全部確かめていなければ終了コード 1（git の pre-commit やエージェントのフックから呼ぶ）。`--repo` で別のリポジトリのコミット前の変更を確かめる |
| `tadori nudge`・`tadori report`・`tadori stage`・`tadori brief` | エージェントのフック向け。記録をせずに節目を過ぎたことをエージェントへ知らせる（`nudge`）、前に知らせたあとの節目の記録を信号つきで人へ知らせる（`report`）、段に入った瞬間にその段の手順を渡す（`stage`）、朝のまとめ（終了予定を過ぎた・近いタスク。`brief`） |
| `tadori how-to [話題]` | 使い方（MCP の `how_to` と同じ中身）。話題は start・ledger・rules・check・daily・write・screen・links・sources・agent-rules |
| `tadori why <ID> [案件]` | その 1 件から上下に辿った全部と、線が切れている所 |
| `tadori before <ID>[,<ID>...] [案件]` | 改修に手を付ける前に読む、つながった過去の指摘と、その再発防止の行とルール。画面の「つながりを辿る」でその行から辿っても出る |
| `tadori repeat [案件]` | 同じ漏れの繰り返し。refs に前の指摘・その再発防止・そこから生まれたルールを書いた指摘を、最初の指摘の下に並べる。画面の「ルールセット」の下にも出る |
| `tadori import <CSV か TSV> --kind <種類> --title <列> [--id <列>] [--refs <列>] [--write] [案件]` | ほかの台帳から書き出した記録を台帳の行に起こす（ID・種類・件名・記録の場所と行番号・元にした行だけ。本文は写さない）。`--write` が無ければ下見だけ。画面の「設定」からも、ファイルを選んで下見してから足せる |
| `tadori projects [案件...]` | 案件ごとに、漏れ・承認待ち・遅れているタスク（日数と担当）・今日が期日のタスク。合計や順位は出さない。フォルダを渡さなければ、デスクトップアプリの最近の案件 |
| `tadori serve [案件]` | 手元（127.0.0.1）で画面を開く。リリースまでの残課題（タイムライン／カード）・WBS（課題の違う行が混ざれば課題で分ける）・ルールセット・1 日の進行・チェックの記録（節目の記録に信号：赤＝直していない・記録なし／黄＝エージェントの申告／青＝人が証拠を見て［見た］を押した）・資料の版と差分・つながりを辿る・案件の一覧（いま開いている案件と最近の案件）・設定 |
| `tadori mcp [案件]` | MCP の口（標準入出力）。道具は使い方（`how_to`）・用語（`glossary`）・残課題（`get_remaining`）・漏れ（`list_leaks`）・つながり（`trace`）・台帳の行を探す（`find_items`）・画面の専用カーソル（`screen`）・1 日の進行（`daily`・`daily_add`・`daily_update` など）・節目（`checkpoint`・`checkpoint_record`）・失敗からルールを育てる（`lesson_add`・`list_lessons`）・資料の版（`doc_versions`）・書く道具（台帳・WBS・ルール・人の表・工程・記録つきの check・案件の切り替え。使い方は how_to の write）。人の承認を書く道具と、節目の記録の［見た］を押す道具は無い。`--screen` で操作する画面の場所を変えられる |

```bash
node packages/cli/dist/main.js check examples/lend-v12
node packages/cli/dist/main.js why F-02 examples/lend-v12
node packages/cli/dist/main.js serve examples/lend-v12 --port 4870
```

画面で設定や WBS のステータスを変えると、TSV に書き戻します。案件のフォルダがそれ自身の git リポジトリなら commit します。
**push はしません。**各担当が自分のクローンで中身を確かめてから push してください。

### エージェントから使う（MCP）

Claude Code なら、ビルドしたあとに次の 1 行でつなげます（パスは手元に合わせてください）。

```bash
claude mcp add tadori -- node /path/to/tadori/packages/cli/dist/main.js mcp /path/to/案件のフォルダ
```

つないだエージェントは、まず `how_to`（使い方）の `start` と `agent-rules`（守ること）を読みます。使い方の中身は [packages/cli/guide.md](packages/cli/guide.md) です。
`screen` を使うと、人が開いている tadori の画面を、画面の中の専用カーソルで操作して見せられます（人のマウスは使いません）。

## 案件のフォルダの置き方

台帳はすべて git 上の TSV です。tadori が無くても人が読めます。ファイルと列のすべてと、その意味は [docs/project-files.ja.md](docs/project-files.ja.md) にあります。

```text
.tadori/project.tsv        案件の名前
.tadori/phases.tsv         工程の並び（企業・プロダクトごとに違う）
.tadori/statuses.tsv       WBS のステータスの設定
.tadori/kinds.tsv          台帳の種類の読み方（無くてもよい。例：TC → 試験ケース）
.tadori/columns.tsv        台帳の列の読み方（無くてもよい。例：change → 改修後の対応）
.tadori/sources.tsv        正本（外の文書・シート・課題）の URL と、反映が古いとする日数（無くてもよい。台帳の source 列の先頭の名前で引く。tadori how-to sources）
.tadori/links.tsv          ほかの道具を開く URL の雛形（無くてもよい。差し込み：{path}・{repopath}・{abspath}・{line}・{id}・{rowid}。例は examples/lend-v12/.tadori/links.tsv）
                           差し込み：{path} 案件の中の場所 / {abspath} 手元の絶対パス / {line} 行番号 / {id} 行の ID / {rowid} 検証シートの行の md-business の行 ID。javascript: などは使えない
.tadori/sheets.tsv         台帳の行として読む md-business の検証シート（無くてもよい。書き写さない。tadori how-to ledger）
.tadori/rulesets/*.tsv     工程ごとのルールセット（判定は covered / refers / filled / allowed / approval。note は判定しない、読むための約束。owner 列に担当の役割）
.tadori/rule-groups.tsv    ルールの分類（無くてもよい。id・name・order）。ルールの group 列がここを指す
.tadori/checks.tsv         チェックの記録（5W1H）
.tadori/checkpoints.tsv    節目（無くてもよい。例：before-commit）と、段に入る合図のコマンド
.tadori/checkpoint-log.tsv 節目の記録（確かめたルール・根拠・見つけたミス）
.tadori/checkpoint-seen.tsv 節目の記録に［見た］を押した人と時刻（画面からだけ書く）
.tadori/members.tsv        人と役割（無くてもよい）
.tadori/daily/*.tsv        1 日の進行（1 日 1 ファイル）
.tadori/daily-format.tsv   1 日の進行の文の形と並び（無くてもよい。tadori how-to daily）
.tadori/human-logs.tsv     日付ごとの人の記録（YYYY-MM-DD.md：チャットの投稿・会議で言われたこと）を置いている場所。写さずに読み、find_items と trace で引く（無くてもよい。tadori how-to human-logs）
ledger/items.tsv           台帳（設計書の章・節、commit、観点、試験ケース、試験の記録、指摘、再発防止）
ledger/wbs.tsv             WBS のタスク
ledger/approvals.tsv       人の承認の記録（人が書く）
```

見本は [examples/lend-v12](examples/lend-v12)（架空の「備品貸出アプリ 改修 v1.2」）です。同じ案件を英語で書いたものが [examples/lend-v12-en](examples/lend-v12-en) にあります（`pnpm dev:en`）。
**実案件のデータはこのリポジトリに入れません。**実案件の台帳は、その案件のリポジトリに置きます。

## リポジトリの中身

```text
packages/core   判定の核（台帳を読み、漏れ・完了判定・つながりの辿りを出す）。実行時の依存なし
packages/cli    tadori コマンドと、手元のサーバー
packages/ui     画面（tadori serve がそのまま配る）
packages/desktop デスクトップアプリ（Tauri 2）。裏で tadori serve を起こし、その画面を窓に映す
site/           紹介のサイト（GitHub Pages。ビルドの要らない HTML）
examples/       架空の見本の案件
```

```bash
pnpm verify       # 型の検査とテスト
pnpm e2e          # 画面のテスト（Playwright。架空の見本を開いて確かめる。Windows では入っている Edge を使う）
pnpm harness      # 出す前の試験：組んだ CLI・MCP（本物の標準入出力のプロセス）・serve（本物の HTTP）を、使う人と同じ道で動かす
pnpm harness:bundle  # 同じ試験を、インストーラーに入れる写し（packages/desktop/src-tauri/tadori）で流す
pnpm release:check  # 上の全部。push の前（.githooks/pre-push）と、インストーラーを作る前に走る
# 紹介ページの写真（架空の見本の画面・site/img）。packages/ui で：
#   TADORI_SHOTS=ja npx playwright test shots
#   TADORI_SHOTS=en TADORI_E2E_EXAMPLE=lend-v12-en npx playwright test shots
```

## やらないこと

- 課題管理・試験の実行・文書の編集画面（それぞれ既存の道具を使います）
- 品質の点数化・割合
- 外の道具（GitHub・GitLab・課題管理）との同期

## 一緒に使う道具

- [md-business](https://github.com/meta-taro/md-business) — 仕様と検証シート
- [git-qa](https://github.com/meta-taro/git-qa) — 試験の実施と証跡

## 次の段

ロードマップ：https://meta-taro.github.io/tadori/roadmap.html

## 版数

0.3.0 から、版数の桁に意味を持たせます（出した版の番号は書き換えません）。

- **PATCH**（0.3.1）：不具合の修正だけ
- **MINOR**（0.4.0）：先に決めた主題がそろったとき
- **MAJOR**（1.0.0）：1.0 の条件をすべて満たしたとき
- 途中の試し出しは `v0.3.0-rc.1` のような pre-release にし、自動更新では配りません

**済み — 0.12.0：** 漏れの繰り返しと、ほかの台帳からの取り込み。`tadori repeat` と MCP の `repeat` が、refs に前の指摘・その再発防止・そこから生まれたルールを書いた指摘を、最初の指摘の下に並べる。同じ場所から出ただけの指摘は推測でつながない。`tadori import` が、表計算や課題管理から書き出したレビュー記録・指摘メモ・課題票の CSV・TSV を台帳の行に起こす（ID・種類・件名・記録の場所と行番号・元にした行だけ。本文は写さない）。

**済み — 0.11.0：** 改修の前に過去を読む。`tadori before <ID>` と MCP の `before` が、改修（WBS のタスクや設計の節）に ID でつながった過去の指摘と、その再発防止の行とルールを並べる。再発防止の無い指摘も無いと出し、足りているかは人が決める。あわせて、1 日の進行が開くたびに過去の commit を全部読み直していたのをやめた。

**済み — 0.10.0：** 立ち回りの型を手引きに。`how_to`（と `tadori how-to playbook`）に話題 `playbook` を足した。案件をゼロから組み立てる人とエージェントのための、最初の数週の順番・失敗からルールを育てる型・定例の会議や報告の前の動き方・人に聞く前と外へ出す前・人の手が要るときの呼び方。`start` と `agent-rules` から案内する。

**次の 1.0.0：** 残る条件（下）は人の手が要るもの：実際の案件 2 件での利用、Windows の配布物の署名、実機の macOS と Windows での自動更新の確認。

**1.0 の条件：**

1. 実際の案件 2 件で使い、その案件の人が、tadori の出した漏れを本当の漏れだと認めた
2. 台帳の列と `.tadori/` の下のファイルの形を文書にし、最後の 0.x で作った案件が 1.0 でそのまま開ける（試験で確かめる）
3. インストーラーが macOS・Windows ともコード署名されている
4. 最後の 0.x から 1.0 への自動更新を、macOS と Windows で確かめた
5. MCP の道具と画面のすべてが、英語と日本語のガイドに書いてある

版ごとの主題：[CHANGELOG.md](CHANGELOG.md)

## ライセンス

MIT

## 開発ルール

人と AI エージェントが一緒に開発します。ルールは [CLAUDE.md](CLAUDE.md) と
[`.claude/rules/product-baseline.md`](.claude/rules/product-baseline.md) にあります。
