# ADR-0020: 作業項目の種類・状態・並び順は DevOps のチームのバックログ設定から読み、Epic と Feature は読み取り専用の値として扱い、Epic を選んで絞り込めるようにする

- 状態: 一部置き換え([ADR-0021](0021-epic-filter-keeps-loose-stories-and-plan-pane.md)。Epic で絞る画面と対象)
- 関連: [ADR-0011](0011-repositories-per-work-item-and-queries.md)、[ADR-0004](0004-devops-as-single-source.md)、[ADR-0009](0009-patch-changed-fields-with-rev.md)、[データの置き場所](../design/data-mapping.md)、[DevOps 版](../../server/src/ports/ado/ado-data-source.ts)、[PBI の状態の計算](../../server/src/domain/work-item/pbi-rollup.ts)

## 背景(なぜ決める必要があるか)

これまでの設計は、Azure DevOps のプロセスが Scrum であることを暗に前提にしていた。DevOps 版は、作業項目の種類の名前(Product Backlog Item、Task)、状態の名前(PBI は New・Approved・Committed・Done・Removed、タスクは To Do・In Progress・Done・Removed)、並び順のフィールド(`Microsoft.VSTS.Common.BacklogPriority`)を固定で持っている。

2026-11-30 に、本番を想定した環境が次の形だと分かった(Yuki)。

