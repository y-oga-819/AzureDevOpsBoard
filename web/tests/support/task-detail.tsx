import { fireEvent, render, screen, within } from '@testing-library/react';
import { vi } from 'vitest';
import { App } from '../../src/App';
import { signedInRoutes, stubApi, type ApiResponse, type Route } from './fake-api';
import { sprintBoard } from './sprint-board';

/** タスク詳細の画面のテストで使う、API の応答と操作(計画 task-assignee、task-text-autosave) */
export type Detail = {
  id: number;
  rev: number;
  title: string;
  state: 'todo' | 'inProgress' | 'done';
  sprintId: string | null;
  sprintName: string | null;
  assignee: { displayName: string } | null;
  assignedToMe: boolean;
  parent: { id: number; title: string | null } | null;
  memo: string;
  /** 依存するタスク。題名と状態は読めなければ null(計画 task-dependency) */
  predecessors: { id: number; title: string | null; state: 'todo' | 'inProgress' | 'done' | null }[];
  /** 最後に変えた人。by は表示名、byMe はそれが自分か、at は時刻(ISO 8601) */
  lastChange: { by: string | null; byMe: boolean; at: string };
};
/** タスク詳細の API の応答。既定は #134(担当なし、#121 のタスク、スプリント 12、最後に変えたのは自分) */
export const 詳細 = (change: Partial<Detail> = {}): ApiResponse => ({
  status: 200,
  body: {
    kind: 'found',
    task: {
      id: 134,
      rev: 4,
      title: 'ログイン失敗時のエラー画面',
      state: 'todo',
      sprintId: 's12',
      sprintName: 'スプリント 12',
      assignee: null,
      assignedToMe: false,
      parent: { id: 121, title: 'SAMLでログインできる' },
      memo: '',
      predecessors: [],
      lastChange: { by: 'dev1', byMe: true, at: '2026-11-27T01:00:00.000Z' },
      ...change,
    },
  },
});
export const 自分にした: ApiResponse = {
  status: 200,
  body: { kind: 'saved', task: { id: 134, rev: 5, assignee: { displayName: 'dev1' }, assignedToMe: true } },
};

/** スプリントと親ストーリーの候補の API の応答(計画 task-move)。既定は実施中とこれからのスプリントと、未完了のストーリー */
export const 候補 = (
  change: { sprints?: { id: string; name: string }[]; parents?: { id: number; title: string }[] } = {},
): ApiResponse => ({
  status: 200,
  body: {
    kind: 'found',
    sprints: [
      { id: 's12', name: 'スプリント 12' },
      { id: 's13', name: 'スプリント 13' },
    ],
    parents: [
      { id: 121, title: 'SAMLでログインできる' },
      { id: 122, title: '案件一覧を表示できる' },
      { id: 127, title: 'ログアウトできる' },
    ],
    ...change,
  },
});

/** スプリント画面を開く。routes で API の応答を足す・差し替える */
export const 開く = (routes: Record<string, Route> = {}) => {
  stubApi({
    ...signedInRoutes(),
    'GET /api/sprint-board': { status: 200, body: sprintBoard() },
    'GET /api/tasks/134': 詳細(),
    'GET /api/tasks/133': 詳細({
      id: 133,
      rev: 3,
      title: 'ACSでアサーションを検証する',
      state: 'inProgress',
      assignee: { displayName: 'dev1' },
      assignedToMe: true,
    }),
    'PATCH /api/tasks/134/assignee': 自分にした,
    'GET /api/tasks/choices': 候補(),
    ...routes,
  });
  window.history.pushState({}, '', '/');
  render(<App />);
};
/** 応答を返すまで待たせる。答える() で返す */
export const 待たせる = () => {
  const gate: { 答える?: (response: ApiResponse) => void } = {};
  const route: Route = () =>
    new Promise<ApiResponse>((ok) => {
      gate.答える = ok;
    });
  return { gate, route };
};

export const 準備 = () => screen.findByRole('heading', { level: 1, name: 'スプリント 12' });
/** タスク名を押してタスク詳細を開き、読み込みが終わるのを待つ */
export const 詳細を開く = async (name: string) => {
  fireEvent.click(await screen.findByRole('button', { name }));
  return screen.findByRole('complementary', { name: 'タスク詳細' });
};
/** 読み込みが終わるのを待ち、タイトルの入力欄を返す */
export const 読み終わる = (drawer: HTMLElement) => within(drawer).findByRole<HTMLInputElement>('textbox', { name: 'タイトル' });
export const タイトル欄 = (drawer: HTMLElement) => within(drawer).getByRole<HTMLInputElement>('textbox', { name: 'タイトル' });
export const メモ欄 = (drawer: HTMLElement) => within(drawer).getByRole<HTMLTextAreaElement>('textbox', { name: 'メモ' });
/** タスク詳細の項目(スプリント、担当、親PBI)に出ている文字。選択欄なら選んでいる項目の文字 */
export const 項目 = (drawer: HTMLElement, name: string) => {
  const dt = within(drawer)
    .getAllByRole('term')
    .find((t) => t.textContent === name);
  const dd = dt?.nextElementSibling ?? null;
  const select = dd?.querySelector('select') ?? null;
  return select !== null ? (select.selectedOptions[0]?.textContent ?? null) : (dd?.textContent ?? null);
};
export const 送った = (method = 'PATCH') =>
  vi
    .mocked(fetch)
    .mock.calls.filter(([, init]) => init?.method === method)
    .map(([input, init]) => ({ path: String(input), body: JSON.parse(String(init?.body)) as unknown }));
export const 読んだ回数 = (path: string) => vi.mocked(fetch).mock.calls.filter(([input]) => String(input) === path).length;
export const 押せない = (element: HTMLElement) => (element as HTMLButtonElement | HTMLSelectElement).disabled;
