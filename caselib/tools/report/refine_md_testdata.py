# -*- coding: utf-8 -*-
"""把主数据域用例的 data 段从抽象描述改造为具体可执行数据。
遵循 qa/testdata/测试数据规范.md：配置类主数据只读引用存量 ID，可写对象用 QA_ 前缀+run_id。
只改 knowledge 用例文件，遵循 schema(data 仅 needs/pool/refs/cleanup)。"""
import io, os

KB = "F:/workbuddy_workfile/spaces/2026_11_18_14-32-23/qa/knowledge/cases/api/MD"

# 每条用例的具体化 data 段。值均来自源码 @Rule 约束 / data_pools.yaml 真实样本 / 规范命名。
# 说明：needs 元素写成"字段=具体值"，边界值标注依据；refs 填存量 ID 或枚举值；pool 按规范。
DATA = {
"API-MD-001": """data:
  needs:
    - 已存在仓库编码 WH_EXIST（取存量仓库 code，如从 /stockHouse/query 取一条真实 code）
    - 新仓库编码=QA_WH_<run_id>（唯一前缀）
    - 新仓库名称=QA测试仓库_<run_id>
    - 新仓库类型=2（外部仓库，StockTypeEnum.2）
  pool: writable
  refs: ["stockHouse:存量code取一条"]
  cleanup: 删除本用例新建的 QA_WH_<run_id> 仓库（配置类，测后必删）""",

"API-MD-002": """data:
  needs:
    - 客户名称为空（必填边界：空串/空格）
    - 客户类型非法值=99（CustomerTypeEnum 仅 1集团/2非集团）
    - 客户名称超长=257 字符（@Rule maxLength=256，256 通过 / 257 拒绝）
    - 合法客户：名称=QA客户_<run_id>，编码=QA-CUST-<run_id>，客户类型=2（非集团），联系电话=13800000000
  pool: writable
  refs: []
  cleanup: 黑名单标记或软删 QA-CUST-<run_id> 客户""",

"API-MD-003": """data:
  needs:
    - 测试客户 CUST_WB=QA名单客户_<run_id>（新建，初始 is_black=0）
    - 白名单参数 black=1（→ is_black=1）
    - 黑名单参数 black=2（→ is_black=2）
    - 移除名单：/changBlack(id)（→ is_black=0）
  pool: writable
  refs: []
  cleanup: 结束后 /changBlack 将测试客户恢复 is_black=0，再软删客户""",

"API-MD-004": """data:
  needs:
    - 已存在编码（取存量商品 code 一条）
    - 新商品编码=QA_GOODS_<run_id>，名称=QA测试商品_<run_id>
    - 关联品类ID=取存量 category:1~17 一条（配置类只读）
    - 关联品牌ID=取存量 brand:1~44 一条（配置类只读）
    - 关联单位ID=取存量 unit:1（配置类只读，仅 1 条）
    - 型号规格ID=取存量 modelSpec:1~166 一条；型号规格值=DEFAULT
    - 税率=13.00（合法，@Rule min=0/max=99.99）
  pool: writable
  refs: ["category:存量", "brand:存量", "unit:1", "modelSpec:存量"]
  cleanup: 删除本用例新建的 QA_GOODS_<run_id> 商品（商品可写）""",

"API-MD-005": """data:
  needs:
    - 新主体编码=QA_CORP_<run_id>，名称=QA测试主体_<run_id>
    - 统一社会信用代码=91330100MA2QA<run_id>（18 位占位，格式待业务确认）
    - 关联品类ID列表=取存量 category 两条（配置类只读）
    - 关联仓库ID=取存量 stockHouse:1~179 一条（配置类只读）
    - 联系人=QA联系人，联系电话=13800000001
  pool: writable
  refs: ["category:存量两条", "stockHouse:存量一条"]
  cleanup: 删除本用例新建的 QA_CORP_<run_id> 主体（可写；配置类用法单独申请）""",

"API-MD-007": """data:
  needs:
    - 合法商品基础字段：编码=QA_GOODS_REQ_<run_id>，名称=QA关联必填测试
    - 关联品类ID/品牌ID/单位ID/型号规格ID/规格值：逐条抽取，每次留空其中一项
      ①品类ID空 ②品牌ID空 ③单位ID空 ④型号规格ID空 ⑤规格值空（@Rule required 各一条）
    - 其余字段填合法值（参照 data_pools.yaml 存量 ID）
  pool: synthetic
  refs: ["category:存量", "brand:存量", "unit:1", "modelSpec:存量"]
  cleanup: 无（用例均被拒，不产生数据）""",

"API-MD-008": """data:
  needs:
    - 品牌名=QA品牌_<run_id>（名称 maxLength=20，QA品牌_1120 约 10 字符，合法）
    - 单位名=QA单位_<run_id>（maxLength=20），单位类型=1（库存单位，UnitTypeEnum）
    - 父型号规格名=QA规格父_<run_id>；子型号规格名=QA规格子_<run_id>（parentId=父ID）
    - 品类编码=QA_CAT_<run_id>，品类名=QA品类_<run_id>（maxLength=20），品类分类ID=取存量 categoryType:1~3
    - 品类期货代码=QA_FUT_<run_id>，期现换算系数=1.000，税率=13.00（min0/max99.99）
    - 商品编码=QA_GOODS_CHAIN_<run_id>，名称=QA链路商品_<run_id>
  pool: writable
  refs: ["categoryType:存量1~3"]
  cleanup: 按创建逆序删除（商品→品类→子规格→父规格→单位→品牌），均 QA_ 前缀""",

"API-MD-009": """data:
  needs:
    - 被引用商品 GOODS_CHAIN=QA_GOODS_CHAIN_<run_id>（引用品类 CAT_TEST、品牌 BR_TEST，承接 API-MD-008 数据或按同法重建）
    - 被引用品类ID=CAT_TEST（QA_CAT_<run_id>），被引用品牌ID=BR_TEST（QA品牌_<run_id>）
  pool: writable
  refs: ["API-MD-008:QA_GOODS_CHAIN"]
  cleanup: 恢复测试数据；本条为已知缺陷验证(P3)，删除后商品悬空引用即为缺陷证据，勿修""",

"API-MD-010": """data:
  needs:
    - 品牌：合法名=QA品牌2_<run_id>（≤20）；空名=必填边界；超长=21 字符（maxLength=20）
    - 单位：合法名=QA单位2_<run_id>（≤20）；单位类型=2（计量单位）
    - 币别：合法名=QA币别_<run_id>（≤20），IOS 编号=QAUSD（≤20）；IOS 空=必填边界
    - 子型号规格：名=QA规格3_<run_id>，父ID=取存量 modelSpec:1~166 一条（配置类只读）
  pool: writable
  refs: ["modelSpec:存量一条作父"]
  cleanup: 删除本用例新建的品牌/单位/币别/子规格（新建对象测后删）""",

"API-MD-011": """data:
  needs:
    - 原币ID=取存量 currency:1（配置类只读，仅 1 条）；目标币ID=QA币别_<run_id>（API-MD-010 新建）或第二币别
    - 汇率值合法=7.2500；汇率为空=必填边界（@Rule required）
    - 汇率超长=16 位数字串（maxLength=15，按 toString().length() 计）
  pool: writable
  refs: ["currency:1", "QA币别:API-MD-010新建"]
  cleanup: 删除本用例新建的汇率记录（存量 goodsPrice/exchangeRate count=0，汇率可新建）""",

"API-MD-012": """data:
  needs:
    - 品类分类ID=取存量 categoryType:1~3（配置类只读）
    - 品类编码=QA_CAT2_<run_id>，品类名=QA品类2_<run_id>（≤20）
    - 期货代码=QA_FUT2_<run_id>；留空=必填边界
    - 期现换算系数=1.000（required，maxLength=15）
    - 品牌ID列表=取存量 brand 一条；型号规格ID列表=取存量 modelSpec 一条；单位ID=unit:1
    - 税率=13.00（合法）；税率边界=0（min）、99.99（max）、-0.01（低于min拒绝）、99.99以上（超max拒绝）
  pool: writable
  refs: ["categoryType:存量1~3", "brand:存量", "modelSpec:存量", "unit:1"]
  cleanup: 删除本用例新建的 QA_CAT2_<run_id> 品类""",

"API-MD-013": """data:
  needs:
    - 商品ID=取存量 goods:168 一条（配置类只读）；公司主体ID=取存量 corporation:1~3 一条
    - 一口价=3260.50（合法）；空=必填边界；超长=16 位数字串（maxLength=15）
    - 基差价=-80.00（可为负，基差常见负值）；暂定价=3300.00
    - 有效期 start=2026-12-15 / end=2026-12-31（格式 YYYY-MM-DD，需按接口实际格式核实）
    - 状态 priceStatus=1（上架）；非法值=99（PriceStatusEnum 仅 1/2）；下架=2
  pool: writable
  refs: ["goods:存量一条", "corporation:存量一条"]
  cleanup: 删除本用例新建的报价（存量 goodsPrice count=0，报价可新建）""",

"API-MD-014": """data:
  needs:
    - 集团编码=QA_GRP_<run_id>，集团名=QA测试集团_<run_id>
    - 联系人=QA联系人，联系电话=13800000002（groupCode/groupName/contractName/contractPhone 均 required）
    - 归属客户ID=QA客户_<run_id>（API-MD-002 新建的可写客户）
  pool: writable
  refs: ["customer:QA客户新建"]
  cleanup: 删除本用例新建的集团并恢复客户归属（group_id 置空）""",

"API-MD-015": """data:
  needs:
    - 物流编码=QA_LOG_<run_id>，公司名称=QA测试物流_<run_id>（companyName required）
    - 状态=1（启用，Logistics status 字典值以源码为准，待核实具体枚举）
    - 公司名称为空=必填边界
  pool: writable
  refs: []
  cleanup: 删除本用例新建的 QA_LOG_<run_id> 物流公司（存量 logistics count=0）""",

"API-MD-016": """data:
  needs:
    - 合约月名=2027年01月（QA 命名不适用，合约月为业务值）；空=必填边界
    - 超长=257 字符（maxLength=256）
    - 备注=QA合约月测试_<run_id>（≤256）
  pool: writable
  refs: []
  cleanup: 删除本用例新建的合约月（配置类，测后必删）""",
}

ok = True
for cid, newblock in DATA.items():
    p = f"{KB}/{cid}.yaml"
    if not os.path.exists(p):
        print("MISSING", cid); ok = False; continue
    t = io.open(p, encoding="utf-8").read()
    lines = t.split("\n")
    # 定位 data: 块（顶层）到下一个顶层块
    start = None; end = None; base = 0
    for i, ln in enumerate(lines):
        if ln.startswith("data:"):
            start = i; base = 0; break
    if start is None:
        print("NO data:", cid); ok = False; continue
    for j in range(start + 1, len(lines)):
        ln = lines[j]
        if ln.strip() and not ln.startswith(" ") and not ln.startswith("#"):
            end = j; break
    if end is None:
        end = len(lines)
    new_lines = lines[:start] + newblock.split("\n") + lines[end:]
    io.open(p, "w", encoding="utf-8").write("\n".join(new_lines))
    print("REFINED", cid)

print("DONE", "ALL OK" if ok else "HAS ERROR")
