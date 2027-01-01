"""单人本地配置与运行参数管理（零重启热生效，API Key 严格脱敏且绝不写入日志）。

配置优先级：
1. 环境变量（AITF_LLM_* / PLATFORM_MODEL_* / PLATFORM_DATA_DIR）——最高优先级，便于 CI 或临时覆盖；
2. 本地持久化配置（SQLite local_setting + <data_dir>/local-config.json）；
3. 内置安全默认值（Mock 模型 + 确定性执行，零外部依赖即可开箱使用）。
"""
from __future__ import annotations

import json
import os
import re
import tempfile
from pathlib import Path
from typing import Any, Dict, Optional

from . import db
from .config import DEFAULT_TOKEN_BUDGET, data_dir

CONFIG_FILE_NAME = "local-config.json"
CONFIG_DB_KEY = "local_config"

VALID_PROVIDERS = ("mock", "openai_compatible", "ollama")
VALID_EXEC_MODES = ("mock", "real")
VALID_GEN_MODES = ("rules", "model")

DEFAULT_SETTINGS: Dict[str, Any] = {
    "model_provider": "mock",
    "model_base_url": "",
    "model_api_key": "",
    "model_name": "mock-model",
    "model_timeout": 30,
    "default_execution_mode": "mock",
    "default_generation_mode": "rules",
    "default_project_root": "",
    "aitf_roots": [],
    "token_budget": dict(DEFAULT_TOKEN_BUDGET),
    "cost_regression_threshold": 0.15,
    "ui_locator_health_min": 65.0,
    "judge_min_kappa": 0.60,
}


def config_path() -> Path:
    return data_dir() / CONFIG_FILE_NAME


def _mask_key(key: str) -> str:
    s = str(key or "").strip()
    if not s:
        return ""
    if len(s) <= 8:
        return "***"
    return f"{s[:3]}***{s[-4:]}"


def _read_file_config() -> Dict[str, Any]:
    p = config_path()
    if p.exists():
        try:
            raw = json.loads(p.read_text(encoding="utf-8"))
            if isinstance(raw, dict):
                return raw
        except Exception:
            return {}
    return {}


def _write_file_config(cfg: Dict[str, Any]) -> None:
    p = config_path()
    p.parent.mkdir(parents=True, exist_ok=True)
    fd, tmp = tempfile.mkstemp(dir=p.parent, suffix=".tmp")
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as f:
            json.dump(cfg, f, ensure_ascii=False, indent=2)
        os.replace(tmp, p)
    except BaseException:
        if os.path.exists(tmp):
            os.unlink(tmp)
        raise


def _load_saved() -> Dict[str, Any]:
    saved = db.get_setting(CONFIG_DB_KEY)
    if not isinstance(saved, dict):
        saved = _read_file_config()
    merged = dict(DEFAULT_SETTINGS)
    merged["token_budget"] = dict(DEFAULT_TOKEN_BUDGET)
    for k, v in (saved or {}).items():
        if k == "token_budget" and isinstance(v, dict):
            tb = dict(DEFAULT_TOKEN_BUDGET)
            for tk, tv in v.items():
                if tk in DEFAULT_TOKEN_BUDGET:
                    tb[tk] = int(tv)
            merged["token_budget"] = tb
        elif k in DEFAULT_SETTINGS:
            merged[k] = v
    return merged


def _env_overrides() -> Dict[str, str]:
    out: Dict[str, str] = {}
    prov = os.environ.get("AITF_LLM_PROVIDER") or os.environ.get("PLATFORM_MODEL_PROVIDER")
    base = os.environ.get("AITF_LLM_BASE_URL") or os.environ.get("PLATFORM_MODEL_BASE_URL")
    key = os.environ.get("AITF_LLM_API_KEY") or os.environ.get("PLATFORM_MODEL_API_KEY")
    model = os.environ.get("AITF_LLM_MODEL") or os.environ.get("PLATFORM_MODEL_NAME")
    if prov:
        out["model_provider"] = prov
    if base:
        out["model_base_url"] = base
    if key:
        out["model_api_key"] = key
    if model:
        out["model_name"] = model
    return out


def get_effective_settings(mask_secrets: bool = False) -> Dict[str, Any]:
    """返回当前生效配置（可选对 api_key 脱敏）与各字段来源。"""
    cfg = _load_saved()
    env_ov = _env_overrides()
    sources: Dict[str, str] = {}
    for k in ("model_provider", "model_base_url", "model_api_key", "model_name"):
        if k in env_ov:
            cfg[k] = env_ov[k]
            sources[k] = "env"
        else:
            sources[k] = "local-file"

    # 兼容规范化 provider 别名
    prov = str(cfg.get("model_provider") or "mock").strip().lower()
    if prov in ("openai", "openai_compatible", "http"):
        prov = "openai_compatible"
    elif prov == "ollama":
        prov = "ollama"
    elif prov == "mock" and cfg.get("model_base_url") and cfg.get("model_api_key"):
        prov = "openai_compatible"
    else:
        prov = "mock"
    cfg["model_provider"] = prov

    if mask_secrets:
        key_val = str(cfg.get("model_api_key") or "")
        cfg["model_api_key_masked"] = _mask_key(key_val)
        cfg["has_api_key"] = bool(key_val.strip())
        cfg["model_api_key"] = ""
    cfg["sources"] = sources
    cfg["data_dir"] = str(data_dir().resolve())
    cfg["config_file"] = str(config_path().resolve())
    return cfg


