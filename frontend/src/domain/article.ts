import { listRows } from '@/data/local-store'
import type { EntryRow } from '@/data/types'

export const MODULE = 'article'
export const ENTITY = '公报文稿'
export const NAME = '公报文稿'
export const OPERATION_TERM = "核准文稿"
export const FIELDS = ["文稿标题", "发文单位", "公报编号", "文稿标识", "经手编辑", "登记日期", "备注"]
export const REQUIRED_FIELDS = ["文稿标题", "发文单位", "公报编号"]
export const STATUS_ORDER = ["拟稿", "待审读", "已核准", "已撤回"]
export const ACTION_RULES: Record<string, string> = {"核准文稿": "已核准", "送交审读": "待审读", "申请撤回": "已撤回"}

export function validate(values: Record<string, string>): string[] {
  return REQUIRED_FIELDS.filter((field) => !values[field]?.trim())
}

export function actionTarget(action: string): string | undefined {
  return ACTION_RULES[action]
}

// 核准前必须有校对台已提交（已核准）且未退稿的校对记录。
// 校对员只留草稿（拟稿/待审读）或意见为不通过/退稿时，复核员只能收到拒绝，
// 文稿保持待审读，不能进入已核准。
export function checkProofingForArticle(articleCode: string): { canApprove: boolean; message: string } {
  const code = String(articleCode ?? '').trim()
  if (!code) {
    return { canApprove: false, message: '文稿缺少公报编号，无法核对校对记录' }
  }
  const proofings = listRows('proofing').filter((row) => String(row['文稿编号'] ?? '') === code)
  const submitted = proofings.filter((row) => row.status === '已核准')
  if (submitted.length === 0) {
    return { canApprove: false, message: `公报 ${code} 尚无已提交的校对记录，暂不能核准` }
  }
  const rejected = submitted.filter((row) => {
    const opinion = String(row['校对意见'] ?? '')
    return opinion.includes('不通过') || opinion.includes('退稿')
  })
  if (rejected.length > 0) {
    return { canApprove: false, message: `公报 ${code} 校对意见为不通过/退稿，暂不能核准` }
  }
  return { canApprove: true, message: `公报 ${code} 校对已通过，可核准` }
}

export function domainSnapshot(rows: EntryRow[]) {
  return {
    module: MODULE,
    entity: ENTITY,
    artifact: `${ENTITY}状态记录`,
    count: rows.length,
    abnormal: rows.filter((row) => row.abnormal).length,
    byStatus: Object.fromEntries(
      STATUS_ORDER.map((status) => [status, rows.filter((row) => row.status === status).length]),
    ),
  }
}
