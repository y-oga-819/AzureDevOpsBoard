import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ApiFailure,
  connectionApi,
  type EpicRef,
  type Failure,
  type Permissions,
  type Ref,
  type SettingsField,
  type SignIn,
} from '../api/connection';

type SignInState = { kind: 'checking' } | SignIn | { kind: 'error'; message: string };
type SaveState =
  | { kind: 'idle' }
  | { kind: 'saving' }
  | { kind: 'saved' }
  | { kind: 'invalid'; field: SettingsField }
  | { kind: 'error'; message: string };
type PermissionState =
  { kind: 'idle' } | { kind: 'checking' } | { kind: 'checked'; result: Permissions } | { kind: 'error'; message: string };

const POLL_INTERVALS = [
  { seconds: 30, label: '30秒(画面を開いている間)' },
  { seconds: 60, label: '60秒' },
];

const FIELD_MESSAGES: Record<SettingsField, string> = {
  organization: '組織のURLは https://dev.azure.com/<組織> の形で入れてください',
  project: 'プロジェクトを選んでください',
  team: 'チームを選んでください',
  pollInterval: '取り込み間隔を選んでください',
  epic: 'Epic を選び直してください',
};

/** 失敗の理由ごとの案内。利用者にできること(ログインし直す、待つ、ネットワークを確かめる)が理由ごとに違う */
function failureMessage(failure: Failure): string {
  switch (failure.kind) {
    case 'signInRequired':
      return 'ログインが必要か、この組織に参加していません';
    case 'forbidden':
      return 'この組織を読む権限がありません';
    case 'throttled':
      return failure.retryAfterSeconds === null
        ? 'DevOps が混み合っています。少し待ってから再確認してください'
        : `DevOps が混み合っています。${failure.retryAfterSeconds} 秒後に再確認してください`;
    case 'unavailable':
      return 'DevOps に接続できません';
    case 'invalidOrganizationUrl':
      return FIELD_MESSAGES.organization;
    case 'sessionExpired':
    case 'invalidSettings':
    case 'targetNotFound':
    case 'notImplemented':
    case 'failed':
      return '確認に失敗しました。再確認してください';
  }
}

const expiryTime = (iso: string) => new Date(iso).toLocaleTimeString('ja-JP', { hour: '2-digit', minute: '2-digit' });

