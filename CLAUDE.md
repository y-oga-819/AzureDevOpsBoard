# CLAUDE.md

Azure DevOps(Boards と Wiki)にデータを置いたまま、スクラムのイベント(デイリー、計画、レトロ)で使いやすい画面をかぶせる、各自の PC で動くアプリ。
**Azure DevOps が唯一の正。** アプリはデータベースを持たず、表示用のキャッシュだけを持つ([ADR-0004](docs/adr/0004-devops-as-single-source.md))。

## 入口のコマンド

| コマンド | 用途 |
| --- | --- |
| `mise run setup` | 依存関係を入れる |
| `mise run check` | CI と同じ検査一式。PR を出す前に流す |
| `mise run format` | 整形 |
| `mise run pr -b <本文>` | check → push → PR 作成(本文は [PR テンプレート](docs/pull_request_template.md) の形) |
| `mise run docs:spec [絞り込み]` | テストから仕様一覧を出す(テストが仕様の正本) |
| `mise run plan:verify <計画>` | 計画のテストケース一覧とテストを照合する |
| `mise run //server:dev` / `mise run //web:dev` | 開発用に起動する(既定はモック版) |

データの取り口は環境変数 `BOARD_DATA_SOURCE` で切り替える。`mock`(既定。サンプルデータ、認証なし)か `ado`(Azure DevOps。`az login` が要る)。共通タスク(`check` など)はモック版だけで通る。

## 進め方

- ストーリーは `/planning` から始める。計画 → ゲート 1(計画のドラフト PR)→ テストを先に書く → ゲート 2(テストが計画どおりか)→ 実装、の順。ゲートを飛ばさない([開発の進め方](docs/development-flow.md))。
- テストの書き方は [テスト戦略](docs/testing-strategy.md) の 5 章(Vitest、テスト ID、`// why:`)。
- 長く効く判断は ADR にする([docs/adr/](docs/adr/README.md))。決めるのは人間で、PR のマージが承認になる。

## 守ること

- 業務ルール(PBI の状態、同期、競合、Wiki の読み書き)は `server/src/domain/` の純粋関数に置く。画面(`web/`)に業務ルールを書かない。画面に要る計算(状態、進捗、着手可能)はサーバーが返す。
- Azure DevOps は管理外の依存。テストでは、データの取り口(`server/src/ports/`)の一番外側だけをモックにする。
- [セキュリティで守ること](docs/design/security.md) を破る変更をしない(`127.0.0.1` だけで待ち受ける、`Host`/`Origin` の検査、起動ごとの値、トークンをブラウザとログに出さない、利用者の入力を HTML にしない)。
- 画面は画面イメージ([画面の一覧](docs/design/screens.md))に合わせる。項目を足すときは人間に聞く。
- 利用者に内部の仕組み(rev、JSON、API 名)を見せない。
- 日本語の識別子はテストの中だけで使う。プロダクションのコードは英語の識別子にする。
- コミットは意味のある単位で分ける。全部を 1 つのコミットにまとめない。文書・コミットメッセージ・PR・テスト名は日本語。

## 迷ったら聞くこと

- 画面の項目や操作を、画面イメージから変えるとき
- Azure DevOps に新しく書き込むフィールドやリンクを足すとき
- 権限(PIM の writer など)が要る操作を足すとき
- ADR を覆す判断

## 文書

- [プロジェクトの前提](docs/project-context.md)、[設計](docs/design/)(データの置き場所、同期、画面、セキュリティ)
- [ハーネス](docs/harness/README.md)(進め方・skill・検査の一式。テンプレートから取り込んだもの)
