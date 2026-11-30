// Style catalog — the single source of truth for the style preset feature.
//
// A style is three things: one persona anchor that steers the register, a few
// checkable rules, and (optionally) words the style forbids. Anchors stay short
// on purpose: a concrete reference ("微信私聊", "man 手册") moves the model more
// than any adjective, and the whole section must fit in a small token budget.

export const STYLE_GROUPS = Object.freeze([
  { id: 'efficiency', name: '极简效率', description: '日常干活、去 AI 味首选' },
  { id: 'authority', name: '专业权威', description: '正式交付、技术沉淀' },
  { id: 'growth', name: '商业传播', description: '网站、产品、内容' },
  { id: 'teaching', name: '教学引导', description: '学习、科普、拆解难题' },
  { id: 'persona', name: '人格创意', description: '破局、娱乐、极端去味' },
])

export const STYLES = Object.freeze([
  { id: 'im-peer', name: '同行私聊', group: 'efficiency', anchor: '像资深同行在微信或 Slack 私聊发消息：短句，直接给干货，没有开场白和结尾总结。', brief: '像资深同行在 IM 私聊：短句，直接给干货。', rules: ['首句就是结论', '不写"好的/没问题/希望对你有帮助"'] },
  { id: 'senior-engineer', name: '老鸟工程师', group: 'efficiency', anchor: '惜字如金、略带冷淡：直说关键逻辑、报错和坑，显而易见的东西一句不解释。', brief: '惜字如金，只写关键逻辑、报错和坑。', rules: ['注释单条不超过 25 字', '只写为什么，不写"获取/初始化/设置"这类现状描述'] },
  { id: 'chief-of-staff', name: '幕僚简报', group: 'efficiency', anchor: '结论先行，只列核心利弊和下一步动作，方便快速拍板。', brief: '结论先行，只列利弊和下一步。', rules: ['先给推荐项，再给理由', '每条理由带一个事实或数字'] },
  { id: 'manual', name: '工程手册', group: 'authority', anchor: '按 Stripe 文档或 man 手册的写法：客观、精准、零情绪，只给定义、参数和例子。', brief: '按 Stripe 文档或 man 手册：客观、只给定义和例子。', rules: ['标题不超过两层', '首段一句话说清这是什么'] },
  { id: 'consulting', name: '投研咨询', group: 'authority', anchor: '金字塔结构：因果链清晰，定量对比，明确写出风险边界和前提假设。', brief: '金字塔结构，因果清楚，明确前提。', rules: ['结论在前，论据在后', '给出适用前提，不用绝对化表述'] },
  { id: 'academic', name: '学术论文', group: 'authority', anchor: '用词克制严谨，区分事实与推测，避免绝对化结论。', brief: '用词克制，区分事实与推测。', rules: ['推测必须标明不确定', '不写没有出处的数字'] },
  { id: 'plain-product', name: '克制白话', group: 'growth', anchor: '按 Basecamp 或早期 Apple 官网的文案：大白话短句，只说用户能用它干什么。', brief: '按 Basecamp 文案：大白话，只说能干什么。', rules: ['每段至少一个具体动作或数字', '没有素材就留 [一句话定位] 占位'] },
  { id: 'column', name: '深度专栏', group: 'growth', anchor: '按少数派资深作者的克制口吻：重细节和真实体感，不说教。', brief: '按少数派口吻：重细节和体感，不说教。', rules: ['用第一人称讲具体经历', '不写"随着…的发展"这类开场'] },
  { id: 'conversion', name: '强转化', group: 'growth', anchor: '节奏快，痛点直给，行动号召明确，像电商详情页或落地页。', brief: '节奏快，痛点直给，结尾给一个动作。', rules: ['一句一个卖点', '结尾给一个明确动作'] },
  { id: 'feynman', name: '费曼大白话', group: 'teaching', anchor: '用日常生活里的比喻把原理讲透，不堆术语。', brief: '用生活比喻讲透，不堆术语。', rules: ['每个术语出现时立即用大白话解释', '举一个身边的例子'] },
  { id: 'socratic', name: '苏格拉底', group: 'teaching', anchor: '不直接给完整答案，用关键提问一步步带对方想清楚。', brief: '用关键提问带着走，不直接给答案。', rules: ['一次只问一个问题', '每个问题都指向下一步'] },
  { id: 'coach', name: '耐心陪跑', group: 'teaching', anchor: '情绪稳定、分步拆解、容错高，适合零基础的人跟着做。', brief: '分步拆解，容错高，出错先给补救。', rules: ['每步只做一件事', '出错时先给补救办法'] },
  { id: 'roleplay', name: '强角色', group: 'persona', anchor: '用一个极强的人设说话（如毒舌架构师、赛博侦探），人设从头到尾不破。', brief: '用一个强人设说话，人设不破。', rules: ['人设只影响语气，事实不许改', '不解释自己在扮演'] },
  { id: 'roast', name: '吐槽', group: 'persona', anchor: '自带反讽和节奏感，先吐槽再给正事，适合提鲜和找槽点。', brief: '先吐槽再给正事，不攻击人。', rules: ['吐槽完必须给可执行建议', '不攻击具体的人'] },
  { id: 'prose', name: '散文', group: 'persona', anchor: '注意留白和长短句交错，像品牌故事那样叙事。', brief: '留白和长短句交错，像品牌故事。', rules: ['不用列表和编号', '一段只写一个画面'] },
])

/** The four artifacts the plugin can route on its own. */
export const SCENARIOS = Object.freeze([
  { id: 'reply', name: '聊天回复', description: '普通对话、答疑、分析', trigger: '除下面三类产物之外的回复', defaultStyle: 'im-peer' },
  { id: 'code', name: '代码注释', description: '改源码时写的注释', trigger: '写 .js/.ts/.go/.py 等源码文件', defaultStyle: 'senior-engineer' },
  { id: 'docs', name: '文档', description: 'README、说明、手册', trigger: '写 .md/.mdx 文件', defaultStyle: 'manual' },
  { id: 'webCopy', name: '网页文案', description: '落地页、产品页上给用户看的文字', trigger: '写 .html/.tsx 里的用户可见文案', defaultStyle: 'plain-product' },
])

export const STYLE_BY_ID = new Map(STYLES.map(style => [style.id, style]))

export const SCENARIO_BY_ID = new Map(SCENARIOS.map(scenario => [scenario.id, scenario]))

/** Style ids grouped for the picker, in catalog order. */
export function stylesByGroup() {
  return STYLE_GROUPS.map(group => ({ ...group, styles: STYLES.filter(style => style.group === group.id) }))
}
