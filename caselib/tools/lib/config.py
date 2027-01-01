# -*- coding: utf-8 -*-
# ============================================================================
# 配置加载器（Python 版）——与 tools/lib/config.mjs 读同一份
#   config/caselib.config.json，选择档位规则完全一致：
#   --profile=<name> > 环境变量 CASELIB_PROFILE > 配置文件 activeProfile
#   --config=<path>  > 环境变量 CASELIB_CONFIG  > <caselib>/config/caselib.config.json
# 敏感项环境变量覆盖：CASELIB_DB_HOST/USER/PASSWORD/NAME、CASELIB_CTRM_API、CASELIB_CTRM_WEB、
#   CASELIB_ERP_WEB/ACCOUNT/PASSWORD、CASELIB_BACKEND_PATH/FRONTEND_PATH/CHROME
# 用法（tools 下任意脚本）：
#   import sys, os; sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
#   from lib.config import api_base, web_base, db_cfg, repo, token, chrome, ui_state
# ============================================================================
import json
import os
import sys

TOOLS_DIR = os.path.dirname(os.path.abspath(__file__))
CASELIB = os.path.dirname(TOOLS_DIR)
HERE = CASELIB.replace("\\", "/")

_CACHE = {}


def _arg_value(key):
    for a in sys.argv[1:]:
        if a == key:
            return ""
        if a.startswith(key + "="):
            return a.split("=", 1)[1]
    return ""


def config_path():
    p = _arg_value("--config") or os.environ.get("CASELIB_CONFIG", "").strip()
    return os.path.abspath(p) if p else os.path.join(CASELIB, "config", "caselib.config.json")


def _profiles():
    with open(config_path(), "r", encoding="utf-8") as f:
        return json.load(f)


def profile_name():
    if "name" in _CACHE:
        return _CACHE["name"]
    raw = _profiles()
    name = _arg_value("--profile") or os.environ.get("CASELIB_PROFILE", "").strip() \
        or raw.get("activeProfile") or next(iter(raw.get("profiles", {})), "")
    if name not in raw.get("profiles", {}):
        raise SystemExit('档位 "%s" 不存在。可选：%s（--profile=<名字> 切换）'
                         % (name, " / ".join(raw.get("profiles", {}).keys())))
    prof = raw["profiles"][name]
    # 基档继承
    base_name = prof.get("extends")
    if base_name and base_name in raw["profiles"]:
        merged = dict(raw["profiles"][base_name])
        merged.update(prof)
        prof = merged
    _CACHE["name"] = name
    _CACHE["profile"] = prof
    return name


def profile():
    profile_name()
    return _CACHE["profile"]


def resolve_path(p):
    if not p:
        return ""
    p = str(p).replace("\\", "/")
    return p if os.path.isabs(p) else os.path.abspath(os.path.join(CASELIB, p))


def system(name):
    systems = profile().get("systems", {})
    for k, v in systems.items():
        if k.lower() == str(name).lower():
            return v
    raise SystemExit('配置缺系统段 "%s"（现有：%s）' % (name, "/".join(systems.keys())))


def system_enabled(name):
    try:
        return bool(system(name).get("enabled"))
    except SystemExit:
        return False


def api_base():
    return (os.environ.get("CASELIB_CTRM_API", "").strip() or system("CTRM").get("api", "")).rstrip("/")


def web_base():
    return (os.environ.get("CASELIB_CTRM_WEB", "").strip() or system("CTRM").get("web", "")).rstrip("/")


def erp_web():
    return (os.environ.get("CASELIB_ERP_WEB", "").strip() or system("ERP").get("web", "")).rstrip("/")


def erp_api_base():
    return (system("ERP").get("api", "") or "").rstrip("/")


def erp_auth():
    return system("ERP").get("auth", {}) or {}


def db_enabled():
    d = profile().get("db", {}) or {}
    return d.get("enabled", True) is not False


def db_cfg():
    d = profile().get("db", {}) or {}
    host = os.environ.get("CASELIB_DB_HOST", "").strip() or d.get("host", "")
    return dict(
        host=host,
        port=int(d.get("port", 3306)),
        user=os.environ.get("CASELIB_DB_USER", "").strip() or d.get("user", ""),
        password=os.environ.get("CASELIB_DB_PASSWORD", "").strip() or d.get("password", ""),
        database=os.environ.get("CASELIB_DB_NAME", "").strip() or d.get("database", ""),
        charset=d.get("charset", "utf8mb4"),
    )


def repo(name):
    r = (profile().get("repos", {}) or {}).get(name)
    if not r:
        raise SystemExit('配置缺仓库 "%s"（现有：%s）' % (name, "/".join((profile().get("repos") or {}).keys())))
    env_key = "CASELIB_%s_PATH" % name.upper()
    return resolve_path(os.environ.get(env_key, "").strip() or r.get("path", ""))


def repos():
    return {k: resolve_path(os.environ.get("CASELIB_%s_PATH" % k.upper(), "").strip() or v.get("path", ""))
            for k, v in (profile().get("repos") or {}).items()}


def token():
    env = os.environ.get("CASELIB_CTRM_TOKEN", "").strip()
    if env:
        return env
    auth = (profile().get("systems", {}).get("CTRM", {}) or {}).get("auth", {}) or {}
    f = resolve_path(auth.get("file", "raw/ui_auth.json"))
    try:
        with open(f, "r", encoding="utf-8") as fh:
            j = json.load(fh)
        return j.get(auth.get("field", "token")) or j.get("token") or ""
    except Exception:
        return ""


def runtime():
    return profile().get("runtime", {}) or {}


def chrome():
    return os.environ.get("CASELIB_CHROME", "").strip() or runtime().get(
        "chrome", "C:/Program Files/Google/Chrome/Application/chrome.exe")


def ui_state():
    return resolve_path(runtime().get("uiStateFile", "raw/uistate/logged.json"))


def layers():
    base = dict(ut=True, st=True, regression=True, ui=True, dbassert=True, erp=True)
    base.update(profile().get("layers", {}) or {})
    return base


def layer_on(name):
    return bool(layers().get(name))


def data():
    base = dict(salesType=1, rentName="甜头菜", rentId=11, deliveryPoolMin=3, envTag="test")
    base.update(profile().get("data", {}) or {})
    return base


if __name__ == "__main__":
    import pprint
    print("profile:", profile_name())
    pprint.pprint(profile())
