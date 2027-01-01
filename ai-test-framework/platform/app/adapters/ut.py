"""UT 真实执行器：pytest 执行 + 连续5次稳定性 + trace 行覆盖 + AST 子树变异杀死率与存活变异体 diff。

对齐 Meta ACH (FSE 2025) 与 TestForge：
- 使用 Python AST 变异算子（AOR/ROR/BCR/UOR/CRN），跳过 docstring 与 raise 错误消息字符串，降低近等价变异体噪音；
- 记录存活变异体（surviving_mutants）及其最小语义 diff，作为弱预言机诊断与修复环反馈输入；
- 统计 falsifiable_kills（真实杀死的变异体数）；
- 针对单人 Windows 本地环境强制 UTF-8 子进程编码，杜绝中文日志乱码。
"""
from __future__ import annotations

import ast
import difflib
import json
import os
import re
import subprocess
import sys
from pathlib import Path

from .base import EnvironmentNotReady, ExecutionOutcome
from ..config import data_dir

FLAKY_RUNS = 5
MAX_MUTANTS_PER_FILE = 20
SAFE = re.compile(r"[^A-Za-z0-9._-]+")


def _work_dir(task_id: str, kind: str = "ut") -> Path:
    p = data_dir() / "work" / (SAFE.sub("_", str(task_id)) or "task") / kind
    p.mkdir(parents=True, exist_ok=True)
    return p


def _utf8_env(extra_pythonpath: str = "", extra_env: dict | None = None) -> dict:
    env = dict(os.environ)
    env["PYTHONUTF8"] = "1"
    env["PYTHONIOENCODING"] = "utf-8"
    if extra_pythonpath:
        env["PYTHONPATH"] = extra_pythonpath + (os.pathsep + env.get("PYTHONPATH", "") if env.get("PYTHONPATH") else "")
    if isinstance(extra_env, dict):
        for k, v in extra_env.items():
            if k is not None and v is not None:
                env[str(k)] = str(v)
    return env


_COVER_PROBE = r'''
import json, sys
targets = set(json.loads(sys.argv[1]))
covered = set()
def _tracer(frame, event, arg):
    if event == "line" and frame.f_code.co_filename in targets:
        covered.add(frame.f_lineno)
    return _tracer
sys.settrace(_tracer)
try:
    import pytest
    rc = int(pytest.main(["-q", "--no-header", "-p", "no:cacheprovider", "--noconftest", sys.argv[2]]))
except BaseException:
    rc = -1
finally:
    sys.settrace(None)
    with open(sys.argv[3], "w", encoding="utf-8") as f:
        json.dump({"rc": rc, "covered": sorted(covered)}, f)
'''

_MUTANT_BATCH_RUNNER = r'''
import gc, json, os, sys
work = os.path.abspath(sys.argv[1])
test_name = sys.argv[2]
plan = json.loads(open(sys.argv[3], encoding="utf-8").read())
out_path = sys.argv[4]
work_prefix = os.path.normcase(work)

def _purge_work_modules():
    for name, mod in list(sys.modules.items()):
        if name in ("__main__", "builtins"):
            continue
        f = getattr(mod, "__file__", None)
        if f and os.path.normcase(os.path.abspath(f)).startswith(work_prefix):
            sys.modules.pop(name, None)
    gc.collect()

import pytest
results = {}
for idx, item in enumerate(plan):
    target = item["file"]
    orig = item["orig"]
    mut = item["mutated"]
    with open(target, "w", encoding="utf-8") as fh:
        fh.write(mut)
    _purge_work_modules()
    try:
        rc = int(pytest.main(["-q", "--no-header", "-p", "no:cacheprovider", "--noconftest", test_name]))
    except BaseException:
        rc = 1
    finally:
        with open(target, "w", encoding="utf-8") as fh:
            fh.write(orig)
    results[str(idx)] = rc
with open(out_path, "w", encoding="utf-8") as fh:
    json.dump(results, fh)
'''


def _executable_lines(code: str) -> set[int]:
    tree = ast.parse(code)
    lines = set()
    for node in ast.walk(tree):
        if isinstance(node, ast.stmt) and not (
            isinstance(node, ast.Expr) and isinstance(node.value, ast.Constant) and isinstance(node.value.value, str)
        ):
            lines.add(node.lineno)
    return lines


# ---------- AST 子树变异算子（AOR / ROR / BCR / UOR / CRN） ----------

_BINOP_SWAPS = {
    ast.Add: ast.Sub,
    ast.Sub: ast.Add,
    ast.Mult: ast.FloorDiv,
    ast.Div: ast.Mult,
}

