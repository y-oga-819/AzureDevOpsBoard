import { ConnectPage } from './pages/ConnectPage';

/** 画面の枠(ヘッダーと左のメニュー)。画面の切り替えは、画面のストーリーでルーティングを足すときに作る */
export function App() {
  return (
    <div className="app">
      <header className="app-header">
        <div className="app-title">バックログ</div>
      </header>
      <div className="app-body">
        <nav aria-label="メインメニュー" className="app-nav">
          <span className="nav-item" aria-disabled="true">
            スプリント
          </span>
          <span className="nav-item" aria-disabled="true">
            バックログ
          </span>
          <a className="nav-item is-current" href="/" aria-current="page">
            接続設定
          </a>
        </nav>
        <main className="app-main">
          <ConnectPage />
        </main>
      </div>
    </div>
  );
}
