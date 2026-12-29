/**
 * REG-3: the words of `find.ts` in Chinese, simplified and traditional. Chinese has no spaces between words and none in
 * front of a mark, so a word here counts only where nothing in Chinese goes on behind it: 已作废 is a mark, 已作废的券 is a
 * voucher, and 未经批准不得外传 forbids to pass a document on that may well be approved.
 */
const HAN = String.raw`\p{Script=Han}`
/** Nothing in Chinese goes on here. */
const ENDS = `(?!${HAN})`

/** 第 3 版 */
export const NUMBER = String.raw`第\s*[\d一二三四五六七八九十]{1,4}\s*[版稿次]`
export const DRAFT_WORD = String.raw`(?:(?:第[一二三四五]|初步|内部|內部|最终|最終|工作|文档|文檔|文件)?(?:草稿|草案)(?:版本?|状态|狀態|阶段|階段)?|(?:初|草拟|草擬|讨论|討論|送审|送審|审议|審議|评审|評審|征求意见|徵求意見|未定)稿|(?:尚)?未(?:批准|审批|審批|审核|審核|定稿|正式发布|正式發佈))`
/** What may stand behind a mark: 仅供内部讨论, 请勿外传, 机密. */
export const PURPOSE = String.raw`(?:\s*[-–—,，、:：]?\s*(?:仅供|僅供|仅限|僅限|供|请勿|請勿|不得|禁止|严禁|嚴禁|未经|未經).{1,40}|\s*[-–—,，、:：]?\s*(?:机密|機密|保密|绝密|絕密|内部资料|內部資料))`

const TAKEN_PLACE = String.raw`(?:取代|替代|代替|替换|替換)`
/** 已过期 and 已失效 are not here: as a line of their own they are mostly the state of a voucher, not of the document. */
export const REPLACED_WORD = String.raw`(?:(?:自\s?[^，。；\n]{2,20}\s?起)?(?:已?(?:作废|作廢|废止|廢止)|不再(?:有效|适用|適用|维护|維護))(?:\s*[-–—,，:：]?\s*(?:请|請)(?:参见|參見|参阅|參閱|使用|以).{1,80})?|(?:已|现已|現已)(?:被|由)\s?.{1,120}?${TAKEN_PLACE}|已?(?:被)?${TAKEN_PLACE}(?:为|為|文件|版本)?\s*[:：]\s*.{1,120})`

export const STATUS_FIELD = String.raw`(?:(?:文档|文檔|文件|版本|审批|審批|审核|審核|评审|評審|发布|發佈|当前|當前|页面|頁面)\s?)?(?:状态|狀態)`
export const DRAFT_VALUE = String.raw`(?:待|等待)(?:审批|審批|审核|審核|批准|评审|評審|发布|發佈|确认|確認)|(?:审批|審批|审核|審核|评审|評審|审阅|審閱|编写|編寫|起草|修订|修訂|进行|進行)中|未(?:发布|發佈|生效)|暂行|暫行`
export const REPLACED_VALUE = String.raw`已?(?:失效|停用|过期|過期|过时|過時|弃用|棄用|归档|歸檔|存档|存檔|撤回|撤销|撤銷|取代|替换|替換)`
export const VALID_VALUE = String.raw`已?(?:批准|审批|審批|审核通过|審核通過|审批通过|審批通過|发布|發佈|签署|簽署|生效)|正式(?:版本?|发布|發佈)?|定稿|(?:现行)?有效|現行有效|现行|現行|最终版|最終版`

const DOCUMENT = String.raw`(?:文档|文檔|文件|版本|规则|規則|规定|規定|制度|办法|辦法|手册|手冊|流程|规范|規範|标准|標準|协议|協議|合同|说明|說明|指南|方案|政策|页面|頁面|报告|報告)`
/** 本退货规则, 此份文档; not after 如果, which says nothing about now. */
const THIS = String.raw`(?<![如若果当當])(?:本|此)(?:份|版|个|個)?${HAN}{0,8}?${DOCUMENT}`
/** What may stand between the document and what is said of it: no comma, because another document can follow it. */
const GAP = String.raw`[^，。！？；,;!?\n原旧舊的]{0,60}?`

export const REPLACED_SENTENCE = new RegExp(
  `${THIS}${GAP}(?:(?:已|现已|現已)?被\\s?[^。！？\\n]{1,120}?${TAKEN_PLACE}|已(?:经|經)?(?:作废|作廢|废止|廢止|失效|停用|过期|過期|过时|過時)|(?:自|从|從)[^，。；\\n]{2,20}起(?:作废|作廢|废止|廢止|失效)|不再(?:有效|适用|適用|使用|维护|維護))${ENDS}`,
  'u',
)
export const DRAFT_SENTENCE = new RegExp(
  `${THIS}(?:目前|暂时|暫時|现在|當前|当前|仍然?|尚|还|還|只|仅|僅)*(?:(?:是|为|為|属于|屬於|处于|處於)\\s?(?:一份|一个|一個)?${DRAFT_WORD}|(?:尚)?未(?:获|獲|经|經)?(?:批准|审批|審批|定稿|正式发布|正式發佈))${ENDS}`,
  'u',
)

/** A name's word of its own: 草稿_退货规则, 作废_退货规则. */
export const NAME_DRAFT = String.raw`草稿|草案|初稿|(?:讨论|討論|送审|送審|审议|審議|征求意见|徵求意見|未定)稿`
export const NAME_REPLACED = String.raw`已?(?:作废|作廢|废止|廢止)|已(?:失效|过期|過期|停用)`
/** The end of a name without a sign in front: 退货规则草稿v2, 退货规则已作废. */
export const NAME_DRAFT_END = new RegExp(`(?:${NAME_DRAFT})(?:版?\\s?v?\\d[\\d.]*)?$`, 'iu')
export const NAME_REPLACED_END = /已(?:作废|作廢|废止|廢止|失效|过期|過期|停用)$/u
/** A name that is about drafts: 自动保存草稿 is a feature. */
export const NAME_OTHER = /(?:保存|编辑|編輯|删除|刪除|恢复|恢復|管理|邮件|郵件|订单|訂單|商品|文章)(?:草稿|草案)/u
/** Two words in Chinese with a space between them stand apart, as a tab does in other languages: 退货规则 草稿. */
export const APART = new RegExp(`(?<=${HAN})\\s+|(?<!\\s)\\s+(?=${HAN})`, 'u')
