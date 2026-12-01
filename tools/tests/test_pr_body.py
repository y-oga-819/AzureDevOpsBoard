import json
from pathlib import Path

import pytest

from aidd_spec.__main__ import main
from aidd_spec.pr_body import ChangedTest, changed_tests, missing, parse_diff
from aidd_spec.spec import SpecItem

PATH = "tests/plan.test.ts"


def _item(
    test_id: str,
    name: str,
    lines: tuple[tuple[int, int], ...],
    path: str = PATH,
    component: str = "web",
) -> SpecItem:
    return SpecItem(
        component=component,
        path=path,
        function="計画",
        test_id=test_id,
        name=name,
        group="計画",
        layer="その他",
        why="",
        lines=lines,
    )


def _diff(path: str, *hunks: str) -> str:
    """git diff -U0 の 1 ファイル分を組み立てる"""
    return (
        f"diff --git a/{path} b/{path}\n"
        "index 1111111..2222222 100644\n"
        f"--- a/{path}\n"
        f"+++ b/{path}\n" + "".join(hunks)
    )


def _ids(found: list[ChangedTest]) -> list[tuple[str, str]]:
    return [(t.test_id, t.kind) for t in found]


ITEMS = [
    _item("PLAN-1", "ドロップで入る", ((3, 6),)),
    _item("PLAN-2", "チェックを外すと出る", ((8, 11),)),
]


def test_テストの行の範囲に足した行があれば_そのテストを足した変えたテストとして挙げる() -> None:
    """PR-BODY-1

    収集結果のパスはコンポーネントからの相対で、差分のパスはリポジトリからの相対。
    コンポーネントの名前をディレクトリとして前に付けて合わせる。
    """
    diff = _diff(
        f"web/{PATH}", "@@ -9 +9,2 @@\n-    expect(a).toBe(1);\n+    expect(a).toBe(2);\n+    x;\n"
    )

    found = changed_tests(ITEMS, parse_diff(diff))

    assert _ids(found) == [("PLAN-2", "足した・変えた")]


def test_前後の行がある差分でも_前後の行は変えた行に数えない() -> None:
    """PR-BODY-15

    -U0 は、同じ行が続くところで足した行の位置を前のテストの末尾へずらすことがある。
    pr-check-body は前後の行を付けた差分を渡すので、その形でも正しく数える。
    """
    diff = _diff(
        f"web/{PATH}",
        "@@ -5,4 +5,6 @@\n"
        "     x;\n"
        "   });\n"
        " \n"
        "+  // 足した説明\n"
        "+  const y = 1;\n"
        "   it('PLAN-2 チェックを外すと出る', () => {\n"
        "-    old;\n"
        "+    z;\n",
    )

    assert _ids(changed_tests(ITEMS, parse_diff(diff))) == [("PLAN-2", "足した・変えた")]


def test_テストの外だけを変えたら_どのテストも挙げない() -> None:
    """PR-BODY-2

    import やヘルパーだけの変更で、振る舞いを書き直す手間をかけさせない。
    """
    diff = _diff(
        f"web/{PATH}", "@@ -1 +1 @@\n-import a;\n+import b;\n", "@@ -7 +7 @@\n-\n+// 区切り\n"
    )

    assert changed_tests(ITEMS, parse_diff(diff)) == []


def test_テストの中の行を消しただけでも_そのテストを足した変えたテストとして挙げる() -> None:
    """PR-BODY-3

    期待を 1 行消すと、テストが保証する振る舞いが変わる。
    -U0 の消すだけの塊は、今の側の「この行の後ろで消した」という位置だけを持つ。
    """
    diff = _diff(f"web/{PATH}", "@@ -5 +4,0 @@\n-    expect(b).toBe(1);\n")

    found = changed_tests(ITEMS, parse_diff(diff))

    assert _ids(found) == [("PLAN-1", "足した・変えた")]


def test_コメントと空行だけを変えたら_そのテストを挙げない() -> None:
    """PR-BODY-13

    // why: の書き直しや空行は、テストが保証する振る舞いを変えない。
    it.each の本体の why を直しただけで、表の全部の行を本文に書かせない。
    """
    diff = _diff(
        f"web/{PATH}",
        "@@ -4 +4 @@\n-    // why: 古い理由\n+    // why: 新しい理由\n",
        "@@ -9,2 +8,0 @@\n-\n-    // 消したコメント\n",
    )

    assert changed_tests(ITEMS, parse_diff(diff)) == []


