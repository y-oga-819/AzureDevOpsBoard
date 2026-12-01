# ADR-0002: 開発のタスクは mise で動かし、利用者の起動は npm start にする

- 状態: 一部置き換え([ADR-0024](0024-distribute-prebuilt-zip.md))
- 関連: [ルートの mise.toml](../../mise.toml)、[README](../../README.md)、[ADR-0001](0001-development-harness.md)

## 背景(なぜ決める必要があるか)

このリポジトリには使う人が 2 種類いる。

1. **開発する人と AI と CI。** 同じコマンドで同じ検査を回し、ツールのバージョン(Node.js、Python、gh、gitleaks)を揃えたい。ハーネスの入口(`check`、`pr`、`docs:spec`、`plan:verify`)は mise のタスクとして作られている([ADR-0001](0001-development-harness.md))。
2. **アプリを使う人(スクラムチームの数人)。** 自分の PC で起動するだけ。入れてもらうのは Node.js と Azure CLI だけにして、配りやすくしたい。開発用のツールを入れさせたくない。

## 選択肢

| 案 | 長所 | 短所 |
| --- | --- | --- |
| **A. 開発は mise、利用者は `npm start`(採用)** | ハーネスがそのまま動く。利用者は Node.js だけで起動できる | 入口が 2 つになる。`npm start` が開発の検査を通らずに壊れることがある |
| B. 全部 mise(利用者にも mise を入れてもらう) | 入口が 1 つ | 利用者に開発用のツールを入れさせる。mise は Windows ネイティブの扱いが弱い(推測) |
| C. 全部 npm scripts(mise を使わない) | Node.js だけで完結する | ハーネスのタスク(Python の補助ツール、gitleaks、gh)を作り直すことになる。ツールのバージョンを揃えられない |

## 決定

**A を採る。** 開発の入口は mise のタスクにし、CI は `mise run ci` を呼ぶだけにする。利用者の入口は、リポジトリのルートの `npm start` 1 つにする。

あわせて、次の約束を置く。

- 各コンポーネント(`server/`、`web/`、`tools/`)は自分の `mise.toml` に共通タスク(`setup` / `format` / `format-check` / `lint` / `typecheck` / `test` / `security`)を置く。ルートは集約タスクだけを持つ。共通タスクは Azure DevOps の認証なしで通る。
- `npm start` は mise なしで動く。必要なら依存を入れ、ビルドしてから起動する。

## 結果(この判断で受け入れること)

- `npm start` の経路(mise を使わない経路)は、CI の共通タスクでは通らない。利用者の起動手順を変えたときは、mise の無い環境で手で確かめる。
- mise のモノレポ機能に依存する([モノレポのタスク](https://mise.jdx.dev/tasks/monorepo.html))。mise のバージョンは CI で固定する。

## 確かめ方

- CI の定義が `mise run ci` を呼ぶだけになっていることを、差分のレビューで見る。

## 見直しの条件

- 利用者から、`npm start` の初回が遅い、Windows で動かないといった声が続き、配布の形(ビルド済みのものを配る)を変える必要が出たとき。