_CMPOP_SWAPS = {
    ast.Eq: ast.NotEq,
    ast.NotEq: ast.Eq,
    ast.Lt: ast.LtE,
    ast.LtE: ast.Lt,
    ast.Gt: ast.GtE,
    ast.GtE: ast.Gt,
}

BOOLOP_SWAPS = {
    ast.And: ast.Or,
    ast.Or: ast.And,
}


class _SingleMutation(ast.NodeTransformer):
    """对目标 target_index 处的可执行 AST 节点实施单次确定性变异。"""

    def __init__(self, target_index: int):
        self.target_index = target_index
        self.seen = 0
        self.applied_desc = ""

    def _hit(self) -> bool:
        idx = self.seen
        self.seen += 1
        return idx == self.target_index

    def visit_BinOp(self, node: ast.BinOp):
        self.generic_visit(node)
        op_cls = type(node.op)
        if op_cls in _BINOP_SWAPS and self._hit():
            new_op = _BINOP_SWAPS[op_cls]()
            self.applied_desc = f"AOR:{op_cls.__name__}->{type(new_op).__name__}@L{getattr(node, 'lineno', 0)}"
            return ast.copy_location(ast.BinOp(left=node.left, op=new_op, right=node.right), node)
        return node

    def visit_Compare(self, node: ast.Compare):
        self.generic_visit(node)
        if len(node.ops) == 1 and type(node.ops[0]) in _CMPOP_SWAPS and self._hit():
            old_cls = type(node.ops[0])
            new_op = _CMPOP_SWAPS[old_cls]()
            self.applied_desc = f"ROR:{old_cls.__name__}->{type(new_op).__name__}@L{getattr(node, 'lineno', 0)}"
            return ast.copy_location(
                ast.Compare(left=node.left, ops=[new_op], comparators=node.comparators),
                node,
            )
        return node

    def visit_BoolOp(self, node: ast.BoolOp):
        self.generic_visit(node)
        op_cls = type(node.op)
        if op_cls in BOOLOP_SWAPS and self._hit():
            new_op = BOOLOP_SWAPS[op_cls]()
            self.applied_desc = f"BCR:{op_cls.__name__}->{type(new_op).__name__}@L{getattr(node, 'lineno', 0)}"
            return ast.copy_location(ast.BoolOp(op=new_op, values=node.values), node)
        return node

    def visit_UnaryOp(self, node: ast.UnaryOp):
        self.generic_visit(node)
        if isinstance(node.op, ast.Not) and self._hit():
            self.applied_desc = f"UOR:not_removed@L{getattr(node, 'lineno', 0)}"
            return node.operand
        return node

    def visit_If(self, node: ast.If):
        self.generic_visit(node)
        # 防止改写 if __name__ == "__main__"
        if isinstance(node.test, ast.Compare):
            return node
        if self._hit():
            self.applied_desc = f"CRN:cond_negated@L{getattr(node, 'lineno', 0)}"
            return ast.copy_location(
                ast.If(
                    test=ast.UnaryOp(op=ast.Not(), operand=node.test),
                    body=node.body,
                    orelse=node.orelse,
                ),
                node,
            )
        return node


def _unified_diff_summary(orig: str, mutated: str) -> str:
    lines = [
        ln for ln in difflib.unified_diff(orig.splitlines(), mutated.splitlines(), lineterm="", n=0)
        if (ln.startswith("+") or ln.startswith("-")) and not ln.startswith("+++") and not ln.startswith("---")
    ]
    return " | ".join(lines[:4])


