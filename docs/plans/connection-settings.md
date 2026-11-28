# 計画: 接続設定(az の状態、組織・プロジェクト・チーム、権限の確認)

- ストーリー: [#4 接続設定(az の状態、組織・プロジェクト・チーム、権限の確認)](https://github.com/y-oga-819/AzureDevOpsBoard/issues/4)
- 関係する機能: `web/src/pages/ConnectPage.tsx`、`server/src/http/app.ts`、`server/src/ports/`、`server/src/main.ts`

## 現在の仕様

`mise run docs:spec CONNECT` と `mise run docs:spec E2E-START` の出力:

- CONNECT-SETTINGS-1 起動すると接続設定の画面が出る(見出しと、左のメニューの「接続設定」だけ)
- E2E-START-1 起動すると接続設定の画面が出て、API に届く

接続先(組織・プロジェクト・チーム)を持つ仕組みは無い。DevOps 版のポートは、呼ぶと「まだ使えない」を throw する空の実装(PORT-CONTRACT の各テストはモック版だけに流れている)。

## 1. なぜ

利用者が初めてアプリを起動したとき、どの組織のどのチームを見るかを決め、Azure CLI のログインと DevOps の権限に問題があれば、他の画面で失敗する前にこの画面で原因と直し方が分かるようにする。
特に、PIM で writer を有効にしていない(または切れた)ときに、書き込みが失敗する理由が分からないまま作業を続けてしまうことを防ぐ。

## 2. 何を作るか

### 2-1. できるようになること

- 利用者は接続設定の画面で、Azure CLI にログインしているか(ログインしているアカウントとトークンの有効期限)を見られる。ログインしていなければ、ターミナルで実行するコマンドをコピーし、実行後に「再確認」できる。
- 利用者は組織の URL を入力し、その組織のプロジェクトとチームを一覧から選び、DevOps からの取り込みの間隔(30 秒 / 60 秒)を選んで保存できる。保存した設定は、アプリを再起動しても残る。
- 利用者は選んだチームについて、作業項目の読み取りと書き込み(追加・編集、自分を担当にする)ができるかを、DevOps に何も書き込まずに確かめられる。書き込めなければ「読み取り専用で動く」ことが分かる。
- 開発者は、DevOps の REST を真似る偽のサーバーに対して DevOps 版を動かせる(後続のストーリーが同じ偽のサーバーに足していける)。

### 2-2. 範囲

| 含む | 含まない(どこで扱うか) |
|---|---|
| 接続設定の画面(画面イメージの「接続設定」。「スプリント管理項目」の欄は作らない) | 保存した後にスプリント画面へ移ること(スプリント画面のストーリー #5。それまでは「保存しました」と出して同じ画面に留まる) |
| 接続設定を利用者の PC のファイルに保存し、起動時に読む(新しい ADR-0012) | 取り込みの間隔で実際に取り込むこと(外の変更の取り込み #10。ここでは値を保存するだけ) |
| Azure CLI のログイン状態の確認(DevOps 版は `AzureCliCredential`。モック版は常にログイン済み) | 読み取り専用のときに画面の操作を止めること(M2 のストーリー。ここでは確認の結果を出すだけ) |
| 組織のプロジェクト一覧、プロジェクトのチーム一覧(DevOps 版とモック版) | 並べ替えの権限の確認(Q1 の回答で決める。仮の答えでは #13 の並べ替えで確かめる) |
| 読み取りと書き込みの権限の確認(DevOps 版は書き込まずに確かめる) | 既存の `BoardQuery` などを DevOps 版で動かすこと(各画面のストーリー。ここでは保存した設定を読める口だけを用意する) |
| DevOps 版の失敗(認証切れ、権限不足、スロットリング、届かない)を、API の応答に変える共通の処理 | 試作の DevOps 環境での確認(手元で流す別のタスク。環境が整ってから) |
| 偽の DevOps サーバー(テスト用)と、DevOps 版の統合テスト | |

### 2-3. 全体像

```mermaid
flowchart LR
  web[画面 ConnectPage] -->|/api/connection/...| http[http/ 接続設定の API]
  http --> app[application/connection<br/>一覧の並べ替え、コマンドの組み立て]
  app --> domain[domain/connection<br/>組織の URL の検査、設定の検査、コマンド]
  app --> cport[[ports/ ConnectionPort<br/>ログイン状態・一覧・権限]]
  app --> sport[[ports/ SettingsStore<br/>設定の読み書き]]
  cport -.-> cmock[モック版: サンプルの値]
  cport -.-> cado[DevOps 版: AzureCliCredential + REST]
  sport -.-> sfile[ファイル版: 利用者の設定フォルダ]
  sport -.-> smem[メモリ版: モック版で使う]
  cado --> devops[(Azure DevOps)]
  cado --> az[(Azure CLI)]
```

増えるもの:

| 場所 | 中身 |
|---|---|
| `server/src/domain/connection/` | 組織の URL の検査と正規化、保存する設定の検査、ログインのコマンドの組み立て、設定ファイルの置き場所の決め方(純粋関数) |
| `server/src/application/connection/` | 画面に返す形を組み立てる(一覧を名前の順にする、ログイン状態にコマンドを付ける) |
| `server/src/ports/connection.ts` | `ConnectionPort`(ログイン状態、プロジェクト一覧、チーム一覧、権限の確認)と `SettingsStore`(読み書き) |
| `server/src/ports/mock/`、`server/src/ports/ado/`、`server/src/ports/settings/` | 各実装 |
| `server/src/http/` | 接続設定の API、`DataSourceError` を応答に変える共通の処理 |
| `server/tests/support/fake-devops.ts` | 偽の DevOps サーバー(`node:http`。テストの中で立てる) |
| `web/src/pages/ConnectPage.tsx` | 画面 |

ポートの形の案(名前は実装で変わりうる):

```ts
interface ConnectionPort {
  /** 組織が分かっていれば、その組織のテナントでトークンを取る */
  signInStatus(organization: Organization | null): Promise<SignInStatus>;
  listProjects(organization: Organization): Promise<{ kind: 'found'; projects: ProjectRef[] } | { kind: 'organizationNotFound' }>;
  listTeams(organization: Organization, projectId: string): Promise<{ kind: 'found'; teams: TeamRef[] } | { kind: 'projectNotFound' }>;
  checkPermissions(target: ConnectionTarget): Promise<{ read: Check; write: Check }>;
}
type SignInStatus =
  | { kind: 'signedIn'; account: string; expiresAt: string }
  | { kind: 'notSignedIn'; tenantId: string | null }   // コマンドはアプリケーション層で組み立てる
  | { kind: 'cliMissing' }
  | { kind: 'cliFailed' };                              // az が時間切れ、その他の失敗
type Check = 'allowed' | 'denied' | 'unknown';

interface SettingsStore {
  load(): Promise<{ kind: 'saved'; settings: ConnectionSettings } | { kind: 'none' } | { kind: 'unreadable' }>;
  save(settings: ConnectionSettings): Promise<void>;
}
interface ConnectionSettings {
  organization: Organization;   // { name, url }。url は常に https://dev.azure.com/<name>
  project: { id: string; name: string };
  team: { id: string; name: string };
  pollIntervalSeconds: 30 | 60;
}
```

API の案(画面だけが使う。利用者には見せない):

| メソッドとパス | 返すもの |
|---|---|
| `GET /api/connection/settings` | 保存した設定、未設定、読めなかった |
| `PUT /api/connection/settings` | 検査して保存する。正しくなければ 400 と、どの欄が正しくないか |
| `GET /api/connection/sign-in?organizationUrl=` | ログイン状態。未ログインなら実行するコマンド |
| `GET /api/connection/projects?organizationUrl=` | プロジェクトの一覧(名前の順)、または組織が見つからない |
| `GET /api/connection/teams?organizationUrl=&projectId=` | チームの一覧(名前の順)、またはプロジェクトが見つからない |
| `GET /api/connection/permissions?organizationUrl=&projectId=&teamId=` | 読み取りと書き込みの確認の結果 |

## 3. テストケースの洗い出し(網羅の根拠)

### 3-1. 複雑さの種類

| 種類 | 該当 | 理由 |
|---|---|---|
| 単純な制約 | ✅ | 取り込みの間隔は 30 か 60、プロジェクトとチームは必須 |
| 条件の組み合わせ | ✅ | 組織の URL の検査(スキーム × ホスト × パス × 組織名の文字)。トークンを送る先を決めるのでセキュリティ境界 |
| 外部依存の失敗 | ✅ | Azure CLI(無い、未ログイン、時間切れ)と DevOps の REST(203、401、403、404、429、届かない) |
| 時間 | ✅ | トークンの有効期限を出す(表示だけ。期限で振る舞いは変えない) |
| 状態とイベント | — | 画面の入力の流れはあるが、サーバーの状態遷移は無い |
| 順序のある計算 | — | |

### 3-2. 組み合わせ

#### 組織の URL(入力 → 受け付けるか)

| スキーム | ホスト | パス | 結果 |
|---|---|---|---|
| https | `dev.azure.com` | `/<組織>` | 受け付ける |
| https | `dev.azure.com` | `/<組織>/` と前後の空白 | 受け付ける(除く) |
| https | `dev.azure.com` | `/<組織>/<プロジェクト>/_backlogs/...` | 受け付ける(組織だけを取り出す) |
| https | `<組織>.visualstudio.com` | `/` 以下何でも | 受け付ける(`https://dev.azure.com/<組織>` に直す) |
| https | `Dev.Azure.com`(大文字) | `/<組織>` | 受け付ける |
| https | `dev.azure.com` | `/`(組織なし) | 拒否 |
| https | `dev.azure.com` | `/<使えない文字を含む組織名>` | 拒否 |
| https | `dev.azure.com:8443`(ポート付き) | `/<組織>` | 拒否 |
| https | `dev.azure.com.example.com` | `/<組織>` | 拒否 |
| https | `dev.azure.com@example.com`(ユーザー情報) | `/<組織>` | 拒否 |
| https | 他のホスト | 何でも | 拒否 |
| http | `dev.azure.com` | `/<組織>` | 拒否 |
| (空) | | | 拒否 |

#### ログイン状態(Azure CLI の結果 → 画面に出すもの)

| Azure CLI | 組織のテナント | 返すもの |
|---|---|---|
| トークンが取れた | 分かる / 分からない | ログイン済み、アカウント、有効期限 |
| 未ログイン(またはそのテナントにログインしていない) | 分かる | 未ログイン、テナント ID 入りのコマンド |
| 未ログイン | 分からない(組織が未入力、または取れない) | 未ログイン、`<テナントID>` のままのコマンド |
| 見つからない(入っていない) | — | Azure CLI が無い、入れ方の案内 |
| 時間切れ、その他の失敗 | — | 確認に失敗した、コマンドと「再確認」 |

#### DevOps の応答(一覧と権限の確認 → 返すもの)

| DevOps の応答 | 一覧 | 権限の確認 |
|---|---|---|
| 200 | 一覧 | できる |
| 203(サインイン画面の HTML が返る) | 認証切れ(`unauthorized` を throw) | 同左 |
| 401 | 認証切れ | 同左 |
| 403 | 権限不足(`forbidden` を throw) | 書き込みは「できない」、読み取りは「できない」 |
| 404 | 組織 / プロジェクトが見つからない(戻り値) | — |
| 429 | スロットリング(`throttled`、待つ秒数付き) | 同左 |
| 届かない、時間切れ | `unavailable` | 同左 |
| それ以外の 4xx/5xx | `unavailable` | 確かめられない(`unknown`) |

#### 保存する設定(入力 → 受け付けるか)

| 組織の URL | プロジェクト | チーム | 取り込み間隔 | 結果 |
|---|---|---|---|---|
| 正しい | あり | あり | 30 / 60 | 受け付ける(URL は正規化して保存) |
| 正しくない | — | — | — | 拒否(組織の URL) |
| 正しい | なし | — | — | 拒否(プロジェクト) |
| 正しい | あり | なし | — | 拒否(チーム) |
| 正しい | あり | あり | 30 / 60 以外 | 拒否(取り込み間隔) |

#### 設定ファイル(ファイルの状態 → 読んだ結果)

| ファイル | 結果 |
|---|---|
| 無い | 未設定 |
| 版 1 の正しい中身 | 保存した設定 |
| JSON でない、項目が足りない | 読めなかった(画面で知らせ、保存で上書きする) |
| 知らない版 | 読めなかった |

#### 設定ファイルの置き場所(OS と環境変数 → フォルダ)

| OS | 環境変数 | フォルダ |
|---|---|---|
| どれでも | `BOARD_SETTINGS_DIR` あり | その値 |
| Windows | `APPDATA` | `%APPDATA%\AzureDevOpsBoard` |
| macOS | — | `~/Library/Application Support/AzureDevOpsBoard` |
| Linux | `XDG_CONFIG_HOME` あり | `$XDG_CONFIG_HOME/azure-devops-board` |
| Linux | `XDG_CONFIG_HOME` なし | `~/.config/azure-devops-board` |

### 3-3. まとめた組み合わせとその理由

- 組織の URL の「他のホスト」は、ホストの照合が完全一致か `<組織>.visualstudio.com` の形だけなので、`example.com` の 1 ケースで代表させる。紛らわしい形(末尾に足したホスト、ユーザー情報、ポート)は照合の書き間違いで通りやすいので、別のケースにする。
- 組織名に使えない文字は、空白(`%20`)の 1 ケースで代表させる。文字の規則(英数字とハイフン)を 1 つの正規表現で検査するため。
- DevOps の 401 と 203 は同じ「認証切れ」になる。203 は DevOps 特有で見落としやすいので、DevOps 版の統合テストで 203 を確かめ、401 は共通の応答の変換(API-ERROR)で確かめる。
- 404 以外の 4xx/5xx は全部 `unavailable` にまとめる。利用者にできること(時間をおいて再確認)が同じため。
- 「トークンが取れた」ときは組織のテナントが分かっても分からなくても同じ結果になるので 1 ケースにする。
- 権限の確認の 401・429・届かないは、一覧と同じ共通の処理で throw されるので、一覧のテストで代表させる。

### 3-4. 質問と回答

| # | 質問 | なぜ聞くか | 回答 | 影響 |
|---|---|---|---|---|
| Q1 | 権限の確認で、並べ替えの「試して確認」ボタンを #4 で作りますか | 並べ替えの API(`workitemsorder`)は試作の環境で確かめていない(データ設計書の「要検証」)。確かめるには実際に並べ替えるしかなく、順番が変わらなくても PBI に書き込みが起きる。権限の要る操作を足す判断なので、人間に聞く(観点: 権限、外部依存の失敗) | 未決(Yuki。回答待ち。仮の答え: 作らず、並べ替えの行は「未確認」と出し、#13 で確かめる) | 作るなら、並べ替えのポートの DevOps 版と、テストが 2〜3 本増える |

### 3-5. AI が決めたこと(ゲート 2 で確かめてほしい)

進め方の変更(2026-11-28、Yuki)により、Yuki にしか決められない質問(画面の項目の追加、DevOps に新しく書き込むもの、権限の要る操作、ADR を覆す判断)以外は、AI が仮の答えで決めて先に進めた。

| # | 決めたこと | なぜ決める必要があったか | 決めた内容と根拠 | 逆転する条件 |
|---|---|---|---|---|
| D1 | 設定をどこに保存するか | 再起動のたびに設定し直すのは手間。アプリはデータベースを持たない(ADR-0004)ので、置き場所を決める必要がある(観点: データ移行、構成・基盤) | 利用者の PC の設定フォルダに JSON ファイルで置く。版の番号を入れる。モック版ではメモリに置き、サンプルの設定を最初から入れておく(開発者の本当の設定を書き換えないため)。ADR-0012 に書く | 複数の PC で設定を共有したくなったとき |
| D2 | 組織の URL として何を受け付けるか | サーバーはこの URL に利用者のトークンを付けて送る。任意のホストを受け付けると、入力の誤りや貼り付けた URL で、トークンを DevOps 以外に送ってしまう(観点: セキュリティ境界) | `dev.azure.com/<組織>` と `<組織>.visualstudio.com` だけを受け付け、内部では組織名から URL を組み立て直す。オンプレミスの Azure DevOps Server は対象外(プロジェクトの前提は Azure DevOps Services) | オンプレミスの Azure DevOps Server を使う人が出てきたとき |
| D3 | ログインのコマンドのテナント ID をどこから得るか | 画面イメージのコマンドは `az login --tenant <テナントID>`。テナント ID が分からないと、利用者がテナント ID を調べる手間が残る。入力欄を足すのは画面の項目の追加になる(観点: 構成・基盤) | 組織の URL に認証なしで要求したときの応答ヘッダー(`X-VSS-ResourceTenant`)から得る(**未検証**。試作の環境で確かめる)。得られなければ `<テナントID>` のまま出す。トークンもその組織のテナントを指定して取る(複数のテナントにログインしている人のため) | ヘッダーが返らないと分かったとき(テナント ID の入力欄を足すかを人間に聞く) |
| D4 | 書き込みの権限を、書き込まずにどう確かめるか | 実際に作業項目を作って確かめると、DevOps にごみが残る。確かめないと、PIM が切れていることに書き込みが失敗するまで気づけない(観点: 権限、外部依存の失敗) | 作業項目の作成を「検証だけ」(`validateOnly=true`)で、チームのエリアとスプリントのルートを指定して送る。何も作られない。403 なら「できない」、それ以外の失敗は「確かめられない」(**未検証**。試作の環境で、PIM が切れた状態で確かめる) | `validateOnly` が権限を確かめないと分かったとき(権限の評価の API に替える) |
| D5 | 読み取りの権限をどう確かめるか | 組織とプロジェクトが読めても、チームのスプリントや作業項目が読めないことがある(観点: 権限) | チームのスプリントの一覧を取れたら「できる」、403 なら「できない」 | |
| D6 | 保存は自動か、ボタンか | 全画面の約束は「保存ボタンは置かない」だが、接続設定の画面イメージには「保存してスプリント画面へ」のボタンがある(観点: 既存の契約の破壊) | 画面イメージに合わせてボタンで保存する。接続先を変えると他の画面の表示が全部変わるので、入力の途中で保存しない方がよい。画面イメージから変えないので、人間に聞かずに進めた | Yuki が自動保存にしたいと言ったとき |
| D7 | 保存するときに、チームがそのプロジェクトにあるかを DevOps に確かめるか | 確かめないと、一覧を出した後に消えたチームを保存できる | 確かめない。画面は一覧から選ばせ、API は画面からしか呼べない(起動ごとの値)。消えたチームは、スプリント画面で「見つからない」と出して接続設定に戻ってもらう(#5) | |
| D8 | Azure CLI の呼び出しの時間切れ | `az` が応答しないと、画面が「確認中」のまま止まる(観点: 外部依存の失敗) | 10 秒で打ち切り、「確認に失敗した」と出す(推測。`az` の起動は Windows で数秒かかることがある) | 試作の環境で 10 秒では足りないと分かったとき |
| D9 | 画面に出すアカウント名をどこから得るか | 画面イメージは「dev1@<テナント>.onmicrosoft.com」を出す | トークンの中身(JWT の `upn`、無ければ `unique_name`)をサーバーで読む。署名は確かめない(表示にしか使わないため)。トークンそのものはブラウザに渡さない | |

## 4. 判断と捨てた案

### ADR に残す判断

- ADR-0012(新規): 接続設定は利用者の PC の設定フォルダにファイルで保存する(D1)

### この PR だけの判断

#### 1. 設定の保存先(D1。ADR-0012 の要約)

##### 採用
- **利用者の PC の設定フォルダに、版付きの JSON ファイルで置く。** サーバーが DevOps を呼ぶので、サーバーが設定を持つのが自然。リポジトリの外に置くので、アプリを更新(取り直し)しても消えず、誤ってコミットされない。

##### 不採用
- ブラウザの `localStorage` に置き、要求ごとに送る: サーバーが毎回受け取って検査する必要があり、ブラウザを替えると設定が消える。
- 環境変数で渡す: 画面から保存できない。
- アプリのフォルダ(リポジトリ)に置く: 取り直すと消える。`.gitignore` を忘れるとコミットされる。

#### 2. 接続の確認を、既存の `DataSource` とは別のポートにする

##### 採用
- **`ConnectionPort` と `SettingsStore` を `DataSource`(`BoardQuery` とリポジトリ)とは別にする。** `BoardQuery` などは「設定したチーム」を前提にするが、接続設定の画面は、まだ設定していない組織やプロジェクトを引数で受け取って呼ぶため。

##### 不採用
- `BoardQuery` にメソッドを足す: 「設定したチームの範囲を読む」という `BoardQuery` の前提が崩れる。

#### 3. 書き込みの権限は、画面を開いたときに毎回確かめ、保存しない

##### 採用
- **確認の結果は保存しない。** PIM の writer は時間で切れるので、保存した結果はすぐ古くなる。

##### 不採用
- 保存して他の画面で使う: 切れた後も「書ける」と出てしまう。

#### 4. DevOps の失敗を応答に変える処理を、1 か所に置く

##### 採用
- **`DataSourceError` の種類ごとに、決まった状態コードと決まった文言の応答に変える処理を `createApp` に 1 つ置く。** 例外の文言(DevOps の応答の生の本文を含みうる)は応答にもログにも出さない。#4 が最初に DevOps を呼ぶ API なので、ここで作る(ADR-0011 の「1 か所で応答に変える」)。

##### 不採用
- API ごとに try/catch する: 文言がばらつき、生の本文を出す API が混ざる。

#### 5. Azure CLI は `@azure/identity` の `AzureCliCredential` で呼ぶ

##### 採用
- **ADR-0006 のとおり `AzureCliCredential` を使う。** 無い / 未ログインの区別は、`CredentialUnavailableError` の文言で見分ける(**未検証**。ライブラリの版で文言が変わりうるので、見分けられなければ「未ログイン」に倒す)。

##### 不採用
- `az account get-access-token` を自分で `execFile` する: 終了コードで見分けやすいが、Windows での `az` の見つけ方(`az.cmd`)を自分で持つことになる。

#### 6. 1 つの PR にする

##### 採用
- **サーバー、画面、偽の DevOps サーバーを 1 つの PR にする。** 接続設定の API を使うのはこの画面だけで、並行する他のストーリーと共有する型(`DataSource`)は変えないため。コミットは層ごとに分ける。

## 5. テストケース一覧

層: 組織の URL、設定の検査、コマンド、置き場所は単体(ドメインの純粋関数)。設定ファイルは本物のファイル(一時フォルダ)で統合。ポートは契約テストをモック版と DevOps 版(偽の DevOps サーバーと偽の Azure CLI の資格情報)の両方に流す。DevOps 版だけの失敗は統合。API は `createApp` を HTTP で叩く統合。画面は React の単体(API の応答を差し替える)。導線は E2E 1 本。

### 単体: 組織の URL の検査

網羅の軸: 「3-2 組み合わせ」の組織の URL の表の行。トークンを送る先になるので、紛らわしいホストを個別に持つ。

| ID | テスト名 | 入力 | 組織名 | 状態 |
|---|---|---|---|---|
| ORGANIZATION-URL-1 | dev.azure.com の組織の URL を受け付ける | `https://dev.azure.com/my-org` | my-org | 新規 |
| ORGANIZATION-URL-2 | 前後の空白と末尾のスラッシュを除いて受け付ける | `  https://dev.azure.com/my-org/  ` | my-org | 新規 |
| ORGANIZATION-URL-3 | プロジェクトや画面の URL を貼っても組織だけを取り出す | `https://dev.azure.com/my-org/スクラムアプリ/_backlogs/backlog` | my-org | 新規 |
| ORGANIZATION-URL-4 | visualstudio.com の URL は dev.azure.com の形に直して受け付ける | `https://my-org.visualstudio.com/` | my-org | 新規 |
| ORGANIZATION-URL-5 | ホスト名の大文字と小文字は区別しない | `https://Dev.Azure.com/my-org` | my-org | 新規 |
| ORGANIZATION-URL-6 | http の URL は拒否する | `http://dev.azure.com/my-org` | (拒否) | 新規 |
| ORGANIZATION-URL-7 | 他のホストの URL は拒否する | `https://example.com/my-org` | (拒否) | 新規 |
| ORGANIZATION-URL-8 | dev.azure.com の後ろに名前を足したホストは拒否する | `https://dev.azure.com.example.com/my-org` | (拒否) | 新規 |
| ORGANIZATION-URL-9 | ユーザー情報で別のホストに向けた URL は拒否する | `https://dev.azure.com@example.com/my-org` | (拒否) | 新規 |
| ORGANIZATION-URL-10 | ポートを付けた URL は拒否する | `https://dev.azure.com:8443/my-org` | (拒否) | 新規 |
| ORGANIZATION-URL-11 | 組織名が無い URL は拒否する | `https://dev.azure.com/` | (拒否) | 新規 |
| ORGANIZATION-URL-12 | 組織名に使えない文字があれば拒否する | `https://dev.azure.com/my%20org` | (拒否) | 新規 |
| ORGANIZATION-URL-13 | 空の入力は拒否する | (空) | (拒否) | 新規 |

受け付けたときは、URL が常に `https://dev.azure.com/<組織名>` になることも確かめる。

### 単体: ログインのコマンド

網羅の軸: テナント ID が分かる / 分からない / 形が正しくない(画面に出し、利用者がターミナルに貼るので、GUID 以外を入れない)。

| ID | テスト名 | 状態 |
|---|---|---|
| SIGN-IN-COMMAND-1 | テナントが分かれば、テナント ID を入れたコマンドにする | 新規 |
| SIGN-IN-COMMAND-2 | テナントが分からなければ、テナント ID を書き換える形のコマンドにする | 新規 |
| SIGN-IN-COMMAND-3 | テナント ID が GUID の形でなければ、分からないときと同じにする | 新規 |

### 単体: 保存する設定の検査

網羅の軸: 「3-2 組み合わせ」の保存する設定の表の行。

| ID | テスト名 | 状態 |
|---|---|---|
| SETTINGS-INPUT-1 | 正しい設定を受け付け、組織の URL を正規化する | 新規 |
| SETTINGS-INPUT-2 | 取り込みの間隔は 30 秒と 60 秒を受け付ける | 新規 |
| SETTINGS-INPUT-3 | 取り込みの間隔が 30 秒と 60 秒以外なら拒否する | 新規 |
| SETTINGS-INPUT-4 | 組織の URL が正しくなければ、組織の URL の欄を理由にして拒否する | 新規 |
| SETTINGS-INPUT-5 | プロジェクトかチームが無ければ、その欄を理由にして拒否する | 新規 |

### 単体: 設定ファイルの置き場所

網羅の軸: 「3-2 組み合わせ」の置き場所の表の行。

| ID | テスト名 | 状態 |
|---|---|---|
| SETTINGS-LOCATION-1 | BOARD_SETTINGS_DIR があれば、OS に関係なくそのフォルダに置く | 新規 |
| SETTINGS-LOCATION-2 | Windows では APPDATA の下に置く | 新規 |
| SETTINGS-LOCATION-3 | macOS ではアプリケーションサポートの下に置く | 新規 |
| SETTINGS-LOCATION-4 | Linux では XDG_CONFIG_HOME があればその下に置く | 新規 |
| SETTINGS-LOCATION-5 | Linux では XDG_CONFIG_HOME が無ければホームの .config の下に置く | 新規 |

### 統合: 設定ファイル

網羅の軸: 「3-2 組み合わせ」の設定ファイルの表の行と、保存の往復。一時フォルダの本物のファイルを使う。

| ID | テスト名 | 状態 |
|---|---|---|
| SETTINGS-FILE-1 | 保存した設定を、別に作った読み手でも読める | 新規 |
| SETTINGS-FILE-2 | ファイルが無ければ未設定を返す | 新規 |
| SETTINGS-FILE-3 | 中身が壊れていれば読めなかったを返す | 新規 |
| SETTINGS-FILE-4 | 知らない版のファイルは読めなかったを返す | 新規 |
| SETTINGS-FILE-5 | 保存先のフォルダが無ければ作ってから保存する | 新規 |

### 契約: 接続の確認のポート

網羅の軸: メソッドごとの正常と「見つからない」。権限は 書ける / 書けない(PIM が切れた)/ 読めない。モック版と DevOps 版(偽の DevOps サーバーと偽の資格情報)の両方に流す。

| ID | テスト名 | 状態 |
|---|---|---|
| CONNECTION-CONTRACT-1 | ログインしていれば、アカウントとトークンの有効期限を返す | 新規 |
| CONNECTION-CONTRACT-2 | ログインしていなければ、組織のテナント付きで未ログインを返す | 新規 |
| CONNECTION-CONTRACT-3 | 組織のプロジェクトを返す | 新規 |
| CONNECTION-CONTRACT-4 | 無い組織なら、組織が見つからないを返す | 新規 |
| CONNECTION-CONTRACT-5 | プロジェクトのチームを返す | 新規 |
| CONNECTION-CONTRACT-6 | 無いプロジェクトなら、プロジェクトが見つからないを返す | 新規 |
| CONNECTION-CONTRACT-7 | 書き込みの権限があれば、読み取りと書き込みをできるで返す | 新規 |
| CONNECTION-CONTRACT-8 | 書き込みの権限が無ければ、書き込みをできないで返す | 新規 |
| CONNECTION-CONTRACT-9 | チームのスプリントを読めなければ、読み取りをできないで返す | 新規 |

### 統合: DevOps 版だけの振る舞い

網羅の軸: 「3-2 組み合わせ」の Azure CLI と DevOps の応答のうち、モック版では起こらないもの。

| ID | テスト名 | 状態 |
|---|---|---|
| ADO-CONNECTION-1 | DevOps がサインイン画面(203)を返したら、認証切れとして扱う | 新規 |
| ADO-CONNECTION-2 | DevOps が 429 を返したら、待つ秒数付きでスロットリングとして扱う | 新規 |
| ADO-CONNECTION-3 | DevOps に届かなければ、届かないとして扱う | 新規 |
| ADO-CONNECTION-4 | Azure CLI が入っていなければ、Azure CLI が無いを返す | 新規 |
| ADO-CONNECTION-5 | Azure CLI が時間内に応答しなければ、確認に失敗したを返す | 新規 |
| ADO-CONNECTION-6 | 複数のテナントにログインしていても、組織のテナントのトークンで確かめる | 新規 |
| ADO-CONNECTION-7 | 書き込みの権限を確かめても、作業項目は作られない | 新規 |
| ADO-CONNECTION-8 | 組織のテナントが分からなくても、ログイン状態を確かめられる | 新規 |

### 統合: 接続設定の API

網羅の軸: API ごとの正常と入力の拒否。設定は保存の往復。

| ID | テスト名 | 状態 |
|---|---|---|
| CONNECTION-API-1 | 未設定なら、未設定を返す | 新規 |
| CONNECTION-API-2 | 設定を保存すると、次に読んだときに正規化した値が返る | 新規 |
| CONNECTION-API-3 | 正しくない設定は 400 と理由の欄で拒否し、保存しない | 新規 |
| CONNECTION-API-4 | 設定ファイルが読めなければ、読めなかったを返す | 新規 |
| CONNECTION-API-5 | 未ログインなら、実行するコマンドを付けて返す | 新規 |
| CONNECTION-API-6 | プロジェクトとチームの一覧を名前の順で返す | 新規 |
| CONNECTION-API-7 | 組織の URL が正しくなければ、DevOps に問い合わせずに 400 を返す | 新規 |
| CONNECTION-API-8 | 権限の確認の結果を返す | 新規 |

### 統合: DevOps の失敗を API の応答に変える

網羅の軸: `DataSourceError` の種類(5 種類)。加えて、例外の文言を出さないこと。

| ID | テスト名 | 種類 | 期待する状態 | 状態 |
|---|---|---|---|---|
| API-ERROR-1 | 認証切れは 401 とログインが要るという応答にする | unauthorized | 401 | 新規 |
| API-ERROR-2 | 権限不足は 403 にする | forbidden | 403 | 新規 |
| API-ERROR-3 | スロットリングは 429 と待つ秒数にする | throttled | 429 | 新規 |
| API-ERROR-4 | 届かないは 502 にする | unavailable | 502 | 新規 |
| API-ERROR-5 | まだ使えない機能は 501 にする | notImplemented | 501 | 新規 |
| API-ERROR-6 | 例外の文言(トークンや DevOps の応答の本文)を応答にもログにも出さない | — | — | 新規 |

### 単体: 接続設定の画面

網羅の軸: ログイン状態の 4 種類、設定の有無、一覧の取り直し、権限の結果、保存の成否。業務の判定はしない(サーバーが返したものを出すだけ)。

| ID | テスト名 | 状態 |
|---|---|---|
| CONNECT-SETTINGS-1 | 起動すると接続設定の画面が出る | 既存 |
| CONNECT-SETTINGS-2 | ログインしていれば、アカウントとトークンの有効期限を出す | 新規 |
| CONNECT-SETTINGS-3 | ログインしていなければ、実行するコマンドとコピーと再確認を出す | 新規 |
| CONNECT-SETTINGS-4 | Azure CLI が入っていなければ、入れ方の案内を出す | 新規 |
| CONNECT-SETTINGS-5 | 保存した設定を入力欄に出す | 新規 |
| CONNECT-SETTINGS-6 | 組織の URL を変えると、プロジェクトの一覧を取り直す | 新規 |
| CONNECT-SETTINGS-7 | 組織が見つからなければ、そう知らせる | 新規 |
| CONNECT-SETTINGS-8 | プロジェクトを変えると、チームを選び直してもらう | 新規 |
| CONNECT-SETTINGS-9 | 書き込みの権限が無ければ、読み取り専用で動くと出す | 新規 |
| CONNECT-SETTINGS-10 | 並べ替えの権限は未確認と出す | 新規 |
| CONNECT-SETTINGS-11 | 保存すると保存したことを出す | 新規 |
| CONNECT-SETTINGS-12 | 保存を拒否されたら、理由の欄を知らせる | 新規 |
| CONNECT-SETTINGS-13 | スプリント管理項目の欄は出さない | 新規 |
| CONNECT-SETTINGS-14 | 取り込みの間隔は 30 秒と 60 秒から選ぶ | 新規 |

### E2E

| ID | テスト名 | 状態 |
|---|---|---|
| E2E-START-1 | 起動すると接続設定の画面が出て、API に届く | 既存 |
| E2E-CONNECT-1 | モック版で接続設定を開くと、ログイン済みと選んだチームが出て、保存できる | 新規 |

### 増えなかったもの

- `PUT /api/connection/settings` の CSRF と DNS リバインディングの防御: `/api` の下の全部に効く `Host`/`Origin` の検査と起動ごとの値で守られる(HTTP-GUARD の各テスト)。
- ヘルスチェック: DevOps に届くかを含めない(含めると `az login` 切れで画面まで開けなくなる)。HTTP-ROUTE の各テストのまま。
- 既存の `DataSource`(PORT-CONTRACT の各テスト): 型を変えないので、テストも変わらない。
- トークンの有効期限で振る舞いを変えること: 表示だけなので、CONNECT-SETTINGS-2 と CONNECTION-CONTRACT-1 で足りる。

## 6. PR の分割

| PR | 中身 | テスト ID | 依存 |
|---|---|---|---|
| この PR | 計画、ADR-0012、ドメイン、ポートと実装(モック版・DevOps 版・設定ファイル)、API、画面、偽の DevOps サーバー | 上の全部 | #3(マージ済み) |
