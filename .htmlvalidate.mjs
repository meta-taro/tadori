// HTML の検査（html-validate）の設定。紹介ページ（site/）と画面（packages/ui/static/index.html）に当てる。
// 囲みの閉じ忘れ・二重の id・代わりの文の無い写真のような、見た目や読み上げが崩れるものを止めるのが目的。
// 書き方の好みだけの規則は外す（外す理由を 1 行ずつ書く）。
export default {
  extends: ['html-validate:recommended'],
  rules: {
    // <!doctype html> の小文字は HTML の仕様どおり。大文字にそろえる理由が無い
    'doctype-style': 'off',
    // 1 か所だけの小さな余白などは、頁の中に書いたほうが読みやすい
    'no-inline-style': 'off',
    // 題の長さは検索での見え方の目安で、崩れではない。事例の題は中身を言い切るため長くなる
    'long-title': 'off',
  },
}
