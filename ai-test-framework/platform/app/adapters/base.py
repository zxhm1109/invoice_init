"""执行适配器契约（§5.4）：执行前预检、结构化回传、失败分类不混淆。"""
from dataclasses import dataclass, field
from typing import Any, Dict, List, Protocol


class EnvironmentNotReady(Exception):
    """服务不可用 / 依赖接口不可达 / 必要数据不可创建 → env_error（不修复）。"""


class PreconditionFailed(Exception):
    """用例前置未满足 → precondition_error（不修复，转前置处理）。"""


class ContractUnknown(Exception):
    """契约未观测字段 / 未知状态 → contract_unknown（不修复，转人工校准）。"""


@dataclass
class ExecutionOutcome:
    status: str  # pass | code_error | env_error | precondition_error | contract_unknown | self_healed | human_required
    failure_class: str = ""
    log_ref: str = ""
    detail: dict = field(default_factory=dict)
    metrics: dict = field(default_factory=dict)
    assertion_diff: str = ""
    stack: str = ""
    duration_ms: float = 0.0
    token_cost: int = 0
    self_heal_record: Dict[str, Any] | None = None


class ExecutionAdapter(Protocol):
    name: str

    def precheck(self, state: dict) -> List[str]:
        """返回阻塞问题列表；空列表表示环境可用。"""
        ...

    def run(self, candidate: dict, state: dict) -> ExecutionOutcome:
        ...
