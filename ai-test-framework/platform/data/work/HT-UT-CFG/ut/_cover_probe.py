
import json, sys
targets = set(json.loads(sys.argv[1]))
covered = set()
def _tracer(frame, event, arg):
    if event == "line" and frame.f_code.co_filename in targets:
        covered.add(frame.f_lineno)
    return _tracer
sys.settrace(_tracer)
try:
    import pytest
    rc = int(pytest.main(["-q", "--no-header", "-p", "no:cacheprovider", "--noconftest", sys.argv[2]]))
except BaseException:
    rc = -1
finally:
    sys.settrace(None)
    with open(sys.argv[3], "w", encoding="utf-8") as f:
        json.dump({"rc": rc, "covered": sorted(covered)}, f)
