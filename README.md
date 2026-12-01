# AzureDevOpsBoard

Azure DevOps(Boards と Wiki)をデータの置き場にしたまま、スクラムのイベントで使いやすい画面をかぶせる、ローカルで動くバックログ管理アプリ。
スプリント画面(カンバン/リスト)を会議で映してデイリーを進め、バックログ画面でリファインメントとスプリント計画を行い、レトロでスプリントを締める。DevOps の画面や AI が同じデータを変えても、取り込んで上書きせずにマージする。

## 使う人へ

### 前提

- Node.js(LTS。22.12 以上)
- Azure CLI。使う前に、対象のテナントにログインしておく

  ```sh
  az login --tenant <テナントID> --allow-no-subscriptions
  ```

- 書き込むには、Azure DevOps で書き込みの権限を有効にしておく(会社の環境では PIM で writer を有効にする)。無効の間は読み取り専用で動く

### 起動(配られた zip を使う)

zip を展開し、そのフォルダで次を打つ。依存の取得もビルドも要らない。詳しくは zip に入っている [README.txt](launcher/README.txt)。

```sh
npm start
```

### 起動(リポジトリを clone して使う)

```sh
git clone https://github.com/y-oga-819/AzureDevOpsBoard.git
cd AzureDevOpsBoard
npm start
```

初回は依存関係のインストールとビルドが走る。2 回目からは、ソースが変わっていなければビルドを飛ばす。

どちらも、起動するとブラウザで画面(`http://127.0.0.1:<ポート>`)が開き、Azure DevOps のデータを読む。アプリは自分の PC の中だけで待ち受け、他の PC からは開けない。

| 指定 | 用途 |
| --- | --- |
| `npm start -- --port 4871` | ポート 4870 を他のアプリが使っているとき |
| `npm start -- --mock` | DevOps に繋がず、サンプルデータで動かす |
| `npm start -- --no-open` | ブラウザを開かない |

### 接続設定

最初に「接続設定」の画面で、次を確かめて保存する。

1. Azure CLI にログインしているか(していなければ、表示されるコマンドを実行して「再確認」)
2. 組織の URL、プロジェクト、チーム
3. 権限(読み取り、書き込み、並べ替え)

設定の置き場所と消し方は [README.txt](launcher/README.txt) の「設定の置き場所と消し方」にある。

## 開発する人へ

ツールのバージョンとタスクは [mise](https://mise.jdx.dev/) で管理する。人も AI エージェントも CI も、同じ `mise run <task>` を使う([ADR-0002](docs/adr/0002-task-runner-mise.md))。

```sh
mise trust          # 初回のみ
mise install        # ツールを揃える
mise run setup      # 依存関係を入れる
mise run check      # CI と同じ検査一式
mise run format     # 整形
mise run //server:dev   # サーバーを開発モードで起動する(既定はモック版のデータ)
mise run //web:dev      # 画面を開発モードで起動する(API はサーバーへ中継する)
mise run pr -b <本文>  # check → push → PR 作成
mise run package    # 配布用の zip を作る(docs/release.md)
mise run docs:spec  # テストから仕様一覧を出す
mise tasks --all    # タスク一覧
```

データの取り口は `BOARD_DATA_SOURCE` で切り替える。`mock`(開発のタスクの既定)はサンプルデータで動き、Azure DevOps に接続しない。`ado` は `az login` の資格情報で Azure DevOps に接続する。利用者向けの `npm start` だけは既定が `ado` で、`--mock` でサンプルデータにする([ADR-0024](docs/adr/0024-distribute-prebuilt-zip.md))。

### 構成

| パス | 役割 |
| --- | --- |
| `mise.toml` | 共通ツールと集約タスク(`check` など) |
| `server/` | Node.js(TypeScript)。API、画面の配信、Azure DevOps への中継。業務ルールの正本(`server/src/domain/`) |
| `web/` | React(TypeScript)。表示と操作だけ |
| `launcher/` | 利用者向けの `npm start`(依存の導入、ビルド、起動)と、配布用の zip を作る処理(`mise run package`) |
| `tools/` | ハーネスの補助ツール(仕様一覧、計画との照合、テスト ID の検査) |
| `mise-tasks/` | push / PR 作成などのタスク、仕様一覧のタスク |
| `.github/workflows/ci.yml` | GitHub Actions。`mise run ci` を呼ぶだけ |

### 文書

- このアプリに固有の前提: [docs/project-context.md](docs/project-context.md)
- 設計: [データの置き場所](docs/design/data-mapping.md)、[同期と競合](docs/design/sync.md)、[画面](docs/design/screens.md)、[セキュリティ](docs/design/security.md)
- 長く効く判断: [docs/adr/](docs/adr/)
- 配り方: [配り方と、配る前の確認](docs/release.md)
- 進め方: [開発の進め方](docs/development-flow.md)、[テスト戦略](docs/testing-strategy.md)、[レビューの観点](docs/review-guide.md)、[PR テンプレート](docs/pull_request_template.md)
- 計画は `/planning` で作り、`docs/plans/` に置く。PR を出す前の理解度テストは `/pr-quiz`(任意)
- ハーネス(進め方・skill・検査の一式)の範囲: [docs/harness/README.md](docs/harness/README.md)。元は [aidd-azure-project-template](https://github.com/y-oga-819/aidd-azure-project-template)(取り込んだ版は `HARNESS_VERSION`)
