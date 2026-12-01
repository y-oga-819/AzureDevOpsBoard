スクラム支援ボード(AzureDevOpsBoard)の使い方
================================================

Azure DevOps(Boards)のデータを、スクラムのイベントで使いやすい画面で見るアプリです。
自分の PC の中だけで動き、データは Azure DevOps にあります。

■ 前もって入れておくもの

1. Node.js(LTS の版。22.12 以上)
   https://nodejs.org/ から入れます。入ったかは、ターミナル(Windows は PowerShell)で
     node --version
   を打って確かめます。

2. Azure CLI
   https://learn.microsoft.com/ja-jp/cli/azure/install-azure-cli から入れます。
   使う前に、会社のテナントにログインしておきます。
     az login --tenant <テナントID> --allow-no-subscriptions

3. 書き込むには、Azure DevOps の書き込みの権限を有効にしておきます
   (会社の環境では PIM で writer を有効にする)。無効の間は読み取りだけで動きます。

■ 起動

1. zip を展開します。展開したフォルダ(azure-devops-board)は、パスが短く、
   OneDrive の同期の外の場所(例: C:\tools\azure-devops-board)に置くのがおすすめです。
2. ターミナルでそのフォルダに移り、次を打ちます。
     npm start
3. ブラウザで画面が開きます。開かなければ、表示された URL
   (http://127.0.0.1:4870)を開いてください。
4. 止めるときは、ターミナルで Ctrl+C を押します。

最初に「接続設定」の画面で、Azure CLI のログイン、組織の URL、プロジェクト、
チームを確かめて保存します。

■ 起動のときの指定

  npm start -- --port 4871   ポート 4870 を他のアプリが使っているとき
  npm start -- --mock        DevOps に繋がず、サンプルデータで試す
  npm start -- --no-open     ブラウザを開かない

既に起動しているときにもう一度 npm start すると、「既に起動しています」と出て、
動いている方の画面を開きます。

■ 設定の置き場所と消し方

接続設定(組織、プロジェクト、チーム)は、次のファイルに保存されます。
アプリを使わなくなったら、このフォルダを消してください。

  Windows: %APPDATA%\AzureDevOpsBoard\settings.json
  macOS:   ~/Library/Application Support/AzureDevOpsBoard/settings.json
  Linux:   ~/.config/azure-devops-board/settings.json

アプリ本体は、展開したフォルダを消せば消えます。

■ 新しい版に替える

新しい zip を展開し直して、そちらで npm start します。設定はそのまま使えます。
新しい版で保存した設定を古い版で開くと、設定が無い扱いになることがあります。
古い版に戻さないでください。

■ 困ったとき

起動のときに端末に出る「版: 20261201-xxxxxxx」を添えて、配った人に連絡してください。
