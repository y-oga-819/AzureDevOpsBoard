/** 書きかけの入力。base は書き始めたときに元にした値(読んだ値か、前に保存できた値か、競合のときの DevOps の最新) */
type Draft = { base: string; value: string };
/** by は最新を書いた人の表示名(分からなければ null) */
type Conflict = { latest: string; both: string | null; by: string | null };
/** パネルで選ぶこと。両方を残して編集・DevOps の内容を使う・自分の内容で上書き */
export type ConflictChoice = 'both' | 'latest' | 'mine';

/** 1 つの作業項目(タスクか PBI)の、書きかけと保存の様子 */
export interface TextEditState<F extends string> {
  drafts: Partial<Record<F, Draft>>;
  /**
   * 同じ項目が先に変わっていたときの比較パネル(計画 conflict-resolution)。latest は競合したときの DevOps の最新、
   * both は「両方を残して編集」で入力欄に入れる内容(タイトルは null)。パネルがある間は、その項目を送らない
   */
  conflicts: Partial<Record<F, Conflict>>;
  /** 保存できなかった知らせ。詳細を閉じていれば、画面に番号付きで出す(計画 task-text-autosave の D10)。パネルの知らせとは分けて持つ */
  error: string | null;
  /** 送っている途中と、送るのを待っている保存の数 */
  pending: number;
  /** 保存できた時刻(12:06) */
  savedAt: string | null;
}

/** 1 つの項目を送った結果を、項目によらない形にしたもの。rev は読み取りに入れる版(無ければ null) */
export type TextSave =
  | { kind: 'saved'; value: string; rev: number | null }
  | { kind: 'invalid'; reason: 'empty' }
  | { kind: 'invalid'; reason: 'tooLong'; maxLength: number }
  | { kind: 'conflict'; latest: string; rev: number | null; both: string | null; by: string | null }
  /** サーバーが理由を返して受けなかった。message をそのまま出す(ゴールの「##」。計画 sprint-goal) */
  | { kind: 'rejected'; message: string }
  | { kind: 'notFound' }
  | { kind: 'notConfigured' };

/** タスクと PBI で違うところ(項目、送り先、読み取りへの入れ方、読み直す先) */
/** K は書きかけを分けるキー(作業項目の番号。ゴールはスプリントの id。計画 sprint-goal) */
export interface TextEditsOptions<F extends string, K extends string | number = number> {
  /** 項目の名前(知らせに使う)。並びがパネルの知らせの順 */
  labels: Record<F, string>;
  /** 比較パネルが残っている作業項目の知らせ(詳細を閉じたあと) */
  conflictReminder: string;
  /** 送れなかった(通信の失敗、DevOps の失敗)ときの知らせ */
  failureMessage: (err: unknown) => string;
  send: (id: K, field: F, base: string, value: string) => Promise<TextSave>;
  /** 送っている途中の読み取り(取り込みの読み直し)を止める。古い読み取りで、保存した内容を戻さないため(計画 external-changes-sync) */
  cancelReads: (id: K) => Promise<void>;
  /** 読み取りに、保存できた値か DevOps の最新を入れる */
  setServer: (id: K, field: F, value: string, rev: number | null) => void;
  /** 保存できた(一覧のタイトルを変えるために読み直すなど) */
  onSaved: (id: K, field: F) => void;
  /** 作業項目が見つからなかった(消された、取り下げられた) */
  onNotFound: (id: K) => void;
  /** 接続設定が無い(画面を読み直すと接続設定へ移る) */
  onNotConfigured: () => void;
  /**
   * サーバーが受けたときの形にそろえる(ゴールは前後の空白を除く。計画 sprint-goal)。既定は何もしない。
   * そろえた値が元にした値と同じなら、送らず、閉じるときの確認にも数えない
   */
  normalize?: (value: string) => string;
  /**
   * 手を止めてから、離れなくても送るまでの時間(ゴールと議事録の 3 秒。計画 sprint-goal、sprint-notes)。無ければ、離れたときだけ送る。
   * 数えはここに持つ(画面の部品が消えても、書きかけを送れるように)
   */
  idleMs?: number;
}

/** 12:06。保存できた時刻を PC の時刻の時:分で出す(計画 task-assignee の D8) */
export const clock = (date: Date) => `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`;

/**
 * 書きかけと、作業項目ごとの保存の列(計画 task-text-autosave の D3、D4。PBI にも使う。計画 pbi-detail)。
 * 画面の枠の側に 1 つずつ持ち、詳細を閉じても、画面を移っても消さない。表示と送り方だけで、業務ルールは持たない
 */
