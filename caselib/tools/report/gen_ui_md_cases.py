# -*- coding: utf-8 -*-
"""为 API 用例配对生成 UI 层用例，放到 cases/ui/MD/。
UI 用例只写菜单路径+界面动作+界面可见预期，不写 SQL/字段名/接口参数。
schema(data 仅 needs/pool/refs/cleanup；expect 为 string 数组；additionalProperties=false)。"""
import io, os

OUT = "F:/workbuddy_workfile/spaces/2026_11_18_14-32-23/qa/knowledge/cases/ui/MD"
os.makedirs(OUT, exist_ok=True)

def header(cid, title, priority, crit, req, tags, routes="[]"):
    return f"""# domain: base（schema枚举）；业务域=主数据/MD
# UI 层用例 —— {title}
# 配对 API 用例见 tags pair_with:；UI 只认界面可见结果，不写 SQL/字段名/接口参数
id: {cid}
title: {title}
layer: ui
domain: base
type: 功能
priority: {priority}
status: draft
maturity: draft
criticality: {crit}
basis: 需求
req: {req}
routes: {routes}
"""

CASES = [
dict(id="UI-MD-001", title="客户新增：必填/字典校验与列表显示", pri="P1", crit="B", req="[R-MD-003]",
 tags="[客户, 新增, 必填, 字典, pair_with:API-MD-002]",
 source="repos/ctrm-frontend/src/views/setting/client_manage/customer/index.vue | 列表有「新增客户」按钮、客户名称/客户分类/状态列",
 menu="基础设置 > 客户管理 > 客户",
 pre=["测试账号已登录且有客户维护权限"],
 data="""  needs:
    - 客户名称为空（必填边界）
    - 客户类型非法值=99（界面若可选则选无效项；若下拉不存在该项则此步跳过并记 missing）
    - 客户名称超长=257 字符（maxLength=256）
    - 合法客户：名称=QA客户_<run_id>，编码=QA-CUST-<run_id>，联系电话=13800000000
  pool: writable
  refs: []
  cleanup: 在客户列表将 QA-CUST-<run_id> 软删/拉黑""",
 steps=["进入「基础设置 > 客户管理 > 客户」页面，点击「新增客户」",
        "客户名称留空提交",
        "客户名称合法、客户类型选有效值以外的项提交（如界面可选）",
        "客户名称填 257 字符提交",
        "填写合法数据（名称 QA客户_<run_id>、编码 QA-CUST-<run_id>、电话 13800000000）提交",
        "在列表用「编号或名称」搜索 QA-CUST-<run_id>"],
 expect=["名称为空提交后弹出校验提示，列表无新增行",
        "非法客户类型提交被拒并有提示（若界面无非法选项则该步不适用）",
        "超长名称提交被拒并有长度提示",
        "合法新增成功，提示保存成功",
        "搜索到该客户，客户名称列显示 QA客户_<run_id>，状态正常"],
 asserts=[("客户名称列显示 QA客户_<run_id>","R-MD-003#acceptance[0]"),
          ("新增成功后列表可按名称搜到","R-MD-003#acceptance[1]")]),

dict(id="UI-MD-002", title="客户白名单/黑名单：添加与移除", pri="P1", crit="B", req="[R-MD-003, R-MD-007]",
 tags="[客户, 白名单, 黑名单, pair_with:API-MD-003]",
 source="repos/ctrm-frontend/src/views/setting/client_manage/whitelist/index.vue | 白名单页有「添加」按钮；blacklist/ 为黑名单页",
 menu="基础设置 > 客户管理 > 白名单 / 黑名单",
 pre=["测试账号已登录且有名单维护权限","已存在测试客户 QA名单客户_<run_id>"],
 data="""  needs:
    - 测试客户 QA名单客户_<run_id>（初始无名单）
    - 白名单添加：在白名单页选该客户
    - 黑名单添加：在黑名单页选该客户
    - 移除：名单页的移除操作
  pool: writable
  refs: []
  cleanup: 结束后从名单移除测试客户""",
 steps=["进入「基础设置 > 客户管理 > 白名单」页，点「添加」选 QA名单客户_<run_id>",
        "刷新白名单列表查看该客户",
        "进入「客户管理 > 黑名单」页，点「添加」选同一客户",
        "刷新黑名单列表查看该客户",
        "在名单页对该客户执行移除，刷新列表"],
 expect=["白名单添加成功提示",
        "白名单列表出现该客户",
        "黑名单添加成功提示",
        "黑名单列表出现该客户（若同一客户不允许同时在两名单，则给出相应提示并记为现状）",
        "移除后名单列表不再显示该客户"],
 asserts=[("白名单列表出现该客户","R-MD-007#acceptance[2]"),
          ("移除后名单列表不再显示该客户","R-MD-003#state_machine")]),

dict(id="UI-MD-003", title="仓库新增：类型选择与编码唯一", pri="P1", crit="B", req="[R-MD-002]",
 tags="[仓库, 新增, 编码唯一, pair_with:API-MD-001]",
 source="repos/ctrm-frontend/src/views/setting/common/warehouse/index.vue | 仓库列表页",
 menu="基础设置 > 通用设置 > 仓库",
 pre=["测试账号已登录且有仓库维护权限","已存在一条仓库编码用于重复校验"],
 data="""  needs:
    - 已存在仓库编码（取列表任一现有编码）
    - 新编码=QA_WH_<run_id>，名称=QA测试仓库_<run_id>
    - 仓库类型=外部仓库（2）
  pool: writable
  refs: []
  cleanup: 删除 QA_WH_<run_id> 仓库""",
 steps=["进入「基础设置 > 通用设置 > 仓库」页，点新增",
        "填已存在的仓库编码提交",
        "填新编码 QA_WH_<run_id>、名称 QA测试仓库_<run_id>，类型选「外部仓库」提交",
        "刷新列表查询 QA_WH_<run_id>"],
 expect=["重复编码提交被拒并有提示，列表无新增行",
        "新增成功提示",
        "查询到该仓库，类型列显示「外部仓库」"],
 asserts=[("列表可查到 QA_WH_<run_id>","R-MD-002#acceptance[1]"),
          ("类型列显示外部仓库","R-MD-002#rules")]),

dict(id="UI-MD-004", title="商品新增：关联字段必填与下拉选择", pri="P1", crit="B", req="[R-MD-004]",
 tags="[商品, 关联必填, 下拉, pair_with:API-MD-007]",
 source="repos/ctrm-frontend/src/views/setting/common/goods/index.vue | 商品列表/新增表单",
 menu="基础设置 > 通用设置 > 商品",
 pre=["测试账号已登录且有商品维护权限","下拉中已有品类/品牌/单位/型号规格数据"],
 data="""  needs:
    - 合法商品编码=QA_GOODS_REQ_<run_id>，名称=QA关联必填测试
    - 关联字段逐个留空：品类、品牌、单位、型号规格、规格值
    - 其余填合法值（下拉选存量项）
  pool: synthetic
  refs: []
  cleanup: 无（均为必填失败，不产生数据）""",
 steps=["进入「基础设置 > 通用设置 > 商品」页，点新增",
        "填好编码名称，品类不选直接提交",
        "依次补选品类但留空品牌/单位/型号规格提交",
        "所有关联项都选合法值后提交"],
 expect=["品类为空提交被拒，提示必填",
        "每留空一个关联项提交都被拒并提示对应字段必填",
        "全部选齐后新增成功，列表可查到该商品"],
 asserts=[("关联字段为空时提交被拒","R-MD-004#acceptance[0]"),
          ("全部关联选齐后新增成功","R-MD-004#acceptance[1]")]),

dict(id="UI-MD-005", title="公司主体新增：多品类关联与列表显示", pri="P1", crit="B", req="[R-MD-005]",
 tags="[公司主体, 新增, 多品类, pair_with:API-MD-005]",
 source="repos/ctrm-frontend/src/views/setting/common/company/index.vue | 公司主体列表/新增表单",
 menu="基础设置 > 通用设置 > 公司主体",
 pre=["测试账号已登录且有公司主体维护权限","下拉中已有品类与仓库数据"],
 data="""  needs:
    - 新编码=QA_CORP_<run_id>，名称=QA测试主体_<run_id>
    - 联系人=QA联系人，电话=13800000001
    - 关联品类=下拉选两项；关联仓库=下拉选一项
  pool: writable
  refs: []
  cleanup: 删除 QA_CORP_<run_id> 主体""",
 steps=["进入「基础设置 > 通用设置 > 公司主体」页，点新增",
        "填编码 QA_CORP_<run_id>、名称 QA测试主体_<run_id>、联系人电话",
        "经营品类选两项，关联仓库选一项，提交",
        "在列表查询该主体并查看详情"],
 expect=["新增成功提示",
        "列表显示该主体，名称与输入一致",
        "详情中经营品类为所选两项、仓库为所选一项"],
 asserts=[("列表显示该主体且名称一致","R-MD-005#acceptance[1]"),
          ("详情显示两个关联品类","R-MD-005#acceptance[2]")]),

dict(id="UI-MD-006", title="品类新增：必填项与期现字段", pri="P1", crit="B", req="[R-MD-006]",
 tags="[品类, 新增, 必填, 期现, pair_with:API-MD-012]",
 source="repos/ctrm-frontend/src/views/setting/basic/category/index.vue | 品类列表/新增表单",
 menu="基础设置 > 基本配置 > 品类",
 pre=["测试账号已登录且有品类维护权限","已有品类分类、品牌、型号规格、单位下拉数据"],
 data="""  needs:
    - 编码=QA_CAT2_<run_id>，名称=QA品类2_<run_id>（≤20）
    - 期货代码留空=必填边界；合法值=QA_FUT2_<run_id>
    - 期现换算系数=1.000，税率=13.00（合法）/ -0.01（越界）
    - 关联品牌/型号规格/单位=下拉各选一项
  pool: writable
  refs: []
  cleanup: 删除 QA_CAT2_<run_id> 品类""",
 steps=["进入「基础设置 > 基本配置 > 品类」页，点新增",
        "期货代码留空提交",
        "税率填 -0.01 提交",
        "填齐合法值（含期货代码、换算系数1.000、税率13.00、关联项）提交",
        "列表查询该品类"],
 expect=["期货代码为空被拒并提示必填",
        "税率越界被拒并有范围提示",
        "合法新增成功，列表可查到该品类"],
 asserts=[("期货代码为空被拒","R-MD-006#acceptance[0]"),
          ("税率越界被拒","R-MD-006#rules")]),

dict(id="UI-MD-007", title="品牌/单位/币别/型号规格：CRUD 与必填", pri="P1", crit="B", req="[R-MD-006]",
 tags="[品牌, 单位, 币别, 型号规格, CRUD, pair_with:API-MD-010]",
 source="repos/ctrm-frontend/src/views/setting/basic/{brand,unit,currency,model-spec}/index.vue",
 menu="基础设置 > 基本配置 > 品牌 / 单位 / 币别 / 型号规格",
 pre=["测试账号已登录且有基本配置维护权限"],
 data="""  needs:
    - 品牌名=QA品牌2_<run_id>（≤20）；空名=必填边界；超长=21 字符
    - 单位名=QA单位2_<run_id>；单位类型=计量单位（2）
    - 币别名=QA币别_<run_id>，IOS 编号=QAUSD；IOS 空=必填边界
    - 子型号规格=QA规格3_<run_id>，父规格=下拉选存量项
  pool: writable
  refs: []
  cleanup: 删除本用例新建的品牌/单位/币别/子规格""",
 steps=["进入「基本配置 > 品牌」页，新增时名称留空提交",
        "名称填 21 字符提交",
        "填合法名称 QA品牌2_<run_id> 提交并在列表查询",
        "依次到单位、币别、型号规格页做新增（币别 IOS 留空一次验证必填），并编辑、删除各一条"],
 expect=["空名/超长名提交被拒并有提示",
        "合法新增成功，列表可查到",
        "币别 IOS 留空被拒；各对象编辑后列表显示新值；删除后列表不再显示"],
 asserts=[("名称为空/超长被拒","R-MD-006#acceptance[0]"),
          ("删除后列表不再显示","R-MD-006#acceptance[2]")]),

dict(id="UI-MD-008", title="汇率新增：必填与币别关联", pri="P1", crit="B", req="[R-MD-006]",
 tags="[汇率, 新增, 必填, pair_with:API-MD-011]",
 source="repos/ctrm-frontend/src/views/setting/basic/exchange-rate/index.vue | 汇率页",
 menu="基础设置 > 基本配置 > 汇率",
 pre=["测试账号已登录且有汇率维护权限","下拉中已有原币/目标币"],
 data="""  needs:
    - 原币=下拉选一项；目标币=下拉选另一项
    - 汇率值留空=必填边界；合法值=7.2500
  pool: writable
  refs: []
  cleanup: 删除本用例新建的汇率记录""",
 steps=["进入「基本配置 > 汇率」页，点新增",
        "汇率值留空提交",
        "选原币、目标币并填汇率 7.2500 提交",
        "列表查询该汇率"],
 expect=["汇率留空被拒并提示必填",
        "合法新增成功，列表显示原币/目标币/汇率值与输入一致"],
 asserts=[("汇率留空被拒","R-MD-006#acceptance[0]"),
          ("列表显示汇率与输入一致","R-MD-006#acceptance[1]")]),

dict(id="UI-MD-009", title="报价新增：金额字段与上下架", pri="P0", crit="C", req="[R-MD-008]",
 tags="[报价, 金额, 上下架, C档, pair_with:API-MD-013]",
 source="repos/ctrm-frontend/src/views/setting/common/quote/index.vue | 报价列表/新增表单，调 goodsPrice/*",
 menu="基础设置 > 通用设置 > 报价",
 pre=["测试账号已登录且有报价维护权限","下拉中已有商品与公司主体"],
 data="""  needs:
    - 商品=下拉选一项；报价公司=下拉选一项
    - 一口价留空=必填边界；合法=3260.50
    - 基差价=-80.00（负值）；暂定价=3300.00
    - 有效期=2026-12-15 ~ 2026-12-31；状态=上架（1）/下架（2）
  pool: writable
  refs: []
  cleanup: 删除本用例新建的报价""",
 steps=["进入「基础设置 > 通用设置 > 报价」页，点新增",
        "一口价留空提交",
        "填一口价 3260.50、基差价 -80.00、暂定价 3300.00、有效期、状态选上架提交",
        "列表查询该报价，核对金额显示",
        "将该报价改为下架，刷新列表查看状态"],
 expect=["一口价为空被拒并提示必填",
        "合法新增成功，列表可查到该报价",
        "列表显示三种金额与输入一致（含负基差 -80.00）",
        "下架后列表状态显示「下架」"],
 asserts=[("一口价为空被拒","R-MD-008#acceptance[0]"),
          ("列表金额显示与输入一致","R-MD-008#acceptance[2]"),
          ("下架后状态显示下架","R-MD-008#state_machine")]),

dict(id="UI-MD-010", title="合约月新增：必填与下拉可选", pri="P1", crit="B", req="[R-MD-009]",
 tags="[合约月, 新增, 下拉, pair_with:API-MD-016]",
 source="repos/ctrm-frontend/src/views/setting/basic/contract-month/index.vue | 合约月页",
 menu="基础设置 > 基本配置 > 合约月",
 pre=["测试账号已登录且有合约月维护权限"],
 data="""  needs:
    - 合约月名=2027年01月；空=必填边界；超长=257 字符
    - 备注=QA合约月测试_<run_id>（≤256）
  pool: writable
  refs: []
  cleanup: 删除本用例新建的合约月""",
 steps=["进入「基础设置 > 基本配置 > 合约月」页，点新增",
        "名称留空提交",
        "名称填 257 字符提交",
        "填 2027年01月 与备注提交",
        "列表查询，并在某业务下拉中查看是否可选"],
 expect=["名称为空被拒并提示必填",
        "超长名称被拒并有长度提示",
        "合法新增成功，列表可查到 2027年01月",
        "相关业务下拉中可选该合约月"],
 asserts=[("名称为空被拒","R-MD-009#acceptance[1]"),
          ("业务下拉可选该合约月","R-MD-009#acceptance[3]")]),

dict(id="UI-MD-011", title="集团新增：必填与客户归属", pri="P2", crit="B", req="[R-MD-007]",
 tags="[集团, 新增, 归属, pair_with:API-MD-014]",
 source="repos/ctrm-frontend/src/views/setting/client_manage/group/index.vue | 集团列表/新增表单",
 menu="基础设置 > 客户管理 > 集团",
 pre=["测试账号已登录且有集团维护权限","已有可归属的测试客户"],
 data="""  needs:
    - 编码=QA_GRP_<run_id>，名称=QA测试集团_<run_id>
    - 联系人=QA联系人，电话=13800000002（均必填）
    - 归属客户=QA客户_<run_id>
  pool: writable
  refs: []
  cleanup: 删除 QA_GRP_<run_id> 并恢复客户归属""",
 steps=["进入「基础设置 > 客户管理 > 集团」页，点新增",
        "集团名称留空提交",
        "填齐编码/名称/联系人/电话提交",
        "在列表查询并为某客户设置归属到该集团，查看客户详情"],
 expect=["名称为空被拒并提示必填",
        "合法新增成功，列表可查到该集团",
        "客户详情显示所属集团为 QA测试集团_<run_id>"],
 asserts=[("名称为空被拒","R-MD-007#acceptance[0]"),
          ("客户详情显示所属集团","R-MD-007#acceptance[1]")]),

dict(id="UI-MD-012", title="物流公司新增：必填与 CRUD", pri="P1", crit="B", req="[R-MD-006]",
 tags="[物流公司, 新增, CRUD, pair_with:API-MD-015]",
 source="repos/ctrm-frontend/src/views/setting/logisticsCompany/index.vue | 物流公司页",
 menu="基础设置 > 基本配置 > 物流公司",
 pre=["测试账号已登录且有物流公司维护权限"],
 data="""  needs:
    - 编码=QA_LOG_<run_id>，公司名称=QA测试物流_<run_id>
    - 公司名称留空=必填边界；状态按界面可选项选
  pool: writable
  refs: []
  cleanup: 删除 QA_LOG_<run_id>""",
 steps=["进入「基础设置 > 基本配置 > 物流公司」页，点新增",
        "公司名称留空提交",
        "填编码 QA_LOG_<run_id>、名称 QA测试物流_<run_id>、状态提交",
        "列表查询后编辑名称，再删除"],
 expect=["公司名称为空被拒并提示必填",
        "合法新增成功，列表可查到该物流公司",
        "编辑后列表显示新名称；删除后列表不再显示"],
 asserts=[("公司名称为空被拒","R-MD-006#acceptance[0]"),
          ("删除后列表不再显示","R-MD-006#acceptance[2]")]),
]

