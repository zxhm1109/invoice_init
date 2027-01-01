// 示例片段：一口价合同创建（业务动作级，只做事不判定，不含断言与造数）
export default async function run(ctx, args = {}) {
  const code = args.code || 'QA-FP-001';
  return {
    ok: true,
    vars: { contractCode: code },
    result: { contractCode: code, priceType: 'fixed', action: 'create' },
  };
}
