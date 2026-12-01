import { useState, type ChangeEvent, type ReactNode, type Ref } from 'react';
import { HtmlView, hasMarkup } from './HtmlView';

/**
 * 説明・完了条件・メモの欄。書式付きの表示と、HTML のまま直す入力欄を「表示」「編集」で切り替える(ADR-0022、計画 html-field-view)。
 * 開いたときは、値が書式のタグを含めば表示、含まなければ入力欄(D1)。項目を移ったら決め直すよう、呼ぶ側で key に項目の番号を渡す。
 * 比較パネル(競合)が出たら入力欄にする(「両方を残して編集」で入力欄に移るため)
 */
export function HtmlField({
  id,
  label,
  name,
  rows,
  textareaRef,
  conflictPanel,
  input,
}: {
  /** 入力欄の id(label と結ぶ) */
  id: string;
  /** 欄の見出し。表示の読み上げの名前にも使う */
  label: string;
  /** ボタンの読み上げの名前に付ける短い名前(「説明を編集」) */
  name: string;
  rows: number;
  textareaRef: Ref<HTMLTextAreaElement>;
  /** 比較パネル。競合していなければ null */
  conflictPanel: ReactNode;
  input: {
    value: string;
    readOnly: boolean;
    onChange: (e: ChangeEvent<HTMLTextAreaElement>) => void;
    onBlur: () => void;
  };
}) {
  const [mode, setMode] = useState<'view' | 'edit'>(() => (hasMarkup(input.value) ? 'view' : 'edit'));
  if (conflictPanel !== null && mode === 'view') setMode('edit');
  const editing = mode === 'edit';
  return (
    <div className="memo">
      <div className="memo-head">
        {editing ? <label htmlFor={id}>{label}</label> : <span className="memo-label">{label}</span>}
        <button
          type="button"
          className="small memo-toggle"
          aria-label={`${name}を${editing ? '表示' : '編集'}`}
          onClick={() => setMode(editing ? 'view' : 'edit')}
        >
          {editing ? '表示' : '編集'}
        </button>
      </div>
      {conflictPanel}
      {editing ? (
        <textarea id={id} ref={textareaRef} rows={rows} {...input} />
      ) : (
        <div className="html-view" role="region" aria-label={label}>
          {input.value === '' ? <span className="muted">まだ書かれていません</span> : <HtmlView html={input.value} />}
        </div>
      )}
    </div>
  );
}
