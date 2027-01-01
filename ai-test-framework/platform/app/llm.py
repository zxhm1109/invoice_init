"""单模型网关 + OpenAI 兼容 / 本地 Ollama 适配器 + 确定性 Mock 模型 + 连通性实测。

- 支持在 Web 工作台「本地设置」页直接修改模型提供方 / base_url / api_key / model_name，热生效无需重启；
- 支持本地 Ollama（provider='ollama'，默认 http://127.0.0.1:11434/v1，无需 api_key）及任意 OpenAI 兼容接口；
- 未配置真实模型时自动安全回退 MockModel，保持零外部依赖与 100% 确定性单测兼容。
"""
from __future__ import annotations

import json
import re
import time
import urllib.request
from typing import Any, Dict, Optional, Tuple

from . import prompts, settings

MODEL_ROLES = ("requirement_parse", "plan", "generate", "repair_diagnose")


def default_candidate(payload: dict) -> dict:
    """默认候选：按类型产出可通过全部内置门禁的用例+脚本（真实指标由后续执行器回填）。"""
    ttype = payload.get("task_type", "api")
    tid = payload.get("task_id", "T")
    case = {
        "id": f"TC-{tid}-001",
        "title": "默认生成用例",
        "precondition": "环境可用，必要数据可自建",
        "steps": ["执行主流程"],
        "expected": "返回成功且断言通过",
        "priority": payload.get("priority", "P1"),
        "source": "generated",
    }
    base = {
        "case_id": case["id"],
        "case": case,
        "version": 1,
        "allowed_scope": ["script"],
        "touched": ["script"],
    }
    if ttype == "ut":
        base.update(
            framework="pytest",
            code="def test_ok():\n    assert True\n",
            meta={
                "build_ok": True,
                "passed": True,
                "flaky_runs": 0,
                "coverage_delta": 0.1,
                "mutation_kill_rate": 0.8,
            },
        )
    elif ttype == "api":
        base.update(
            framework="requests",
            code="def test_api():\n    resp = client.get('/x')\n    assert resp.status_code == 200\n",
            meta={"contract_match": True, "self_contained": True, "business_fields": ["status_code"]},
        )
    elif ttype == "ai":
        base.update(
            framework="ai-eval",
            code="def test_ai_eval():\n    assert score >= 0.8\n",
            meta={
                "assertions": [{"op": "gte", "expr": "agent_trace.score >= 0.8", "expected": True}],
                "facts": [{"id": "F-001", "statement": "执行 AI 轨迹确定性评测"}],
                "open_questions": [],
                "agent_trace": {
                    "steps": [{"tool": "query_order", "args": {"order_id": "ORD-1"}, "output": "status=paid"}],
                    "final_answer": "订单 ORD-1 状态为 paid",
                },
                "agent_expected": {
                    "required_tools": ["query_order"],
                    "forbidden_tools": ["delete_db"],
                    "ordered_tools": ["query_order"],
                    "argument_fidelity": {"query_order": {"order_id": "ORD-1"}},
                    "max_steps": 3,
                    "require_grounded_in_tools": True,
                },
            },
        )
    else:
        base.update(
            framework="playwright",
            code="async def test_ui(page):\n    await page.click('[data-testid=\"login-btn\"]')\n",
            meta={
                "snapshot_locs": ["[data-testid=\"login-btn\"]", "input[name='user']"],
                "locators": ["[data-testid=\"login-btn\"]"],
                "self_heal": False,
                "self_heal_confidence": 0.0,
            },
        )
    return base


