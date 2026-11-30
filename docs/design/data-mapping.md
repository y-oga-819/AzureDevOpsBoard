# データの置き場所

Azure DevOps を唯一の正にする([ADR-0004](../adr/0004-devops-as-single-source.md))。アプリはデータベースを持たず、表示用のキャッシュだけを持つ。
PBI とタスクは、Boards の標準のフィールド・タグ・リンクだけで表す(説明欄に JSON を埋め込まない)。スプリントの会議の記録は Wiki に置く([ADR-0005](../adr/0005-sprint-notes-in-wiki.md))。

状態の判定などのルールの表はテストが正本(`mise run docs:spec PBI-STATE` など)。ここには目的・用語・置き場所だけを書く。

## 用語

| 用語 | 意味 |
| --- | --- |
| 実タスク | 「タスク分解」以外のタスク |
| タスク分解 | PBI をタスクに分けるためのタスク。実タスクが無い PBI を計画に入れたときに自動で作る |
| チームタスク | 親の PBI を持たないタスク。スプリントの有無は問わない(スプリント画面では「計画外」の段) |
| タスク置き場 | チームタスクのうち、スプリントに入っていない(Iteration がルートの)もの。バックログ画面は、スプリントに入っているものも含めて未完了のチームタスクを「チームタスク」として出し、行にスプリントを出す(2026-11-29 Yuki。計画 task-parking) |
| ルート | チームのバックログ用の Iteration(どのスプリントでもない) |
| チームの範囲 | アプリが扱う作業項目の範囲。チームの設定のエリア(Team Field Values) |

## アプリの概念と Azure DevOps での持ち方

| アプリの概念 | Azure DevOps での持ち方 |
| --- | --- |
| スプリント | チームの Iteration(`name`・`startDate`・`finishDate`) |
| PBI | Product Backlog Item。タイトル=`System.Title`、説明=`System.Description`、完了条件=`Microsoft.VSTS.Common.AcceptanceCriteria` |
| PBI の並び順 | `Microsoft.VSTS.Common.BacklogPriority`。数値は直接書かず、並べ替えの API で変える |
| PBI の状態 | タスクから計算して `System.State` に書き戻す。新規=New、未着手=Approved、進行中=Committed、完了=Done、取り下げ=Removed(取り下げだけは手動) |
| PBI のスプリント | 「タスクが入っている一番新しいスプリント」を `System.IterationPath` に書き戻す |
| タスク | Task。`System.Title`・`System.State`(To Do/In Progress/Done)・`System.AssignedTo`・`System.IterationPath`・`System.Description`(メモ) |
| 親子 | `System.LinkTypes.Hierarchy-Reverse`(タスク → 親 PBI) |
| 依存 | `System.LinkTypes.Dependency-Reverse`(Predecessor) |
| チームタスク | 親なしの Task |
| タスク置き場 | 親なしの Task で、Iteration がルート |
| タスク分解 | Task に `System.Tags` の `app-decompose` |
| ゴール・アジェンダ・NextAction・議事録・締めた日時 | プロジェクト Wiki のスプリントページ `/スプリント/<チーム名>/<Iteration のパスのプロジェクトより下>`(下の形式。[ADR-0013](../adr/0013-sprint-page-path-per-team.md)) |

タスクの状態は人が動かす。「着手可能」「依存待ち」は状態ではなく、依存関係から計算して付ける表示。

## チームの範囲