/** 接続設定の画面。表示と操作だけを持つ。確かめた結果(ログインの状態、権限)はサーバーが返す */
export function ConnectPage({ onSaved }: { onSaved?: () => void } = {}) {
  const [sessionExpired, setSessionExpired] = useState(false);
  const [settingsUnreadable, setSettingsUnreadable] = useState(false);
  const [signIn, setSignIn] = useState<SignInState>({ kind: 'checking' });
  const [organizationUrl, setOrganizationUrl] = useState('');
  const [projects, setProjects] = useState<Ref[]>([]);
  const [teams, setTeams] = useState<Ref[]>([]);
  const [project, setProject] = useState<Ref | null>(null);
  const [team, setTeam] = useState<Ref | null>(null);
  const [pollIntervalSeconds, setPollIntervalSeconds] = useState(30);
  // Epic の候補と選んだ Epic。null は選ばない(すべて)。計画 epic-select
  const [epics, setEpics] = useState<EpicRef[]>([]);
  const [epic, setEpic] = useState<EpicRef | null>(null);
  const [epicError, setEpicError] = useState<string | null>(null);
  const [projectError, setProjectError] = useState<string | null>(null);
  const [teamError, setTeamError] = useState<string | null>(null);
  const [permissions, setPermissions] = useState<PermissionState>({ kind: 'idle' });
  const [save, setSave] = useState<SaveState>({ kind: 'idle' });
  const [copied, setCopied] = useState(false);

  // 組織の URL を最後に問い合わせた値。入力欄から離れたとき、変わっていれば取り直す
  const checkedOrganizationUrl = useRef('');
  // 同じ種類の要求は最後に送ったものだけを画面に反映する(古い応答が後から届いて上書きしないように)
  const sequence = useRef<Record<string, number>>({});
  const begin = useCallback((key: string) => {
    const n = (sequence.current[key] ?? 0) + 1;
    sequence.current[key] = n;
    return () => sequence.current[key] === n;
  }, []);

  const messageOf = useCallback((err: unknown): string => {
    const failure: Failure = err instanceof ApiFailure ? err.failure : { kind: 'failed' };
    if (failure.kind === 'sessionExpired') setSessionExpired(true);
    return failureMessage(failure);
  }, []);

  const checkSignIn = useCallback(
    async (url: string, refresh: boolean) => {
      const isLatest = begin('signIn');
      setSignIn({ kind: 'checking' });
      try {
        const result = await connectionApi.signIn(url, refresh);
        if (isLatest()) setSignIn(result);
      } catch (err) {
        if (isLatest()) setSignIn({ kind: 'error', message: messageOf(err) });
      }
    },
    [begin, messageOf],
  );

  const loadProjects = useCallback(
    async (url: string) => {
      const isLatest = begin('projects');
      setProjectError(null);
      try {
        const result = await connectionApi.listProjects(url);
        if (!isLatest()) return;
        if (result.kind === 'found') {
          setProjects(result.projects);
        } else {
          setProjects([]);
          setProjectError('組織が見つかりません');
        }
      } catch (err) {
        if (isLatest()) setProjectError(messageOf(err));
      }
    },
    [begin, messageOf],
  );

  const loadTeams = useCallback(
    async (url: string, projectId: string) => {
      const isLatest = begin('teams');
      setTeamError(null);
      try {
        const result = await connectionApi.listTeams(url, projectId);
        if (!isLatest()) return;
        if (result.kind === 'found') {
          setTeams(result.teams);
        } else {
          setTeams([]);
          setTeamError('プロジェクトが見つかりません');
        }
      } catch (err) {
        if (isLatest()) setTeamError(messageOf(err));
      }
    },
    [begin, messageOf],
  );

  const loadEpics = useCallback(
    async (url: string, projectId: string, teamId: string) => {
      const isLatest = begin('epics');
      setEpicError(null);
      try {
        const result = await connectionApi.listEpics(url, projectId, teamId);
        if (!isLatest()) return;
        if (result.kind === 'found') {
          setEpics(result.epics);
        } else {
          setEpics([]);
          setEpicError('チームが見つかりません');
        }
      } catch (err) {
        if (!isLatest()) return;
        setEpics([]);
        // 候補を読めない実装(準備中)なら、Epic は選ばなくても動くので、すべてを出すと案内する(計画 epic-select の D6)。DevOps 版は #117 で読めるようになった
        const notYet = err instanceof ApiFailure && err.failure.kind === 'notImplemented';
        setEpicError(notYet ? 'この接続ではまだ Epic を選べません。すべてのストーリーを出します' : messageOf(err));
      }
    },
    [begin, messageOf],
  );

  const loadPermissions = useCallback(
    async (url: string, projectId: string, teamId: string) => {
      const isLatest = begin('permissions');
      setPermissions({ kind: 'checking' });
      try {
        const result = await connectionApi.checkPermissions(url, projectId, teamId);
        if (isLatest()) setPermissions({ kind: 'checked', result });
      } catch (err) {
        if (isLatest()) setPermissions({ kind: 'error', message: messageOf(err) });
      }
    },
    [begin, messageOf],
  );

  /** 選んでいる接続先について、ログインの状態から権限までを確かめ直す */
  const checkAll = useCallback(
    (url: string, projectId: string | null, teamId: string | null, refresh: boolean) => {
      checkedOrganizationUrl.current = url;
      void checkSignIn(url, refresh);
      if (url === '') return;
      void loadProjects(url);
      if (projectId === null) return;
      void loadTeams(url, projectId);
      if (teamId === null) return;
      void loadPermissions(url, projectId, teamId);
      void loadEpics(url, projectId, teamId);
    },
    [checkSignIn, loadProjects, loadTeams, loadPermissions, loadEpics],
  );

  useEffect(() => {
    const isLatest = begin('settings');
    connectionApi
      .loadSettings()
      .then((loaded) => {
        if (!isLatest()) return;
        if (loaded.kind !== 'saved') {
          setSettingsUnreadable(loaded.kind === 'unreadable');
          checkAll('', null, null, false);
          return;
        }
        const { settings } = loaded;
        setOrganizationUrl(settings.organizationUrl);
        setProject(settings.project);
        setTeam(settings.team);
        setPollIntervalSeconds(settings.pollIntervalSeconds);
        setEpic(settings.epic ?? null);
        checkAll(settings.organizationUrl, settings.project?.id ?? null, settings.team?.id ?? null, false);
      })
      .catch((err: unknown) => {
        if (!isLatest()) return;
        messageOf(err);
        checkAll('', null, null, false);
      });
  }, [begin, checkAll, messageOf]);

  const changed = () => setSave({ kind: 'idle' });

  // Epic はチームごとに違うので、組織・プロジェクト・チームを変えたら「すべて」に戻す
  const resetEpic = () => {
    begin('epics');
    setEpic(null);
    setEpics([]);
    setEpicError(null);
  };

  const onOrganizationBlur = () => {
    const url = organizationUrl.trim();
    if (url === checkedOrganizationUrl.current) return;
    setProject(null);
    setTeam(null);
    setProjects([]);
    setTeams([]);
    setTeamError(null);
    setPermissions({ kind: 'idle' });
    resetEpic();
    checkAll(url, null, null, false);
  };

  const onProjectChange = (id: string) => {
    const next = projects.find((p) => p.id === id) ?? null;
    setProject(next);
    setTeam(null);
    setTeams([]);
    setPermissions({ kind: 'idle' });
    resetEpic();
    changed();
    if (next !== null) void loadTeams(organizationUrl.trim(), next.id);
  };

  const onTeamChange = (id: string) => {
    const next = teams.find((t) => t.id === id) ?? null;
    setTeam(next);
    setPermissions({ kind: 'idle' });
    resetEpic();
    changed();
    if (next !== null && project !== null) {
      void loadPermissions(organizationUrl.trim(), project.id, next.id);
      void loadEpics(organizationUrl.trim(), project.id, next.id);
    }
  };

  const onRecheck = () => checkAll(organizationUrl.trim(), project?.id ?? null, team?.id ?? null, true);

  const onCopy = (command: string) => {
    void navigator.clipboard
      ?.writeText(command)
      .then(() => {
        setCopied(true);
        setTimeout(() => setCopied(false), 2000);
      })
      .catch(() => undefined);
  };

  const onSave = async () => {
    setSave({ kind: 'saving' });
    try {
      await connectionApi.saveSettings({ organizationUrl: organizationUrl.trim(), project, team, pollIntervalSeconds, epic });
      setSave({ kind: 'saved' });
      onSaved?.();
    } catch (err) {
      if (err instanceof ApiFailure && err.failure.kind === 'invalidSettings') {
        setSave({ kind: 'invalid', field: err.failure.field });
      } else {
        setSave({ kind: 'error', message: messageOf(err) });
      }
    }
  };

  const fieldError = (field: SettingsField) =>
    save.kind === 'invalid' && save.field === field ? (
      <div className="field-error" role="alert">
        {FIELD_MESSAGES[field]}
      </div>
    ) : null;

  // 一覧を取る前は、保存した値だけを選択肢に出す(保存した接続先を確かめられるように)
  const projectOptions = projects.length > 0 ? projects : project !== null ? [project] : [];
  const teamOptions = teams.length > 0 ? teams : team !== null ? [team] : [];
  // 保存した Epic が候補に無くても(終わった、候補を読めない)、選んだまま見せる(計画 epic-select の D5)
  const epicOptions = epic !== null && !epics.some((e) => e.id === epic.id) ? [epic, ...epics] : epics;
  const listErrors = [...new Set([projectError, teamError].filter((m): m is string => m !== null))];

  return (
    <div className="connect">
      <div>
        <h1>接続設定</h1>
        <p className="lead">データはすべてAzure DevOpsに保存されます。このアプリは手元のAzure CLIのログインを使って読み書きします。</p>
      </div>

      {sessionExpired && (
        <div className="notice is-error" role="alert">
          アプリが再起動されました。画面を開き直してください
        </div>
      )}

      <section className="card" aria-labelledby="connect-sign-in">
        <h2 id="connect-sign-in">1. Azure CLIのログイン</h2>
        <SignInStatus state={signIn} />
        {(signIn.kind === 'notSignedIn' || signIn.kind === 'cliFailed') && (
          <div className="hint">ログインしていないときは、ターミナルで次を実行してから「再確認」を押してください。</div>
        )}
        <div className="command-row">
          {(signIn.kind === 'notSignedIn' || signIn.kind === 'cliFailed') && (
            <>
              <code className="command">{signIn.command}</code>
              <button type="button" className="button" onClick={() => onCopy(signIn.command)}>
                {copied ? 'コピーしました' : 'コピー'}
              </button>
            </>
          )}
          <button type="button" className="button" onClick={onRecheck} disabled={signIn.kind === 'checking'}>
            再確認
          </button>
        </div>
      </section>

      <section className="card target" aria-labelledby="connect-target">
        <h2 id="connect-target">2. 対象のチーム</h2>
        {settingsUnreadable && (
          <div className="notice is-warning full">保存した設定を読み込めませんでした。もう一度設定して保存してください</div>
        )}
        <div className="field full">
          <label htmlFor="connect-organization">組織のURL</label>
          <input
            id="connect-organization"
            value={organizationUrl}
            placeholder="https://dev.azure.com/<組織>"
            onChange={(e) => {
              setOrganizationUrl(e.target.value);
              changed();
            }}
            onBlur={onOrganizationBlur}
          />
          {fieldError('organization')}
        </div>
        <div className="field">
          <label htmlFor="connect-project">プロジェクト</label>
          <select id="connect-project" value={project?.id ?? ''} onChange={(e) => onProjectChange(e.target.value)}>
            <option value="">選んでください</option>
            {projectOptions.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
          {fieldError('project')}
        </div>
        <div className="field">
          <label htmlFor="connect-team">チーム</label>
          <select id="connect-team" value={team?.id ?? ''} onChange={(e) => onTeamChange(e.target.value)}>
            <option value="">選んでください</option>
            {teamOptions.map((t) => (
              <option key={t.id} value={t.id}>
                {t.name}
              </option>
            ))}
          </select>
          {fieldError('team')}
        </div>
        <div className="field">
          <label htmlFor="connect-epic">Epic</label>
          <select
            id="connect-epic"
            value={epic === null ? '' : String(epic.id)}
            onChange={(e) => {
              setEpic(epicOptions.find((o) => String(o.id) === e.target.value) ?? null);
              changed();
            }}
          >
            <option value="">すべて</option>
            {epicOptions.map((o) => (
              <option key={o.id} value={String(o.id)}>
                {o.name}
              </option>
            ))}
          </select>
          {epicError !== null && <div className="hint">{epicError}</div>}
          {fieldError('epic')}
        </div>
        <div className="field">
          <label htmlFor="connect-interval">DevOpsからの取り込み間隔</label>
          <select
            id="connect-interval"
            value={pollIntervalSeconds}
            onChange={(e) => {
              setPollIntervalSeconds(Number(e.target.value));
              changed();
            }}
          >
            {POLL_INTERVALS.map((o) => (
              <option key={o.seconds} value={o.seconds}>
                {o.label}
              </option>
            ))}
          </select>
          {fieldError('pollInterval')}
        </div>
        {listErrors.map((message) => (
          <div key={message} className="notice is-error full" role="alert">
            {message}
          </div>
        ))}
      </section>

      <section className="card" aria-labelledby="connect-permissions">
        <h2 id="connect-permissions">3. 権限の確認</h2>
        <PermissionList state={permissions} />
        {permissions.kind === 'error' && (
          <div className="notice is-error" role="alert">
            {permissions.message}
          </div>
        )}
        <div className="hint">PIMで書き込み権限を有効にしていない間は、読み取り専用で動きます。</div>
        {permissions.kind === 'checked' && permissions.result.write === 'denied' && (
          <div className="hint">PIM を有効にしてから反映まで数分かかることがあります</div>
        )}
      </section>

      <div className="actions">
        {save.kind === 'saved' && <span className="saved">保存しました</span>}
        {save.kind === 'error' && (
          <span className="field-error" role="alert">
            {save.message}
          </span>
        )}
        <button type="button" className="button is-primary" onClick={() => void onSave()} disabled={save.kind === 'saving'}>
          保存してスプリント画面へ
        </button>
      </div>
    </div>
  );
}

function SignInStatus({ state }: { state: SignInState }) {
  switch (state.kind) {
    case 'checking':
      return <div className="status-box">確認しています</div>;
    case 'signedIn':
      return (
        <div className="status-box is-ok">
          <span className="status-label">ログイン済み</span>
          <span>{`${state.account} ・ トークン有効期限 ${expiryTime(state.expiresAt)}`}</span>
        </div>
      );
    case 'notSignedIn':
      return (
        <div className="status-box is-warning">
          <span className="status-label">ログインしていません</span>
        </div>
      );
    case 'cliMissing':
      return <div className="status-box is-warning">Azure CLI が見つかりません。Azure CLI を入れてから再確認してください</div>;
    case 'cliFailed':
      return <div className="status-box is-warning">Azure CLI の確認に失敗しました。もう一度再確認してください</div>;
    case 'error':
      return <div className="status-box is-warning">{state.message}</div>;
  }
}

type Status = { text: string; tone: 'ok' | 'warning' | 'pending' };

function statusOf(state: PermissionState, pick: (p: Permissions) => 'allowed' | 'denied' | 'unknown', deniedText: string): Status {
  if (state.kind === 'checking') return { text: '確認中', tone: 'pending' };
  if (state.kind !== 'checked') return { text: '未確認', tone: 'pending' };
  switch (pick(state.result)) {
    case 'allowed':
      return { text: 'OK', tone: 'ok' };
    case 'denied':
      return { text: deniedText, tone: 'warning' };
    case 'unknown':
      return { text: '未確認', tone: 'pending' };
  }
}

function PermissionList({ state }: { state: PermissionState }) {
  const rows: { label: string; status: Status }[] = [
    { label: '作業項目の読み取り', status: statusOf(state, (p) => p.read, 'できません') },
    { label: '作業項目の追加・編集、自分を担当にする', status: statusOf(state, (p) => p.write, '読み取り専用で動きます') },
    // 並べ替えは実際に並べ替えないと確かめられないので、確かめない(計画の Q1。#13 で確かめる)
    { label: 'バックログの並べ替え', status: { text: '未確認', tone: 'pending' } },
  ];
  return (
    <ul className="permissions">
      {rows.map(({ label, status }) => (
        <li key={label}>
          <span className={`permission-status is-${status.tone}`}>{status.text}</span>
          <span>{label}</span>
        </li>
      ))}
    </ul>
  );
}