def _mutants(code: str, max_mutants: int = MAX_MUTANTS_PER_FILE) -> list[tuple[str, str, str]]:
    """AST 变异生成，返回 [(mutated_code, operator_desc, semantic_diff)]；AST 无位点时回退到基础算子。"""
    out: list[tuple[str, str, str]] = []
    try:
        tree = ast.parse(code)
        n_slots = 0
        for node in ast.walk(tree):
            if isinstance(node, ast.BinOp) and type(node.op) in _BINOP_SWAPS:
                n_slots += 1
            elif isinstance(node, ast.Compare) and len(node.ops) == 1 and type(node.ops[0]) in _CMPOP_SWAPS:
                if not (isinstance(node.left, ast.Name) and node.left.id == "__name__"):
                    n_slots += 1
            elif isinstance(node, ast.BoolOp) and type(node.op) in BOOLOP_SWAPS:
                n_slots += 1
            elif isinstance(node, ast.UnaryOp) and isinstance(node.op, ast.Not):
                n_slots += 1
            elif isinstance(node, ast.If) and not (
                isinstance(node.test, ast.Compare) and isinstance(node.test.left, ast.Name) and node.test.left.id == "__name__"
            ):
                n_slots += 1

        seen_codes = {code}
        for idx in range(min(n_slots, max_mutants)):
            mutator = _SingleMutation(idx)
            new_tree = mutator.visit(ast.parse(code))
            if not mutator.applied_desc:
                continue
            ast.fix_missing_locations(new_tree)
            mutated_code = ast.unparse(new_tree)
            if mutated_code in seen_codes:
                continue
            seen_codes.add(mutated_code)
            diff_str = _unified_diff_summary(code, mutated_code)
            out.append((mutated_code, mutator.applied_desc, diff_str))
    except SyntaxError:
        pass

    if not out:
        for old, new in [(" == ", " != "), (" > ", " >= "), (" < ", " <= "), (" + ", " - ")]:
            if old in code:
                mutated_code = code.replace(old, new, 1)
                out.append((mutated_code, f"{old.strip()}→{new.strip()}", _unified_diff_summary(code, mutated_code)))
    return out


