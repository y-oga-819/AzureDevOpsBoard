"""PR の本文に、このブランチで足した・変えた・消したテストの ID が全部出ているかを照合する。

本文の「テストで保証している振る舞い」は、AI が計画から写して書く(docs/pull_request_template.md)。
写し漏れた振る舞いは、人間から見ると無いのと同じになるので、ID の書き漏れだけを機械で止める。
テスト名の文言は照合しない(言い換えてよい)。

- 足した・変えたテスト: 今のテストのうち、行の範囲(収集結果の lines)に差分で足した行がある、
  または範囲の中の行を消したもの
  (空行とコメントだけの行は数えない)
- 消したテスト: テストのファイルで消した行の、文字列の始めにある ID のうち、
  今のテストのどこにも無いもの
差分は `git diff` の出力を受け取る(前後の行はあってもなくてもよい)。
-U0 は、同じ行が続くところで足した行の位置を前にずらすことがある(閉じ括弧が同じテストの続きなど)。
前後の行を付けた方がずれにくいので、pr-check-body は既定の 3 行で取る。
"""

from __future__ import annotations

import re
from dataclasses import dataclass, field

from aidd_spec.spec import SpecItem

CHANGED = "足した・変えた"
DELETED = "消した"

_ID = r"[A-Z][A-Z0-9]*(?:-[A-Z][A-Z0-9]*)*-\d+"
# テスト ID は、テスト名・it.each の id・docstring の 1 行目のどれも文字列の始めに書く
# (docs/testing-strategy.md 5 章)
_ID_AT_STRING_START = re.compile(
    r"(?:\"\"\"|['\"`])(?P<id>" + _ID + r")(?=[\s'\"`]|$)(?P<rest>[^'\"`]*)"
)
_TEST_FILE = re.compile(r"(\.(test|spec)\.[cm]?[jt]sx?$)|((^|/)test_[^/]*\.py$)|(_test\.py$)")
_HUNK = re.compile(r"^@@ -\d+(?:,\d+)? \+(?P<start>\d+)(?:,(?P<count>\d+))? @@")
_HTML_COMMENT = re.compile(r"<!--.*?-->", re.DOTALL)


@dataclass
class FileChange:
    """1 ファイル分の差分。行の番号は今(HEAD)の側で数える。"""

    added: set[int] = field(default_factory=set)
    # 消すだけの塊の位置。n は「今の n 行目の後ろで消した」(0 はファイルの先頭)
    gaps: set[int] = field(default_factory=set)
    removed: list[str] = field(default_factory=list)


@dataclass(frozen=True)
class ChangedTest:
    test_id: str
    name: str
    kind: str  # CHANGED | DELETED


_COMMENT_PREFIXES = ("//", "#", "/*", "*")


def _trivial(line: str) -> bool:
    """空行とコメントだけの行。// why: の書き直しなどは、テストが保証する振る舞いを変えない。"""
    stripped = line.strip()
    return not stripped or stripped.startswith(_COMMENT_PREFIXES)


def parse_diff(text: str) -> dict[str, FileChange]:
    """`git diff` の出力を、今の側のパスごとの FileChange にする。

    消したファイルは元のパスで持つ。
    """
    changes: dict[str, FileChange] = {}
    old_path = ""
    current: FileChange | None = None
    # ファイルの見出し(--- と +++)を読んでいる間か。
    # 塊の中の「--- 」で始まる行(消した「-- 」の行)と区別する
    in_header = False
    line_no = 0
    for line in text.splitlines():
        if line.startswith("diff --git "):
            current = None
            in_header = True
            continue
        if in_header and line.startswith("--- "):
            old_path = line[4:].removeprefix("a/")
            continue
        if in_header and line.startswith("+++ "):
            new_path = line[4:]
            path = old_path if new_path == "/dev/null" else new_path.removeprefix("b/")
            current = changes.setdefault(path, FileChange())
            continue
        hunk = _HUNK.match(line)
        if hunk:
            in_header = False
        if current is None or in_header:
            continue
        if hunk:
            # 今の側の行数が 0 の塊(消すだけ。-U0)は、始めの番号が「この行の後ろで消した」を指す
            line_no = int(hunk["start"]) + (1 if hunk["count"] == "0" else 0)
            continue
        if line.startswith("+"):
            if not _trivial(line[1:]):
                current.added.add(line_no)
            line_no += 1
        elif line.startswith("-"):
            current.removed.append(line[1:])
            if not _trivial(line[1:]):
                current.gaps.add(line_no - 1)
        elif line.startswith(" "):
            line_no += 1
    return changes


def _repo_path(item: SpecItem) -> str:
    # 収集結果のパスはコンポーネント(server/ など)からの相対。
    # コンポーネントの名前はディレクトリと同じにする(spec-collect の AIDD_SPEC_COMPONENT)
    return f"{item.component}/{item.path}"


def _touched(item: SpecItem, change: FileChange) -> bool:
    for start, end in item.lines:
        if any(start <= n <= end for n in change.added):
            return True
        # n 行目と n+1 行目の間で消した。両方が範囲の中なら、テストの中の行を消した
        if any(start <= n < end for n in change.gaps):
            return True
    return False


def changed_tests(items: list[SpecItem], changes: dict[str, FileChange]) -> list[ChangedTest]:
    found: list[ChangedTest] = []
    seen: set[str] = set()
    for item in items:
        change = changes.get(_repo_path(item))
        if item.test_id is None or change is None or item.test_id in seen:
            continue
        if _touched(item, change):
            seen.add(item.test_id)
            found.append(ChangedTest(item.test_id, item.name, CHANGED))

    current_ids = {item.test_id for item in items if item.test_id is not None}
    for path, change in changes.items():
        if not _TEST_FILE.search(path):
            continue
        for line in change.removed:
            for match in _ID_AT_STRING_START.finditer(line):
                test_id = match["id"]
                if test_id in current_ids or test_id in seen:
                    continue
                seen.add(test_id)
                found.append(ChangedTest(test_id, match["rest"].strip(), DELETED))
    return found


def _numbers(listed: str, prefix: str) -> set[int]:
    """「1、2、3」「10〜16」「1〜4、6」の形の番号の並びを、番号の集まりにする。"""
    found: set[int] = set()
    for item in re.split(r"\s*[、,，]\s*", listed):
        bounds = re.split(r"\s*[〜~～]\s*(?:" + re.escape(prefix) + "-)?", item)
        low, high = int(bounds[0]), int(bounds[-1])
        found.update(range(low, high + 1))
    return found


def mentioned(test_id: str, body: str) -> bool:
    """本文に ID が出ているか。

    前後が ID の一部(X-12 の中の X-1 など)なら出たことにしない。
    並べた書き方(X-1、2、3)と範囲の書き方(X-1〜3、X-1〜X-3)は、中の ID を全部出たことにする。
    """
    prefix, number = test_id.rsplit("-", 1)
    item = r"\d+(?:\s*[〜~～]\s*(?:" + re.escape(prefix) + r"-)?\d+)?"
    listed = re.compile(
        r"(?<![A-Za-z0-9-])" + re.escape(prefix) + "-"
        rf"(?P<listed>{item}(?:\s*[、,，]\s*{item})*)(?![0-9])"
    )
    return any(int(number) in _numbers(m["listed"], prefix) for m in listed.finditer(body))


def missing(tests: list[ChangedTest], body: str) -> list[ChangedTest]:
    """本文に ID が出ていないテスト。

    HTML のコメントは PR の画面に出ないので、取り除いてから探す。
    """
    visible = _HTML_COMMENT.sub("", body)
    return [t for t in tests if not mentioned(t.test_id, visible)]
