"""提示词模板（版本化 v2，§8 + 2026 AI 测试规范）。仅 4 类角色走模型：requirement_parse / plan / generate / repair_diagnose。"""
import json

PROMPT_VERSION = "v2"

TEMPLATES = {
    "requirement_parse": {
        "version": PROMPT_VERSION,
        "text": (
            "解析测试需求文本，输出结构化 JSON：{facts:[{id:'F-001',statement,source}], "
            "open_questions:[{id:'O-001',question,severity:'blocking'|'warning'}], implicit_checks:{idempotency,consistency,compatibility,observability}}。"
            "铁律：严格分离已证实事实与未确认规则；禁止凭经验替产品补全未明示业务规则。"
        ),
    },
    "plan": {
        "version": PROMPT_VERSION,
        "text": (
            "根据需求事实(F-XXX)与探索资产规划测试清单 JSON：{batches:{A_smoke,B_core,C_extended}, "
            "cases:[{id,title,precondition,steps,expected,priority,oracle:'spec'|'rule'|'baseline',coverage_dims:[]}]}。"
            "要求：前置条件必须自包含，优先覆盖冒烟与负向边界，不凑数造冗余用例。"
        ),
    },
    "generate": {
        "version": PROMPT_VERSION,
        "text": (
            "生成候选测试用例与脚本 JSON：{case_id,case,framework,code,meta}。"
            "硬约束：1)绑定 case_id；2)前置数据由脚本自建；3)禁止弱断言（assert True / 仅判非空）；"
            "4)UI 定位优先 L1 data-testid/data-qa 与 L2 role+name，禁用固定 sleep 与无条件 skip；5)断言引用可观测业务字段。"
        ),
    },
    "repair_diagnose": {
        "version": PROMPT_VERSION,
        "text": (
            "根据失败分类、执行日志与存活变异体(surviving_mutants)最小语义 diff 诊断并修复候选 JSON。"
            "铁律：禁止通过删减断言、添加 skip/xfail、except:pass 制造假绿（Green-Pipeline Lie）；"
            "修复不得降低断言强度、不得越界修改 allowed_scope 之外的文件。"
        ),
    },
}


def render(role: str, payload: dict) -> str:
    t = TEMPLATES[role]
    body = json.dumps(
        {k: v for k, v in payload.items() if isinstance(v, (str, int, float, bool, list, dict, type(None)))},
        ensure_ascii=False,
    )
    return f"[prompt_version={t['version']}] {t['text']}\n\n# 输入\n{body[:4000]}"
