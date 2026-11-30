# 計画: ストーリーに親の Feature と Epic を添えて読む(モック版)

- ストーリー: [#98 ストーリーに親の Feature と Epic を添えて読む(モック版)](https://github.com/y-oga-819/AzureDevOpsBoard/issues/98)
- 関係する機能: `server/src/ports/types.ts`(DTO)、`server/src/ports/data-source.ts`(`BoardQuery`)、`server/src/ports/seed.ts`、`server/src/ports/mock/`(モック版とサンプルデータ)、`server/src/domain/work-item/pbi.ts`(PBI の集約)、`server/src/ports/ado/ado-data-source.ts`(DevOps 版。準備中のまま)、`server/tests/contract/data-source.test.ts`(PORT-CONTRACT)、`server/tests/integration/mock-data-source.test.ts`(MOCK-DATA)
- 決めた ADR: [ADR-0020](../adr/0020-work-item-types-from-backlog-configuration.md)(Epic と Feature は読み取り専用の値。集約にしない。クエリは PBI に親の Feature を、Feature に親の Epic を添えて返す)

## 現在の仕様

- PBI の DTO(`PbiDto`)は、題名・状態・スプリント・説明・完了条件を持つ。親のリンクは持たない。
- Epic と Feature を読むクエリは無い。モック版のサンプルデータにも Epic と Feature は無い。
- タスクの DTO は親の PBI の番号(`parentId`)と、依存の先のタスクの番号(`predecessorIds`)を持つ(PORT-CONTRACT-21 など)。

## 1. なぜ

本番を想定した DevOps は Agile のプロセスで、Epic(アプリの開発ごとのまとまり)→ Feature → Story → タスクの階層で管理している(ADR-0020)。依存は Feature に張る。今のアプリは Story(アプリの言葉で PBI)より上を読まないので、Feature の依存とボトルネックを見る線表の画面(#103)も、Epic で絞り込む設定(#102)も作れない。その前提になる「Story の親の Feature と、Feature の親の Epic」を読めるようにする。

## 2. 何を作るか

### 2-1. できるようになること

- 開発者は、モック版のクエリで、PBI ごとの親の Feature の番号と、Epic と Feature の一覧(Feature には親の Epic の番号と、依存の先の Feature の番号が付く。別のチームのものはチームの範囲の外と分かる)を読める。
- 開発者は、Feature を指定して、その下の Story(PBI)を完了も含めて読める(線表の Story の件数と一覧に使う)。
- 開発者は、モック版で起動すると、サンプルデータに Epic・Feature・依存が入った状態で線表の画面(#103)を作り始められる。
- 利用者の画面は変わらない。

### 2-2. 範囲

| 含む | 含まない(どこで扱うか) |
|---|---|
| `PbiDto` に親の Feature の番号(`featureId`)を足す | 画面に Feature や Epic を出すこと(線表 #103、バックログの絞り込み #102) |
| `EpicDto`・`FeatureDto` と、クエリ `listEpicsAndFeatures()`、`listPbisOfFeatures(featureIds)` を足す | DevOps 版の読み取り(#99。Feature の依存のリンクも #99 で読む。DevOps 版は「準備中」を返し、`featureId` は null のまま) |
| モック版の実装と、サンプルデータに Epic・Feature・依存を足す | 線表の画面と、その API(#103) |
| 契約テスト(モック版だけに流す。DevOps 版は #99 で流す) | PBI の親の Feature を付け替える書き込み(DevOps への新しい書き込み。作るときにゲート 2) |

### 2-3. 全体像

```mermaid
flowchart LR
  E["EpicDto<br>id, title, state, inTeamScope"]
  F["FeatureDto<br>id, title, state,<br>epicId, predecessorIds, inTeamScope"]
  P["PbiDto<br>…既存の項目, featureId"]
  T["TaskDto<br>…, parentId"]
  T -- parentId --> P
  P -- featureId --> F
  F -- epicId --> E
  F -- predecessorIds --> F
```

- PBI の 1 件ごとには番号だけを持たせ、Epic と Feature の中身は 1 回のクエリでまとめて返す。画面側(アプリケーション層)が番号で引き当てる。タスクの `parentId` と同じ形。

## 3. テストケースの洗い出し(網羅の根拠)

### 3-1. 複雑さの種類

| 種類 | 見分け方 | 洗い出しの方法 | 該当 |
|---|---|---|---|
| 単純な制約 | 「〜なら〜できる / できない」が 1 文で言える | 洗い出し不要 | ✅ 親の Feature の番号を返す、無ければ null、取り下げは返さない、並びはバックログの順 |
| 条件の組み合わせ | 結果を決める条件が 2 つ以上ある | 決定表 | ✅ 返すかどうか(種類 × 状態 × 親の有無) |
| 状態とイベント | | | 該当なし(読み取りだけ) |
| 順序のある計算 | | | 該当なし |
| 外部依存の失敗 | | | 該当なし(モック版だけ。DevOps 版は #99) |
| 時間 | | | 該当なし |

### 3-2. 組み合わせ

`listEpicsAndFeatures()` が返すか:

| 種類 | 状態 | 親 | 返すか |
|---|---|---|---|
| Feature | 新規・進行中・完了 | Epic あり | 返す。`epicId` に親の番号 |
| Feature | 新規・進行中・完了 | Epic なし | 返す。`epicId` は null |
| Feature | 取り下げ | どれでも | 返さない |
| Epic | 新規・進行中・完了 | - | 返す |
| Epic | 取り下げ | - | 返さない |

PBI の `featureId`:

| PBI の親 | 返す値 |
|---|---|
| Feature | その Feature の番号 |
| 親なし | null |
| 取り下げた Feature | その番号(PBI 側はリンクをそのまま返す。一覧に無い番号は「Feature なし」として扱うのは使う側。D4) |
| Feature でない種類(Epic の直下の Story など) | null(DevOps 版で種類を見る。#99) |

Feature の `epicId` と `predecessorIds` も、取り下げた Epic や Feature を指すときは番号をそのまま返す。

`listPbisOfFeatures(featureIds)` が返すか: 指定した Feature の下で、取り下げでない PBI(完了も含む)を返す。指定していない Feature の PBI と、取り下げた PBI は返さない。

`featureId` を返す読み取り: バックログ(`listBacklog`)、スプリントの作業項目の親(`listSprintWorkItems`)、タスク 1 件の親(`getTask`)、変わった作業項目(`listChangedSince`)、書く側の 1 件(`pbis.get`)と保存の結果(`pbis.save`)。

### 3-3. まとめた組み合わせとその理由

- 新規・進行中・完了の Epic と Feature は返し方が同じなので、サンプルの seed に 3 つの状態を混ぜて 1 本のテストにする。
- `featureId` を返す読み取りは、どれも同じ PBI の DTO を返すので、1 本のテストで全部の読み取りを見る。保存の後も消えないことは別の 1 本にする(集約を通るため、作り方の違いで落ちやすい)。
- PBI を作ったとき(`pbis.create`)は親を付けないので null。親の付け替えを作るストーリー(#83 の追記)で扱うので、この計画ではテストを足さない。

### 3-4. 質問と回答

ゲート 2 に当たらない(読み取りだけで、DevOps への新しい書き込み・集約の設計の変更・権限・セキュリティ・ADR を覆す判断を含まない)ので、止まらずに推奨の案で進め、[後で決める #107](https://github.com/y-oga-819/AzureDevOpsBoard/issues/107) で追認してもらう。

| # | 質問 | なぜ聞くか | 回答 | 影響 |
|---|---|---|---|---|
| Q1 | PBI の親の Feature は、PBI の DTO に番号だけで持たせ、Epic と Feature の中身は別のクエリで返す形でよいか(D1、D2) | 形を決めずに #103 と #99 を進めると、それぞれが別の形を作り、DevOps 版の読み取りが 2 通りになる。番号だけにすると画面側で引き当てが要る(観点: 既存契約の破壊) | AI の案を採用(番号だけ + 一覧のクエリ)。#103 で足りなければ足す | PORT-CONTRACT-50〜52 |
| Q2 | Feature の依存の先(`predecessorIds`)を、この計画で Feature の DTO に入れてよいか(D3) | 線表 #103 の中心のデータ。入れないと #103 が DTO を作り直し、#99 の DevOps 版も 2 回作ることになる。入れると #104(線表の DevOps 版)の範囲が減る | AI の案を採用(入れる)。DevOps 版で依存のリンクを読むのも #99 にする(契約テスト 52 を DevOps 版に流すときに揃えるため) | PORT-CONTRACT-52 |
| Q3 | 別の Epic の Feature が依存の先のとき、その Feature も一覧に入れてよいか(D5) | 線表は「別のアプリ #305 … の後」と題名を出す。一覧に無いと題名が出せない。入れると、Epic の候補や線表の既定の Epic に別のチームの Epic が混ざる | AI の案を採用(依存の先の Feature とその Epic は、1 段だけ入れ、`inTeamScope: false` で見分けられるようにする) | PORT-CONTRACT-52、サンプルデータ |
| Q4 | 線表の Story の件数と一覧(完了も含む)を出すクエリを、この計画で足すか | `listBacklog` は完了した PBI を返さないので、この計画の DTO だけでは、Story が全部完了した Feature と Story の無い Feature を見分けられない(ゲート 1 の AI レビューの指摘) | AI の案を採用(`listPbisOfFeatures(featureIds)` を足す。#99 で DevOps 版も作る) | PORT-CONTRACT-54 |

## 4. 判断と捨てた案

### D1. PBI に親の Feature の番号だけを持たせる

- 採用: `PbiDto` に `featureId: number | null` を足す。PBI の集約(`Pbi`)は、rev や変わった時刻と同じく読んだ値を持ち運ぶだけにし、項目(`PbiFields`)には入れない。保存で変える項目ではないので、`changedFields` に出ない。
- 不採用: PBI の DTO に Feature と Epic の中身(題名・状態)を埋め込む。PBI が 10 件ある Feature では同じ中身を 10 回運び、Feature の依存も表せない。Story の無い Feature も表せない。
- 不採用: Feature の DTO に子の Story の番号の一覧を持たせ、PBI 側は変えない。PBI を返すクエリは変わらずに済むが、Story の親が変わったとき(Story の rev が上がる)に、変わった作業項目の取り込みで Feature の一覧が古いまま残る。タスクの `parentId` とも形が揃わない。
- 不採用: `featureId` を項目(`PbiFields`)に入れる。項目は利用者が画面で変える値の集まりで、入れると `changedFields` の対象になり、親の付け替えの書き込み(ゲート 2)を作る前に、保存の経路に乗ってしまう。

### D2. Epic と Feature は 1 つのクエリでまとめて返す

- 採用: `query.listEpicsAndFeatures(): Promise<{ epics: EpicDto[]; features: FeatureDto[] }>`。どちらもバックログの順(DevOps では、それぞれのレベルの並び順のフィールド。ADR-0020)。取り下げたものは返さない(タスクの読み取りと同じ)。
- 不採用: `listBacklog` などの既存のクエリの戻り値に Epic と Feature を足す。PBI を返すクエリが 5 つあり、全部に足すと DevOps 版の呼び出しが毎回増える。Feature はめったに変わらないので、使う画面が 1 回読めば足りる。
- 不採用: Epic と Feature を別のクエリにする。線表もバックログの絞り込みも両方を使うので、呼び出しが増えるだけ。
- 受け入れること: 変わった作業項目の取り込み(`listChangedSince`)は Epic と Feature を返さないので、Feature の題名や依存が DevOps で変わっても、読み直すまで画面に出ない。Feature はめったに変わらず、線表は開くたびに読むので受け入れる。

### D2-2. Feature の下の PBI を、完了も含めて読むクエリを足す

- 採用: `query.listPbisOfFeatures(featureIds)`。線表は Feature ごとに Story の完了・進行中の件数と一覧を出すので、バックログ(`listBacklog`)に出ない完了した Story が要る。取り下げた Story は数えない。
- 不採用: `listBacklog` に完了した PBI も返させる。バックログの画面と計画の計算(完了を除く前提)を全部変えることになる。
- 不採用: #103 に任せる。この計画の DTO だけでは #103 の前提が満たされず、#99 の DevOps 版も後から足すことになる。

### D3. Feature に依存の先の Feature の番号を持たせる

- 採用: `FeatureDto.predecessorIds`(DevOps の Predecessor のリンク。タスクの `predecessorIds` と同じ向き)。後に続く Feature は、一覧の中で逆にたどれば分かるので持たせない。
- 不採用: 依存は線表のストーリー(#103、#104)で足す。#98 と #99 で作る DTO と DevOps 版の読み取りを、すぐ作り直すことになる。

### D4. 状態は「新規・進行中・完了」の 3 つにする

- 採用: `PortfolioState = 'new' | 'inProgress' | 'done'`。DevOps の状態の分類(ADR-0020)の Proposed → 新規、InProgress と Resolved → 進行中、Completed → 完了。取り下げ(Removed)は返さないので型に入れない。「ポートフォリオ」は、Azure DevOps が Story より上のレベル(Feature、Epic)のバックログを呼ぶ名前(portfolio backlog)。
- 不採用: PBI と同じ `PbiState` を使う。PBI の「未着手(approved)」と「進行中(committed)」は子タスクから計算して書き戻す値で、Feature には当てはまらない。
- PBI が取り下げた Feature を親に持つときも、PBI の `featureId` はその番号を返す。一覧に無い番号は「Feature なし」として扱うのは使う側(画面のストーリーで決める)。
- `featureId`・`epicId` は、親が Feature・Epic の種類のときだけ入れる。DevOps では Story を Epic の直下や別の Story の下にも付けられるため(DevOps 版は #99)。
- 弱いところ: Feature の状態は人が DevOps で付ける値で、子の Story が全部完了しても新規のままのことがある。線表で「完了した Feature」を Story から計算するか、Feature の状態で見るかは #103 で決める(両方の材料は返す)。

### D5. 一覧に入れる Epic と Feature の範囲

- 採用(ポートの約束として書き、DevOps 版は #99 で作る):
  - Feature: チームの PBI(完了も含む)の親の Feature、チームのエリアの Feature、その依存の先の Feature(1 段だけ。別の Epic でも)。
  - Epic: 上の Feature の親の Epic と、チームのエリアの Epic。
  - 依存の先として読んだだけの Feature と、その親としてだけ読んだ Epic は、`inTeamScope: false` にする。Epic の候補(#102)と線表の既定の Epic(#103)は、`inTeamScope: true` のものから選べる。
  - 取り下げたものは返さない。ほかの Feature や PBI がそれを指していても、番号はそのまま返す。
  - モック版は、サンプルデータの Epic と Feature を全部(取り下げを除く)返す。モック版にはエリアが無いので、チームの範囲かは seed の値で決める(省くとチームの範囲)。
- 不採用: 依存の先を入れない。線表で別のアプリの依存の題名を出すのに、もう 1 回の読み取りが要る。
- 不採用: 依存の先を何段もたどる。別の Epic の中まで広がり、読み取りが止まらなくなるおそれがある。線表に出すのは直接の依存の先だけ。

### D6. サンプルデータ

- 既存の PBI とタスクは変えず、Epic と Feature と、PBI の親の Feature の番号だけを足す(既存の画面のテストと E2E の期待値を変えないため)。
- 線表の画面イメージ(#103)を参考に、次の 1 組にする。番号は既存のタスク・PBI と重ならないようにする。
  - 以下の番号は作業項目の番号(GitHub の Issue の番号ではない)。
  - Epic(この順): 作業項目 #90 申請フォーム(完了)、#100 案件管理アプリ(進行中)、#300 共通基盤(進行中。別のチームの Epic として、依存の先の親だけに出る。チームの範囲の外)。並びの先頭が完了なので、「一番上の未完了の Epic」を選ぶ動きを線表で確かめられる。
  - Feature(#100 の下、この順): #110 ログイン(進行中)、#114 案件データの取り込み(新規。Story なし)、#111 案件一覧(新規。#110・#114 の後。Story #122 は進行中なのに Feature は新規のまま、という D4 の弱いところを再現する)、#113 監査(新規。#110 と、別の Epic の #305 の後)、#112 案件詳細(新規。#111 の後)、#108 通知(新規。#111 の後。Story なし)、#106 帳票の出力(取り下げ。一覧に出ない)、#109 開発環境(完了)
  - Feature(#90 の下): #91 申請の入力(完了)
  - Feature(#300 の下): #305 監査ログの保存先を用意する(新規。チームの範囲の外)
  - PBI の親: #119・#120 → #109、#121・#127 → #110、#122・#125・#126 → #111、#124 → #112、#128 → #113、#123 は Feature なし
  - 依存は循環しない。後に続く Feature が一番多いのは #110(後に 4 件)。
  - モック版で作る作業項目の番号は、タスクと PBI の最大の番号の次(173)からのまま。Epic と Feature の番号(#300、#305)とは、作業項目を百件以上作ると重なりうるが、モック版は起動ごとにサンプルデータから始まるので受け入れる。
- `DataSourceSeed` の `epics`、`features`、PBI の `featureId` は省略できるようにする。既存のテストの seed(契約テスト、偽の DevOps サーバー)を変えずに済むため。省略したときは、無い(null)として扱う。

## 5. テストケース一覧

### 契約: ポートの読み取り(モック版だけ。DevOps 版は #99 で readers に移す)

describe の名前: 「Epic と Feature の読み取り」

網羅の軸: PBI の親あり・なし・取り下げた Feature × PBI を返す読み取りの種類。Epic と Feature の状態(新規・進行中・完了・取り下げ) × 親の Epic あり・なし・取り下げ × 依存の先あり・なし・取り下げ・別のチーム。Feature の下の PBI の状態(完了・未完了・取り下げ)

| ID | テスト名 | 状態 |
|---|---|---|
| PORT-CONTRACT-50 | PBI を返す読み取りはどれも、親の Feature の番号を返し、親の無い PBI には null を返す | 新規 |
| PORT-CONTRACT-51 | PBI を保存しても、保存の結果と読み直した PBI は親の Feature の番号を保つ | 新規 |
| PORT-CONTRACT-52 | Epic と Feature をそれぞれバックログの順に返し、Feature には親の Epic の番号と依存の先の Feature の番号を添え、別のチームのものはチームの範囲の外と示す | 新規 |
| PORT-CONTRACT-53 | 取り下げた Epic と Feature は返さず、それを指す PBI の親や Feature の親と依存の先は番号をそのまま返す | 新規 |
| PORT-CONTRACT-54 | Feature の下の PBI を、完了も含めてバックログの順に返し、取り下げた PBI と他の Feature の PBI は含めない | 新規 |

### 統合: モック版のサンプルデータ

| ID | テスト名 | 状態 |
|---|---|---|
| MOCK-DATA-6 | サンプルデータの PBI の親の Feature、Feature の親の Epic と依存の先は、どれもサンプルデータの中にある | 新規 |

### E2E

追加なし(画面は変わらない)。

### 増えなかったもの

- 既存の単体テストのフィクスチャ(`backlog-list.test.ts`、`sprint-backlog.test.ts`): `featureId: null` を足しただけで、期待値は変わらない。
- PBI の集約の単体テスト: `featureId` は項目に入れず読んだ値を運ぶだけなので、PORT-CONTRACT-51(保存の後も保つ)で足りる。
- HTTP の API: この計画では Epic と Feature を返す API を作らない(#103 で画面と一緒に作る)。PBI の DTO をそのまま返している API は無い(画面向けのリードモデルに組み立て直している)ので、既存の応答は変わらない。
- DevOps 版: `listEpicsAndFeatures` は「準備中」、`featureId` は null を返す。DevOps 版の既存のテストは `featureId` を見ていないので変わらない。

## 6. PR の分割

| PR | 中身 | テスト ID | 依存 |
|---|---|---|---|
| 1 本 | DTO とクエリ、モック版、サンプルデータ、契約テスト | PORT-CONTRACT-50〜54、MOCK-DATA-6 | ADR-0020(マージ済み) |

## 確かめられていないこと

- D5 の範囲で DevOps から読むときの呼び出しの数(#99 で確かめる)。
- 範囲の約束(チームのエリア、依存の先は 1 段だけ、`inTeamScope`)は、モック版ではエリアが無いので確かめられない。#99 で DevOps 版だけの統合テストを足す。
- 線表 #103 で、この DTO だけで画面が作れるか(ゲート 1 の AI レビューでは、依存の列・後に続く件数・別のアプリの依存・Feature の無い Story・Story の件数は作れると見た。循環はサンプルデータに無いので #103 の単体テストで扱う)。