class MockModel:
    """确定性 mock：behavior 可按角色覆盖（值或 callable(payload)），tokens 用于预算测试。"""

    def __init__(self, behavior=None, tokens: int = 10):
        self.behavior = behavior or {}
        self.tokens = tokens
        self.calls = []

    def complete(self, role: str, payload: dict):
        if role not in MODEL_ROLES:
            raise ValueError(f"ROLE_NOT_ALLOWED: {role}")
        self.calls.append(role)
        fn = self.behavior.get(role)
        if callable(fn):
            out = fn(payload)
        elif fn is not None:
            out = fn
        else:
            out = self._default(role, payload)
        return out, self.tokens

    @staticmethod
    def _default(role: str, payload: dict):
        if role == "requirement_parse":
            text = str(payload.get("text", ""))
            return {"summary": text[:200], "clarity": "clear" if text.strip() else "empty"}
        if role == "plan":
            return {"steps": ["design_case", "bind_script"], "case_count": 1}
        if role == "generate":
            return default_candidate(payload)
        if role == "repair_diagnose":
            cand = dict(payload.get("candidate") or {})
            meta = dict(cand.get("meta") or {})
            meta.update(
                {
                    "build_ok": True,
                    "passed": True,
                    "flaky_runs": 0,
                    "coverage_delta": max(float(meta.get("coverage_delta", 0) or 0), 0.1),
                    "mutation_kill_rate": max(float(meta.get("mutation_kill_rate", 0) or 0), 0.8),
                    "contract_match": True,
                    "self_contained": True,
                }
            )
            cand["meta"] = meta
            cand["code"] = str(cand.get("code") or "") + "\n# repaired"
            return cand
        raise ValueError(f"ROLE_NOT_ALLOWED: {role}")


def _extract_json_text(raw: str) -> Any:
    s = str(raw or "").strip()
    fence = re.search(r"```(?:json)?\s*([\s\S]*?)```", s, re.I)
    if fence:
        s = fence.group(1).strip()
    try:
        return json.loads(s)
    except json.JSONDecodeError:
        # 尝试提取首个 JSON 对象或数组
        for open_c, close_c in (("{", "}"), ("[", "]")):
            i, j = s.find(open_c), s.rfind(close_c)
            if i >= 0 and j > i:
                try:
                    return json.loads(s[i : j + 1])
                except json.JSONDecodeError:
                    pass
        raise ValueError(f"MODEL_OUTPUT_NOT_JSON: {s[:200]}")