export class TextEdits<F extends string, K extends string | number = number> {
  private items = new Map<K, TextEditState<F>>();
  private queues = new Map<K, Promise<void>>();
  private listeners = new Set<() => void>();
  private timers = new Map<string, ReturnType<typeof setTimeout>>();
  private version = 0;
  private readonly empty: TextEditState<F> = { drafts: {}, conflicts: {}, error: null, pending: 0, savedAt: null };

  constructor(private readonly options: TextEditsOptions<F, K>) {}

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };
  getVersion = () => this.version;

  of(id: K): TextEditState<F> {
    return this.items.get(id) ?? this.empty;
  }

  /** 書きかけか、保存中の変更があるか。ページを離れるときの確認に使う(D5) */
  hasUnsaved(): boolean {
    for (const state of this.items.values()) {
      if (state.pending > 0) return true;
      if (Object.values<Draft | undefined>(state.drafts).some((d) => d !== undefined && this.normalize(d.value) !== d.base)) return true;
    }
    return false;
  }

  private hasConflict(state: TextEditState<F>) {
    return Object.values<Conflict | undefined>(state.conflicts).some((c) => c !== undefined);
  }

  /** 保存できなかった作業項目と知らせ。パネルが残っている作業項目も出す(詳細を閉じても気づけるように) */
  errors(): { id: K; message: string }[] {
    return [...this.items].flatMap(([id, s]) => {
      if (s.error !== null) return [{ id, message: s.error }];
      if (this.hasConflict(s)) return [{ id, message: this.options.conflictReminder }];
      return [];
    });
  }

  /** 詳細に出すパネルの知らせ。パネルが無ければ null */
  conflictMessage(id: K): string | null {
    const fields = (Object.keys(this.options.labels) as F[]).filter((f) => this.of(id).conflicts[f] !== undefined);
    if (fields.length === 0) return null;
    return `先に${fields.map((f) => this.options.labels[f]).join('と')}が変わっていました。競合のパネルで、残す内容を選んでください`;
  }

  /**
   * パネルで選んだ(計画 conflict-resolution)。どれを選んでも、元にした値は競合したときの最新にする。
   * 「両方を残して編集」は入力欄に入れるだけで、離れたときに送る。「自分の内容で上書き」はすぐ送る
   */
  resolve(id: K, field: F, choice: ConflictChoice) {
    const conflict = this.of(id).conflicts[field];
    if (conflict === undefined) return;
    const value = this.of(id).drafts[field]?.value;
    this.update(id, (s) => ({ ...s, conflicts: { ...s.conflicts, [field]: undefined } }));
    switch (choice) {
      case 'both':
        this.setDraft(id, field, { base: conflict.latest, value: conflict.both ?? value ?? conflict.latest });
        break;
      case 'latest':
        this.setDraft(id, field, undefined);
        break;
      case 'mine':
        if (value === undefined) return;
        this.setDraft(id, field, { base: conflict.latest, value });
        this.enqueue(id, () => this.saveText(id, field, value));
        break;
    }
  }

  /** 入力した。読んだ値(serverValue)は、書き始めたときだけ元にした値になる */
  edit(id: K, field: F, serverValue: string, value: string) {
    this.update(id, (s) => ({ ...s, drafts: { ...s.drafts, [field]: { base: s.drafts[field]?.base ?? serverValue, value } } }));
    const idleMs = this.options.idleMs;
    if (idleMs === undefined) return;
    // 手を止めたら、離れなくても送る
    this.stopTimer(id, field);
    this.timers.set(
      this.timerKey(id, field),
      setTimeout(() => {
        this.timers.delete(this.timerKey(id, field));
        this.saveNow(id, field);
      }, idleMs),
    );
  }

  private timerKey(id: K, field: F) {
    return `${String(id)}\u0000${field}`;
  }

  private stopTimer(id: K, field: F) {
    const key = this.timerKey(id, field);
    const timer = this.timers.get(key);
    if (timer === undefined) return;
    clearTimeout(timer);
    this.timers.delete(key);
  }

  /** 入力欄から離れた。元にした値と違えば、その作業項目の保存の列に入れる(D2)。パネルがある間は何もしない */
  leave(id: K, field: F) {
    this.stopTimer(id, field);
    const draft = this.of(id).drafts[field];
    if (draft === undefined || this.of(id).conflicts[field] !== undefined) return;
    if (this.normalize(draft.value) === draft.base) {
      this.setDraft(id, field, undefined);
      return;
    }
    const value = draft.value;
    this.enqueue(id, () => this.saveText(id, field, value));
  }

  /**
   * 離れずに送る(ゴールの 3 秒止まったとき。計画 sprint-goal)。leave と違い、送るものが無くても入力欄の書きかけは消さない。
   * パネルがある間は何もしない
   */
  saveNow(id: K, field: F) {
    const draft = this.of(id).drafts[field];
    if (draft === undefined || this.of(id).conflicts[field] !== undefined) return;
    if (this.normalize(draft.value) === draft.base) return;
    const value = draft.value;
    this.enqueue(id, () => this.saveText(id, field, value));
  }

  private normalize(value: string): string {
    return this.options.normalize === undefined ? value : this.options.normalize(value);
  }

  /** 担当や状態を保存できた */
  markSaved(id: K) {
    this.update(id, (s) => ({ ...s, savedAt: clock(new Date()) }));
  }

  /** 作業項目の書きかけと知らせを捨てる(取り下げた PBI、一覧から消えた PBI。計画 pbi-detail の D5) */
  discard(id: K) {
    if (!this.items.has(id)) return;
    this.items.delete(id);
    this.notify();
  }

  private enqueue(id: K, run: () => Promise<void>) {
    this.update(id, (s) => ({ ...s, pending: s.pending + 1 }));
    const previous = this.queues.get(id) ?? Promise.resolve();
    // 先頭が失敗しても次を止めない(D3)
    const next = previous.then(run).finally(() => this.update(id, (s) => ({ ...s, pending: Math.max(0, s.pending - 1) })));
    this.queues.set(id, next);
  }

  /** 送る時点の元にした値で送る。前の保存の結果が元にした値になっている(D3)。パネルがある間は送らない(計画 conflict-resolution) */
  private async saveText(id: K, field: F, value: string) {
    const base = this.of(id).drafts[field]?.base;
    if (base === undefined || this.normalize(value) === base || this.of(id).conflicts[field] !== undefined) return;
    this.update(id, (s) => ({ ...s, error: null }));
    let result: TextSave;
    try {
      result = await this.options.send(id, field, base, value);
    } catch (err) {
      this.setError(id, this.options.failureMessage(err));
      return;
    }
    await this.options.cancelReads(id);
    const label = this.options.labels[field];
    switch (result.kind) {
      case 'saved': {
        this.options.setServer(id, field, result.value, result.rev);
        // 保存中に続けて入力していれば、入力を残し、保存できた値を元にした値にする(D8)。
        // そろえる関数があるとき、入力が送った値のままでもサーバーがそろえた値と違えば、打っている途中の入力を書き換えない(計画 sprint-goal)
        const now = this.of(id).drafts[field];
        this.setDraft(
          id,
          field,
          now === undefined || (now.value === value && (this.options.normalize === undefined || value === result.value))
            ? undefined
            : { base: result.value, value: now.value },
        );
        this.update(id, (s) => ({ ...s, savedAt: clock(new Date()) }));
        this.options.onSaved(id, field);
        break;
      }
      case 'invalid':
        if (result.reason === 'empty') {
          // 空のタイトルは元に戻す(D1)
          if (this.of(id).drafts[field]?.value === value) this.setDraft(id, field, undefined);
          this.setError(id, `${label}は空にできないので、元に戻しました`);
        } else {
          this.setError(id, `${label}は ${result.maxLength.toLocaleString('ja-JP')} 文字までです。短くしてから入力欄を離れてください`);
        }
        break;
      case 'conflict': {
        this.options.setServer(id, field, result.latest, result.rev);
        // 入力は残し、元にした値は変えない。変えるのはパネルで選んだときだけ(列で待っている保存を黙って当てないため)
        const conflict: Conflict = { latest: result.latest, both: result.both, by: result.by };
        this.update(id, (s) => ({ ...s, conflicts: { ...s.conflicts, [field]: conflict } }));
        break;
      }
      case 'rejected':
        this.setError(id, result.message);
        break;
      case 'notFound':
        this.update(id, () => this.empty);
        this.options.onNotFound(id);
        break;
      case 'notConfigured':
        this.options.onNotConfigured();
        break;
    }
  }

  private setDraft(id: K, field: F, draft: Draft | undefined) {
    this.update(id, (s) => ({ ...s, drafts: { ...s.drafts, [field]: draft } }));
  }

  private setError(id: K, error: string) {
    this.update(id, (s) => ({ ...s, error }));
  }

  private update(id: K, change: (state: TextEditState<F>) => TextEditState<F>) {
    this.items.set(id, change(this.of(id)));
    this.notify();
  }

  private notify() {
    this.version += 1;
    for (const listener of this.listeners) listener();
  }
}
