"""从 Spring 源码抽取每个路由的入参契约（不靠注释、不靠前端）。

输出 qa/caselib/raw/params.json:
{
  "/huanghe/settlePeriod/query": {
     "methods": ["POST"], "handler": "querySettlePeriod", "file": "...",
     "body": {"type": "QueryDTO", "generic": "SettlePeriodQryDTO"},
     "params": [{"name": "id", "in": "requestParam", "type": "Integer", "required": true}],
     "dto": {"SettlePeriodQryDTO": {"customerId": "Integer", ...}},
     "guards": ["addDTO.getCustomerId() == null -> 缺少客户ID"]
  }
}
"""
import json
import os
import re
import sys

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..", "..", "repos", "ctrm-backend"))
OUT = os.path.join(os.path.dirname(__file__), "..", "raw", "params.json")

MAPPING = {
    "GetMapping": "GET", "PostMapping": "POST", "PutMapping": "PUT",
    "DeleteMapping": "DELETE", "PatchMapping": "PATCH", "RequestMapping": None,
}
ANN_MAP = re.compile(r"@(Get|Post|Put|Delete|Patch|Request)Mapping\s*\(([^)]*)\)")
ANN_MAP_BARE = re.compile(r"@(Get|Post|Put|Delete|Patch)Mapping\b(?!\s*\()")
PATH_IN = re.compile(r'(?:value\s*=\s*|path\s*=\s*)?["\']([^"\']*)["\']')


def read(p):
    with open(p, encoding="utf-8", errors="ignore") as f:
        return f.read()


def strip_comments(s):
    s = re.sub(r"/\*.*?\*/", "", s, flags=re.S)
    s = re.sub(r"//[^\n]*", "", s)
    return s


def split_top(s, sep=","):
    out, depth, cur, q = [], 0, "", None
    for ch in s:
        if q:
            cur += ch
            if ch == q:
                q = None
            continue
        if ch in "\"'":
            q = ch
            cur += ch
            continue
        if ch in "<([{":
            depth += 1
        elif ch in ">)]}":
            depth -= 1
        if ch == sep and depth == 0:
            out.append(cur)
            cur = ""
        else:
            cur += ch
    if cur.strip():
        out.append(cur)
    return [x.strip() for x in out if x.strip()]


def method_sig_after(txt, pos):
    """从注解结束位置起，找到方法体开始的 {，返回 (signature, body_start)"""
    depth_paren, i, start = 0, pos, pos
    while i < len(txt):
        c = txt[i]
        if c == "(":
            depth_paren += 1
        elif c == ")":
            depth_paren -= 1
        elif c == "{" and depth_paren == 0:
            return txt[start:i], i
        elif c == ";" and depth_paren == 0:
            return txt[start:i], i
        i += 1
    return "", len(txt)


def parse_params(sig):
    """sig 形如: public Result<X> query(@RequestBody QueryDTO<Y> dto)"""
    m = re.search(r"\(\s*", sig)
    if not m:
        return [], ""
    head = sig[:m.start()]
    depth, i = 0, m.end()
    while i < len(sig):
        if sig[i] == "(":
            depth += 1
        elif sig[i] == ")":
            if depth == 0:
                break
            depth -= 1
        i += 1
    inner = sig[m.end():i]
    out = []
    for seg in split_top(inner):
        p = {"raw": seg}
        if "@RequestBody" in seg:
            p["in"] = "body"
        elif "@PathVariable" in seg:
            p["in"] = "path"
        elif "@RequestParam" in seg:
            p["in"] = "requestParam"
        elif "@RequestHeader" in seg:
            p["in"] = "header"
        else:
            p["in"] = "other"
        mm = re.search(r'@RequestParam\s*\(([^)]*)\)', seg)
        if mm:
            n = re.search(r'(?:value\s*=\s*|name\s*=\s*)["\']([\w.]+)["\']', mm.group(1))
            p["anno_name"] = n.group(1) if n else None
            p["required"] = "required = false" not in mm.group(1) and "required=false" not in mm.group(1)
        if p["in"] == "other" and "HttpServletRequest" in seg:
            p["in"] = "servletRequest"
        if p["in"] == "other" and "HttpServletResponse" in seg:
            p["in"] = "servletResponse"
        # 去掉注解后取类型与变量名
        clean = re.sub(r"@\w+(\([^)]*\))?", " ", seg)
        clean = re.sub(r"\bfinal\b", " ", clean).strip()
        toks = clean.split()
        if toks:
            p["type"] = toks[-2] if len(toks) >= 2 else toks[-1]
            p["name"] = toks[-1]
            if p["in"] == "requestParam" and p.get("anno_name"):
                p["name"] = p["anno_name"]
        out.append(p)
    return out, head


FIELD_RE = re.compile(
    r"(?P<annos>(?:@\w+(?:\([^)]*\))?\s*)*)\s*private\s+(?:static\s+|final\s+|transient\s+)*"
    r"(?P<type>[\w.<>\[\], ?]+?)\s+(?P<name>\w+)\s*(?:=[^;]*)?;"
)


