# 計画: 線表を DevOps から読む

- ストーリー: [#104 DevOps 版: 線表の Feature の依存を読む](https://github.com/y-oga-819/AzureDevOpsBoard/issues/104)
- 関係する機能: `server/src/application/timeline/timeline-service.ts`(線表の読む順番)、`server/src/domain/timeline/feature-timeline.ts`(線表の計算)、`server/src/domain/work-item/pbi-rollup.ts`(子タスクからの状態とスプリントの計算)、`server/tests/integration/timeline-api.test.ts`(TIMELINE-API)
- 前提の計画: [feature-timeline](feature-timeline.md)(#103 線表の画面、モック版)、[devops-epic-feature-read](devops-epic-feature-read.md)(#99 DevOps 版で Epic と Feature と依存を読む)、[devops-process-config](devops-process-config.md)(#97 状態の名前をバックログ設定から読む)
- 決めた ADR: [ADR-0017](../adr/0017-devops-adapter-in-separate-stories.md)(DevOps 版は別のストーリー、読み取りが先、試用環境で一度通してから終える)、[ADR-0020](../adr/0020-work-item-types-from-backlog-configuration.md)

## 現在の仕様

- 線表の API(`GET /api/timeline`)は、ポートの `listEpicsAndFeatures`、`listSprints`、`listBacklog`、`listPbisOfFeatures` だけを使って組み立てる(TIMELINE-API-1〜4、モック版で確かめている)。
- DevOps 版のポートは、#99(PR #114)で `listEpicsAndFeatures`(Feature の依存のリンク、別のアプリの Feature の題名と状態を含む)と `listPbisOfFeatures` を読めるようになった。契約テスト(PORT-CONTRACT-50〜54)は DevOps 版にも流れている。
- 線表の Story の状態とスプリントは、Story 自身の値(DevOps の State と Iteration Path)をそのまま出す(feature-timeline の D11)。
- DevOps 版は、PBI の状態を状態の分類で読むので、未着手(`approved`)を返さない(Scrum の Approved も新規として読む。devops-process-config の D 案)。バックログ画面は状態を子タスクから計算するので、DevOps 版でも未着手と出る。

## 1. なぜ

本番を想定した DevOps で線表を見られるようにする(#104)。ポートの DevOps 版は #99 でそろったが、線表の API を DevOps 版でつないで確かめていない。

モック版と同じデータを偽の DevOps サーバーに置いて線表の API を読み比べると、列・後に続く件数・ボトルネック・別のアプリの依存は同じになるが、Story の状態が 2 件ずれる(#124 と #125。モック版は「未着手」、DevOps 版は「新規」)。DevOps 版は未着手を読まない(上の「現在の仕様」)ので、DevOps 版の線表ではどの Story も未着手と出ない。同じ Story が、バックログ画面では未着手、線表では新規と出ると、計画の場で画面を見比べたときに食い違って見える。

## 2. 何を作るか

### 2-1. できるようになること

- 利用者は、DevOps 版の接続でも、左のメニューの「線表」で、モック版と同じ線表(列、矢印、後に続く件数、ボトルネック、別のアプリの依存、Story の一覧)を見られる。
- 利用者は、線表の Story の状態を、バックログ画面と同じ値で見られる(バックログにある未完了の Story は、子タスクから計算した値。D2)。スプリントは、アプリが Story に書き戻すのと同じ値(子タスクが入っている一番新しいスプリント)で見られる。

### 2-2. 範囲

| 含む | 含まない(どこで扱うか) |
|---|---|
| 線表の API を DevOps 版でつなぎ、モック版と同じ応答になることを確かめる | Epic と Feature と依存の読み取り(#99 でマージ済み) |
| 線表の Story の状態とスプリントを、バックログにある Story は子タスクから計算する(計算は `domain/timeline` の純粋関数) | 接続の設定で選んだ Epic を既定にすること(#102、別のスレッドで並行。後からマージする側が合わせる) |
| feature-timeline の計画の D11 に、#104 で変えたと書き足す | |
| | Feature の依存や状態だけが DevOps で変わったときの取り込み(feature-timeline の D15 のまま) |
| | 「準備中」の文言を出す画面の処理を消すこと(ほかの画面と共通の処理なので残す。D4) |
| | 試用環境での確認(Yuki の PC で。ADR-0017) |

### 2-3. 全体像

読む順番は変えない。読んだバックログ(未完了の Story と子タスク)を、Story の状態とスプリントの計算にも使う。

```mermaid
flowchart LR
  S["timeline-service.ts"] --> Q1["listEpicsAndFeatures<br>listSprints<br>listBacklog(Story と子タスク)"]
  Q1 --> Q2["listPbisOfFeatures<br>(選んだアプリの Feature の Story)"]
  Q2 --> R["domain/timeline の storiesAsInBacklog<br>バックログにある Story は子タスクから<br>状態とスプリントを計算(D2)"]
  Q1 --> R
  R --> D["feature-timeline.ts<br>列・件数・ボトルネック"]
```

## 3. テストケースの洗い出し(網羅の根拠)

### 3-1. 複雑さの種類

| 種類 | 見分け方 | 洗い出しの方法 | 該当 |
|---|---|---|---|
| 単純な制約 | 「〜なら〜できる / できない」が 1 文で言える | 洗い出し不要 | ✅ バックログに無い Story は自身の値 |
| 条件の組み合わせ | 結果を決める条件が 2 つ以上ある | 決定表 | ✅ Story がバックログにあるか × 子タスクの状態(下の表) |
| 状態とイベント | | | 該当なし(読み取りだけ) |
| 順序のある計算 | | | 該当なし(状態とスプリントの計算は pbi-rollup の既存の関数をそのまま使う) |
| 外部依存の失敗 | DevOps が読めない | 列挙 | 既存のエラーの変換に乗る(読み取りの失敗は、ほかの画面と同じ文言)。新しく足すものなし |
| 時間 | | | 該当なし |

### 3-2. 組み合わせ

線表の Story の状態とスプリント(D2):

| Story がバックログにあるか | 子タスク | 状態 | スプリント |
|---|---|---|---|
| ある(未完了でチームのエリア) | 実タスクが全部未着手で、スプリントに入っていない | 未着手(子タスクから計算) | なし |
| ある | 実タスクがスプリント 12 に入っている | 進行中(計算) | 12(タスクが入っている一番新しいスプリント) |
| ある | 実タスクが全部完了(Story 自身は進行中のまま) | 完了(計算)。Feature の完了・列・後に続く件数にも効く。Feature の無い Story なら完了として表の下に残す | タスクが入っている一番新しいスプリント |
| ある | タスクが無い | 新規(計算) | なし |
| 無い(完了、またはチームのエリアの外) | 読まない | Story 自身の値 | Story 自身の Iteration Path |

### 3-3. まとめた組み合わせとその理由

- 計算は `domain/timeline` の純粋関数(`storiesAsInBacklog`)に置き、`featureTimeline` に渡す前に Story の状態と Iteration Path を差し替える。`featureTimeline` の引数は変わらないので、Feature の完了・列・後に続く件数・ボトルネック・Story の件数は既存の計算(TIMELINE-1〜26)にそのまま乗る。
- 子タスクからの状態とスプリントの計算は、pbi-rollup の既存の関数(PBI-STATE・PBI-ITERATION のテストで確かめ済み)をそのまま使うので、計算の場合分けは線表では 1 本の単体テストで「計算した値を使うか、Story 自身の値を使うか」だけを見る。
- 計算で完了になった Story の影響は、Feature の完了と鎖(TIMELINE-28)と、Feature の無い Story(TIMELINE-29)の 2 本で見る。
- DevOps 版とモック版で線表が同じになることは、モック版のサンプルデータを偽の DevOps サーバーに置いて、アプリを `?epic=100`(列・ボトルネック・別のアプリの依存・Feature の無い Story)と `?epic=90`(完了したアプリ)に指定して API の応答を比べる 1 本にする。既定のアプリは #102 で変わるので、指定して比べる。サンプルデータにはアプリの無い Feature とチームのエリアの外の Story が無いので、それらは契約テスト(PORT-CONTRACT-52)と TIMELINE-27 に任せる。
- プロセス(Scrum・Agile・独自)の違いは、ポートの契約テスト(PORT-CONTRACT-50〜54)で確かめているので、API のテストは既定(Scrum)だけにする。

### 3-4. 質問と回答

ゲート 2 に当たらない(読み取りだけで、DevOps への新しい書き込み・集約の設計の変更・権限・セキュリティ・ADR を覆す判断を含まない)ので、止まらずに推奨の案で進め、「後で決める」の Issue で追認してもらう([#118](https://github.com/y-oga-819/AzureDevOpsBoard/issues/118))。

| # | 質問 | なぜ聞くか | 回答 | 影響 |
|---|---|---|---|---|
| Q1 | 線表の Story の状態とスプリントを、バックログにある Story は子タスクから計算してよいか(#112 の「Story 自身の値で出す」を変える) | 計算しないと、DevOps 版の線表では未着手が出ず、バックログ画面と食い違う | AI の案を採用(計算する。D2) | TIMELINE-27〜29、TIMELINE-API-5 |
| Q2 | 線表が DevOps 版で重い(読む段が 4 段ある)ときに見直すのは、試用環境で確かめてからでよいか | feature-timeline の D2 で「DevOps 版で重すぎれば見直す」とした。偽の DevOps サーバーでは時間を測れない | AI の案を採用(試用環境で確かめてから。D3) | なし |

## 4. 判断と捨てた案

### D1. 線表の API は DevOps 版でも作り直さず、モック版と同じ応答になることを API のテストで確かめる

- 採用: 線表の API はポートだけを使うので、DevOps 版のための分岐を足さない。モック版のサンプルデータを偽の DevOps サーバーに置き、API の応答がモック版と同じになることを確かめる(バックログ画面の BACKLOG-API-5 と同じ確かめ方)。
- 不採用: DevOps 版の線表だけの期待値を書く。期待値が二重になり、モック版の線表を直したときに片方だけ古くなる。

### D2. 線表の Story の状態とスプリントは、バックログにある Story は子タスクから計算する

- 採用: 線表は既に `listBacklog`(未完了の Story と、その子タスク)を読んでいる(Feature の無い Story のため)。その子タスクから、バックログ画面と同じ関数(`pbiState`、`pbiIteration`)で状態とスプリントを計算して使う。バックログに無い Story(完了した Story、チームのエリアの外の Story)は、子タスクを読んでいないので Story 自身の値を使う。Feature の無い Story(表の下)も同じ計算にする(未完了かは Story 自身の状態で選び、出す値は計算した値。子タスクが全部完了なら、バックログ画面と同じく完了として残す)。読む回数は増えない。
- スプリントは、バックログ画面のバッジ(子タスクが入っているスプリントを全部出す)ではなく、アプリが Story に書き戻すのと同じ 1 つ(`pbiIteration`。一番新しいスプリント)。どのスプリントにも入っていなければバッジを付けない(ルートのパスは使わないので、`listSprints` の `rootPath` は要らない)。
- 外の変更の取り込みは、タスクの変更でも線表を読み直すので、DevOps の画面でタスクだけを動かしたときも線表に出るようになる。
- 計算した状態が完了になった Story は、Feature の完了(feature-timeline の D4。Story が全部完了なら完了)でも完了として数える。バックログ画面と同じ値で数えるため。
- feature-timeline の D11(Story 自身の値で出す)を変える。D11 に #104 で変えたと書き足す。
- 不採用: Story 自身の値のまま(feature-timeline の D11)。DevOps 版は未着手を読まないので、線表では未着手が出ず、バックログ画面と食い違う。DevOps の画面でタスクだけを動かしたあとのずれ(#112 に書いた受け入れること)も残る。
- 不採用: DevOps 版で未着手を読めるようにする(Scrum の Approved を未着手にする)。#97 で、Proposed の分類に状態が 1 つしか無い Agile では意味が無いとして捨てた案で、本番は Agile。
- 不採用: 完了した Story の子タスクも読んで計算する。読む段が増え、完了した Story は自身の状態(完了)で足りる。
- 受け入れること: チームのエリアの外の Story(別のチームのエリアにある、選んだアプリの Feature の Story)は、自身の値のままなので、DevOps 版では未着手と出ない。

### D3. 読み取りの重さは、試用環境で確かめてから見直す

- 採用: 線表は Epic と Feature の一覧(DevOps への問い合わせが 4〜5 回)、スプリント、バックログ(子タスクを含む)、選んだアプリの Story(2 回)を読む。今は減らさず、試用環境で開く時間を見てから見直す(「確かめられていないこと」)。
- 不採用: バックログを読まずに、Feature の無い Story を出さない。画面イメージで合意しているので外さない。Story の状態の計算(D2)にも使う。

### D4. 画面は変えない

- 採用: 画面(`TimelinePage.tsx`)は変えない。DevOps 版で線表の API が「準備中」を返すことは無くなるが、「準備中」の文言は読み取りの失敗を文言にする共通の処理(`load-failure.ts`)で出しているので、線表の分だけ消さない。TIMELINE-SCREEN-10 と EXTERNAL-CHANGES-SCREEN-18 はそのまま残す(共通の処理の確かめとして)。
- 不採用: 線表の画面から「準備中」の処理を消す。DevOps 版のほかの読み取りもそろったので、消すならほかの画面と一緒に消すほうがよい。

## 5. テストケース一覧

### 単体: domain/timeline — Feature を依存の順に並べる

| ID | テスト名 | 入力 | 期待 | 状態 |
|---|---|---|---|---|
| TIMELINE-27 | バックログにある Story の状態とスプリントは子タスクから計算し、バックログに無い Story は自身の値を使う | バックログにある Story(自身は新規・スプリント 12、実タスクが未着手でスプリントの外)、バックログにある Story(自身は新規・ルート、実タスクがスプリント 12)、バックログに無い完了の Story(スプリント 11) | 未着手・なし、進行中・12、完了・11 | 新規 |
| TIMELINE-28 | 子タスクが全部完了した Story だけの Feature は、Story 自身が完了でなくても完了になり、そこで鎖が切れる | 10 → 20 → 30。10 の Story は自身が進行中で、タスクが全部完了 | 10 は完了(0 列)、20 は 1 列目で 1 件、30 は 2 列目 | 新規 |
| TIMELINE-29 | Feature の無い Story は、子タスクが全部完了なら完了として表の下に残す | 親の無い Story(自身は進行中)、タスクがスプリント 12 で完了 | 完了・12 で残る | 新規 |
| TIMELINE-18 | Feature の無い Story は、親が無いか一覧に無い親を持つ未完了の Story | 引数の形だけ変える(バックログを Story と子タスクの組で渡す)。期待は同じ | 同じ | 変更 |

### 統合: 線表の API

| ID | テスト名 | 状態 |
|---|---|---|
| TIMELINE-API-5 | DevOps 版でも、同じデータならモック版と同じ線表を返す | 新規 |

### 変えないもの

- TIMELINE-API-1〜4、TIMELINE-1〜26(18 の引数の形を除く): サンプルデータでは、子タスクから計算した状態とスプリントが Story 自身の値と同じなので、期待値は変わらない。
- TIMELINE-SCREEN-10、EXTERNAL-CHANGES-SCREEN-18: D4。

### 増えなかったもの

- ポートの契約テスト: #99 で DevOps 版にも流している(PORT-CONTRACT-50〜54)。
- E2E: E2E はモック版で動かす(DevOps 版の E2E は無い)。画面は変わらない。

## 6. PR の分割

| PR | 中身 | テスト ID | 依存 |
|---|---|---|---|
| 1 本 | 線表の Story の状態とスプリントの計算、DevOps 版の API のテスト | TIMELINE-18 変更、TIMELINE-27〜29、TIMELINE-API-5 | #99(マージ済み) |

## 7. 後で決める(推奨の案で進めたこと)

[#118](https://github.com/y-oga-819/AzureDevOpsBoard/issues/118) に書いた。

- 線表の Story の状態とスプリントを、バックログにある Story は子タスクから計算すること(D2。#112 の「Story 自身の値で出す」を変える)
- 読み取りの重さを試用環境で確かめてから見直すこと(D3)

## 確かめられていないこと

- 本番を想定した環境(Agile、Epic → Feature → Story)で、線表を開くまでの時間。
- 本物の DevOps で、Feature の依存のリンク(Predecessor)が、偽の DevOps サーバーと同じ形(`System.LinkTypes.Dependency-Reverse`)で返るか(#99 から続く前提)。
- 試用環境(Scrum)と本番を想定した環境(Agile)で一度通すこと(ADR-0017。Yuki の PC で)。
