/** 接続設定の画面。いまは空の枠だけ(中身は M1 の「接続設定」のストーリーで作る) */
export function ConnectPage() {
  return (
    <div className="connect">
      <h1>接続設定</h1>
      <p className="lead">データはすべてAzure DevOpsに保存されます。このアプリは手元のAzure CLIのログインを使って読み書きします。</p>
    </div>
  );
}
