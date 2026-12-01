import { useEffect, useId, useRef, useState, type DragEvent, type KeyboardEvent } from 'react';
import type { SprintNotes as Notes } from '../api/sprint-notes';
import { ConflictPanel } from './ConflictPanel';
import { minutesKey, useItemChanges, useMinutesEdits } from './notes-edits';
import { shortDate } from './SprintPage';
import type { ConflictChoice } from './text-edits';

/**
 * スプリント画面の右側の朝会アジェンダ・NextAction・議事録(画面イメージのスプリント画面。計画 sprint-notes)。
 * 中身は利用者の入力なので、HTML にせずテキストとして出す(セキュリティで守ること)
 */
export function SprintNotes({ sprintId, notes }: { sprintId: string; notes: Notes }) {
  const changes = useItemChanges();
  // スプリントを移る・画面を離れるときは、待っている操作をすぐ送る(計画 sprint-notes の D3)
  useEffect(() => () => changes.flush(), [changes, sprintId]);
  const lists = changes.view(sprintId, notes);
  const notice = changes.notice();
  return (
    <aside className="sprint-notes" aria-label="朝会">
      {notice !== null && (
        <div className="notice is-error" role="alert">
          {notice}
        </div>
      )}
      <Agenda sprintId={sprintId} items={lists.agenda} from={notes.agendaFrom} />
      <NextActions sprintId={sprintId} items={lists.nextActions} />
      <Minutes key={sprintId} sprintId={sprintId} notes={notes} />
    </aside>
  );
}

/** 入力欄の Enter で、1 行の項目を足す。変換の確定の Enter(isComposing。古い Safari は keyCode 229)では足さない */
function AddItem({ label, placeholder, onAdd }: { label: string; placeholder: string; onAdd: (text: string) => void }) {
  const id = useId();
  const [value, setValue] = useState('');
  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key !== 'Enter' || e.nativeEvent.isComposing || e.keyCode === 229) return;
    e.preventDefault();
    const text = value.trim();
    if (text === '') return;
    onAdd(text);
    setValue('');
  };
  return (
    <>
      <label htmlFor={id} className="visually-hidden">
        {label}
      </label>
      <input
        id={id}
        className="add-item"
        placeholder={placeholder}
        value={value}
        onChange={(e) => setValue(e.target.value)}
        onKeyDown={onKeyDown}
      />
    </>
  );
}

type Placement = 'before' | 'after';
const placementOf = (e: DragEvent<HTMLElement>): Placement => {
  const rect = e.currentTarget.getBoundingClientRect();
  return e.clientY < rect.top + rect.height / 2 ? 'before' : 'after';
};

/** 朝会アジェンダ。Enter で足し、× で消し、⋮⋮ のドラッグで並べ替える */
function Agenda({ sprintId, items, from }: { sprintId: string; items: string[]; from: string | null }) {
  const changes = useItemChanges();
  const headingId = useId();
  const [dragging, setDragging] = useState<number | null>(null);
  const [over, setOver] = useState<{ index: number; placement: Placement } | null>(null);

  const drop = (index: number, placement: Placement) => {
    if (dragging === null) return;
    const moving = items[dragging];
    // 落とした項目の前(上半分)か、次の項目の前(下半分)へ。末尾なら次の項目は無い
    const beforeIndex = placement === 'before' ? index : index + 1;
    if (moving === undefined || beforeIndex === dragging || beforeIndex === dragging + 1) return;
    changes.change(sprintId, { list: 'agenda', op: 'move', text: moving, before: items[beforeIndex] ?? null });
  };

  return (
    <section className="card notes-card" aria-labelledby={headingId}>
      <h2 id={headingId}>朝会アジェンダ</h2>
      {from !== null && <div className="hint">{from} の議題を引き継いでいます</div>}
      <ol className="notes-list" aria-label="議題">
        {items.map((text, index) => (
          <li
            // 同じ文字の議題もあるので、位置もキーに入れる
            key={`${index} ${text}`}
            className={[
              'notes-item',
              dragging === index ? 'is-dragging' : '',
              over?.index === index && dragging !== null ? `is-drop-${over.placement}` : '',
            ].join(' ')}
            draggable
            onDragStart={(e) => {
              e.dataTransfer?.setData('text/plain', text);
              setDragging(index);
            }}
            onDragEnd={() => {
              setDragging(null);
              setOver(null);
            }}
            onDragOver={(e) => {
              if (dragging === null) return;
              e.preventDefault();
              const placement = placementOf(e);
              if (over?.index !== index || over.placement !== placement) setOver({ index, placement });
            }}
            onDrop={(e) => {
              if (dragging === null) return;
              e.preventDefault();
              drop(index, placementOf(e));
              setDragging(null);
              setOver(null);
            }}
          >
            <span className="handle" aria-hidden="true">
              ⋮⋮
            </span>
            <span className="notes-text">{text}</span>
            <button
              type="button"
              className="remove"
              aria-label={`議題「${text}」を消す`}
              onClick={() => changes.change(sprintId, { list: 'agenda', op: 'remove', text })}
            >
              ×
            </button>
          </li>
        ))}
      </ol>
      <AddItem
        label="議題を追加"
        placeholder="＋ 議題を入力して Enter"
        onAdd={(text) => changes.change(sprintId, { list: 'agenda', op: 'add', text })}
      />
    </section>
  );
}