def test_iteachの表の1行を変えたらその行のテストだけを挙げ_本体を変えたら全部の行を挙げる() -> None:
    """PR-BODY-4"""
    items = [
        _item("STATE-1", "0件なら新規", ((3, 3), (5, 8))),
        _item("STATE-2", "未完了なら新規", ((4, 4), (5, 8))),
    ]
    row = _diff(
        f"web/{PATH}",
        "@@ -4 +4 @@\n"
        "-  { id: 'STATE-2 未完了なら新規', n: 1 },\n"
        "+  { id: 'STATE-2 未完了なら新規', n: 2 },\n",
    )
    body = _diff(f"web/{PATH}", "@@ -7 +7 @@\n-  expect(x).toBe(1);\n+  expect(x).toBe(2);\n")

    assert (
        _ids(changed_tests(items, parse_diff(row))),
        _ids(changed_tests(items, parse_diff(body))),
    ) == (
        [("STATE-2", "足した・変えた")],
        [("STATE-1", "足した・変えた"), ("STATE-2", "足した・変えた")],
    )


def test_消した行にあったテストidが今のテストに無ければ_消したテストとして挙げる() -> None:
    """PR-BODY-5

    消したテストは今の収集結果に無いので、名前は消した行の文字列から取る。
    """
    diff = _diff(
        f"web/{PATH}",
        "@@ -13,3 +12,0 @@\n"
        "-  it('PLAN-3 準備中と出す', () => {\n"
        "-    expect(1).toBe(1);\n"
        "-  });\n",
    )

    found = changed_tests(ITEMS, parse_diff(diff))

    assert [(t.test_id, t.name, t.kind) for t in found] == [("PLAN-3", "準備中と出す", "消した")]


def test_別のファイルへ移したテストは_消したテストとして挙げない() -> None:
    """PR-BODY-6

    ID が今もあるなら、振る舞いは消えていない。移した先で足した・変えたとして挙がる。
    """
    moved = _item("PLAN-1", "ドロップで入る", ((1, 4),), path="tests/drop.test.ts")
    diff = _diff(
        f"web/{PATH}",
        "@@ -3,4 +2,0 @@\n-  it('PLAN-1 ドロップで入る', () => {\n-    x;\n-    y;\n-  });\n",
    ) + _diff(
        "web/tests/drop.test.ts",
        "@@ -0,0 +1,4 @@\n+  it('PLAN-1 ドロップで入る', () => {\n+    x;\n+    y;\n+  });\n",
    )

    found = changed_tests([moved, ITEMS[1]], parse_diff(diff))

    assert _ids(found) == [("PLAN-1", "足した・変えた")]


def test_消した行の文字列の始めでないidとテストでないファイルのidは拾わない() -> None:
    """PR-BODY-7

    コメントの「UTF-8」や、計画の表の ID を、消したテストと取り違えない。
    """
    diff = _diff(
        f"web/{PATH}",
        "@@ -1,2 +0,0 @@\n-// UTF-8 で読む\n-const name = 'こんにちは ABC-1';\n",
    ) + _diff(
        "docs/plans/plan.md",
        "@@ -3 +2,0 @@\n-| 'PLAN-9' | 消した計画の行 |\n",
    )

    assert changed_tests(ITEMS, parse_diff(diff)) == []


CHANGED = changed_tests(
    ITEMS,
    parse_diff(
        _diff(
            f"web/{PATH}",
            "@@ -4 +4 @@\n-a\n+b\n",
            "@@ -13 +12,0 @@\n-  it('PLAN-3 準備中と出す', () => {});\n",
        )
    ),
)


def test_テスト名を言い換えても_本文にidが出ていれば通す() -> None:
    """PR-BODY-8

    本文は振る舞いのまとまりごとに文で書く。テスト名の文言までは縛らない。
    """
    body = "- 計画のペインにドロップすると入る(PLAN-1)\n- 準備中の文言を消した(PLAN-3)\n"

    assert missing(CHANGED, body) == []


