import { QueryClient, QueryClientProvider, useQuery, useQueryClient } from '@tanstack/react-query';
import { useContext, useEffect, useState } from 'react';
import { BrowserRouter, NavLink, Route, Routes, useNavigate } from 'react-router';
import { fetchMe, initials } from './api/me';
import { BACKLOG_QUERY, BacklogPage } from './pages/BacklogPage';
import { ConnectPage } from './pages/ConnectPage';
import { SPRINT_BOARD_QUERY, SprintPage } from './pages/SprintPage';
import { TimelinePage } from './pages/TimelinePage';
import { GoalEdits, GoalEditsContext } from './pages/goal-edits';
import { ItemChanges, ItemChangesContext, MinutesEdits, MinutesEditsContext } from './pages/notes-edits';
import { PbiEdits, PbiEditsContext } from './pages/pbi-edits';
import { PlanChanges, PlanChangesContext } from './pages/plan-changes';
import { TaskEdits, TaskEditsContext } from './pages/task-edits';
import { SyncContext, SyncController, useSync } from './sync';

/**
 * 画面の枠(ヘッダーと左のメニュー)と画面の切り替え(ADR-0014)。
 * `/` はスプリント画面、`/backlog` はバックログ画面、`/timeline` は線表、`/connect` は接続設定。知らないパスはスプリント画面を出す(計画 sprint-board の D18)。
 */
export function App() {
  // DevOps への呼び出しを増やさないよう、ウィンドウに戻ったときの取り直しと、失敗したときのやり直しは切る(計画の D10)
  const [queryClient] = useState(() => new QueryClient({ defaultOptions: { queries: { retry: false, refetchOnWindowFocus: false } } }));
  // タイトルとメモの書きかけと保存の列は画面の枠の側に持ち、画面を移っても消さない(計画 task-text-autosave の D4、D5)
  // バックログ画面からもタスク詳細を開くので、タスクのタイトルを変えたらバックログも読み直す(計画 pbi-detail の D15)
  const [edits] = useState(
    () =>
      new TaskEdits(queryClient, () => {
        void queryClient.invalidateQueries({ queryKey: SPRINT_BOARD_QUERY });
        void queryClient.invalidateQueries({ queryKey: BACKLOG_QUERY });
      }),
  );
  // PBI のタイトル・説明・完了条件の書きかけと保存の列も、画面の枠の側に持つ(計画 pbi-detail の D10)
  const [pbiEdits] = useState(() => new PbiEdits(queryClient, () => void queryClient.invalidateQueries({ queryKey: SPRINT_BOARD_QUERY })));
  // 計画のペインのスプリントゴールの書きかけと保存の列。画面を移っても送り続ける(計画 sprint-goal)
  const [goalEdits] = useState(
    () => new GoalEdits(queryClient, () => void queryClient.invalidateQueries({ queryKey: SPRINT_BOARD_QUERY })),
  );
  // 計画のペインのチェックの付け外し。画面を移っても送り続ける(計画 sprint-planning-tab の D18)
  const [planChanges] = useState(
    () => new PlanChanges(queryClient, () => void queryClient.invalidateQueries({ queryKey: SPRINT_BOARD_QUERY })),
  );
  // スプリント画面の議題・NextAction の操作と、議事録の書きかけ。画面を移っても送り続ける(計画 sprint-notes)
  const [itemChanges] = useState(
    () => new ItemChanges(queryClient, () => void queryClient.invalidateQueries({ queryKey: SPRINT_BOARD_QUERY })),
  );
  const [minutesEdits] = useState(
    () => new MinutesEdits(queryClient, () => void queryClient.invalidateQueries({ queryKey: SPRINT_BOARD_QUERY })),
  );
  // 外の変更の取り込み。どの画面でも間隔ごとに取り込む(計画 external-changes-sync の D10)
  const [sync] = useState(() => new SyncController(queryClient));
  useEffect(() => {
    sync.start();
    return () => sync.dispose();
  }, [sync]);
  useEffect(() => {
    // 書きかけか保存中の変更があれば、タブを閉じる・再読み込みするときに確認を出す(D5)
    const confirm = (event: BeforeUnloadEvent) => {
      const unsaved = [edits, pbiEdits, goalEdits, planChanges, itemChanges, minutesEdits].some((e) => e.hasUnsaved());
      if (!unsaved) return;
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', confirm);
    return () => window.removeEventListener('beforeunload', confirm);
  }, [edits, pbiEdits, goalEdits, planChanges, itemChanges, minutesEdits]);
  return (
    <QueryClientProvider client={queryClient}>
      <TaskEditsContext.Provider value={edits}>
        <PbiEditsContext.Provider value={pbiEdits}>
          <GoalEditsContext.Provider value={goalEdits}>
            <PlanChangesContext.Provider value={planChanges}>
              <ItemChangesContext.Provider value={itemChanges}>
                <MinutesEditsContext.Provider value={minutesEdits}>
                  <SyncContext.Provider value={sync}>
                    <BrowserRouter>
                      <Shell />
                    </BrowserRouter>
                  </SyncContext.Provider>
                </MinutesEditsContext.Provider>
              </ItemChangesContext.Provider>
            </PlanChangesContext.Provider>
          </GoalEditsContext.Provider>
        </PbiEditsContext.Provider>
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
        <SyncStatus />
        <MeAvatar />
      </header>
      <div className="app-body">
        <nav aria-label="メインメニュー" className="app-nav">
          <NavLink className={navClass} to="/" end>
            スプリント
          </NavLink>
          <NavLink className={navClass} to="/backlog">
            バックログ
          </NavLink>
          <NavLink className={navClass} to="/timeline">
            線表
          </NavLink>
          <NavLink className={navClass} to="/connect">
            接続設定
          </NavLink>
        </nav>
        <main className="app-main">
          <Routes>
            <Route path="/connect" element={<ConnectRoute />} />
            <Route path="/backlog" element={<BacklogPage />} />
            <Route path="/timeline" element={<TimelinePage />} />
            <Route path="*" element={<SprintPage />} />
          </Routes>
        </main>
      </div>
    </div>
  );
}

/** ヘッダーの「DevOps と同期済み」と「今すぐ同期」、取り込みの知らせ(計画 external-changes-sync) */
function SyncStatus() {
  const { view, syncNow } = useSync();
  if (view.kind === 'hidden') return null;
  return (
    <div className="sync">
      {view.error !== null ? (
        <span className="sync-state is-error" role="alert">
          {view.error}
        </span>
      ) : (
        view.syncedAt !== null && (
          <span className="sync-state">
            <span className="dot" aria-hidden="true" />
            <span>{`DevOps と同期済み ${view.syncedAt}`}</span>
          </span>
        )
      )}
      {view.notice !== null && (
        <span className="sync-notice" role="status">
          {view.notice}
        </span>
      )}
      <button type="button" className="small" disabled={view.running} onClick={syncNow}>
        今すぐ同期
      </button>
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
  const sync = useContext(SyncContext);
  const onSaved = () => {
    // 接続先が変わると前の起点は意味が無いので、起点なしから取り込み直す(計画 external-changes-sync の D10)
    sync?.restart();
    queryClient.removeQueries({ queryKey: SPRINT_BOARD_QUERY });
    queryClient.removeQueries({ queryKey: BACKLOG_QUERY });
    // ヘッダーは付いたままなので、前の値を捨てて取り直す(計画 header-me の D4)
    void queryClient.resetQueries({ queryKey: ME_QUERY });
    void navigate('/');
  };
  return <ConnectPage onSaved={onSaved} />;
}
