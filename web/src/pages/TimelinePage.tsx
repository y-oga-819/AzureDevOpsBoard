import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { useLayoutEffect, useRef, useState } from 'react';
import { Link, Navigate, useSearchParams } from 'react-router';
import { ApiFailure, type Failure } from '../api/connection';
import { fetchTimeline, timelineQueryKey, type AppOption, type TimelineFeature, type TimelineStory } from '../api/timeline';
import { PBI_STATE_LABELS } from './backlog-parts';
import { failureMessage } from './load-failure';

/**
 * 線表(計画 feature-timeline)。選んだアプリ(Epic)の Feature を、サーバーが決めた列に並べ、依存を矢印で結ぶ。
 * 着手の順を強制せず、ボトルネックを話すきっかけにする(2026-11-30 Yuki)。前後の強調は表示の操作なので画面で行う(計画の D9)
 */
export function TimelinePage() {
  const [params, setParams] = useSearchParams();
  const epic = params.get('epic');
  // アプリを選び直しても、読み終わるまで前の中身を出したままにする
  const query = useQuery({ queryKey: timelineQueryKey(epic), queryFn: () => fetchTimeline(epic), placeholderData: keepPreviousData });
  const [showDone, setShowDone] = useState(false);
  const [open, setOpen] = useState<ReadonlySet<number>>(new Set());
  const [selected, setSelected] = useState<number | null>(null);

  if (query.isPending) {
    return (
      <div className="timeline" role="status">
        読み込んでいます…
      </div>
    );
  }
  if (query.isError && query.data === undefined) {
    const failure: Failure = query.error instanceof ApiFailure ? query.error.failure : { kind: 'failed' };
    return (
      <div className="timeline">
        <div className="notice is-error" role="alert">
          {failureMessage(failure, '線表')}
          {failure.kind === 'targetNotFound' && (
            <>
              {' '}
              <Link to="/connect">接続設定</Link>
            </>
          )}
        </div>
      </div>
    );
  }
  const loaded = query.data;
  if (loaded.kind === 'notConfigured') return <Navigate to="/connect" replace />;

  const features = loaded.features.filter((f) => showDone || !f.done);
  const withStories = features.filter((f) => f.stories.length > 0);
  const allOpen = withStories.length > 0 && withStories.every((f) => open.has(f.id));
  const toggle = (id: number) =>
    setOpen((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  const maxColumn = Math.max(0, ...features.map((f) => f.column));
  const columns = [...(showDone && features.some((f) => f.done) ? [0] : []), ...Array.from({ length: maxColumn }, (_, i) => i + 1)];
  const related = selected === null ? null : chain(loaded.features, selected);

  return (
    <div className="timeline">
      <div className="timeline-head">
        <h1>線表</h1>
        {loaded.epics.length > 0 && (
          <select
            className="timeline-app"
            aria-label="アプリ"
            value={String(loaded.selected)}
            onChange={(e) => {
              setSelected(null);
              setParams({ epic: e.target.value });
            }}
          >
            {loaded.epics.map((o) => (
              <option key={String(o.id)} value={String(o.id)}>
                {appLabel(o)}
              </option>
            ))}
          </select>
        )}
        <label className="timeline-check">
          <input type="checkbox" checked={showDone} onChange={(e) => setShowDone(e.target.checked)} />
          完了した Feature も出す
        </label>
        {withStories.length > 0 && (
          <button
            type="button"
            className="link-button"
            onClick={() => setOpen(allOpen ? new Set() : new Set(withStories.map((f) => f.id)))}
          >
            {allOpen ? 'Story をすべて閉じる' : 'Story をすべて開く'}
          </button>
        )}
      </div>
      <p className="timeline-lead">
        Feature の依存(先 → 後)の順に左から並べます。順番は目安で、どこから着手してもかまいません。Feature を押すと、前と後の Feature
        をたどって強調します。
      </p>
      {loaded.cycles.length > 0 && (
        <div className="notice is-warning" role="alert">
          {`依存が循環しています: ${loaded.cycles.map((c) => c.map((id) => `#${id}`).join('、')).join(' / ')}`}
        </div>
      )}
      {loaded.selected === null ? (
        <p className="timeline-empty" data-testid="timeline-empty">
          アプリ(Epic)がありません
        </p>
      ) : loaded.features.length === 0 ? (
        <p className="timeline-empty" data-testid="timeline-empty">
          このアプリには Feature がありません
        </p>
      ) : features.length === 0 ? (
        <p className="timeline-empty" data-testid="timeline-empty">
          未完了の Feature はありません(「完了した Feature も出す」で見られます)
        </p>
      ) : (
        <Board
          columns={columns}
          features={features}
          open={open}
          related={related}
          selected={selected}
          onToggle={toggle}
          onSelect={(id) => setSelected((current) => (current === id ? null : id))}
        />
      )}
      {loaded.selected !== null && loaded.features.length > 0 && (
        <div className="timeline-info" data-testid="timeline-info">
          <Info features={loaded.features} selected={selected} dependency={loaded.dependency} />
        </div>
      )}
      {loaded.looseStories.length > 0 && (
        <section className="timeline-loose" aria-labelledby="timeline-loose-title">
          <h2 id="timeline-loose-title">Feature なし</h2>
          <ul aria-label="Feature なし" className="timeline-stories">
            {loaded.looseStories.map((s) => (
              <StoryRow key={s.id} story={s} />
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}

const appLabel = (o: AppOption) => (o.id === 'none' ? 'アプリ(Epic)の無い Feature' : `#${o.id} ${o.title ?? ''}${o.done ? '(完了)' : ''}`);

/** 押した Feature から、先の Feature と後の Feature をたどった全部(自分を含む) */
function chain(features: readonly TimelineFeature[], id: number): Set<number> {
  const byId = new Map(features.map((f) => [f.id, f]));
  const seen = new Set([id]);
  const up = (v: number) => {
    for (const p of byId.get(v)?.predecessorIds ?? []) {
      if (seen.has(p)) continue;
      seen.add(p);
      up(p);
    }
  };
  const down = (v: number) => {
    for (const f of features) {
      if (!f.predecessorIds.includes(v) || seen.has(f.id)) continue;
      seen.add(f.id);
      down(f.id);
    }
  };
  up(id);
  down(id);
  return seen;
}

interface BoardProps {
  columns: number[];
  features: TimelineFeature[];
  open: ReadonlySet<number>;
  related: ReadonlySet<number> | null;
  selected: number | null;
  onToggle: (id: number) => void;
  onSelect: (id: number) => void;
}

/** 列と、Feature のカードと、依存の矢印。列が入らなければ、この中だけ横にスクロールする */
function Board({ columns, features, open, related, selected, onToggle, onSelect }: BoardProps) {
  const gridRef = useRef<HTMLDivElement>(null);
  const [arrows, setArrows] = useState<{ from: number; to: number; d: string }[]>([]);
  // 矢印はカードの位置から引く。カードの大きさが変わるたび(Story の開閉、幅の変化)に引き直す
  useLayoutEffect(() => {
    const grid = gridRef.current;
    if (grid === null) return;
    const draw = () => {
      const box = grid.getBoundingClientRect();
      const cardOf = (id: number) => grid.querySelector<HTMLElement>(`[data-feature="${id}"]`);
      const next: { from: number; to: number; d: string }[] = [];
      for (const f of features) {
        for (const p of f.predecessorIds) {
          const a = cardOf(p);
          const b = cardOf(f.id);
          if (a === null || b === null) continue;
          const r1 = a.getBoundingClientRect();
          const r2 = b.getBoundingClientRect();
          const x1 = r1.right - box.left;
          const y1 = r1.top - box.top + 26;
          const x2 = r2.left - box.left;
          const y2 = r2.top - box.top + 26;
          const bend = Math.max(24, Math.abs(x2 - x1) / 2);
          next.push({ from: p, to: f.id, d: `M${x1},${y1} C${x1 + bend},${y1} ${x2 - bend},${y2} ${x2 - 6},${y2}` });
        }
      }
      setArrows(next);
    };
    draw();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(draw);
    observer.observe(grid);
    for (const card of grid.querySelectorAll('[data-feature]')) observer.observe(card);
    return () => observer.disconnect();
  }, [features, open, columns]);

  return (
    <div className="timeline-scroll">
      <div className="timeline-grid" ref={gridRef} style={{ gridTemplateColumns: `repeat(${columns.length}, minmax(250px, 1fr))` }}>
        {columns.map((c) => (
          <section key={c} className="timeline-column" aria-label={c === 0 ? '完了' : `${c} 列目`}>
            <div className="timeline-column-head">
              <b>{c === 0 ? '完了' : `${c} 列目`}</b>
              {c === 1 && ' ・ 先の Feature なし'}
            </div>
            <div className="timeline-cards">
              {features
                .filter((f) => f.column === c)
                .map((f) => (
                  <FeatureCard
                    key={f.id}
                    feature={f}
                    open={open.has(f.id)}
                    dim={related !== null && !related.has(f.id)}
                    pressed={selected === f.id}
                    onToggle={() => onToggle(f.id)}
                    onSelect={() => onSelect(f.id)}
                  />
                ))}
            </div>
          </section>
        ))}
        <svg className="timeline-arrows" aria-hidden="true">
          <defs>
            <marker id="timeline-arrow" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="7" markerHeight="7" orient="auto">
              <path d="M0,0L8,4L0,8z" />
            </marker>
          </defs>
          {arrows.map((a) => (
            <path
              key={`${a.from}-${a.to}`}
              d={a.d}
              markerEnd="url(#timeline-arrow)"
              className={related !== null && related.has(a.from) && related.has(a.to) ? 'is-related' : related !== null ? 'is-dim' : ''}
            />
          ))}
        </svg>
      </div>
    </div>
  );
}

interface CardProps {
  feature: TimelineFeature;
  open: boolean;
  dim: boolean;
  pressed: boolean;
  onToggle: () => void;
  onSelect: () => void;
}

function FeatureCard({ feature: f, open, dim, pressed, onToggle, onSelect }: CardProps) {
  const name = `#${f.id} ${f.title}`;
  const { total, done, inProgress } = f.storyCounts;
  const classes = [
    'timeline-card',
    f.isBottleneck ? 'is-bottleneck' : '',
    dim ? 'is-dim' : '',
    pressed ? 'is-selected' : '',
    f.done ? 'is-done' : '',
  ]
    .filter((c) => c !== '')
    .join(' ');
  return (
    <div role="group" aria-label={name} className={classes} data-feature={f.id}>
      <div className="timeline-card-head">
        <button type="button" className="timeline-card-title" aria-pressed={pressed} onClick={onSelect}>
          {name}
        </button>
        {f.isBottleneck && <span className="timeline-bottleneck">ボトルネック</span>}
        {f.afterCount > 0 && <span className="timeline-after" data-testid="after-count">{`後に ${f.afterCount} 件`}</span>}
      </div>
      <div className="timeline-progress" aria-hidden="true">
        <i className="is-done" style={{ width: `${total === 0 ? 0 : (done / total) * 100}%` }} />
        <i className="is-in-progress" style={{ width: `${total === 0 ? 0 : (inProgress / total) * 100}%` }} />
      </div>
      <div className="timeline-counts" data-testid="story-counts">{`完了 ${done} / ${total} ・ 進行中 ${inProgress}`}</div>
      {total === 0 ? (
        <div className="timeline-no-story">Story はまだありません</div>
      ) : (
        <button type="button" className="link-button timeline-toggle" aria-expanded={open} onClick={onToggle}>
          {`${open ? '▼' : '▶'} Story ${total} 件`}
        </button>
      )}
      {open && total > 0 && (
        <ul aria-label={`#${f.id} の Story`} className="timeline-stories">
          {f.stories.map((s) => (
            <StoryRow key={s.id} story={s} />
          ))}
        </ul>
      )}
      {f.external.map((e) => (
        <div key={e.id} className="timeline-external" data-testid="external">
          {e.appTitle === null
            ? `アプリ(Epic)の無い Feature #${e.id} ${e.title} の後`
            : `別のアプリ「${e.appTitle}」の #${e.id} ${e.title} の後`}
        </div>
      ))}
    </div>
  );
}

function StoryRow({ story }: { story: TimelineStory }) {
  return (
    <li className="timeline-story">
      <span className="timeline-story-title">{`#${story.id} ${story.title}`}</span>
      <span className={`pbi-state is-${story.state}`}>{PBI_STATE_LABELS[story.state]}</span>
      {story.sprint === null ? (
        <span className="timeline-no-sprint">—</span>
      ) : (
        <span className="sprint-badge" role="img" aria-label={story.sprint.name} title={story.sprint.name}>
          {story.sprint.label}
        </span>
      )}
    </li>
  );
}

/** 表の下の説明。押していなければボトルネック、押していれば先と後の Feature */
function Info({
  features,
  selected,
  dependency,
}: {
  features: readonly TimelineFeature[];
  selected: number | null;
  dependency: 'none' | 'noBottleneck' | 'bottleneck';
}) {
  const f = selected === null ? undefined : features.find((x) => x.id === selected);
  if (f === undefined) {
    if (dependency === 'none') return <>Feature どうしの依存が張られていません</>;
    if (dependency === 'noBottleneck') return <>後に 2 件以上続く Feature はありません</>;
    const necks = features.filter((x) => x.isBottleneck).map((x) => `#${x.id} ${x.title}(後に ${x.afterCount} 件)`);
    return <>{`ボトルネック: ${necks.join('、')}。Feature を押すと前後をたどります。`}</>;
  }
  const byId = new Map(features.map((x) => [x.id, x]));
  const name = (id: number) => `#${id} ${byId.get(id)?.title ?? ''}`;
  const before = [...f.predecessorIds.map(name), ...f.external.map((e) => `別のアプリ #${e.id} ${e.title}`)];
  const after = features.filter((x) => x.predecessorIds.includes(f.id)).map((x) => name(x.id));
  return (
    <>
      <strong>{`#${f.id} ${f.title}`}</strong>
      <div>{`先の Feature: ${before.length === 0 ? 'なし' : before.join('、')}`}</div>
      <div>{`後の Feature: ${after.length === 0 ? 'なし' : after.join('、')}${f.afterCount > 0 ? `(間接も合わせて ${f.afterCount} 件)` : ''}`}</div>
    </>
  );
}
