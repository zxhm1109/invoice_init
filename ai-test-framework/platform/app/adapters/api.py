"""API 真实执行器：前置自包含 + 真实 HTTP 串行请求 + 契约符合性 + 业务字段断言 + 失败分类（§4.2 / §5.4）。"""
from __future__ import annotations

import json
import time
from pathlib import Path

import httpx

from .base import ContractUnknown, EnvironmentNotReady, ExecutionOutcome, PreconditionFailed
from ..config import data_dir

OPS = {
    "eq": lambda a, b: a == b,
    "ne": lambda a, b: a != b,
    "gte": lambda a, b: a >= b,
    "lte": lambda a, b: a <= b,
    "contains": lambda a, b: str(b) in str(a),
    "exists": lambda a, b: (a is not None) == bool(b),
}


def _field(obj: dict, path: str):
    if path == "status_code":
        return obj.get("status_code")
    cur = obj.get("body")
    for part in path.replace("body.", "").split("."):
        if not isinstance(cur, dict) or part not in cur:
            return None
        cur = cur[part]
    return cur


class HttpApiAdapter:
    name = "httpx"

    def precheck(self, state: dict) -> list[str]:
        inp = state.get("input") or {}
        cand = (state.get("candidates") or [{}])[-1] if state.get("candidates") else {}
        req = cand.get("request") or {}
        problems = []
        if not req.get("url") and not inp.get("api_base_url"):
            problems.append("未提供 request.url 或 input.api_base_url")
        return problems

    def _send(self, client: httpx.Client, req: dict, base: str) -> dict:
        url = req.get("url") or ""
        if not url.startswith("http"):
            url = base.rstrip("/") + "/" + url.lstrip("/")
        try:
            r = client.request(
                req.get("method", "GET").upper(),
                url,
                headers=req.get("headers"),
                json=req.get("json"),
                params=req.get("params"),
                data=req.get("data"),
            )
        except (httpx.ConnectError, httpx.TimeoutException, httpx.NetworkError) as e:
            raise EnvironmentNotReady(f"依赖接口不可达: {url} ({type(e).__name__})") from e
        try:
            body = r.json()
        except Exception:
            body = r.text
        return {"status_code": r.status_code, "body": body}

    def run(self, candidate: dict, state: dict) -> ExecutionOutcome:
        inp = state.get("input") or {}
        base = str(inp.get("api_base_url") or "")
        timeout = float(inp.get("api_timeout", 5))
        work = data_dir() / "work" / str(state.get("task_id", "?")).replace("/", "_") / "api"
        work.mkdir(parents=True, exist_ok=True)
        log_file = work / "last-exec.json"
        records = []

        # 支持从本地 OpenAPI JSON 文件加载期望契约字段
        contract = dict(candidate.get("contract") or {})
        if not contract and inp.get("openapi_file"):
            from ..local_workspace import load_openapi_file
            loaded = load_openapi_file(inp.get("local_project_root") or "", inp.get("openapi_file"))
            ops = (loaded.get("contract") or {}).get("operations") or {}
            op_key = inp.get("operation_key")
            if op_key and op_key in ops:
                contract = {"fields": ops[op_key].get("response_fields") or [], "required": ops[op_key].get("required") or []}

        with httpx.Client(timeout=timeout) as client:
            # 前置自包含：用例通过真实 API 自建前置数据
            for step in candidate.get("precondition") or []:
                res = self._send(client, step, base)
                records.append({"phase": "precondition", **res})
                if res["status_code"] >= 400:
                    log_file.write_text(json.dumps(records, ensure_ascii=False), encoding="utf-8")
                    raise PreconditionFailed(f"前置建立失败: HTTP {res['status_code']} {str(res['body'])[:200]}")

            main = self._send(client, candidate.get("request") or {}, base)
            records.append({"phase": "main", **main})

        log_file.write_text(json.dumps(records, ensure_ascii=False), encoding="utf-8")
        body = main.get("body")
        allowed = contract.get("fields")
        unknown = []
        if allowed and isinstance(body, dict):
            unknown = sorted(set(body) - set(allowed))
        missing = []
        if contract.get("required") and isinstance(body, dict):
            missing = sorted(set(contract["required"]) - set(body))

        assertions = candidate.get("assertions") or []
        business_fields = [a["field"] for a in assertions if a.get("field") != "status_code"]
        metrics = {
            "contract_match": not unknown and not missing,
            "self_contained": True,
            "business_fields": business_fields,
            "unknown_fields": unknown,
        }
        if unknown:
            raise ContractUnknown(f"契约未观测字段: {','.join(unknown)}")
        if missing:
            return ExecutionOutcome(
                "code_error", "code_error", log_ref=str(log_file),
                detail={"contract_missing": missing},
                metrics=metrics,
                assertion_diff=f"响应缺少契约必填字段: {','.join(missing)}",
            )

        diffs = []
        for a in assertions:
            field, op, expected = a.get("field"), a.get("op", "eq"), a.get("value")
            actual = _field(main, field)
            if op not in OPS or not OPS[op](actual, expected):
                diffs.append(f"{field}: 期望 {expected}({op})，实际 {actual}")
        if diffs:
            return ExecutionOutcome(
                "code_error", "code_error", log_ref=str(log_file),
                detail={"assertions": assertions, "response": main},
                metrics=metrics,
                assertion_diff="; ".join(diffs),
            )
        return ExecutionOutcome("pass", "pass", log_ref=str(log_file),
                                detail={"response": main}, metrics=metrics,
                                duration_ms=0.0)