class OpenAICompatibleModel:
    """标准库实现的 OpenAI-compatible Chat Completions 客户端（零三方 SDK 依赖，兼容 Ollama）。"""

    def __init__(self, base_url: str, api_key: str = "", model: str = "gpt-4o-mini", timeout: int = 30):
        self.base_url = (base_url or "http://127.0.0.1:11434/v1").rstrip("/")
        self.api_key = api_key
        self.model = model
        self.timeout = timeout
        self.calls = []

    def complete(self, role: str, payload: dict) -> Tuple[Dict[str, Any], int]:
        if role not in MODEL_ROLES:
            raise ValueError(f"ROLE_NOT_ALLOWED: {role}")
        self.calls.append(role)
        url = self.base_url if self.base_url.endswith("/chat/completions") else f"{self.base_url}/chat/completions"
        messages = [
            {"role": "system", "content": "你是严格的软件测试工程助手，必须只输出合法 JSON，不得包含多余解释。"},
            {"role": "user", "content": str(payload.get("prompt") or json.dumps(payload, ensure_ascii=False))},
        ]
        body = json.dumps({"model": self.model, "messages": messages, "temperature": 0}).encode("utf-8")
        headers = {"Content-Type": "application/json"}
        if self.api_key:
            headers["Authorization"] = f"Bearer {self.api_key}"
        req = urllib.request.Request(url, data=body, headers=headers, method="POST")
        with urllib.request.urlopen(req, timeout=self.timeout) as resp:
            data = json.loads(resp.read().decode("utf-8"))
        content = data["choices"][0]["message"]["content"]
        usage = data.get("usage") or {}
        tokens = int(usage.get("total_tokens") or max(1, len(content) // 2))
        parsed = _extract_json_text(content)
        return parsed, tokens


def build_default_model():
    """根据环境变量 + 本地设置动态构建模型实例（热生效，无需重启服务）。"""
    cfg = settings.get_effective_settings(mask_secrets=False)
    provider = cfg.get("model_provider", "mock")
    base_url = str(cfg.get("model_base_url") or "").strip()
    api_key = str(cfg.get("model_api_key") or "").strip()
    model_name = str(cfg.get("model_name") or "mock-model").strip()
    timeout = int(cfg.get("model_timeout", 30) or 30)

    if provider == "ollama":
        return OpenAICompatibleModel(
            base_url=base_url or "http://127.0.0.1:11434/v1",
            api_key=api_key,
            model=model_name if model_name != "mock-model" else "qwen2.5:7b",
            timeout=timeout,
        )
    if provider == "openai_compatible" and base_url:
        return OpenAICompatibleModel(base_url=base_url, api_key=api_key, model=model_name, timeout=timeout)
    if provider == "mock" and base_url and api_key:
        return OpenAICompatibleModel(base_url=base_url, api_key=api_key, model=model_name, timeout=timeout)
    return MockModel()


def test_model_connection(override: Optional[dict] = None) -> Dict[str, Any]:
    """测试当前或传入的模型配置连通性，返回延迟与响应预览（绝不回传 api_key）。"""
    cfg = settings.get_effective_settings(mask_secrets=False)
    if override and isinstance(override, dict):
        merged = dict(cfg)
        for k in ("model_provider", "model_base_url", "model_api_key", "model_name", "model_timeout"):
            if k in override and override[k] not in (None, "", "__KEEP__"):
                merged[k] = override[k]
        cfg = merged

    provider = str(cfg.get("model_provider") or "mock").lower()
    base_url = str(cfg.get("model_base_url") or "").strip()
    api_key = str(cfg.get("model_api_key") or "").strip()
    model_name = str(cfg.get("model_name") or "mock-model").strip()
    timeout = min(15, int(cfg.get("model_timeout", 15) or 15))

    t0 = time.perf_counter()
    if provider == "mock":
        m = MockModel()
        res, tok = m.complete("requirement_parse", {"text": "连通性自检 OK"})
        return {
            "ok": True,
            "provider": "mock",
            "model": "mock-model",
            "base_url": "",
            "latency_ms": round((time.perf_counter() - t0) * 1000, 2),
            "tokens": tok,
            "reply_preview": json.dumps(res, ensure_ascii=False),
            "error": "",
        }

    if provider == "ollama" and not base_url:
        base_url = "http://127.0.0.1:11434/v1"
    if not base_url:
        return {
            "ok": False,
            "provider": provider,
            "model": model_name,
            "base_url": base_url,
            "latency_ms": 0.0,
            "tokens": 0,
            "reply_preview": "",
            "error": "未填写 model_base_url（例如本地 Ollama http://127.0.0.1:11434/v1 或 OpenAI 兼容地址）",
        }

    try:
        client = OpenAICompatibleModel(
            base_url=base_url,
            api_key=api_key,
            model=model_name,
            timeout=timeout,
        )
        res, tok = client.complete("requirement_parse", {"text": "请返回合法 JSON：{\"ok\": true, \"ping\": \"pong\"}"})
        return {
            "ok": True,
            "provider": provider,
            "model": model_name,
            "base_url": base_url,
            "latency_ms": round((time.perf_counter() - t0) * 1000, 2),
            "tokens": tok,
            "reply_preview": json.dumps(res, ensure_ascii=False)[:300],
            "error": "",
        }
    except Exception as e:
        return {
            "ok": False,
            "provider": provider,
            "model": model_name,
            "base_url": base_url,
            "latency_ms": round((time.perf_counter() - t0) * 1000, 2),
            "tokens": 0,
            "reply_preview": "",
            "error": f"{type(e).__name__}: {e}",
        }


class ModelGateway:
    """统一单模型入口：白名单角色 + 版本化提示词，返回 (结果, token 数)。"""

    def __init__(self, model=None):
        self.model = model or build_default_model()

    def call(self, role: str, payload: dict):
        if role not in MODEL_ROLES:
            raise ValueError(f"ROLE_NOT_ALLOWED: {role}")
        prompt = prompts.render(role, payload)
        return self.model.complete(role, {"role": role, "prompt": prompt, **payload})