def token_budget_for(task_type: str) -> int:
    eff = get_effective_settings(mask_secrets=False)
    tb = eff.get("token_budget") or DEFAULT_TOKEN_BUDGET
    return int(tb.get(task_type, DEFAULT_TOKEN_BUDGET.get(task_type, 15000)))


def update_settings(patch: Dict[str, Any]) -> Dict[str, Any]:
    """校验并更新本地配置（返回脱敏后的最新生效配置）。"""
    if not isinstance(patch, dict):
        raise ValueError("SETTINGS_MUST_BE_OBJECT")
    cur = _load_saved()

    if "model_provider" in patch and patch["model_provider"] is not None:
        prov = str(patch["model_provider"]).strip().lower()
        if prov in ("openai", "http"):
            prov = "openai_compatible"
        if prov not in VALID_PROVIDERS:
            raise ValueError(f"INVALID_MODEL_PROVIDER: 仅支持 {', '.join(VALID_PROVIDERS)}")
        cur["model_provider"] = prov

    if "model_base_url" in patch and patch["model_base_url"] is not None:
        url = str(patch["model_base_url"]).strip()
        if url and not re.match(r"^https?://", url, re.I):
            raise ValueError("INVALID_MODEL_BASE_URL: 必须以 http:// 或 https:// 开头")
        cur["model_base_url"] = url

    if "model_api_key" in patch and patch["model_api_key"] is not None:
        new_key = str(patch["model_api_key"]).strip()
        # 特殊标记 "__KEEP__" 或空字符串且用户明确要求保留时不覆盖已有密钥；传 "__CLEAR__" 清空
        if new_key == "__CLEAR__":
            cur["model_api_key"] = ""
        elif new_key and new_key != "__KEEP__":
            cur["model_api_key"] = new_key

    if "model_name" in patch and patch["model_name"] is not None:
        name = str(patch["model_name"]).strip()
        cur["model_name"] = name or ("mock-model" if cur["model_provider"] == "mock" else "qwen2.5:7b")

    if "model_timeout" in patch and patch["model_timeout"] is not None:
        tmo = int(patch["model_timeout"])
        if not (1 <= tmo <= 300):
            raise ValueError("INVALID_MODEL_TIMEOUT: 需在 1..300 秒之间")
        cur["model_timeout"] = tmo

    if "default_execution_mode" in patch and patch["default_execution_mode"] is not None:
        em = str(patch["default_execution_mode"]).strip().lower()
        if em not in VALID_EXEC_MODES:
            raise ValueError(f"INVALID_EXECUTION_MODE: 仅支持 {', '.join(VALID_EXEC_MODES)}")
        cur["default_execution_mode"] = em

    if "default_generation_mode" in patch and patch["default_generation_mode"] is not None:
        gm = str(patch["default_generation_mode"]).strip().lower()
        if gm not in VALID_GEN_MODES:
            raise ValueError(f"INVALID_GENERATION_MODE: 仅支持 {', '.join(VALID_GEN_MODES)}")
        cur["default_generation_mode"] = gm

    if "default_project_root" in patch and patch["default_project_root"] is not None:
        cur["default_project_root"] = str(patch["default_project_root"]).strip()

    if "aitf_roots" in patch and patch["aitf_roots"] is not None:
        if not isinstance(patch["aitf_roots"], list):
            raise ValueError("INVALID_AITF_ROOTS: 必须是目录路径列表")
        cur["aitf_roots"] = [str(x).strip() for x in patch["aitf_roots"] if str(x).strip()]

    if "token_budget" in patch and isinstance(patch["token_budget"], dict):
        tb = dict(cur.get("token_budget") or DEFAULT_TOKEN_BUDGET)
        for k, v in patch["token_budget"].items():
            if k in DEFAULT_TOKEN_BUDGET:
                iv = int(v)
                if iv < 100 or iv > 2_000_000:
                    raise ValueError(f"INVALID_TOKEN_BUDGET({k}): 需在 100..2000000 之间")
                tb[k] = iv
        cur["token_budget"] = tb

    if "cost_regression_threshold" in patch and patch["cost_regression_threshold"] is not None:
        th = float(patch["cost_regression_threshold"])
        if not (0.01 <= th <= 5.0):
            raise ValueError("INVALID_COST_REGRESSION_THRESHOLD: 需在 0.01..5.0 之间")
        cur["cost_regression_threshold"] = th

    if "ui_locator_health_min" in patch and patch["ui_locator_health_min"] is not None:
        hm = float(patch["ui_locator_health_min"])
        if not (0.0 <= hm <= 100.0):
            raise ValueError("INVALID_UI_LOCATOR_HEALTH_MIN: 需在 0..100 之间")
        cur["ui_locator_health_min"] = hm

    if "judge_min_kappa" in patch and patch["judge_min_kappa"] is not None:
        jk = float(patch["judge_min_kappa"])
        if not (-1.0 <= jk <= 1.0):
            raise ValueError("INVALID_JUDGE_MIN_KAPPA: 需在 -1.0..1.0 之间")
        cur["judge_min_kappa"] = jk

    db.set_setting(CONFIG_DB_KEY, cur)
    _write_file_config(cur)
    return get_effective_settings(mask_secrets=True)


def reset_settings() -> Dict[str, Any]:
    cur = dict(DEFAULT_SETTINGS)
    cur["token_budget"] = dict(DEFAULT_TOKEN_BUDGET)
    db.set_setting(CONFIG_DB_KEY, cur)
    _write_file_config(cur)
    return get_effective_settings(mask_secrets=True)