def render(c):
    s = header(c["id"], c["title"], c["pri"], c["crit"], c["req"], c["tags"])
    s += "source:\n  - file: " + c["source"] + "\n    confidence: medium\n"
    s += "preconditions:\n" + "".join(f"  - {p}\n" for p in c["pre"])
    s += "data:\n" + c["data"] + "\n"
    s += "steps:\n" + "".join(f"  - action: {x}\n" for x in c["steps"])
    s += "expect:\n" + "".join(f"  - {x}\n" for x in c["expect"])
    s += "assertions:\n"
    for expr, ref in c["asserts"]:
        s += f"  - kind: ui\n    expr: {expr}\n    oracle: {{kind: spec, ref: \"{ref}\"}}\n"
    s += ("exec_note: >-\n  UI 层用例：菜单路径与按钮文案按 setting.js 路由及页面源码核实，" 
          "具体提示语按页面实际文案核对。预期只写界面可见结果，不写 SQL/字段名；"
          "与配对 API 用例同 req，数据设计一致（QA_ 前缀 + 边界值）。\n")
    s += f"owner: \"\"\nupdated: 2026-12-14\ntags: {c['tags']}\n"
    return s

for c in CASES:
    p = f"{OUT}/{c['id']}.yaml"
    io.open(p, "w", encoding="utf-8").write(render(c))
    print("WROTE", c["id"])

print("TOTAL", len(CASES))