- プロセスは Agile。要求のレベルの種類は User Story で、標準の状態は New・Active・Resolved・Closed・Removed。タスクの状態は New・Active・Closed・Removed。並び順のフィールドは `Microsoft.VSTS.Common.StackRank`([Agile のプロセス](https://learn.microsoft.com/en-us/azure/devops/boards/work-items/guidance/agile-process)。継承して状態を足しているかは確かめていない)。
- Epic を、アプリの開発ごとの疑似プロジェクトとして使う。階層は Epic → Feature → User Story → Task。タスクは User Story の下だけに付ける。
- 今は 1 つのチームが 1 つの Epic だけを担当し、兼務しない。ただし、チームは今の Epic(プロジェクト)が終わると次の Epic を始めるので、時間とともにチームと Epic は 1 対多になる。スプリントはチームのものとして続く。
- 試作の環境は Scrum のまま、ここまでの読み取りを確かめている。

判断に効く前提:

- DevOps には、チームごとのバックログの設定を返す API がある。どの種類が要求のレベル(Story や PBI)・タスク・その上のレベル(Feature、Epic)に当たるか、種類ごとの各状態がどの分類(Proposed・InProgress・Resolved・Completed・Removed)に入るか、並び順に使うフィールドが分かる([Backlogconfiguration - Get](https://learn.microsoft.com/en-us/rest/api/azure/devops/work/backlogconfiguration/get?view=azure-devops-rest-7.1))。種類ごとの状態の並び順は、作業項目の種類の状態の一覧の API で分かる([Work Item Type States - List](https://learn.microsoft.com/en-us/rest/api/azure/devops/wit/work-item-type-states/list?view=azure-devops-rest-7.1))。
- アプリは、PBI の状態を子タスクから計算し、DevOps に書き戻す。読むときに使うのは「取り下げかどうか」だけで、ほかの状態は計算で決まる([PBI の状態の計算](../../server/src/domain/work-item/pbi-rollup.ts))。そのため、状態の名前の違いが効くのは、主に書き戻すときと、タスクの状態を読み書きするとき。
- Scrum では、New と Approved のどちらも Proposed の分類に入る。Agile には、アプリの「未着手」(Approved)に当たる状態が無い。
- 線表(Feature と Story を依存の順に並べる画面)を作るストーリーが、Feature と Epic を読む必要がある。

判断の基準: 試作の環境(Scrum)と本番(Agile、継承プロセスかもしれない)の両方で、同じコードが動くこと。[ADR-0011](0011-repositories-per-work-item-and-queries.md) の集約の境界を変えずに済むこと。

## 選択肢

### プロセスの違いの吸収

| 案 | 長所 | 短所 |
| --- | --- | --- |
| **A. チームのバックログ設定を読み、種類・状態の分類・並び順のフィールドをそこから決める(採用)** | Scrum と Agile の両方で動く。継承プロセスで状態や種類の名前が変わっていても動く | 呼び出しが増える。偽の DevOps サーバーに設定の応答を足す必要がある。状態を分類で扱うので、同じ分類の状態どうし(Scrum の New と Approved)を区別して書けない |
| B. 固定の名前を Agile のものに替え、試作の環境も Agile で作り直す | 実装が単純。呼び出しが増えない | 本番が状態を足した継承プロセスだと、また作り直しになる。試作の環境を作り直す手間がかかる |
| C. 接続の設定で、プロセス(Scrum か Agile か)を利用者に選ばせる | 呼び出しが増えない | 利用者が自分のプロセスを知っている必要がある。継承プロセスには対応できない |

### Epic と Feature の扱い

| 案 | 長所 | 短所 |
| --- | --- | --- |
| **A. 読み取り専用の値にする(スプリントと同じ扱い)。集約にしない(採用)** | [ADR-0011](0011-repositories-per-work-item-and-queries.md) の集約の境界を変えずに済む。アプリから変えないので、書き込みの検討が要らない | アプリから Feature の題名や依存を変えたくなったら、集約を足す判断が要る |
| B. Feature と Epic も、作業項目 1 件 = 1 集約として書き込めるようにする | 線表の画面から依存を変えられる | 書き込むフィールドとリンクが増え、権限の確認が要る。今は使い道が決まっていない |

### Epic での絞り込み

Epic は、チームが順に担当するプロジェクトに当たる。

| 案 | 長所 | 短所 |
| --- | --- | --- |
| A. 絞り込まない。チームの範囲(チームの設定のエリア)をそのまま使う | 画面にも接続の設定にも足すものが無い | チームが次の Epic を始めると、前の Epic の残りと混ざって出る |
| **B. 接続の設定で、チームに加えて Epic を選べるようにする。選ぶとバックログと計画をその Epic の下の Story に絞る(採用)** | DevOps のプロジェクトを選ぶのと同じ操作で済む。Epic はめったに変えないので、設定に置けば画面が増えない | Epic から Feature、Story へとたどる問い合わせが増える。Feature の下に無い Story は、Epic を選ぶと出なくなる |
| C. 画面のヘッダーで Epic を切り替える | 画面を離れずに切り替えられる | 全画面に切り替えの部品が要る。切り替える頻度が低いので、手間に見合わない |

## 決定

**プロセスの違いの吸収と、Epic と Feature の扱いは A、Epic での絞り込みは B を採る。**

- DevOps 版は、作業項目の種類の名前、状態の名前、並び順のフィールドを固定で持たない。チームのバックログ設定から読む。
  - 要求のレベルの種類を、アプリの PBI として扱う。アプリのコードと文書は「PBI」という言葉をこの意味で使い続ける(Scrum の Product Backlog Item に限らない)。
  - タスクのレベルの種類を、アプリのタスクとして扱う。
  - 並び順は、設定が並び順に使うと示すフィールドで読む。
- 状態は、名前ではなく分類で、アプリの状態と対応させる。

  | アプリの状態 | 分類 |
  | --- | --- |
  | PBI の新規・未着手 | Proposed |
  | PBI の進行中 | InProgress(Resolved も進行中として読む) |
  | PBI の完了 | Completed |
  | PBI の取り下げ | Removed |
  | タスクの未着手 | Proposed |
  | タスクの進行中 | InProgress(Resolved も進行中として読む) |
  | タスクの完了 | Completed |
  | タスクの取り下げ | Removed |

- 状態を書くときは、今の状態が書きたい分類に入っていれば書かない。入っていなければ、その種類の状態の一覧で、その分類の最初の状態を書く。書きたい分類が InProgress で、今の状態が Resolved のときも書かない(人が付けた Resolved を、アプリが Active に戻さないため)。
- Epic と Feature は、スプリントと同じく読み取り専用の値にし、集約にしない。クエリは、PBI に親の Feature を、Feature に親の Epic を添えて返せるようにする。親の Feature と Epic は、チームのエリアの外にあっても読む(タスクの親の PBI と同じ扱い)。
- アプリの扱う範囲は、これまでどおりチームの設定のエリアで決め、そのうえで Epic を選べるようにする。Epic を選ぶのは接続の設定(利用者の PC の設定。DevOps には書かない)で、選ばないこと(すべて)も許す。
  - バックログ画面とスプリント計画は、選んだ Epic の下(Feature を介して)の Story だけを出す。
  - スプリント画面は Epic で絞らず、そのスプリントのチームの作業を全部出す。スプリントはチームのもので、Epic の切り替えの時期に前の Epic の残りがデイリーで見えなくなるのを防ぐため。
  - 親の無いタスク(チームタスク)は Epic に属さないので、どの Epic を選んでも出す。

決め手(Epic の選択): チームは時間とともに複数の Epic を順に担当するので、絞らないと前の Epic の残りが混ざる。Epic はプロジェクトのように長く使うので、画面で毎回切り替えるより、接続の設定で選ぶ方が手間が少ない。

決め手(種類と状態): 本番が継承プロセスで状態を足しているかを確かめていなくても、A なら作り直さずに済む。B と C は、名前が想定と違った時点で作り直しになる。分類で扱うと Scrum の New と Approved を DevOps 上で区別して書けなくなるが、未着手かどうかはアプリが子タスクから計算して画面に出すので、利用者が見る値は変わらない。

## 結果(この判断で受け入れること)

- 種類・状態・並び順の名前が DevOps 版の中で固定でなくなり、試作の環境(Scrum)と本番(Agile)の両方で同じコードが動く。
- DevOps 版は、作業項目を読み書きする前に、チームのバックログ設定と、種類ごとの状態の一覧を読む。設定はほとんど変わらないので、接続の設定ごとにキャッシュしてよい。偽の DevOps サーバーには、Scrum と Agile の両方の設定の応答を用意し、契約テストを両方に流す。
- Scrum の環境では、PBI を Approved に書き戻さなくなる。New のままの PBI は、アプリが未着手と計算しても New のまま残る。
- 人が DevOps の画面で Story を Resolved にすると、アプリはそれを進行中として扱い、書き換えない。全部のタスクが完了すると Closed(Completed の最初の状態)に書き戻す。
- 状態の分類に Proposed・InProgress・Completed・Removed のどれかが無い種類があると、書き込めない状態が出る。その保存は失敗として利用者に知らせる。
- Epic を選ぶと、Feature の下に無い Story と、Epic の下に無い Feature の Story はバックログに出なくなる。Story を作るときに親の Feature を付けないと、作った Story が見えなくなる。
- Epic を選ぶには、チームのエリアの Story から Feature、Epic へとたどる読み取りが要る。
- モック版には、種類や状態の名前の違いが無い。モック版のサンプルデータに Epic と Feature を足し、PBI の親として返す。

## この ADR で決めないこと

- 画面の「PBI」という文言を「ストーリー」などに変えるか。画面の文言の判断として、画面のストーリーで決める。
- Story を作るときに親の Feature を付けるか。DevOps に新しいリンクを書く判断なので、作成のストーリーで止まって決める。
- Feature や Epic、Story どうしの依存リンクをアプリから変えるか。線表の画面のストーリーで決める。
- Bug をバックログやタスクの親として扱うか(チームの設定の「Bug の扱い」)。必要になったストーリーで決める。
- 読み取り専用の値として返す Feature と Epic の項目の形。使う画面のストーリーで決める。
- 接続の設定で選べる Epic の候補(終わった Epic を出すか)と、既定で選ぶ Epic。Epic を選べるようにするストーリーで決める。

## 確かめ方

- レビューで、DevOps 版に種類の名前(`'Product Backlog Item'`、`'User Story'`、`'Task'`)、状態の名前、並び順のフィールド名が固定で書かれていないことを見る。
- 偽の DevOps サーバーに Scrum と Agile の設定を用意し、同じ契約テストが両方に通ること。
- 試作の環境(Scrum)と本番を想定した環境(Agile)で、読み取りと書き込みを一度通すこと。

## 見直しの条件

- 1 つのチームが複数の Epic を同時に進めるようになったとき(スプリント画面でも Epic で絞る必要があるか)。
- 本番で、アプリの状態に対応させられない分類の使い方(Proposed や InProgress が無い種類など)が見つかったとき。
- アプリから Feature や Epic を書き換える必要が出たとき(集約を足す判断が要る)。
