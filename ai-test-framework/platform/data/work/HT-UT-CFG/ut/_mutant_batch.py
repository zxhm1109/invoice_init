
import gc, json, os, sys
work = os.path.abspath(sys.argv[1])
test_name = sys.argv[2]
plan = json.loads(open(sys.argv[3], encoding="utf-8").read())
out_path = sys.argv[4]
work_prefix = os.path.normcase(work)

def _purge_work_modules():
    for name, mod in list(sys.modules.items()):
        if name in ("__main__", "builtins"):
            continue
        f = getattr(mod, "__file__", None)
        if f and os.path.normcase(os.path.abspath(f)).startswith(work_prefix):
            sys.modules.pop(name, None)
    gc.collect()

import pytest
results = {}
for idx, item in enumerate(plan):
    target = item["file"]
    orig = item["orig"]
    mut = item["mutated"]
    with open(target, "w", encoding="utf-8") as fh:
        fh.write(mut)
    _purge_work_modules()
    try:
        rc = int(pytest.main(["-q", "--no-header", "-p", "no:cacheprovider", "--noconftest", test_name]))
    except BaseException:
        rc = 1
    finally:
        with open(target, "w", encoding="utf-8") as fh:
            fh.write(orig)
    results[str(idx)] = rc
with open(out_path, "w", encoding="utf-8") as fh:
    json.dump(results, fh)
