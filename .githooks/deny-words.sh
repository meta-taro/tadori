#!/usr/bin/env bash
# 手元にだけ置く禁止語の一覧（委託先・顧客・人の名前など）を読む。1 行 1 語の正規表現、# で始まる行は飛ばす。
# 一覧そのものは公開できないので、リポジトリの外に置く：
#   ~/.claude/deny-words.txt と ~/.config/oss-guard/deny-words.txt の両方を読む
#   別の場所なら OSS_DENY_WORDS_FILE で指す
# CI では secrets から OSS_DENY_WORDS を渡す
if [ -n "${OSS_DENY_WORDS_FILE:-}" ]; then
  files=("$OSS_DENY_WORDS_FILE")
else
  files=("$HOME/.claude/deny-words.txt" "$HOME/.config/oss-guard/deny-words.txt")
fi
for file in "${files[@]}"; do
  [ -f "$file" ] && grep -v -e '^#' -e '^[[:space:]]*$' "$file" | tr -d '\r'
done | awk '!seen[$0]++'
exit 0
