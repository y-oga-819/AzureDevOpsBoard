import { describe, expect, it } from 'vitest';
import { backlogList } from '../../src/domain/backlog/backlog-list.js';
import type { PbiDto, PbiState, SprintDto, TaskDto, TaskState } from '../../src/ports/types.js';

const ルート = 'P';
const sprint = (name: string, startDate: string | null, finishDate: string | null): SprintDto => ({
  id: name,
  name,
  path: `P\\${name}`,
  startDate,
  finishDate,
});
const S11 = sprint('スプリント 11', '2026-11-11', '2026-11-24');
const S12 = sprint('スプリント 12', '2026-11-25', '2026-12-08');
const S13 = sprint('Sprint 13', '2026-12-09', '2026-12-22');
const 名前だけ = sprint('2026年12月後半', '2026-12-23', '2027-01-05');
const 未定 = sprint('未定 2', null, null);
const スプリント一覧 = [S13, 未定, S11, S12, 名前だけ];

const pbi = (id: number, state: PbiState = 'approved', iterationPath = ルート): PbiDto => ({
  id,
  rev: 1,
  featureId: null,
  changedAt: '2026-11-27T00:00:00.000Z',
  title: `PBI ${id}`,
  state,
  iterationPath,
  description: '',
  acceptanceCriteria: '',
});
const task = (id: number, parentId: number, state: TaskState, iterationPath: string, tags: string[] = []): TaskDto => ({
  id,
  rev: 1,
  changedAt: '2026-11-27T00:00:00.000Z',
  title: `タスク ${id}`,
  state,
  assignedTo: null,
  iterationPath,
  description: '',
  parentId,
  predecessorIds: [],
  tags,
});
const 分解 = (id: number, parentId: number, state: TaskState, iterationPath: string) =>
  task(id, parentId, state, iterationPath, ['app-decompose']);

const 一覧 = (pbis: PbiDto[], tasks: TaskDto[], planningSprintPath: string | null = null) =>
  backlogList({ pbis, tasks, sprints: スプリント一覧, rootPath: ルート, planningSprintPath });
const 行 = (pbis: PbiDto[], tasks: TaskDto[], planningSprintPath: string | null = null) => {
  const [row] = 一覧(pbis, tasks, planningSprintPath);
  if (row === undefined) throw new Error('行がありません');
  return row;
};

