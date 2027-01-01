-- AI 自主测试平台 · 单人本地 SQLite 数据模型（零外部数据库依赖，标准库 sqlite3 开箱即用）
-- 默认数据库路径：<data_dir>/aitf_local.db

PRAGMA foreign_keys = ON;
PRAGMA journal_mode = WAL;

CREATE TABLE IF NOT EXISTS project (
    id          TEXT PRIMARY KEY,
    name        TEXT NOT NULL,
    root_path   TEXT DEFAULT '',
    owner       TEXT DEFAULT 'local-user',
    config_json TEXT DEFAULT '{}'
);

CREATE TABLE IF NOT EXISTS task (
    id              TEXT PRIMARY KEY,
    project_id      TEXT DEFAULT 'local-default',
    type            TEXT NOT NULL CHECK (type IN ('ut','api','ui','ai')),
    source          TEXT DEFAULT '',
    priority        TEXT DEFAULT 'P1',
    status          TEXT NOT NULL,
    reason          TEXT DEFAULT '',
    human_decision  TEXT,
    task_json       TEXT NOT NULL,
    state_json      TEXT DEFAULT '{}',
    idempotency_key TEXT DEFAULT '',
    created_at      TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at      TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_task_status ON task(status, type);
CREATE INDEX IF NOT EXISTS idx_task_created ON task(created_at);

CREATE TABLE IF NOT EXISTS test_case (
    id           TEXT PRIMARY KEY,
    task_id      TEXT NOT NULL,
    project_id   TEXT DEFAULT 'local-default',
    title        TEXT NOT NULL,
    precondition TEXT DEFAULT '',
    steps_json   TEXT NOT NULL,
    expected     TEXT DEFAULT '',
    priority     TEXT DEFAULT 'P1',
    source       TEXT DEFAULT '',
    status       TEXT NOT NULL DEFAULT 'draft',
    version      INTEGER NOT NULL DEFAULT 1
);
CREATE INDEX IF NOT EXISTS idx_case_task ON test_case(task_id);

CREATE TABLE IF NOT EXISTS test_script (
    id                TEXT PRIMARY KEY,
    task_id           TEXT NOT NULL,
    case_id           TEXT NOT NULL,
    framework         TEXT NOT NULL,
    code              TEXT NOT NULL,
    version           INTEGER NOT NULL DEFAULT 1,
    last_gate_passed  INTEGER,
    last_exec_status  TEXT DEFAULT '',
    last_gate_json    TEXT DEFAULT '{}',
    last_exec_json    TEXT DEFAULT '{}'
);
CREATE INDEX IF NOT EXISTS idx_script_task ON test_script(task_id);
CREATE INDEX IF NOT EXISTS idx_script_case ON test_script(case_id);

CREATE TABLE IF NOT EXISTS explore_asset (
    id           TEXT PRIMARY KEY,
    task_id      TEXT NOT NULL,
    project_id   TEXT DEFAULT 'local-default',
    type         TEXT NOT NULL,
    mode         TEXT DEFAULT 'skip',
    content_json TEXT NOT NULL,
    confidence   REAL,
    status       TEXT NOT NULL DEFAULT 'draft'
);
CREATE INDEX IF NOT EXISTS idx_explore_task ON explore_asset(task_id);

CREATE TABLE IF NOT EXISTS gate_record (
    id           TEXT PRIMARY KEY,
    task_id      TEXT NOT NULL,
    candidate_id TEXT DEFAULT '',
    layer        TEXT NOT NULL,
    gate_id      TEXT NOT NULL,
    passed       INTEGER NOT NULL,
    detail       TEXT DEFAULT '',
    detail_json  TEXT DEFAULT '{}',
    created_at   TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_gate_task ON gate_record(task_id, layer);

CREATE TABLE IF NOT EXISTS exec_record (
    id             TEXT PRIMARY KEY,
    task_id        TEXT NOT NULL,
    case_id        TEXT DEFAULT '',
    exec_count     INTEGER NOT NULL DEFAULT 1,
    adapter        TEXT DEFAULT '',
    status         TEXT NOT NULL,
    failure_class  TEXT DEFAULT '',
    log_ref        TEXT DEFAULT '',
    duration_ms    REAL DEFAULT 0,
    token_cost     INTEGER DEFAULT 0,
    replay         INTEGER DEFAULT 0,
    record_json    TEXT NOT NULL,
    created_at     TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_exec_task ON exec_record(task_id, status);
CREATE INDEX IF NOT EXISTS idx_exec_case ON exec_record(case_id);

CREATE TABLE IF NOT EXISTS defect_candidate (
    id         TEXT PRIMARY KEY,
    source     TEXT NOT NULL,
    task_id    TEXT DEFAULT '',
    detail     TEXT NOT NULL,
    status     TEXT NOT NULL DEFAULT '待核实' CHECK (status IN ('待核实','确认','驳回')),
    note       TEXT DEFAULT '',
    created_at REAL NOT NULL,
    updated_at REAL
);
CREATE INDEX IF NOT EXISTS idx_defect_status ON defect_candidate(status);

CREATE TABLE IF NOT EXISTS self_heal_record (
    id               TEXT PRIMARY KEY,
    task_id          TEXT NOT NULL,
    original_locator TEXT DEFAULT '',
    new_locator      TEXT DEFAULT '',
    confidence       REAL DEFAULT 0,
    reason           TEXT DEFAULT '',
    record_json      TEXT NOT NULL,
    rolled_back      INTEGER NOT NULL DEFAULT 0,
    rolled_back_at   REAL,
    created_at       REAL NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_heal_task ON self_heal_record(task_id);

CREATE TABLE IF NOT EXISTS knowledge_item (
    id              TEXT PRIMARY KEY,
    title           TEXT NOT NULL,
    failure_feature TEXT NOT NULL,
    repair_action   TEXT NOT NULL,
    tags_json       TEXT DEFAULT '[]',
    gate_result     TEXT DEFAULT '{}',
    hit_count       INTEGER NOT NULL DEFAULT 0,
    created_at      TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_knowledge_feature ON knowledge_item(failure_feature);

CREATE TABLE IF NOT EXISTS audit_log (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    ts         REAL NOT NULL,
    task_id    TEXT NOT NULL,
    event      TEXT NOT NULL,
    detail_json TEXT NOT NULL DEFAULT '{}'
);
CREATE INDEX IF NOT EXISTS idx_audit_task ON audit_log(task_id, ts);

CREATE TABLE IF NOT EXISTS local_setting (
    key        TEXT PRIMARY KEY,
    value_json TEXT NOT NULL,
    updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
