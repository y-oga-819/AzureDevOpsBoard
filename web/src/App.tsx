import { QueryClient, QueryClientProvider, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { BrowserRouter, NavLink, Route, Routes, useNavigate } from 'react-router';
import { ConnectPage } from './pages/ConnectPage';
import { SPRINT_BOARD_QUERY, SprintPage } from './pages/SprintPage';

/**
 * 画面の枠(ヘッダーと左のメニュー)と画面の切り替え(ADR-0014)。
 * `/` はスプリント画面、`/connect` は接続設定。知らないパスはスプリント画面を出す(計画 sprint-board の D18)。
 */
export function App() {
  // DevOps への呼び出しを増やさないよう、ウィンドウに戻ったときの取り直しと、失敗したときのやり直しは切る(計画の D10)
  const [queryClient] = useState(() => new QueryClient({ defaultOptions: { queries: { retry: false, refetchOnWindowFocus: false } } }));
  return (
    <QueryClientProvider client={queryClient}>
      <BrowserRouter>
        <Shell />
      </BrowserRouter>
    </QueryClientProvider>
  );
}

const navClass = ({ isActive }: { isActive: boolean }) => (isActive ? 'nav-item is-current' : 'nav-item');

function Shell() {
  return (
    <div className="app">
      <header className="app-header">
        <div className="app-title">バックログ</div>
      </header>
      <div className="app-body">
        <nav aria-label="メインメニュー" className="app-nav">
          <NavLink className={navClass} to="/" end>
            スプリント
          </NavLink>
          <span className="nav-item" aria-disabled="true">
            バックログ
          </span>
          <NavLink className={navClass} to="/connect">
            接続設定
          </NavLink>
        </nav>
        <main className="app-main">
          <Routes>
            <Route path="/connect" element={<ConnectRoute />} />
            <Route path="*" element={<SprintPage />} />
          </Routes>
        </main>
      </div>
    </div>
  );
}

/** 接続設定を保存したら、前のチームの中身を捨ててからスプリント画面へ移る(計画の D10) */
function ConnectRoute() {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const onSaved = () => {
    queryClient.removeQueries({ queryKey: SPRINT_BOARD_QUERY });
    void navigate('/');
  };
  return <ConnectPage onSaved={onSaved} />;
}