describe('バックログの一覧', () => {
  it('BACKLOG-LIST-1 PBI を優先順に並べ、1 から順番を振る', () => {
    // why: リファインメントで上から順に話すため。並びはポートが返した優先順のまま変えない
    expect(一覧([pbi(126), pbi(122), pbi(124)], []).map((r) => [r.rank, r.id, r.title])).toEqual([
      [1, 126, 'PBI 126'],
      [2, 122, 'PBI 122'],
      [3, 124, 'PBI 124'],
    ]);
  });

  it('BACKLOG-LIST-2 状態は、保存されている状態ではなく、子タスクから計算した状態にする(全部完了なら完了)', () => {
    // why: DevOps の画面でタスクを動かして保存された状態がずれていても、タスクの進み具合のとおりに見せるため。全部完了なら、その回は「完了」で出す(計画の Q6)
    expect(
      一覧(
        [pbi(1, 'new'), pbi(2, 'approved'), pbi(3, 'committed')],
        [task(10, 1, 'todo', S12.path), task(20, 2, 'done', ルート), task(30, 3, 'todo', ルート)],
      ).map((r) => r.state),
    ).toEqual(['committed', 'done', 'approved']);
  });

  it('BACKLOG-LIST-3 件数は、タスク分解を含めた子タスクの完了の数と全部の数にする', () => {
    // why: 画面イメージとスプリント画面のレーンの件数に合わせ、タスク分解だけの PBI も「0/1」と分かるようにするため(計画の Q5)
    expect(
      一覧(
        [pbi(1), pbi(2), pbi(3)],
        [task(10, 1, 'done', S11.path), task(11, 1, 'todo', S12.path), task(12, 1, 'inProgress', ルート), 分解(20, 2, 'todo', S12.path)],
      ).map((r) => [r.doneCount, r.totalCount]),
    ).toEqual([
      [1, 3],
      [0, 1],
      [0, 0],
    ]);
  });

  it('BACKLOG-LIST-4 バッジは、子タスクが入っているチームのスプリントごとに 1 つ、スプリントの並びの順に出し、ルートとチームのスプリントでない Iteration は出さない', () => {
    // why: その PBI をどのスプリントで扱ったか(終わったスプリントも含めて)を一目で分かるようにするため。日付の無いスプリントは PBI のスプリントの計算と同じく後ろ
    const row = 行(
      [pbi(1)],
      [
        task(10, 1, 'todo', 未定.path),
        task(11, 1, 'todo', S13.path),
        task(12, 1, 'done', S11.path),
        task(13, 1, 'done', S11.path),
        task(14, 1, 'todo', ルート),
        task(15, 1, 'todo', 'P\\他のチーム\\スプリント 12'),
      ],
    );
    expect(row.sprints.map((b) => b.name)).toEqual(['スプリント 11', 'Sprint 13', '未定 2']);
  });

  it('BACKLOG-LIST-5 バッジの文字は、スプリントの名前の末尾の数字にし、末尾が数字でなければ名前の全部にする', () => {
    // why: 画面イメージの丸い番号に合わせつつ、DevOps のスプリントの名前と食い違う番号を振らないため(計画の Q4)
    const row = 行([pbi(1)], [task(10, 1, 'todo', S12.path), task(11, 1, 'todo', S13.path), task(12, 1, 'todo', 名前だけ.path)]);
    expect(row.sprints.map((b) => b.label)).toEqual(['12', '13', '2026年12月後半']);
  });

  it('BACKLOG-LIST-6 計画するスプリントのバッジと、計画するスプリントに入ったタスクに印を付ける', () => {
    // why: 計画するスプリントにもう入っている PBI とタスクを、一覧で見分けられるようにするため(計画の Q3)
    const row = 行([pbi(1)], [task(10, 1, 'done', S12.path), task(11, 1, 'todo', S13.path)], S13.path);
    expect({
      バッジ: row.sprints.map((b) => [b.label, b.isPlanning]),
      タスク: row.tasks.map((t) => [t.id, t.sprint?.isPlanning]),
    }).toEqual({
      バッジ: [
        ['12', false],
        ['13', true],
      ],
      タスク: [
        [10, false],
        [11, true],
      ],
    });
  });

  it('BACKLOG-LIST-7 展開した中のタスクは、タスクの順に、状態とスプリントの名前を持ち、ルートならスプリント無し、チームのスプリントでなければパスの最後の部分にする', () => {
    // why: リファインメントで、どのタスクがどこまで進み、どのスプリントに入っているかを話すため。他のチームのスプリントを「未設定」と出すと事実と違う(計画の 3-5 の 8)
    const row = 行(
      [pbi(1), pbi(2)],
      [
        task(12, 1, 'done', S11.path),
        task(20, 2, 'todo', ルート),
        task(10, 1, 'inProgress', ルート),
        task(11, 1, 'todo', 'P\\他のチーム\\スプリント 12'),
      ],
    );
    expect(row.tasks).toEqual([
      { id: 12, title: 'タスク 12', state: 'done', sprint: { name: 'スプリント 11', isPlanning: false } },
      { id: 10, title: 'タスク 10', state: 'inProgress', sprint: null },
      { id: 11, title: 'タスク 11', state: 'todo', sprint: { name: 'スプリント 12', isPlanning: false } },
    ]);
  });

  it('BACKLOG-LIST-8 一覧の行に、PBI の説明と完了条件をそのまま持たせる', () => {
    // why: バックログ画面の右のペインで、一覧の行から PBI の詳細を出すため。一覧と詳細が食い違わない(計画 pbi-detail の D1)
    const row = 行(
      [{ ...pbi(1), description: ' 営業部の要望。\n週次の会議で使う ', acceptanceCriteria: '・CSV で保存できる\n・文字化けしない' }],
      [],
    );
    expect({ description: row.description, acceptanceCriteria: row.acceptanceCriteria }).toEqual({
      description: ' 営業部の要望。\n週次の会議で使う ',
      acceptanceCriteria: '・CSV で保存できる\n・文字化けしない',
    });
  });
});

