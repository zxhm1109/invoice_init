"""UT 门禁（§5.3）：Build / Pass / Flakiness / Coverage 增量 / 关键路径变异杀死率。"""
from .base import register

FLAKY_MAX = 0          # 连续 5 次出现不一致即失败
COVERAGE_DELTA_MIN = 0.01
MUTATION_MIN = 0.5     # 阶段0 默认阈值（关键路径变异杀死率，可配置）


def _build(c, s):
    return bool((c.get("meta") or {}).get("build_ok")), "build_ok=%s" % (c.get("meta") or {}).get("build_ok")


def _passed(c, s):
    m = c.get("meta") or {}
    return bool(m.get("passed")), "passed=%s" % m.get("passed")


def _flakiness(c, s):
    n = int((c.get("meta") or {}).get("flaky_runs", 0) or 0)
    return n <= FLAKY_MAX, f"flaky_runs={n} (max {FLAKY_MAX})"


def _coverage(c, s):
    d = float((c.get("meta") or {}).get("coverage_delta", 0) or 0)
    return d > COVERAGE_DELTA_MIN, f"coverage_delta={d}"


def _mutation(c, s):
    r = float((c.get("meta") or {}).get("mutation_kill_rate", 0) or 0)
    return r >= MUTATION_MIN, f"mutation_kill_rate={r} (min {MUTATION_MIN})"


register("ut_build", "ut", _build, types={"ut"})
register("ut_pass", "ut", _passed, types={"ut"})
register("ut_flakiness", "ut", _flakiness, types={"ut"})
register("ut_coverage", "ut", _coverage, types={"ut"})
register("ut_mutation", "ut", _mutation, types={"ut"})