class PyTestAdapter:
    name = "pytest"

    def precheck(self, state: dict) -> list[str]:
        problems = []
        try:
            subprocess.run(
                [sys.executable, "-m", "pytest", "--version"],
                capture_output=True,
                encoding="utf-8",
                errors="replace",
                timeout=15,
                check=True,
            )
        except Exception:
            problems.append("pytest 不可用")
        inp = state.get("input") or {}
        if not inp.get("target_source") and not inp.get("local_file_path"):
            problems.append("未提供 input.target_source 或 input.local_file_path，无法执行真实 UT 闭环")
        return problems

    def _run_pytest(self, work: Path, test_file: Path, extra_env: dict | None = None):
        env = _utf8_env(str(work), extra_env)
        r = subprocess.run(
            [sys.executable, "-m", "pytest", "-q", "--no-header", "-p", "no:cacheprovider", "--noconftest", str(test_file.name)],
            cwd=str(work),
            env=env,
            capture_output=True,
            encoding="utf-8",
            errors="replace",
            timeout=60,
        )
        return r.returncode, ((r.stdout or "") + (r.stderr or ""))[-2000:]

    def run(self, candidate: dict, state: dict) -> ExecutionOutcome:
        inp = state.get("input") or {}
        extra_env = inp.get("env_vars") if isinstance(inp.get("env_vars"), dict) else None
        work = _work_dir(state.get("task_id", "?"))
        sources = dict(inp.get("target_source") or {})
        if not sources and inp.get("local_file_path"):
            from ..local_workspace import read_python_file
            loaded = read_python_file(inp.get("local_project_root") or inp.get("project_dir") or "", inp.get("local_file_path"))
            sources[loaded["filename"]] = loaded["code"]
        target_files: dict[Path, str] = {}
        for name, code in sources.items():
            rel = SAFE.sub("_", name)
            if not rel.endswith(".py"):
                rel += ".py"
            p = work / rel
            p.write_text(code, encoding="utf-8")
            target_files[p] = code

        test_name = "test_" + (SAFE.sub("_", candidate.get("case_id") or "case")) + ".py"
        test_file = work / test_name
        test_code = str(candidate.get("code") or "")
        test_file.write_text(test_code, encoding="utf-8")

        # Layer 1: Build（真实编译）
        try:
            for p in list(target_files) + [test_file]:
                compile(p.read_text(encoding="utf-8"), str(p), "exec")
            build_ok = True
        except SyntaxError as e:
            return ExecutionOutcome(
                "code_error", "code_error", stack=f"SyntaxError: {e}",
                metrics={"build_ok": False, "passed": False, "flaky_runs": 0,
                         "coverage_delta": 0, "mutation_kill_rate": 0,
                         "mutants_total": 0, "mutants_killed": 0, "falsifiable_kills": 0, "surviving_mutants": []},
            )

        # Layer 2: Pass（真实 pytest）
        rc, log = self._run_pytest(work, test_file, extra_env)
        passed = rc == 0

        # Layer 3: Flakiness（默认连续 5 次结果一致性，可经 input.flaky_checks 覆盖）
        checks = max(1, min(FLAKY_RUNS, int((state.get("input") or {}).get("flaky_checks", FLAKY_RUNS))))
        flaky_runs = 0
        for _ in range(checks - 1):
            rc_i, _ = self._run_pytest(work, test_file, extra_env)
            if (rc_i == 0) != passed:
                flaky_runs += 1

        # Layer 4a: Coverage 增量（标准库 trace 真实行覆盖）
        probe = work / "_cover_probe.py"
        probe.write_text(_COVER_PROBE, encoding="utf-8")
        out_file = work / "_cover.json"
        subprocess.run(
            [sys.executable, str(probe), json.dumps([str(p.resolve()) for p in target_files]), str(test_file), str(out_file)],
            cwd=str(work),
            env=_utf8_env(str(work), extra_env),
            capture_output=True,
            encoding="utf-8",
            errors="replace",
            timeout=90,
            check=False,
        )
        covered, total = set(), set()
        if out_file.exists():
            data = json.loads(out_file.read_text(encoding="utf-8"))
            covered = set(data.get("covered") or [])
        for code in target_files.values():
            total |= _executable_lines(code)
        coverage_delta = round(len(covered & total) / len(total), 4) if total else 0.0

        # Layer 4b: AST 子树变异杀死率 + 存活变异体最小语义 diff
        max_mut = int(inp.get("max_mutants", MAX_MUTANTS_PER_FILE))
        mutants = []
        for p, orig in target_files.items():
            for m, desc, diff_str in _mutants(orig, max_mutants=max_mut):
                mutants.append((p, orig, m, desc, diff_str))
        killed = 0
        surviving_mutants = []
        if passed and mutants:
            batch_rcs: dict[str, int] | None = None
            if len(mutants) >= 3:
                try:
                    runner_py = work / "_mutant_batch.py"
                    plan_json = work / "_mutant_plan.json"
                    out_json = work / "_mutant_out.json"
                    runner_py.write_text(_MUTANT_BATCH_RUNNER, encoding="utf-8")
                    plan_payload = [
                        {"file": str(p), "orig": orig, "mutated": m}
                        for p, orig, m, _desc, _diff in mutants
                    ]
                    plan_json.write_text(json.dumps(plan_payload, ensure_ascii=False), encoding="utf-8")
                    if out_json.exists():
                        out_json.unlink()
                    r_batch = subprocess.run(
                        [sys.executable, str(runner_py), str(work.resolve()), str(test_file.name), str(plan_json), str(out_json)],
                        cwd=str(work),
                        env=_utf8_env(str(work), extra_env),
                        capture_output=True,
                        encoding="utf-8",
                        errors="replace",
                        timeout=60,
                        check=False,
                    )
                    if r_batch.returncode == 0 and out_json.exists():
                        batch_rcs = json.loads(out_json.read_text(encoding="utf-8"))
                    else:
                        # 回退前确保原文件完整恢复
                        for p, orig in target_files.items():
                            p.write_text(orig, encoding="utf-8")
                except Exception:
                    for p, orig in target_files.items():
                        p.write_text(orig, encoding="utf-8")
                    batch_rcs = None

            for idx, (p, orig, m, desc, diff_str) in enumerate(mutants):
                if batch_rcs is not None and str(idx) in batch_rcs:
                    rc_m = int(batch_rcs[str(idx)])
                else:
                    p.write_text(m, encoding="utf-8")
                    try:
                        rc_m, _ = self._run_pytest(work, test_file, extra_env)
                    finally:
                        p.write_text(orig, encoding="utf-8")
                if rc_m != 0:
                    killed += 1
                else:
                    surviving_mutants.append({
                        "file": p.name,
                        "operator": desc,
                        "semantic_diff": diff_str,
                    })
        mutation_rate = round(killed / len(mutants), 4) if mutants else (1.0 if passed else 0.0)

        metrics = {
            "build_ok": build_ok,
            "passed": passed,
            "flaky_runs": flaky_runs,
            "coverage_delta": coverage_delta,
            "mutation_kill_rate": mutation_rate,
            "flaky_checks": checks,
            "mutants_total": len(mutants),
            "mutants_killed": killed,
            "falsifiable_kills": killed,
            "surviving_mutants": surviving_mutants,
        }
        log_file = work / "last-exec.log"
        log_file.write_text(log, encoding="utf-8")
        status = "pass" if passed else "code_error"
        return ExecutionOutcome(
            status=status,
            failure_class=status,
            log_ref=str(log_file),
            detail={"covered_lines": len(covered & total), "total_lines": len(total), "surviving_mutants": surviving_mutants},
            metrics=metrics,
            assertion_diff="" if passed else log[-500:],
        )
