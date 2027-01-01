"""API 契约解析与流量还原（§4.2 / §5.2）：OpenAPI 解析、接口聚类、值一致性依赖、未观测字段标 unknown。"""
import re
from collections import defaultdict

_PATH_PARAM = re.compile(r"\{[^}]+\}")


def normalize_path(path: str) -> str:
    # 已显式命名的路径参数 {id} 与未观测的数字/UUID 段统一聚类为 {}
    p = _PATH_PARAM.sub("{}", path)
    p = re.sub(r"/\d+(?=/|$)", "/{}", p)
    return re.sub(r"/[0-9a-f]{8}-[0-9a-f-]{27,36}(?=/|$)", "/{}", p, flags=re.I)


def _resolve_schema(schema: dict, defs: dict, depth: int = 0) -> dict:
    if not isinstance(schema, dict) or depth > 4:
        return {}
    ref = schema.get("$ref")
    if isinstance(ref, str) and ref.startswith("#/"):
        parts = [p for p in ref[2:].split("/") if p]
        cur: object = defs
        # defs 本身已指向 spec 顶层或 definitions 映射
        if parts and parts[0] == "definitions" and len(parts) == 2 and isinstance(defs, dict) and parts[1] in defs:
            target = defs[parts[1]]
            return _resolve_schema(target, defs, depth + 1) if isinstance(target, dict) else {}
        if parts and parts[0] == "components" and len(parts) >= 3 and isinstance(defs, dict):
            comp = defs.get("components") if "components" in defs else None
            if isinstance(comp, dict):
                cur = comp
                for p in parts[1:]:
                    if isinstance(cur, dict) and p in cur:
                        cur = cur[p]
                    else:
                        cur = None
                        break
                return _resolve_schema(cur, defs, depth + 1) if isinstance(cur, dict) else {}
        if isinstance(defs, dict) and ref in defs and isinstance(defs[ref], dict):
            return _resolve_schema(defs[ref], defs, depth + 1)
    return schema


def _extract_properties(schema: dict, defs: dict) -> tuple[list[str], list[str]]:
    resolved = _resolve_schema(schema, defs)
    props = resolved.get("properties") or {}
    fields = sorted(props.keys()) if isinstance(props, dict) else []
    required = sorted(resolved.get("required") or []) if isinstance(resolved.get("required"), list) else []
    return fields, required


def _iter_swagger_sections(spec: dict):
    """兼容单份 OpenAPI 3.0 / Swagger 2.0 与多域聚合 Swagger 2.0（如海天 haitian_swagger_full.json）。"""
    if isinstance(spec.get("paths"), dict) and spec["paths"]:
        yield "", spec["paths"], spec.get("definitions") or spec.get("components") or {}
        return
    # 多域聚合结构：{"合同域": {"paths": {...}, "definitions": {...}}, ...} 或 {"FTRM": {"/path": {...}}}
    for domain, val in spec.items():
        if not isinstance(val, dict):
            continue
        if isinstance(val.get("paths"), dict) and val["paths"]:
            defs = val.get("definitions") or val.get("components") or spec.get("definitions") or {}
            yield str(domain), val["paths"], defs
        else:
            path_map = {k: v for k, v in val.items() if isinstance(k, str) and k.startswith("/") and isinstance(v, dict)}
            if path_map:
                defs = val.get("definitions") or spec.get("definitions") or {}
                yield str(domain), path_map, defs


def load_openapi(spec: dict) -> dict:
    """从 OpenAPI 3.0 / Swagger 2.0 / 多域聚合 Swagger 抽取契约草稿（不含未观测字段假设）。"""
    ops = {}
    for domain, paths_map, defs in _iter_swagger_sections(spec):
        for path, methods in paths_map.items():
            if not isinstance(methods, dict):
                continue
            for method, detail in methods.items():
                if method.lower() not in ("get", "post", "put", "patch", "delete") or not isinstance(detail, dict):
                    continue
                norm = normalize_path(path)
                key = f"{method.upper()} {norm}"
                responses = detail.get("responses") or {}
                ok = responses.get("200") or responses.get("201") or responses.get(200) or responses.get(201) or next(iter(responses.values()), {})
                if not isinstance(ok, dict):
                    ok = {}
                schema = (
                    (ok.get("content") or {}).get("application/json", {}).get("schema")
                    or ok.get("schema")
                    or {}
                )
                fields, required = _extract_properties(schema, defs)
                rb = (detail.get("requestBody") or {}).get("content", {}).get("application/json", {}).get("schema")
                if not rb:
                    for p in detail.get("parameters") or []:
                        if isinstance(p, dict) and p.get("in") == "body" and isinstance(p.get("schema"), dict):
                            rb = p["schema"]
                            break
                req_fields, _ = _extract_properties(rb or {}, defs)
                op_entry = {
                    "method": method.upper(),
                    "path": norm,
                    "response_fields": fields,
                    "required": required,
                    "request_fields": req_fields,
                    "unknown_fields": [],
                    "source": "openapi",
                }
                if domain:
                    op_entry["domain"] = domain
                if detail.get("summary"):
                    op_entry["summary"] = str(detail.get("summary"))
                if detail.get("operationId"):
                    op_entry["operationId"] = str(detail.get("operationId"))
                ops[key] = op_entry
    return {"operations": ops, "dependencies": {}, "unknown_fields": []}


def restore_from_traffic(records: list[dict]) -> dict:
    """流量录制/导入 → 接口聚类 → 字段结构模式 → 值一致性依赖重建 → 契约草稿。"""
    clusters = defaultdict(list)
    for r in records:
        key = f"{str(r.get('method', 'GET')).upper()} {normalize_path(str(r.get('path', '/')))}"
        clusters[key].append(r)

    ops = {}
    deps = []
    for key, rows in sorted(clusters.items()):
        bodies = [r.get("response") for r in rows if isinstance(r.get("response"), dict)]
        field_sets = [set(b.keys()) for b in bodies]
        # 所有响应都出现的字段视为已观测稳定字段；其余标 unknown，不猜测
        stable = sorted(set.intersection(*field_sets)) if field_sets else []
        observed_union = sorted(set.union(*field_sets)) if field_sets else []
        unknown = sorted(set(observed_union) - set(stable))
        for a in stable:
            for b in stable:
                if a < b and any(str(x.get(a)) == str(x.get(b)) for x in bodies):
                    deps.append({"from": a, "to": b, "relation": "value_equality"})
        ops[key] = {
            "method": key.split(" ", 1)[0],
            "path": key.split(" ", 1)[1],
            "response_fields": stable,
            "required": stable,
            "request_fields": sorted({k for r in rows if isinstance(r.get("request"), dict) for k in r["request"]}),
            "unknown_fields": unknown,
            "samples": len(rows),
            "source": "traffic",
        }
    return {"operations": ops, "dependencies": deps, "unknown_fields": sorted({u for o in ops.values() for u in o["unknown_fields"]})}
