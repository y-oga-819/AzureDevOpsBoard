# 計画: DevOps 版で、接続設定の Epic の候補を読む

- ストーリー: [#117 接続設定の Epic の候補を DevOps から読む(DevOps 版)](https://github.com/y-oga-819/AzureDevOpsBoard/issues/117)
- 関係する機能: `server/src/ports/ado/ado-connection.ts`(接続の確認の DevOps 版)、`server/src/ports/ado/ado-data-source.ts`(データの取り口の DevOps 版の `listEpicsAndFeatures`)、`server/tests/contract/connection.test.ts`(CONNECTION-CONTRACT)、`server/tests/integration/ado-connection.test.ts`(DEVOPS-CONNECTION)、`server/tests/support/fake-devops.ts`
- 決めた ADR: [ADR-0021](../adr/0021-epic-filter-keeps-loose-stories-and-plan-pane.md)(接続設定で Epic を選ぶ)、[ADR-0017](../adr/0017-devops-adapter-in-separate-stories.md)(DevOps 版は別のストーリー)

## 現在の仕様

- 接続の確認のポートの `listEpics(target)` は、組織・プロジェクト・チームを指定して、チームの範囲の Epic を状態とともにバックログの順で返し、無いチームなら「チームが見つからない」を返す(CONNECTION-CONTRACT-10・11。モック版だけに流している)。
- DevOps 版の `listEpics` は「準備中」を返し、接続設定の画面は Epic の欄に「すべて」だけを出して「この接続ではまだ Epic を選べません」と出す(CONNECT-SETTINGS)。
- データの取り口の DevOps 版の `listEpicsAndFeatures()` は、保存した接続設定のチームについて、Epic と Feature をチームの範囲(`inTeamScope`)の印付きで返す(PORT-CONTRACT-52・53、DEVOPS-DATA-SOURCE-70・71、計画 [devops-epic-feature-read](devops-epic-feature-read.md))。
- Epic を選んだときのバックログの絞り込みは、`listEpicsAndFeatures()` で動く(計画 [epic-select](epic-select.md) の D4)。

## 1. なぜ

#102 で、接続設定で Epic を選んでバックログを絞れるようになったが、本物の DevOps につなぐと Epic の候補が読めず「すべて」しか選べない。チームは Epic(アプリの開発ごとの疑似プロジェクト)を順に担当するので、次の Epic のリファインメントや計画で前の Epic の残りのストーリーが混ざらないよう、DevOps 版でも Epic を選べるようにする。

## 2. 何を作るか

### 2-1. できるようになること

- 利用者は、DevOps につないだ接続設定の画面で、チームを選ぶとそのチームの Epic を候補として選べる(終わった Epic は今までどおり候補から外れる)。
- 利用者は、選んだ Epic で、DevOps のバックログを絞れる(絞り込みは #102 と #99 で作ってあり、候補が選べれば動く)。

### 2-2. 範囲

| 含む | 含まない(どこで扱うか) |
|---|---|
| 接続の確認のポートの `listEpics` の DevOps 版 | 画面の変更(画面と文言は #102 のまま) |
| 「チームの範囲の Epic」のたどり方を、データの取り口の `listEpicsAndFeatures()` と 1 か所にまとめる(D1) | 線表の Epic の選択と接続設定の Epic をそろえること(#120 の 6) |
| 契約テスト CONNECTION-CONTRACT-10・11 を DevOps 版にも流す | Epic を選んだときのバックログの絞り込みの DevOps 版(#99 と #102 で動く。試用環境で確かめる) |
| 偽の DevOps サーバーで、接続の確認の seed の Epic を作業項目として持つ | 試用環境での確認(Yuki の PC で。ADR-0017) |

### 2-3. 全体像

```mermaid
flowchart LR
  C["接続の確認の DevOps 版<br>listEpics(組織, プロジェクト, チーム)"] --> R["チームの作業項目の読み取り(新しく分けるモジュール)<br>epicsAndFeatures(チーム)"]
  D["データの取り口の DevOps 版<br>listEpicsAndFeatures()<br>保存した接続設定のチーム"] --> R
  R --> A["Azure DevOps<br>チームのエリア・バックログ設定・WIQL・まとめての取得"]
  C -- "inTeamScope の Epic だけ<br>名前 = タイトル" --> S["接続設定のサービス<br>終わった Epic を除く(既存)"]
```

## 3. テストケースの洗い出し(網羅の根拠)

### 3-1. 複雑さの種類

| 種類 | 該当 |
|---|---|
| 単純な制約 | ✅ チームの範囲の外の Epic と取り下げた Epic は返さない |
| 条件の組み合わせ | ✅ Epic が候補に入るか(範囲の決め方は `listEpicsAndFeatures()` と同じ。下の表) |
| 状態とイベント | 該当なし(読み取りだけ) |
| 順序のある計算 | 該当なし |
| 外部依存の失敗 | ✅ チームが無い、プロセスに Epic のレベルが無い、認証切れなど |
| 時間 | 該当なし |

### 3-2. 組み合わせ

Epic が候補に入るか(`listEpicsAndFeatures()` の Epic の表と同じ。`inTeamScope: true` のものだけを候補にする):

| チームの範囲の Feature の親か | チームのエリアか | 範囲の外の Feature(依存の先)の親だけか | 取り下げか | 候補に入るか |
|---|---|---|---|---|
| はい | どちらでも | — | いいえ | 入る |
| いいえ | はい | — | いいえ | 入る |
| いいえ | いいえ | はい | いいえ | 入らない(線表には出るが、チームの Epic ではない) |
| どれでも | どれでも | どれでも | はい | 入らない |

外部依存:

| 起きること | 返すもの |
|---|---|
| チームが無い(DevOps が 404) | 「チームが見つからない」 |
| プロジェクトが無い(DevOps が 404) | 「チームが見つからない」(サービスが GUID の形を確かめた後なので、選んだ後に消された場合だけ。画面は「チームが見つかりません」) |
| プロセスに Feature か Epic のレベルが無い・分からない | 候補なし(found で空)。画面は「すべて」だけ |
| 認証切れ・権限なし・スロットリング・届かない | DataSourceError を throw(既存の扱い。画面は既存の文言) |

### 3-3. まとめた組み合わせとその理由

- 範囲の表の全部の行は、DEVOPS-DATA-SOURCE-70 で `listEpicsAndFeatures()` について確かめてある。`listEpics` は同じ関数を呼ぶので、行ごとのテストは繰り返さず、DEVOPS-DATA-SOURCE-70 と同じデータで「`listEpics` の Epic = `listEpicsAndFeatures()` の `inTeamScope` の Epic」を 1 本で確かめる(DEVOPS-CONNECTION-14)。
- 契約テスト(CONNECTION-CONTRACT-10)では、別のチームの Epic と、終わった Epic(ポートは返す)を確かめる。取り下げはポートの約束どおり返さないことを、同じテストの seed に足さず、DEVOPS-DATA-SOURCE-70 系で確かめてあるものとする(モック版の seed には取り下げの Epic を置かない約束のため)。
- プロジェクトが無い場合は、チームが無い場合と同じ 404 の扱いなので、テストはチームが無い場合だけにする。
- 認証切れなどの失敗は、DevOps への呼び出しの共通の仕組み(DEVOPS-CONNECTION-1〜3)のまま。新しいテストは足さない。

### 3-4. 質問と回答

読み取りだけでゲート 2 に当たらないので、止まらずに推奨の案で進め、「後で決める」の Issue(#120 に追記)で追認してもらう。

| # | 質問 | なぜ聞くか | 回答 | 影響 |
|---|---|---|---|---|
| Q1 | プロセスに Epic のレベルが無いとき、候補を空にして理由は出さない、でよいか | 空のときに理由を出さないと、Epic を使わないチームで「なぜ選べないのか」が分からない。ただし Epic を使わないチームには選ぶ理由が無く、文言を足すほど画面が煩くなる | AI の案を採用(空にして理由は出さない。画面は今の「すべて」だけ) | DEVOPS-CONNECTION-15 |

## 4. 判断と捨てた案

### この PR だけの判断

**D1. 「チームの範囲の Epic」のたどり方は、データの取り口と接続の確認で同じ関数を使う**

- 採用: `ado-data-source.ts` の中にある、DevOps を呼ぶ下回り(チームのエリア、プロセスの設定、WIQL、まとめての取得)と `listEpicsAndFeatures()` の本体を、チーム(組織・プロジェクト・チーム)を引数で受け取る新しいモジュール `ado-team-reader.ts` に移す。データの取り口は保存した接続設定のチームを、接続の確認は引数のチームを渡す。作業項目の形と小さな関数(リンク、親の番号、並び順、WIQL の文字列)は `ado-work-item.ts` に移す。
- 理由: 範囲の決め方(PBI の親の Feature の親、エリアの Epic、取り下げを除く)は込み入っていて、#99 で決めたばかり。2 か所に書くと、片方だけ直したときに、接続設定で選べる Epic と、絞り込みで使う Epic がずれる。
- 不採用 A: 接続の確認の中で、決めたチームを返す設定の置き場を作ってデータの取り口の DevOps 版を作り、`listEpicsAndFeatures()` を呼ぶ。コードは一番少ないが、呼ぶたびにトークンとプロセスの設定を取り直す(Azure CLI を毎回呼ぶ)。接続設定の項目(プロジェクトの名前など)を作り物で埋めることになり、後でその値を使う変更が入ると気づかずに壊れる。
- 不採用 B: 接続の確認に、Epic だけを読む軽い問い合わせ(チームのエリアの Epic と、チームの Story の親の親)を別に書く。呼び出しは減るが、たどり方が 2 か所になり、#117 の Issue で心配していたことそのものになる。
- 受け入れること: 候補を読むたびに、Feature の依存の先(1 段)も読む。接続設定の画面でチームを選んだときだけ呼ぶので、回数は問題にならないと考える(本番想定の環境では確かめていない)。

**D2. 候補の名前は Epic のタイトル、並びは `listEpicsAndFeatures()` の並び(バックログの順)、状態もそのまま**

- 採用: ポートの約束(状態とともにバックログの順)どおり。終わった Epic を除くのは今までどおりサービス(`epicChoices`)。

**D3. DevOps が 404 を返したら「チームが見つからない」にする**

- 採用: 共通の呼び出しは 404 を「接続設定のプロジェクトかチームが見つからない」の例外にするので、接続の確認ではそれを受けて「チームが見つからない」を返す。チームの一覧(`listTeams`)がプロジェクトの 404 を戻り値で返すのと同じ考え方。

**D4. 偽の DevOps サーバーは、接続の確認の seed の Epic を、チームのエリアの作業項目として持つ**

- 採用: 契約テストの DevOps 版で、seed の `epics` があれば、1 つ目のチーム(チーム A)の Boards のデータを作り、そのチームの Epic をチーム A のエリアに、別のチームの Epic を別のチームのエリアに置く。順番は seed の配列の順(= 並び順のフィールドの値)。
- 不採用: 偽のサーバーに、チームごとの Boards を複数持たせる。今の偽のサーバーは Boards を 1 チームだけ持つ作りで、契約テストは 1 チームについてしか候補を読まないので要らない。

## 5. テストケース一覧

### 契約: 接続の確認のポート(モック版と DevOps 版)

describe の名前: 「接続の確認のポートの Epic の候補」

| ID | テスト名 | 状態 |
|---|---|---|
| CONNECTION-CONTRACT-10 | チームの範囲の Epic を、状態とともにバックログの順で返す | 流す先を変更(DevOps 版にも流す) |
| CONNECTION-CONTRACT-11 | 無いチームなら、チームが見つからないを返す | 流す先を変更 |

### 統合: 接続の確認の DevOps 版

describe の名前: 「DevOps 版の Epic の候補」

| ID | テスト名 | 状態 |
|---|---|---|
| DEVOPS-CONNECTION-14 | Epic の候補は、データの取り口がチームの範囲とする Epic と同じものを同じ順で返す | 新規 |
| DEVOPS-CONNECTION-15 | プロセスに Epic のレベルが無ければ、候補を空で返す | 新規 |

網羅の軸: 範囲の決め方の行ごとの確かめは DEVOPS-DATA-SOURCE-70 に任せ、ここでは「同じ関数を使っている」ことと、レベルが無いときを見る。

### E2E

追加なし(画面は変わらない)。

### 増えなかったもの

- 接続設定の画面のテスト(CONNECT-SETTINGS): 画面は変わらない。「この接続ではまだ Epic を選べません」の文言は、DevOps 版が準備中を返さなくなるので出なくなるが、画面の分岐は残す(準備中を返す実装が無くなっても害が無く、消すと画面のテストの書き換えになるため)。
- データの取り口の契約テスト(PORT-CONTRACT-52・53)と DEVOPS-DATA-SOURCE-70・71: コードを移すだけで振る舞いは変えない。そのまま通ることで、移したことの確かめにする。
- 接続設定の API のテスト(CONNECTION-API): サービスと API は変えない。

## 6. PR の分割

| PR | 中身 | テスト ID | 依存 |
|---|---|---|---|
| 1 本 | コードの移動、接続の確認の DevOps 版、偽の DevOps サーバー、テスト | CONNECTION-CONTRACT-10・11、DEVOPS-CONNECTION-14・15 | なし |

## 確かめられていないこと

- 本番を想定した環境で、候補を読む時間(チームの完了した PBI の数に比例して、まとめての取得が増える)。
- 試用環境(Scrum)と本番を想定した環境(Agile)で、接続設定で Epic を選び、バックログが絞られることを一度通すこと(ADR-0017。Yuki の PC で)。
