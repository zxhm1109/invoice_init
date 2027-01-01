-- AI 自主测试平台 · 参考数据模型（可选 PostgreSQL / MySQL 升级方言）
-- 注意：当前平台定位为「单人本地使用」，开箱默认使用零外部服务的 SQLite 数据库（见同目录 schema.sqlite.sql，自动初始化至 <data_dir>/aitf_local.db），无需部署 PostgreSQL/MySQL。

CREATE TABLE IF NOT EXISTS project (
    id          TEXT PRIMARY KEY,
    name        TEXT NOT NULL,
    owner       TEXT,
    config      JSONB
);

CREATE TABLE IF NOT EXISTS task (
    id              TEXT PRIMARY KEY,
    project_id      TEXT REFERENCES project(id),
    type            TEXT NOT NULL CHECK (type IN ('ut','api','ui','ai')),
    source          TEXT,
    status          TEXT NOT NULL,
    state_json      JSONB,
    idempotency_key TEXT,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_task_project ON task(project_id, status);

CREATE TABLE IF NOT EXISTS test_case (
    id           TEXT PRIMARY KEY,
    project_id   TEXT REFERENCES project(id),
    title        TEXT NOT NULL,
    precondition TEXT,
    steps        JSONB NOT NULL,
    expected     TEXT,
    priority     TEXT CHECK (priority IN ('P0','P1','P2','P3')),
    source       TEXT,
    status       TEXT NOT NULL DEFAULT 'draft',
    version      INT NOT NULL DEFAULT 1
);
CREATE INDEX IF NOT EXISTS idx_case_project ON test_case(project_id, status);

CREATE TABLE IF NOT EXISTS test_script (
    id                TEXT PRIMARY KEY,
    case_id           TEXT NOT NULL REFERENCES test_case(id),
    framework         TEXT NOT NULL,
    code              TEXT NOT NULL,
    version           INT NOT NULL DEFAULT 1,
    last_gate_result  JSONB,
    last_exec_result  JSONB
);
CREATE INDEX IF NOT EXISTS idx_script_case ON test_script(case_id);

CREATE TABLE IF NOT EXISTS explore_asset (
    id           TEXT PRIMARY KEY,
    project_id   TEXT REFERENCES project(id),
    type         TEXT NOT NULL CHECK (type IN ('ui','api','ut','ai')),
    content_json JSONB NOT NULL,
    confidence   NUMERIC(4,3),
    status       TEXT NOT NULL DEFAULT 'draft'
);
CREATE INDEX IF NOT EXISTS idx_explore_project ON explore_asset(project_id, type);

CREATE TABLE IF NOT EXISTS gate_record (
    id           TEXT PRIMARY KEY,
    task_id      TEXT NOT NULL REFERENCES task(id),
    candidate_id TEXT,
    layer        TEXT NOT NULL,
    passed       BOOLEAN NOT NULL,
    detail_json  JSONB,
    created_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_gate_task ON gate_record(task_id, layer);

CREATE TABLE IF NOT EXISTS exec_record (
    id           TEXT PRIMARY KEY,
    task_id      TEXT NOT NULL REFERENCES task(id),
    script_id    TEXT,
    status       TEXT NOT NULL,
    failure_class TEXT,
    log_ref      TEXT,
    token_cost   INT DEFAULT 0,
    created_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_exec_task ON exec_record(task_id, status);

CREATE TABLE IF NOT EXISTS repair_record (
    id            TEXT PRIMARY KEY,
    task_id       TEXT NOT NULL REFERENCES task(id),
    round         INT NOT NULL,
    input_summary TEXT,
    output_ref    TEXT,
    gate_result   JSONB,
    human_decision TEXT
);
CREATE INDEX IF NOT EXISTS idx_repair_task ON repair_record(task_id, round);

CREATE TABLE IF NOT EXISTS defect_candidate (
    id      TEXT PRIMARY KEY,
    source  TEXT NOT NULL CHECK (source IN ('explore','exec')),
    detail  TEXT NOT NULL,
    status  TEXT NOT NULL DEFAULT '待核实' CHECK (status IN ('待核实','确认','驳回')),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS knowledge_item (
    id              TEXT PRIMARY KEY,
    failure_feature TEXT NOT NULL,
    repair_action   TEXT NOT NULL,
    gate_result     JSONB,
    embedding       VECTOR(1024)   -- 需 pgvector 扩展；无扩展时降级为 JSONB 存原始特征
);
CREATE INDEX IF NOT EXISTS idx_knowledge_feature ON knowledge_item(failure_feature);