def parse_dto(path):
    txt = strip_comments(read(path))
    cls = re.search(r"\bclass\s+(\w+)", txt)
    if not cls:
        return None, {}
    fields = {}
    for m in FIELD_RE.finditer(txt):
        name = m.group("name")
        annos = m.group("annos") or ""
        required = bool(re.search(r"@(NotNull|NotBlank|NotEmpty)\b", annos))
        ap = re.search(r'@ApiModelProperty\s*\(([^)]*)\)', annos)
        label = ""
        if ap:
            v = re.search(r'value\s*=\s*"([^"]*)"', ap.group(1))
            label = v.group(1) if v else ""
            if re.search(r"required\s*=\s*true", ap.group(1)):
                required = True
        fields[name] = {
            "type": re.sub(r"\s+", "", m.group("type")),
            "required": required,
            "label": label,
            "json_ignore": "@JsonIgnore" in annos,
        }
    return cls.group(1), fields


def guards_of(body):
    """抽 Controller 里的显式前置校验：if (x == null) return Result.failure("...")"""
    out = []
    txt = strip_comments(body)
    for m in re.finditer(
        r"if\s*\((.{0,160}?)\)\s*\{?\s*return\s+(?:Result|R)\.(?:failure|error|fail)\(\s*\"([^\"]{2,80})\"",
        txt,
    ):
        out.append(f"{m.group(1).strip()} -> {m.group(2)}")
    for m in re.finditer(r"if\s*\(([^)]{0,120})\)\s*\{\s*throw\s+new\s+[\w.]*Exception\(([^)]{0,120})\)", txt):
        out.append(f"{m.group(1).strip()} -> throw {m.group(2).strip()[:60]}")
    return out


def main():
    ctrls = []
    for dp, _, fs in os.walk(ROOT):
        if "/.git" in dp or dp.endswith("/.git"):
            continue
        for fn in fs:
            if fn.endswith("Controller.java"):
                ctrls.append(os.path.join(dp, fn))
    dto_map = {}
    for dp, _, fs in os.walk(ROOT):
        if "/.git" in dp:
            continue
        for fn in fs:
            if not fn.endswith(".java"):
                continue
            base = fn[:-5]
            if not re.search(r"(DTO|Dto|Qry|Query|Add|Upd|Update|Vo|VO|Entity|Param|Req)$", base):
                continue
            cls, fields = parse_dto(os.path.join(dp, fn))
            if cls and fields:
                dto_map.setdefault(cls, fields)

    routes = {}
    for c in ctrls:
        txt = strip_comments(read(c))
        cm = re.search(r'@RequestMapping\s*\(\s*(?:value\s*=\s*|path\s*=\s*)?["\']([^"\']*)["\']', txt)
        prefix = cm.group(1) if cm else ""
        # 类级注解区结束（第一个 { 之前）之外的方法
        for m in ANN_MAP.finditer(txt):
            kind, args = m.group(1), m.group(2)
            verb = MAPPING.get(kind + "Mapping")
            pm = PATH_IN.search(args)
            sub = pm.group(1) if pm else ""
            if not sub and verb is None:
                continue
            path = (prefix + sub).replace("//", "/")
            sig, bstart = method_sig_after(txt, m.end())
            raw_sig = sig
            sig = re.sub(r"^\s*(@\w+(\([^)]*\))?\s*)+", "", sig)
            if "(" not in sig:
                continue
            params, head = parse_params(sig)
            if not params and "(" not in sig:
                continue
            hm = re.search(r"(\w+)\s*$", head.strip())
            handler = hm.group(1) if hm else ""
            if verb is None:
                verb = "POST"
            # 方法体（到下一个 @XxxMapping 或文件尾）
            nxt = ANN_MAP.search(txt, bstart)
            body_end = nxt.start() if nxt else len(txt)
            body = txt[bstart:body_end]
            ent = {
                "methods": [verb],
                "handler": handler,
                "file": os.path.relpath(c, ROOT).replace("\\", "/"),
                "params": [{k: v for k, v in p.items() if k != "raw"} for p in params],
                "guards": guards_of(body),
                "api_op": (lambda a: a.group(1) if a else "")(
                    re.search(r'@ApiOperation\s*\(\s*(?:value\s*=\s*)?"([^"]*)"', raw_sig)),
            }
            bodyp = next((p for p in params if p["in"] == "body"), None)
            if bodyp:
                t = bodyp["type"]
                g = re.search(r"<(\w+)>", t)
                ent["body"] = {"type": re.sub(r"<.*>", "", t), "generic": g.group(1) if g else None}
                for cand in [ent["body"]["generic"], ent["body"]["type"]]:
                    if cand and cand in dto_map:
                        ent.setdefault("dto", {})[cand] = dto_map[cand]
            if path in routes:
                routes[path]["methods"] = sorted(set(routes[path]["methods"]) | {verb})
                routes[path].setdefault("overloads", []).append(ent)
            else:
                routes[path] = ent
    os.makedirs(os.path.dirname(OUT), exist_ok=True)
    json.dump({"total": len(routes), "routes": routes}, open(OUT, "w", encoding="utf-8"),
              ensure_ascii=False, indent=1)
    nb = sum(1 for r in routes.values() if r.get("body"))
    nq = sum(1 for r in routes.values() if any(p["in"] in ("requestParam", "path") for p in r["params"]))
    ng = sum(1 for r in routes.values() if r.get("guards"))
    print(f"路由 {len(routes)}｜带 Body {nb}｜带 query/path 参数 {nq}｜含显式前置校验 {ng}｜DTO 类 {len(dto_map)}")
    print("→", OUT)


if __name__ == "__main__":
    main()
