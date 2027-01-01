"""门禁框架（§5.3）：确定性脚本，不调模型；注册表可插拔。"""
from dataclasses import dataclass
from typing import Callable, Dict, List, Optional, Set


@dataclass
class GateResult:
    gate_id: str
    layer: str
    passed: bool
    detail: str = ""


# gate_id -> {"layer": str, "types": set|None(全部), "fn": fn(candidate, state) -> (passed, detail)}
_REGISTRY: Dict[str, dict] = {}


def register(gate_id: str, layer: str, fn: Callable[[dict, dict], tuple], types: Optional[Set[str]] = None) -> None:
    if gate_id in _REGISTRY:
        raise ValueError(f"GATE_DUPLICATE: {gate_id}")
    _REGISTRY[gate_id] = {"layer": layer, "types": set(types) if types else None, "fn": fn}


def unregister(gate_id: str) -> None:
    _REGISTRY.pop(gate_id, None)


def gates_for(task_type: str) -> List[str]:
    return sorted(
        gid for gid, meta in _REGISTRY.items()
        if meta["types"] is None or task_type in meta["types"]
    )


def run_gates(task_type: str, candidate: dict, state: dict) -> List[GateResult]:
    results = []
    for gid in gates_for(task_type):
        meta = _REGISTRY[gid]
        passed, detail = meta["fn"](candidate, state)
        results.append(GateResult(gid, meta["layer"], bool(passed), str(detail or "")))
    return results
