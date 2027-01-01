"""门禁包：导入即注册内置门禁；外部通过 register/unregister 插拔。"""
from .base import GateResult, gates_for, register, run_gates, unregister
from . import ai as _ai        # noqa: F401
from . import api as _api      # noqa: F401
from . import asset as _asset  # noqa: F401
from . import common as _common  # noqa: F401
from . import ui as _ui        # noqa: F401
from . import ut as _ut        # noqa: F401

__all__ = ["GateResult", "gates_for", "register", "run_gates", "unregister"]
