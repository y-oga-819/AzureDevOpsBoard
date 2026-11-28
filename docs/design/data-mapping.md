# データの置き場所

Azure DevOps を唯一の正にする([ADR-0004](../adr/0004-devops-as-single-source.md))。アプリはデータベースを持たず、表示用のキャッシュだけを持つ。
PBI とタスクは、Boards の標準のフィールド・タグ・リンクだけで表す(説明欄に JSON を埋め込まない)。スプリントの会議の記録は Wiki に置く([ADR-0005](../adr/0005-sprint-notes-in-wiki.md))。

状態の判定などのルールの表はテストが正本(`mise run docs:spec PBI-STATE` など)。ここには目的・用語・置き場所だけを書く。

## 用語

| 用語 | 意味 |
| --- | --- |
| 実タスク | 「タスク分解」以外のタスク |
| タスク分解 | PBI をタスクに分けるためのタスク。実タスクが無い PBI を計画に入れたときに自動で作る |
| チームタスク | 親の PBI を持たないタスクのうち、スプリントに入っているもの(画面では「計画外」) |
| タスク置き場 | 親の PBI を持たず、スプリントにも入っていないタスク |
| ルート | チームのバックログ用の Iteration(どのスプリントでもない) |
| チームの範囲 | アプリが扱う作業項目の範囲。チームのエリアパスの配下 |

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
| チームタスク | 親なしの Task で、Iteration がスプリント |
| タスク置き場 | 親なしの Task で、Iteration がルート |
| タスク分解 | Task に `System.Tags` の `app-decompose` |
| ゴール・アジェンダ・NextAction・議事録・締めた日時 | プロジェクト Wiki のスプリントページ `/スプリント/<チーム名>/<スプリント名>`(下の形式。[ADR-0013](../adr/0013-sprint-page-path-per-team.md)) |

タスクの状態は人が動かす。「着手可能」「依存待ち」は状態ではなく、依存関係から計算して付ける表示。

## チームの範囲

全部のクエリに `[System.AreaPath] UNDER '<プロジェクト>\<チーム>'` を付ける。チームのエリアが他のチームと分かれていなければ、プロジェクト全体を対象にする。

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
- ページは、そのスプリントを初めて開いたとき、または計画を始めたときに作る。アジェンダは消すまで残るリストなので、新しいページを作るときに前のページの残りを引き継ぐ。NextAction は単純なチェックリスト。
- 議事録は日付ごとの見出し。日付が変わると、書き込み先と表示が切り替わる。‹ › で過去の日を見られる。
- 保存のたびに Wiki の裏の Git にコミットが 1 つ増えるので、入力欄から離れたときか、3 秒止まったときにまとめて保存する。

## 取得の流れ

画面を開くときの呼び出しは 3〜5 回に収める。

- スプリント画面: チームのスプリント一覧 → 今日を含むスプリントを選ぶ → そのスプリントの Task を WIQL で → 中身とリンクを最大 200 件ずつ → 親 PBI → Wiki のページ(ETag も)
- バックログ画面: 未完了・未取り下げの PBI と子タスクをリンクのクエリ 1 回で → タスク置き場(親なしでルートの Task)→ 中身をまとめて取得。計画のペインは、対象のスプリントについてスプリント画面と同じ
- 定期の取り込みは [同期と競合](sync.md)

## 未決事項

試作の環境で確かめ、結果は ADR かこの文書に反映する。

| 項目 | 確かめること | 決まらないときの案 |
| --- | --- | --- |
| エリアパス | チームのエリアが他のチームと分かれているか | プロジェクト全体を対象にする |
| 並べ替え | writer で並べ替えの API が通るか、経路が正しいか | PBI の並べ替えだけ DevOps の画面で行う |
| Wiki | プロジェクト Wiki が作成済みか、writer で書けるか | 管理者に Wiki を作ってもらう |
| 依存リンク | writer で Predecessor のリンクを付けられるか | 依存だけメモで代用する |

元の資料: データ設計書(claude.ai のアーティファクト「バックログアプリ データ設計書」。写しは `docs/reference/`)。
