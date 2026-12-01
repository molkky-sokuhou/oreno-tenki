# 天気予報くらべ（三好市 池田町）

気象庁の発表と、世界の気象機関の予報（日本・ヨーロッパ・アメリカ・ドイツ・イギリス・フランス・カナダ・韓国・ノルウェー）を、ひとつの地点について並べて見比べるページです。

版 2026.12.01

## しくみ

```
GitHub Actions（1時間ごと）
  └ scripts/fetch.mjs が各サービスから予報を取り、site/data/forecast.json にまとめる
  └ site/ をそのまま GitHub Pages に公開
見る人のスマホ
  └ 公開されたページと forecast.json を読むだけ（外のサービスには一切つながない）
```

- 見る人が何人いても、各サービスへの問い合わせは1時間に1回だけ
- 登録や鍵（APIキー）は使っていないので、漏れるものがない
- ページは外部への通信を禁止する設定（CSP）。取り込んだ文字は文字としてしか表示しない
- 取れなかったサービスは、24時間以内なら前回の値を「前回の値」と表示して使う
- GitHub の部品は版を固定（コミットID指定）。権限は必要最小限

## 最初の設定（1回だけ）

1. GitHub で公開リポジトリを作り、このフォルダの中身を入れる
2. リポジトリの Settings → Pages → Build and deployment の Source を「GitHub Actions」にする
3. Actions タブ →「予報を集めて公開」→ Run workflow を押す（以後は1時間ごとに自動）

## 地点をふやすとき

`scripts/fetch.mjs` の `POINTS` に足す（緯度・経度、気象庁の府県・地域・気温地点のコード、リンク）。2地点以上になると、ページの上に地点の切り替えボタンが出ます。

## 版を上げるとき

次の4か所を同じ日付にそろえる：`site/app.js` の `APP_VERSION`、`site/version.json`、`site/index.html`（`?v=` 2か所と画面下の版）、`scripts/fetch.mjs` の `VERSION`。開いているスマホは自動で新しい版に切り替わります。

## 出典

- 気象庁ホームページ（徳島県の天気予報）を加工して作成
- Open-Meteo（各国気象機関の数値予報）CC BY 4.0
- ノルウェー気象局（MET Norway）CC BY 4.0

## 手元で画面を確かめる

```
node tools/mock.mjs site/data/forecast.json   # 偽の予報データを作る
cd site && python3 -m http.server 8000
```
