# PR の操作先

`mise run push` / `mise run pr` / `mise run pr-view` の操作先は GitHub だけにする。PR の作成と状況の確認には `gh`(mise が入れる)を使う。

`push` は git の操作なので `gh` を使わない。`gh` を使うのは PR の作成と状況の確認だけ。

テンプレートにあった Azure DevOps(Azure Repos)への切り替えは持たない。このリポジトリの開発は GitHub の Issue・PR・Actions で行うため。アプリが Azure DevOps のデータを扱うこととは別の話で、混ぜない。

PR テンプレートは `docs/pull_request_template.md` に置く。GitHub はこの場所も探す。