全部のクエリに、チームの設定のエリア(Team Field Values)の条件を付ける。値は複数ありうるので、値ごとに「配下を含む」なら `[System.AreaPath] UNDER '<値>'`、そうでなければ `[System.AreaPath] = '<値>'` を作り、`OR` でつなぐ。名前の `'` は `''` に重ねる。チームのエリアが他のチームと分かれていない組織でも、チームの設定がそのままチームの範囲になる(推測。#25 で確かめる)。

親の PBI は、チームのエリアの外にあっても読む(タスクがチームのものなら、レーンの題名が要るため)。

## Wiki のスプリントページ

スプリントごとにプロジェクト Wiki へ 1 ページ置く。

```markdown
<!-- app: {"v":1,"closedAt":null} -->
## ゴール
...
## アジェンダ
- ...
## NextAction
- [x] ...
- [ ] ...
## 議事録
### 2026-11-27
...
```

- `##` の見出しで区切って読み書きする。知らない見出しと、人が書き足した文章は消さない。
- 機械用の値(形式の版、締めた日時)は、表示されない先頭の HTML コメントに入れる。
- ページは、計画のペインでゴールを初めて保存したときに、機械用のコメントとゴールの節だけで作る(見るだけでは作らない。[計画 sprint-goal](../plans/sprint-goal.md))。ほかの節は、それを書くストーリー(#20)で足す。アジェンダは消すまで残るリストなので、アジェンダの節がまだ無いときに前のページの残りを引き継ぐ(引き継ぐきっかけは #20 で決める)。NextAction は単純なチェックリスト。
- 議事録は日付ごとの見出し。日付が変わると、書き込み先と表示が切り替わる。‹ › で過去の日を見られる。
- 保存のたびに Wiki の裏の Git にコミットが 1 つ増えるので、入力欄から離れたときか、3 秒止まったときにまとめて保存する。

## 取得の流れ

順番に待つ段を 5 段までに収める。独立した呼び出しは並べて送る。

- スプリント画面: 1 回の表示で 10 回前後の呼び出しになる([計画 sprint-board](../plans/sprint-board.md) の D7)。順番に待つのは、チームのエリア → そのスプリントの Task を WIQL で(取り下げを除く)→ 中身とリンクを最大 200 件ずつ → 親 PBI(フィールドを指定して 200 件ずつ)の流れ。チームのスプリント一覧、稼働日と休み、メンバー、Wiki のページ(ETag も)はこれと並べて送る
- バックログ画面: チームのエリア → チームのエリアの未完了・未取り下げの PBI(優先順)と、チームのエリアの未完了の Task を WIQL で(並べて)→ PBI の中身とリンクを 200 件ずつ → PBI の子と、親の無い Task(チームタスク。スプリントの有無は問わない)の中身とリンクを 200 件ずつ、の 4 段([計画 devops-backlog-read](../plans/devops-backlog-read.md) の D2、D4)。これと並べて、スプリント一覧 → 計画するスプリントの Wiki のページ(ゴール。読めなければゴールだけ出さない。計画 sprint-goal)。計画のペインは同じ読み取りの結果から作る(そのスプリントで全部完了した PBI は一覧に来ないので、計画のペインにも出ない。計画 sprint-planning-tab)
- 定期の取り込みは [同期と競合](sync.md)。1 回はチームのエリア → チームのエリアの Task と PBI で変更時刻が前回以後のものを WIQL で → 変わったものがあれば中身とリンクを 200 件ずつ、の 3 段。変わったものが無ければ 2 回で終わる([計画 devops-changed-since](../plans/devops-changed-since.md))

## 未決事項

試作の環境で確かめ、結果は ADR かこの文書に反映する。

| 項目 | 確かめること | 決まらないときの案 |
| --- | --- | --- |
| エリアパス | チームのエリアが他のチームと分かれているか | チームの設定のエリアをそのまま使う(分かれていなければ、他のチームのタスクも出る) |
| 並べ替え | writer で並べ替えの API が通るか、経路が正しいか | PBI の並べ替えだけ DevOps の画面で行う |
| Wiki | プロジェクト Wiki が作成済みか、writer で書けるか | 管理者に Wiki を作ってもらう |
| 依存リンク | writer で Predecessor のリンクを付けられるか | 依存だけメモで代用する |
| PBI の書き戻し | writer で PBI の State と Iteration Path を書けるか | 書き戻しをやめ、PBI の状態は画面で計算して出すだけにする |

元の資料: データ設計書(claude.ai のアーティファクト「バックログアプリ データ設計書」。写しは `docs/reference/`)。