describe('バックログの一覧の、タスクを足す先のスプリント', () => {
  const 足す先 = (pbis: PbiDto[], tasks: TaskDto[], planningSprintPath: string | null) =>
    一覧(pbis, tasks, planningSprintPath).map((r) => [r.id, r.newTaskSprint]);

  it('BACKLOG-TASK-ADD-1 子タスクが 1 件でも計画するスプリントに入っている PBI は、完了したタスクだけでも、足す先を計画するスプリントにする', () => {
    // why: 計画するスプリントにもう入っている PBI を分解したタスクが、スプリントから漏れないようにするため。一覧のバッジ(計画するスプリントを青く出す)と同じ決まりにし、案内と見た目を食い違わせない(計画の D2)
    expect(
      足す先(
        [pbi(1), pbi(2)],
        [task(10, 1, 'todo', S12.path), task(11, 1, 'done', S11.path), task(20, 2, 'done', S12.path), task(21, 2, 'todo', ルート)],
        S12.path,
      ),
    ).toEqual([
      [1, { id: S12.id, name: 'スプリント 12' }],
      [2, { id: S12.id, name: 'スプリント 12' }],
    ]);
  });

  it('BACKLOG-TASK-ADD-2 子タスクがルートや別のスプリントにしか無い PBI と、子タスクの無い PBI は、足す先をスプリント未設定にする', () => {
    // why: Issue のとおり、計画するスプリントに入っていない PBI のタスクは未設定で作り、スプリント計画で選ぶまでスプリントに入れないため
    expect(
      足す先(
        [pbi(1), pbi(2), pbi(3)],
        [
          task(10, 1, 'todo', ルート),
          task(11, 1, 'done', S11.path),
          task(20, 2, 'todo', S13.path),
          task(21, 2, 'todo', 'P\\他のチーム\\スプリント 12'),
        ],
        S12.path,
      ),
    ).toEqual([
      [1, null],
      [2, null],
      [3, null],
    ]);
  });

  it('BACKLOG-TASK-ADD-3 計画するスプリントが無ければ、どの PBI も足す先をスプリント未設定にする', () => {
    // why: スプリントが全部終わっている、日付が無いなどで計画するスプリントが決まらないときも、タスクを足せるようにするため
    expect(足す先([pbi(1), pbi(2)], [task(10, 1, 'todo', S12.path), task(20, 2, 'todo', ルート)], null)).toEqual([
      [1, null],
      [2, null],
    ]);
  });
});

describe('計画のペインへの入口(一覧の行)', () => {
  it('PLAN-ENTRY-1 一覧の行に、計画のペインへ落としたときに入るタスクの件数(未完了でスプリント未設定)と、タスク分解を作るかを持たせる', () => {
    // why: PBI の詳細の「スプリント 13 に追加(未完了タスク 2件)」を、ドロップと同じ決まりの件数で出し、押したあとの結果と合わせるため(計画 plan-entry の D6、D7)
    const rows = 一覧(
      [pbi(1), pbi(2), pbi(3), pbi(4), pbi(5)],
      [
        task(11, 1, 'todo', ルート),
        task(12, 1, 'todo', ルート),
        task(13, 1, 'inProgress', ルート),
        task(14, 1, 'done', ルート),
        task(15, 1, 'todo', S12.path),
        task(21, 2, 'todo', S13.path),
        task(22, 2, 'done', ルート),
        分解(41, 4, 'done', S11.path),
        分解(51, 5, 'todo', ルート),
      ],
    );
    expect(rows.map((r) => [r.id, r.toPlan])).toEqual([
      [1, { tasks: 3, decompose: false }],
      [2, { tasks: 0, decompose: false }],
      [3, { tasks: 0, decompose: true }],
      [4, { tasks: 0, decompose: true }],
      [5, { tasks: 1, decompose: false }],
    ]);
  });
});
