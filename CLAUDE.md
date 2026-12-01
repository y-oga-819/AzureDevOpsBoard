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
| `mise run package` | 利用者に配る zip を作る([配り方](docs/release.md)) |

データの取り口は環境変数 `BOARD_DATA_SOURCE` で切り替える。`mock`(開発のタスクの既定。サンプルデータ、認証なし)か `ado`(Azure DevOps。`az login` が要る)。利用者向けの `npm start` だけは既定が `ado`([ADR-0024](docs/adr/0024-distribute-prebuilt-zip.md))。共通タスク(`check` など)はモック版だけで通る。

## 進め方

- ストーリーは `/planning` から始める。計画 → ゲート 1(計画のドラフト PR を AI がレビューして直す。人間は待たない)→ テストを先に書く → 実装 → CI が通れば AI がマージ、の順([開発の進め方](docs/development-flow.md)、[ADR-0015](docs/adr/0015-merge-by-ai-and-ratify-later.md)、[ADR-0016](docs/adr/0016-gate2-only-for-risky-stories.md))。
- 下の「その場で止まって聞くこと」に当たるストーリーだけ、テストを書いたあとにゲート 2(人間が計画とテストを見る)で止まる。迷ったら止まる。
- ADR を足す・変える PR と、下の「その場で止まって聞くこと」を含む PR は、人間がマージする。
- 依存の無いストーリーは 2 本まで並べて進める。
- 画面のストーリーはモック版で作ってよい。DevOps 版は読み取りと書き込みのまとまりごとの別のストーリーで、読み取りを先に作る。画面のストーリーで DevOps 版を作らないときは、その DevOps 版のストーリーの Issue を同じときに作る(既にあれば足す)([ADR-0017](docs/adr/0017-devops-adapter-in-separate-stories.md))。
- テストの書き方は [テスト戦略](docs/testing-strategy.md) の 5 章(Vitest、テスト ID、`// why:`)。
- 長く効く判断は ADR にする([docs/adr/](docs/adr/README.md))。決めるのは人間で、PR のマージが承認になる。

## 守ること

- 業務ルール(PBI の状態、同期、競合、Wiki の読み書き)は `server/src/domain/` の純粋関数に置く。画面(`web/`)に業務ルールを書かない。画面に要る計算(状態、進捗、着手可能)はサーバーが返す。
- Azure DevOps は管理外の依存。テストでは、データの取り口(`server/src/ports/`)の一番外側だけをモックにする。
- [セキュリティで守ること](docs/design/security.md) を破る変更をしない(`127.0.0.1` だけで待ち受ける、`Host`/`Origin` の検査、起動ごとの値、トークンをブラウザとログに出さない、利用者の入力を HTML にしない。説明・完了条件・メモだけは [ADR-0023](docs/adr/0023-render-html-fields-from-allowlist.md) の作り直しで書式付きで出す)。
- 画面は画面イメージ([画面の一覧](docs/design/screens.md))に合わせる。項目や文言を変えるときは推奨の案で進め、「後で決める」の Issue に書く。
- 利用者に内部の仕組み(rev、JSON、API 名)を見せない。
- 日本語の識別子はテストの中だけで使う。プロダクションのコードは英語の識別子にする。
- コミットは意味のある単位で分ける。全部を 1 つのコミットにまとめない。文書・コミットメッセージ・PR・テスト名は日本語。

## その場で止まって聞くこと

次に当たる判断は、決定カードなどですぐ聞く。答えを待つ間は推奨の案で進めるが、その PR は人間がマージする。迷ったらこちらに入れる。

- 作業項目の集約([ADR-0011](docs/adr/0011-repositories-per-work-item-and-queries.md))の設計を変えるとき
- Azure DevOps に新しく書き込むフィールドやリンクを足すとき
- 権限(PIM の writer など)が要る操作を足すとき
- [セキュリティで守ること](docs/design/security.md) に触れるとき
- ADR を覆す判断

これ以外の判断(画面イメージから変える文言や表示、まだ作らないボタンを出すか、読み取りの計算の細かい決まりなど)は推奨の案で進め、「後で決める」ラベルの Issue に書いて PR からリンクする。Yuki が Issue に方針を書いたら、直すだけで済むものは PR にし、議論が要るものはスレッドを立てる。

## 文書

- [プロジェクトの前提](docs/project-context.md)、[設計](docs/design/)(データの置き場所、同期、画面、セキュリティ)
- [ハーネス](docs/harness/README.md)(進め方・skill・検査の一式。テンプレートから取り込んだもの)