def test_idは前後がidの一部でないときだけ出たことにする() -> None:
    """PR-BODY-9"""
    body = "- 別の振る舞い(PLAN-12、XPLAN-3、AB-PLAN-3)\n"

    assert _ids(missing(CHANGED, body)) == [("PLAN-1", "足した・変えた"), ("PLAN-3", "消した")]


def test_並べた書き方と範囲の書き方は_中のidを全部出たことにする() -> None:
    """PR-BODY-14

    同じ振る舞いのテストは、まとめて「X-1、2、3」「X-10〜16」と書くことがある。
    """
    changed = [
        changed_tests(ITEMS, parse_diff(_diff(f"web/{PATH}", "@@ -4 +4 @@\n-a\n+b\n")))[0],
        *[ChangedTest(f"PLAN-API-{n}", "400 を返す", "足した・変えた") for n in (10, 16, 17, 20)],
        *[ChangedTest(f"PLAN-SCREEN-{n}", "理由を出す", "足した・変えた") for n in (2, 3, 5)],
    ]
    body = (
        "- 計画(PLAN-1〜3)\n"
        "- 形の違う値は 400(PLAN-API-10〜PLAN-API-16、20)\n"
        "- 理由を出す(PLAN-SCREEN-1、2、3、PLAN-5)\n"
    )

    assert _ids(missing(changed, body)) == [
        ("PLAN-API-17", "足した・変えた"),
        ("PLAN-SCREEN-5", "足した・変えた"),
    ]


def test_htmlのコメントの中だけに書いたidは出たことにしない() -> None:
    """PR-BODY-10

    コメントは PR の画面に出ないので、人間には書いていないのと同じ。
    """
    body = "<!-- PLAN-1 -->\n- 準備中の文言を消した(PLAN-3)\n<!--\nPLAN-1\n-->"

    assert _ids(missing(CHANGED, body)) == [("PLAN-1", "足した・変えた")]


def _write_collected(tmp_path: Path) -> Path:
    collected = tmp_path / "web.json"
    raw = {
        "component": "web",
        "items": [
            {
                "nodeid": f"{PATH}::計画::PLAN-1 ドロップで入る",
                "path": PATH,
                "function": "計画",
                "doc": "",
                "param_id": "PLAN-1 ドロップで入る",
                "params": {},
                "lines": [[3, 6]],
            }
        ],
    }
    collected.write_text(json.dumps(raw, ensure_ascii=False), encoding="utf-8")
    return collected


def test_漏れがあれば_漏れたidとテスト名と_足した変えたか消したかを出して失敗する(
    tmp_path: Path, capsys: pytest.CaptureFixture[str]
) -> None:
    """PR-BODY-11"""
    body = tmp_path / "body.md"
    body.write_text("## テストで保証している振る舞い\n\nなし\n", encoding="utf-8")
    diff = tmp_path / "branch.diff"
    diff.write_text(
        _diff(
            f"web/{PATH}",
            "@@ -4 +4 @@\n-a\n+b\n",
            "@@ -13 +12,0 @@\n-  it('PLAN-3 準備中と出す', () => {});\n",
        ),
        encoding="utf-8",
    )

    code = main(["pr-body", str(body), str(diff), str(_write_collected(tmp_path))])

    out = capsys.readouterr().out
    assert code == 1
    assert "PLAN-1 ドロップで入る(足した・変えた)" in out
    assert "PLAN-3 準備中と出す(消した)" in out


def test_足した変えた消したテストが無ければ通す(
    tmp_path: Path, capsys: pytest.CaptureFixture[str]
) -> None:
    """PR-BODY-12

    構成や文書だけの PR に、書くことの無い節を求めない。
    """
    body = tmp_path / "body.md"
    body.write_text("なし\n", encoding="utf-8")
    diff = tmp_path / "branch.diff"
    diff.write_text(_diff("docs/a.md", "@@ -1 +1 @@\n-a\n+b\n"), encoding="utf-8")

    code = main(["pr-body", str(body), str(diff), str(_write_collected(tmp_path))])

    assert code == 0
    assert "照合するテストは無い" in capsys.readouterr().out
