"""平台配置：单人本地数据目录（SQLite + 兼容 JSON）、动态单模型网关配置、可配置 Token 预算。"""
import os
from pathlib import Path

PACKAGE_ROOT = Path(__file__).resolve().parents[1]

# §13 单任务 Token 预算（默认值，可在本地设置页按类型修改）
DEFAULT_TOKEN_BUDGET = {"ut": 8000, "api": 15000, "ui": 40000, "ai": 20000}

# 兼容旧导入符号（实际运行优先通过 settings.get_effective_settings() 动态热读）
MODEL_PROVIDER = os.environ.get("AITF_LLM_PROVIDER") or os.environ.get("PLATFORM_MODEL_PROVIDER", "mock")
MODEL_BASE_URL = os.environ.get("AITF_LLM_BASE_URL") or os.environ.get("PLATFORM_MODEL_BASE_URL", "")
MODEL_API_KEY = os.environ.get("AITF_LLM_API_KEY") or os.environ.get("PLATFORM_MODEL_API_KEY", "")
MODEL_NAME = os.environ.get("AITF_LLM_MODEL") or os.environ.get("PLATFORM_MODEL_NAME", "mock-model")


def data_dir() -> Path:
    raw = os.environ.get("PLATFORM_DATA_DIR")
    p = Path(raw) if raw else PACKAGE_ROOT / "data"
    p.mkdir(parents=True, exist_ok=True)
    return p
