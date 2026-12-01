# 計画: ストーリーを作るときに親の Feature を選ぶ(モック版)

- ストーリー: [#122 ストーリーを作るときに親の Feature を選ぶ(モック版)](https://github.com/y-oga-819/AzureDevOpsBoard/issues/122)
- 関係する機能: `web/src/pages/PbiDetail.tsx`(`AddPbi`)、`server/src/application/pbi/pbi-edit-service.ts`(`createPbi`)、`server/src/domain/backlog/epic-filter.ts`(Epic の候補と絞り込み)、`server/src/ports/data-source.ts`(`NewPbi`)

## 現在の仕様

- PBI-EDIT-API-1、2 `POST /api/pbis { title }` で、新規の状態・親なし・スプリント未設定のストーリーをバックログの最後に作る
- PBI-DETAIL-SCREEN-9 「＋ ストーリーを追加」で右のペインにタイトルの欄を出し、Enter で作って詳細を開く
- PORT-CONTRACT-55 作ったストーリーは親(Feature)もスプリントも無い。DevOps 版も同じ(計画 devops-work-item-create の Q2)
- EPIC-FILTER-1〜3、BACKLOG-API-6 接続設定で Epic を選ぶと、一覧はその Epic の Feature のストーリーと Feature の無いストーリーだけになる(ADR-0021)
- PORT-CONTRACT-50〜54 `listEpicsAndFeatures` はチームの範囲の Epic と Feature を返す。取り下げたものは返さない

## 1. なぜ

本番を想定した DevOps では、Feature の下に無いストーリーはどの Epic(アプリ)にも属さず、線表にも出ない(ADR-0020)。今はバックログで足したストーリーは必ず親なしになり、DevOps の画面で親を付け直すしかない。
リファインメントで足すその場で、どの Feature のストーリーかを選べるようにする。

## 2. 何を作るか

### 2-1. できるようになること

- 「＋ ストーリーを追加」の欄で、タイトルの下の「親の Feature」から Feature を選んで作れる。作ったストーリーはその Feature の下に入り、線表でもその Feature のストーリーとして出る。
- 候補は、チームの範囲の終わっていない Feature。接続設定で Epic を選んでいればその Epic の Feature だけ、選んでいなければ Epic ごとにまとめて出す。
- 既定は「Feature なし」で、選ばなくても今までどおり作れる。

### 2-2. 範囲

| 含む | 含まない(どこで扱うか) |
|---|---|
| 作る欄での親の Feature の選択 | 作ったあとに詳細で親の Feature を見る・変える(後で決める Issue) |
| Feature の候補の API | Feature を作る(DevOps の画面で作る) |
| ポートの `NewPbi` に Feature を足し、モック版で作る | DevOps 版で親のリンクを書く(#123。新しい書き込みなのでゲート 2)。DevOps 版で Feature を選んで作ると「準備中」になる |

### 2-3. 全体像

```mermaid
sequenceDiagram
  participant 画面 as 画面(ストーリーを追加)
  participant サーバー
  participant ポート as データソース
  画面->>サーバー: GET /api/pbis/feature-choices
  サーバー->>ポート: query.listEpicsAndFeatures()
  サーバー-->>画面: Epic ごとの Feature の候補(接続設定の Epic で絞る)
  画面->>サーバー: POST /api/pbis { title, featureId }
  サーバー->>ポート: featureId があれば候補を読み直して確かめる → pbis.create({ title, featureId })
  サーバー-->>画面: created / invalidTitle / featureNotFound / notConfigured
```

```ts
// GET /api/pbis/feature-choices
| { kind: 'found'; groups: { epic: { id: number; name: string } | null; features: { id: number; name: string }[] }[] }
| { kind: 'notConfigured' }

// POST /api/pbis { title, featureId?: number | null }(省くと null)
| 今までの応答
| { kind: 'featureNotFound' }   // 選んだ Feature が候補に無い(終わった・取り下げた・別の Epic に移った・無い)
```

- `server/src/domain/backlog/epic-filter.ts` に `featureChoices`(候補の決まり)を足す
- `NewPbi` に `featureId: number | null` を足す(省けない項目にし、DevOps 版が黙って捨てないようにする)。DevOps 版は `featureId` があれば `notImplemented` を投げる
- 画面: `AddPbi` に `<select>` を足す

セキュリティ: 新しい API は `/api` の下なので、Host/Origin と起動ごとの値の検査を同じく通る。`featureId` は正の整数か null だけを受け付け、それ以外は 400。Feature の名前は React のテキストとして出す。[セキュリティで守ること](../design/security.md)は変えない。

## 3. テストケースの洗い出し(網羅の根拠)

### 3-1. 複雑さの種類

| 種類 | 見分け方 | 洗い出しの方法 | 該当 |
|---|---|---|---|
| 単純な制約 | 「〜なら〜できる / できない」が 1 文で言える | 洗い出し不要 | ✅ featureId の形 |
| 条件の組み合わせ | 結果を決める条件が 2 つ以上ある | 決定表 | ✅ 候補に出すか(状態 × 範囲 × Epic) |
| 状態とイベント | 今の状態によって、同じ操作の結果が変わる | 状態遷移表 | |
| 順序のある計算 | 複数の計算を順に適用 | 計算の順序 | |
| 外部依存の失敗 | 外部 API を呼ぶ | 失敗の種類ごと | ✅ 候補を読めない、作る前に Feature が消えた |
| 時間 | 期限、期間 | 境界 | |

### 3-2. 組み合わせ

候補に出すか(取り下げた Feature はポートが返さないので、関数では見ない):

| # | Feature の状態 | チームの範囲 | 接続設定の Epic | 結果 |
|---|---|---|---|---|
| 1 | 新規・進行中 | 範囲 | 選んでいない | 出す。Epic ごとにまとめ、Epic の無い Feature は最後の「Epic なし」 |
| 2 | 新規・進行中 | 範囲 | 選んだ Epic の Feature | 出す(その Epic の 1 まとまりだけ) |
| 3 | 新規・進行中 | 範囲 | 別の Epic の Feature、または Epic の無い Feature | 出さない(作ったストーリーが絞った一覧から消えるため) |
| 4 | 完了 | — | — | 出さない |
| 5 | — | 範囲の外(依存の先として読んだだけ) | — | 出さない |

まとまりの順は Epic のバックログの順、まとまりの中は Feature のバックログの順。Feature が 1 つも無い Epic のまとまりは出さない。

作るとき:

| # | featureId | 結果 |
|---|---|---|
| 1 | 省く・null | Feature なしで作る(Epic と Feature を読まない) |
| 2 | 候補にある | その Feature の下に作る |
| 3 | 候補に無い(終わった・取り下げた・別の Epic・無い番号) | 作らず featureNotFound |
| 4 | 正の整数でも null でもない | 400 |
| 5 | DevOps 版で候補にある | 準備中(501)。作らない |

画面:

| 場面 | 振る舞い |
|---|---|
| 候補を読んでいる間 | 選択欄は「Feature なし」だけ。タイトルを入れて作れる |
| 候補を読めた | 「Feature なし」と、Epic ごとの `<optgroup>` |
| 候補を読めなかった | 「Feature なし」だけにし、「Feature の候補を読めませんでした」と添える。作れる |
| featureNotFound | 入力を残し「選んだ Feature は候補からなくなりました。選び直してください」と出し、候補を読み直して「Feature なし」に戻す |

### 3-3. まとめた組み合わせとその理由

- 取り下げた Feature はポート(`listEpicsAndFeatures`)が返さない(PORT-CONTRACT-50〜54)ので、候補の関数では扱わない。
- 作るときの 3 の理由ごと(終わった・別の Epic・無い)は、どれも「今の候補に無い」という 1 つの判定なので、統合テストでは 2 つ(終わった、別の Epic)だけ見る。

### 3-4. 質問と回答

| # | 質問 | なぜ聞くか | 回答 | 影響 |
|---|---|---|---|---|
| Q1 | Feature を選ばずに作れるか | 必須にすると、合う Feature がまだ無いとき(このアプリでは Feature を作れない)にストーリーを足せない。任意にすると親なしのストーリーが増えるが、ADR-0021 で親なしのストーリーは一覧に残る。(観点: 既存の決定との絡み) | AI の案を採用(作れる)。後で決める Issue | 作るときの 1 |
| Q2 | 既定でどの Feature を選ぶか | 前に選んだ Feature や先頭の Feature を既定にすると、続けて足すときは楽だが、気づかずに違う Feature に入れてしまう。(観点: 誤操作) | AI の案を採用(「Feature なし」)。後で決める Issue | PBI-DETAIL-SCREEN-15 |
| Q3 | Epic を選んでいないとき、候補はどう出すか | 複数の Epic の Feature が混ざると、同じ名前の Feature を見分けられない。(観点: 境界値) | AI の案を採用(Epic ごとに `<optgroup>` でまとめる) | FEATURE-CHOICES-1 |
| Q4 | 選んだ Feature が作る前に終わった・取り下げられたら | 画面の候補は開いたときに読んだもの。そのまま作ると、終わった Feature の下や、絞った一覧から見えない所にストーリーができる。(観点: 外部依存の変化) | AI の案を採用(作る直前にサーバーで候補を読み直し、無ければ作らずに知らせる) | PBI-EDIT-API-15、PBI-DETAIL-SCREEN-16 |
| Q5 | DevOps 版で Feature を選んだら | DevOps 版で親のリンクを書くのは #123(ゲート 2)。黙って Feature なしで作ると、選んだのに付いていないことに気づけない。(観点: 既存契約) | AI の案を採用(準備中を返して作らない。Feature なしなら今までどおり作れる) | DEVOPS-DATA-SOURCE-78、PBI-DETAIL-SCREEN-18 |

## 4. 判断と捨てた案

### D1 候補は別の API で、欄を開いたときに読む

- 採用: `GET /api/pbis/feature-choices` を足し、「＋ ストーリーを追加」を押したときに読む。
- 不採用: バックログの一覧の応答に候補を入れる。一覧は取り込みのたびに読み直すので、DevOps 版では Epic を選んでいなくても毎回 Epic と Feature を読むことになる(計画 epic-select で、Epic を選んでいなければ読まないと決めた)。

### D2 候補の決まりはドメインの純粋関数にし、作るときも同じ関数で確かめる

- 採用: `featureChoices(epics, features, epicId)`。候補の API と作るときの確かめの両方で使う。
- 不採用: 作るときは Feature があるかだけを見る。画面に出さない Feature(別の Epic、終わった)を API から直接指定できてしまう。

### D3 `NewPbi.featureId` は省けない項目にする

- 採用: `featureId: number | null`。DevOps 版が受け取って `notImplemented` を投げるかを型で強制する。
- 不採用: 省ける項目。DevOps 版が気づかずに捨てる。

## 5. テストケース一覧

### 単体: Feature の候補(server/tests/unit/epic-filter.test.ts)

網羅の軸: 3-2 の「候補に出すか」の 1〜5、まとまりの順

| ID | テスト名 | 状態 |
|---|---|---|
| FEATURE-CHOICES-1 | Epic を選んでいなければ、チームの範囲の終わっていない Feature を Epic ごとにバックログの順でまとめ、Epic の無い Feature は最後にまとめる | 新規 |
| FEATURE-CHOICES-2 | Epic を選ぶと、その Epic の Feature だけを返し、別の Epic と Epic の無い Feature は返さない | 新規 |
| FEATURE-CHOICES-3 | 終わった Feature と、チームの範囲の外の Feature は返さず、Feature の残らない Epic のまとまりも出さない | 新規 |

### 契約: ポート(server/tests/contract/data-source.test.ts)

| ID | テスト名 | 状態 |
|---|---|---|
| PORT-CONTRACT-55 | ストーリーを作ると、新規の状態で親もスプリントも無いまま、バックログの最後に出る(Feature なしを明示して作る) | 変更 |
| PORT-CONTRACT-59 | Feature を付けてストーリーを作ると、読み直したときにその Feature の下にあり、その Feature のストーリーに出る | 新規(モック版だけ。DevOps 版は #123) |

### 統合: DevOps 版(server/tests/integration/ado-data-source.test.ts)

| ID | テスト名 | 状態 |
|---|---|---|
| DEVOPS-DATA-SOURCE-78 | Feature を付けてストーリーを作ろうとすると、作らずに準備中で失敗する | 新規 |

### 統合: API(server/tests/integration/pbi-edit-api.test.ts)

| ID | テスト名 | 状態 |
|---|---|---|
| PBI-EDIT-API-1 | PBI を作ると、整えたタイトルで新規の状態でバックログの最後に入り、番号を返す(Feature を省くと Feature なし) | 変更 |
| PBI-EDIT-API-14 | Feature を選んで作ると、その Feature の下に作る | 新規 |
| PBI-EDIT-API-15 | 候補に無い Feature(終わった、接続設定の Epic と別の Epic)を選ぶと、作らずに Feature が見つからないを返す | 新規 |
| PBI-EDIT-API-16 | Feature の候補は接続設定の Epic で絞って返し、接続設定が無ければ notConfigured を返す | 新規 |
| PBI-EDIT-API-17 | Feature の番号が正の整数でも null でもなければ、作らずに 400 を返す | 新規 |

### 単体: 画面(web/tests/unit/PbiDetail.test.tsx)

| ID | テスト名 | 状態 |
|---|---|---|
| PBI-DETAIL-SCREEN-9 | ＋ PBIを追加で、タイトルを入れて Enter で作り、作った PBI の詳細を出す。作れなければ入力を残して理由を出す(Feature なしを送る) | 変更 |
| PBI-DETAIL-SCREEN-15 | 親の Feature の候補を Epic ごとにまとめて出し、既定は Feature なし。選んで作ると選んだ Feature を送る | 新規 |
| PBI-DETAIL-SCREEN-16 | 選んだ Feature が候補からなくなっていたら、入力を残して理由を出し、候補を読み直して Feature なしに戻す | 新規 |
| PBI-DETAIL-SCREEN-17 | 候補を読めなければ Feature なしだけを出して理由を添え、そのまま作れる | 新規 |
| PBI-DETAIL-SCREEN-18 | DevOps 版で Feature を選んで作ると、まだ付けられないことと、Feature なしなら追加できることを出す | 新規 |

### E2E(web/e2e/pbi-detail.spec.ts)

| ID | テスト名 | 状態 |
|---|---|---|
| E2E-PBI-DETAIL-2 | Feature を選んで足したストーリーは、線表でその Feature のストーリーに出る | 新規 |

### 増えなかったもの

- Epic で絞った一覧に、作ったストーリーが出ること: 候補をその Epic の Feature に絞るので、EPIC-FILTER-2 の決まりに乗る。
- 取り込み(外部の変更)の扱い: 作るのは今までと同じ `pbis.create` なので、自分の変更として覚える仕組みは変わらない。

## 6. PR の分割

1 つの PR にする(計画、テスト、実装の順にコミットを分ける)。
