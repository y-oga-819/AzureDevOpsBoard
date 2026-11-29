import { QueryClient, QueryClientProvider, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { BrowserRouter, NavLink, Route, Routes, useNavigate } from 'react-router';
import { fetchMe, initials } from './api/me';
import { ConnectPage } from './pages/ConnectPage';
import { SPRINT_BOARD_QUERY, SprintPage } from './pages/SprintPage';
import { TaskEdits, TaskEditsContext } from './pages/task-edits';

/**
 * 画面の枠(ヘッダーと左のメニュー)と画面の切り替え(ADR-0014)。
 * `/` はスプリント画面、`/connect` は接続設定。知らないパスはスプリント画面を出す(計画 sprint-board の D18)。
 */
export function App() {
  // DevOps への呼び出しを増やさないよう、ウィンドウに戻ったときの取り直しと、失敗したときのやり直しは切る(計画の D10)
  const [queryClient] = useState(() => new QueryClient({ defaultOptions: { queries: { retry: false, refetchOnWindowFocus: false } } }));
  // タイトルとメモの書きかけと保存の列は画面の枠の側に持ち、画面を移っても消さない(計画 task-text-autosave の D4、D5)
  const [edits] = useState(() => new TaskEdits(queryClient, () => void queryClient.invalidateQueries({ queryKey: SPRINT_BOARD_QUERY })));
  useEffect(() => {
    // 書きかけか保存中の変更があれば、タブを閉じる・再読み込みするときに確認を出す(D5)
    const confirm = (event: BeforeUnloadEvent) => {
      if (!edits.hasUnsaved()) return;
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', confirm);
    return () => window.removeEventListener('beforeunload', confirm);
  }, [edits]);
  return (
    <QueryClientProvider client={queryClient}>
      <TaskEditsContext.Provider value={edits}>
        <BrowserRouter>
          <Shell />
        </BrowserRouter>
      </TaskEditsContext.Provider>
    </QueryClientProvider>
  );
}

const navClass = ({ isActive }: { isActive: boolean }) => (isActive ? 'nav-item is-current' : 'nav-item');

function Shell() {
  return (
    <div className="app">
      <header className="app-header">
        <div className="app-title">バックログ</div>
        <div className="spacer" />
        <MeAvatar />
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

const ME_QUERY = ['me'] as const;

/**
 * ヘッダーの右端の自分(計画 header-me)。押しても何も出さず、名前は重ねたときと読み上げで出す(D2)。
 * 読み込めないときは出さない。失敗の案内は各画面が出す(D4)
 */
function MeAvatar() {
  const query = useQuery({ queryKey: ME_QUERY, queryFn: fetchMe });
  // 読み直しに失敗したときに前の値を残さない(計画 header-me の D4)
  if (query.isError || query.data?.kind !== 'found') return null;
  const { displayName } = query.data;
  const text = initials(displayName);
  if (text === '') return null;
  return (
    <span className="avatar" role="img" aria-label={`ログイン中: ${displayName}`} title={displayName}>
      {text}
    </span>
  );
}

/** 接続設定を保存したら、前のチームの中身を捨ててからスプリント画面へ移る(計画の D10)。組織が変わると自分も変わりうるので読み直す(計画 header-me) */
function ConnectRoute() {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const onSaved = () => {
    queryClient.removeQueries({ queryKey: SPRINT_BOARD_QUERY });
    // ヘッダーは付いたままなので、前の値を捨てて取り直す(計画 header-me の D4)
    void queryClient.resetQueries({ queryKey: ME_QUERY });
    void navigate('/');
  };
  return <ConnectPage onSaved={onSaved} />;
}
