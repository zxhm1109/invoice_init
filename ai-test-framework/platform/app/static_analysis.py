"""UT 代码静态分析（§5.2）：函数上下文、依赖注入点、Mock 边界、可测试性分级。"""
import ast


class _Calls(ast.NodeVisitor):
    def __init__(self):
        self.calls = []
        self.imports = []

    def visit_Call(self, node):
        fn = node.func
        if isinstance(fn, ast.Name):
            self.calls.append(fn.id)
        elif isinstance(fn, ast.Attribute):
            self.calls.append(f"{ast.unparse(fn.value)}.{fn.attr}")
        self.generic_visit(node)

    def visit_Import(self, node):
        self.imports += [a.name for a in node.names]

    def visit_ImportFrom(self, node):
        self.imports += [f"{node.module}.{a.name}" for a in node.names]


def analyze_source(code: str, path: str = "") -> dict:
    tree = ast.parse(code)
    top = _Calls()
    top.visit(tree)
    functions = []
    for node in tree.body:
        if not isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef)):
            continue
        v = _Calls()
        v.visit(node)
        args = [a.arg for a in node.args.args]
        has_branch = any(isinstance(n, (ast.If, ast.For, ast.While, ast.Try)) for n in ast.walk(node))
        external = [c for c in v.calls if "." in c or c in ("open", "input", "print")]
        injected = [a for a in args if any(k in a.lower() for k in ("client", "repo", "service", "adapter", "db", "session"))]
        if not external and not has_branch:
            level = "T1-纯函数"
        elif injected or external:
            level = "T2-可Mock" if injected else "T3-需环境"
        else:
            level = "T1-纯函数"
        functions.append({
            "name": node.name,
            "path": path,
            "args": args,
            "returns": ast.unparse(node.returns) if node.returns else "",
            "calls": sorted(set(v.calls)),
            "has_branch": has_branch,
            "mock_boundaries": sorted(set(external)),
            "injection_points": injected,
            "testability": level,
            "lineno": node.lineno,
        })
    return {
        "path": path,
        "imports": sorted(set(top.imports)),
        "functions": functions,
        "mock_boundaries": sorted({c for f in functions for c in f["mock_boundaries"]}),
    }