/** NextAction。チェックを付け外しし、Enter で足し、× で消す */
function NextActions({ sprintId, items }: { sprintId: string; items: { text: string; done: boolean }[] }) {
  const changes = useItemChanges();
  const headingId = useId();
  return (
    <section className="card notes-card" aria-labelledby={headingId}>
      <h2 id={headingId}>NextAction</h2>
      <ul className="notes-list" aria-label="NextAction">
        {items.map((item, index) => (
          <li key={`${index} ${item.text}`} className="notes-item">
            <label className="notes-check">
              <input
                type="checkbox"
                checked={item.done}
                onChange={(e) => changes.change(sprintId, { list: 'nextActions', op: 'check', text: item.text, done: e.target.checked })}
              />
              <span className="notes-text">{item.text}</span>
            </label>
            <button
              type="button"
              className="remove"
              aria-label={`NextAction「${item.text}」を消す`}
              onClick={() => changes.change(sprintId, { list: 'nextActions', op: 'remove', text: item.text })}
            >
              ×
            </button>
          </li>
        ))}
      </ul>
      <AddItem
        label="NextActionを追加"
        placeholder="＋ 追加して Enter"
        onAdd={(text) => changes.change(sprintId, { list: 'nextActions', op: 'add', text })}
      />
    </section>
  );
}

/** 議事録。日付ごとの欄で、‹ › で議事録のある日を移る。書いて離れるか 3 秒止まると保存する(計画 sprint-notes の D4) */
function Minutes({ sprintId, notes }: { sprintId: string; notes: Notes }) {
  const edits = useMinutesEdits();
  const id = useId();
  const ref = useRef<HTMLTextAreaElement>(null);
  const days = notes.minutes;
  // 最初は今日、今日が無ければ最後の日
  const [index, setIndex] = useState(() => {
    const today = days.findIndex((d) => d.date === notes.today);
    return today >= 0 ? today : days.length - 1;
  });
  const day = days[Math.min(index, days.length - 1)];
  if (day === undefined) {
    return (
      <section className="card notes-card" aria-label="議事録">
        <h2>議事録</h2>
        <div className="hint">このスプリントの議事録はありません</div>
      </section>
    );
  }
  const key = minutesKey(sprintId, day.date);
  const state = edits.of(key);
  const conflict = state.conflicts.minutes;
  const shown = state.drafts.minutes?.value ?? day.text;
  const at = days.indexOf(day);
  // 日を移る前に、書きかけを送る
  const move = (to: number) => {
    edits.leave(key, 'minutes');
    setIndex(to);
  };
  return (
    <section className="card notes-card" aria-label="議事録">
      <div className="minutes-head">
        <label htmlFor={id} className="minutes-title">
          議事録
        </label>
        <button type="button" className="day-nav" aria-label="前の日" disabled={at === 0} onClick={() => move(at - 1)}>
          ‹
        </button>
        <span className="minutes-day" data-testid="minutes-day">
          {shortDate(day.date)}
          {day.date === notes.today ? ' 今日' : ''}
        </span>
        <button type="button" className="day-nav" aria-label="次の日" disabled={at === days.length - 1} onClick={() => move(at + 1)}>
          ›
        </button>
      </div>
      <textarea
        id={id}
        ref={ref}
        rows={6}
        value={shown}
        // 比較パネルがある間は直せない(計画 conflict-resolution)
        readOnly={conflict !== undefined}
        onChange={(e) => edits.edit(key, 'minutes', day.text, e.target.value)}
        onBlur={() => edits.leave(key, 'minutes')}
      />
      {conflict !== undefined && (
        <ConflictPanel
          label="議事録"
          mine={shown}
          latest={conflict.latest}
          latestBy={conflict.by}
          canKeepBoth={conflict.both !== null}
          onChoose={(choice: ConflictChoice) => {
            edits.resolve(key, 'minutes', choice);
            if (choice === 'both') ref.current?.focus();
          }}
        />
      )}
      {state.error !== null && (
        <div className="notice is-error" role="alert">
          {state.error}
        </div>
      )}
      <div className="save-status" data-testid="minutes-status">
        {`日付ごとに、タスク「${notes.taskTitle}」の説明へ自動で保存されます${
          state.pending > 0 ? ' ・ 保存しています…' : state.savedAt === null ? '' : ` ・ ${state.savedAt} 保存済み`
        }`}
      </div>
    </section>
  );
}
