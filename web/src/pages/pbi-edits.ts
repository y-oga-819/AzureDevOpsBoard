import type { QueryClient } from '@tanstack/react-query';
import { createContext, useContext, useSyncExternalStore } from 'react';
import { BACKLOG_QUERY, type Backlog } from '../api/backlog';
import { ApiFailure } from '../api/connection';
import {
  changePbiAcceptanceCriteria,
  changePbiDescription,
  changePbiTitle,
  type ChangePbiTextResult,
  type PbiTextField,
} from '../api/pbis';
import { saveFailureMessage } from './load-failure';
import { TextEdits, type TextSave } from './text-edits';

export type PbiField = 'title' | PbiTextField;

/** 説明と完了条件の結果を、項目によらない形にする */
const textSave = <F extends PbiTextField>(field: F, result: ChangePbiTextResult<F>): TextSave => {
  switch (result.kind) {
    case 'saved':
      return { kind: 'saved', value: result.pbi[field], rev: null };
    case 'invalidText':
      return { kind: 'invalid', reason: 'tooLong', maxLength: result.maxLength };
    case 'conflict':
      // PBI の最後に変えた人を読むクエリは無いので、名前は出さない(計画 pbi-detail の D7)
      return { kind: 'conflict', latest: result.latest[field], rev: null, both: result.both, by: null };
    default:
      return result;
  }
};

async function send(id: number, field: PbiField, base: string, value: string): Promise<TextSave> {
  switch (field) {
    case 'title': {
      const result = await changePbiTitle(id, base, value);
      switch (result.kind) {
        case 'saved':
          return { kind: 'saved', value: result.pbi.title, rev: null };
        case 'invalidTitle':
          return result.reason === 'empty'
            ? { kind: 'invalid', reason: 'empty' }
            : { kind: 'invalid', reason: 'tooLong', maxLength: result.maxLength };
        case 'conflict':
          return { kind: 'conflict', latest: result.latest.title, rev: null, both: null, by: null };
        default:
          return result;
      }
    }
    case 'description':
      return textSave('description', await changePbiDescription(id, base, value));
    case 'acceptanceCriteria':
      return textSave('acceptanceCriteria', await changePbiAcceptanceCriteria(id, base, value));
  }
}

/**
 * PBI のタイトル・説明・完了条件の書きかけと、PBI ごとの保存の列(計画 pbi-detail)。タスクと同じ部品を使う。
 * 画面の枠の側に 1 つだけ持ち、PBI を移っても、画面を移っても消さない(D10)。
 * 保存できたら、一覧の読み取りを止めてから行に値を入れる。古い読み直しで保存した値を戻さないため(D14)
 */
export class PbiEdits extends TextEdits<PbiField> {
  constructor(queryClient: QueryClient, reloadSprintBoard: () => void) {
    const reloadBacklog = () => void queryClient.invalidateQueries({ queryKey: BACKLOG_QUERY });
    super({
      labels: { title: 'タイトル', description: '説明', acceptanceCriteria: '完了条件' },
      conflictReminder: '先に DevOps で変わっていた内容があります。ストーリーを開いて、残す内容を選んでください',
      failureMessage: (err) => saveFailureMessage(err instanceof ApiFailure ? err.failure : { kind: 'failed' }, 'ストーリー'),
      send,
      cancelReads: () => queryClient.cancelQueries({ queryKey: BACKLOG_QUERY }),
      setServer: (id, field, value) =>
        // 計画のペインで選んだスプリントごとにキーが分かれるので、前方一致で全部に入れる(計画 sprint-planning-tab)
        queryClient.setQueriesData<Backlog>({ queryKey: BACKLOG_QUERY }, (current) =>
          current?.kind === 'found' ? { ...current, pbis: current.pbis.map((p) => (p.id === id ? { ...p, [field]: value } : p)) } : current,
        ),
      onSaved: (_id, field) => {
        // スプリント画面のレーンにも PBI のタイトルが出る
        if (field === 'title') reloadSprintBoard();
      },
      // 読み直すと一覧から消え、右のペインは「一覧からなくなりました」になる(D5)
      onNotFound: reloadBacklog,
      onNotConfigured: reloadBacklog,
    });
  }
}

export const PbiEditsContext = createContext<PbiEdits | null>(null);

/** PBI の書きかけと保存の列。変わったら描き直す */
export function usePbiEdits(): PbiEdits {
  const edits = useContext(PbiEditsContext);
  if (edits === null) throw new Error('PbiEditsContext がありません');
  useSyncExternalStore(edits.subscribe, edits.getVersion);
  return edits;
}
