/**
 * 营销日历节点数据与倒计时计算工具
 * 参考开源项目 https://github.com/Sherman-shop/moment-calendar (MIT License)
 * 农历节日日期已核对 2026–2028 年公历对照表
 */

export type MarketingNodeType = '法定' | '传统' | '西方' | '电商大促' | '节点' | '季节';

export interface MarketingFestivalDef {
  key: string;
  name: string;
  emoji: string;
  type: MarketingNodeType;
  lead: number; // 建议提前预热天数
  fit: string[];
}

export interface MarketingCalendarNode extends MarketingFestivalDef {
  id: string;
  date: string; // YYYY-MM-DD
  dateObj: Date;
  days: number; // 距离今天的天数（0 表示就是今天）
}

export const MARKETING_INDUSTRIES = [
  '全部',
  '餐饮',
  '零售电商',
  '美业',
  '美妆',
  '服饰',
  '母婴',
  '教育',
  '健身',
  '门店',
  '数码',
  '旅游',
] as const;

export const MARKETING_RANGES = [
  { value: 30, label: '30 天内' },
  { value: 90, label: '90 天内' },
  { value: 365, label: '一年内' },
  { value: 9999, label: '全部' },
] as const;

const FESTIVALS: Record<string, Omit<MarketingFestivalDef, 'key'>> = {
  yuandan: { name: '元旦', emoji: '🎊', type: '法定', lead: 10, fit: ['门店', '餐饮', '零售电商', '教育', '健身'] },
  nianhuo: { name: '年货节', emoji: '🧺', type: '电商大促', lead: 18, fit: ['零售电商', '餐饮', '门店', '母婴'] },
  laba: { name: '腊八节', emoji: '🥣', type: '传统', lead: 4, fit: ['餐饮', '零售电商', '门店'] },
  xiaonian: { name: '小年', emoji: '🏮', type: '传统', lead: 5, fit: ['餐饮', '零售电商', '门店', '美业'] },
  chuxi: { name: '除夕 / 春节', emoji: '🧨', type: '法定', lead: 30, fit: ['餐饮', '零售电商', '门店', '旅游', '美业', '母婴'] },
  qingrenjie: { name: '情人节', emoji: '💐', type: '西方', lead: 12, fit: ['餐饮', '美业', '服饰', '零售电商', '旅游'] },
  yuanxiao: { name: '元宵节', emoji: '🏮', type: '传统', lead: 5, fit: ['餐饮', '零售电商', '门店', '母婴'] },
  nvshen: { name: '女神节 3·8', emoji: '👗', type: '节点', lead: 12, fit: ['美业', '美妆', '服饰', '零售电商', '餐饮', '健身', '母婴'] },
  longtaitou: { name: '龙抬头', emoji: '💈', type: '传统', lead: 4, fit: ['美业', '门店', '餐饮'] },
  quanyi: { name: '3·15 消费者权益日', emoji: '🛡️', type: '节点', lead: 7, fit: ['零售电商', '餐饮', '美业', '教育', '数码'] },
  yurenjie: { name: '愚人节', emoji: '🤡', type: '西方', lead: 5, fit: ['餐饮', '零售电商', '数码', '门店'] },
  qingming: { name: '清明节', emoji: '🌿', type: '法定', lead: 7, fit: ['餐饮', '旅游', '健身', '零售电商'] },
  wuyi: { name: '五一劳动节', emoji: '🧳', type: '法定', lead: 14, fit: ['旅游', '餐饮', '门店', '零售电商', '美业'] },
  muqin: { name: '母亲节', emoji: '💐', type: '西方', lead: 12, fit: ['餐饮', '美业', '美妆', '零售电商', '母婴', '服饰'] },
  w520: { name: '520 表白日', emoji: '💍', type: '节点', lead: 10, fit: ['餐饮', '美业', '美妆', '服饰', '零售电商', '旅游'] },
  liuyi: { name: '六一儿童节', emoji: '🧸', type: '节点', lead: 10, fit: ['母婴', '餐饮', '教育', '零售电商', '门店'] },
  duanwu: { name: '端午节', emoji: '🥮', type: '法定', lead: 16, fit: ['餐饮', '零售电商', '门店', '母婴', '旅游'] },
  w618: { name: '618 年中大促', emoji: '🛍️', type: '电商大促', lead: 20, fit: ['零售电商', '数码', '美妆', '服饰', '母婴'] },
  fuqin: { name: '父亲节', emoji: '👔', type: '西方', lead: 10, fit: ['餐饮', '零售电商', '数码', '服饰', '健身'] },
  shuqi: { name: '暑期季', emoji: '🏖️', type: '季节', lead: 20, fit: ['教育', '旅游', '餐饮', '健身', '母婴', '门店'] },
  qixi: { name: '七夕节', emoji: '💞', type: '传统', lead: 12, fit: ['餐饮', '美业', '美妆', '服饰', '零售电商', '旅游'] },
  kaixue: { name: '开学季', emoji: '🎒', type: '季节', lead: 14, fit: ['教育', '零售电商', '餐饮', '数码', '母婴', '门店'] },
  jiaoshi: { name: '教师节', emoji: '🍎', type: '节点', lead: 7, fit: ['教育', '餐饮', '零售电商', '美业', '门店'] },
  zhongqiu: { name: '中秋节', emoji: '🥮', type: '法定', lead: 25, fit: ['餐饮', '零售电商', '门店', '旅游', '母婴'] },
  guoqing: { name: '国庆节', emoji: '🇨🇳', type: '法定', lead: 16, fit: ['旅游', '餐饮', '零售电商', '门店', '美业', '健身'] },
  chongyang: { name: '重阳节', emoji: '🧧', type: '传统', lead: 7, fit: ['餐饮', '零售电商', '门店', '健身', '旅游'] },
  wansheng: { name: '万圣节', emoji: '🎃', type: '西方', lead: 10, fit: ['餐饮', '美业', '母婴', '零售电商', '门店'] },
  shuang11: { name: '双十一', emoji: '🛒', type: '电商大促', lead: 25, fit: ['零售电商', '服饰', '美妆', '数码', '母婴', '门店'] },
  ganen: { name: '感恩节', emoji: '🦃', type: '西方', lead: 7, fit: ['门店', '餐饮', '教育', '零售电商', '健身'] },
  heiwu: { name: '黑色星期五', emoji: '🏷️', type: '电商大促', lead: 10, fit: ['零售电商', '数码', '服饰', '美妆'] },
  shuang12: { name: '双十二', emoji: '🎁', type: '电商大促', lead: 12, fit: ['门店', '餐饮', '美业', '零售电商'] },
  dongzhi: { name: '冬至', emoji: '🥟', type: '传统', lead: 5, fit: ['餐饮', '零售电商', '门店', '健身'] },
  pingan: { name: '平安夜 / 圣诞节', emoji: '🎄', type: '西方', lead: 14, fit: ['餐饮', '零售电商', '美业', '服饰', '母婴', '旅游'] },
  kuanian: { name: '跨年夜', emoji: '🎆', type: '节点', lead: 12, fit: ['餐饮', '健身', '教育', '门店', '旅游'] },
};

/** 2026–2028 年公历与农历对照发生日期表 */
const SCHEDULE: [string, keyof typeof FESTIVALS][] = [
  // 2026
  ['2026-01-01', 'yuandan'],
  ['2026-01-20', 'nianhuo'],
  ['2026-01-26', 'laba'],
  ['2026-02-10', 'xiaonian'],
  ['2026-02-14', 'qingrenjie'],
  ['2026-02-16', 'chuxi'],
  ['2026-03-03', 'yuanxiao'],
  ['2026-03-08', 'nvshen'],
  ['2026-03-15', 'quanyi'],
  ['2026-03-20', 'longtaitou'],
  ['2026-04-01', 'yurenjie'],
  ['2026-04-05', 'qingming'],
  ['2026-05-01', 'wuyi'],
  ['2026-05-10', 'muqin'],
  ['2026-05-20', 'w520'],
  ['2026-06-01', 'liuyi'],
  ['2026-06-18', 'w618'],
  ['2026-06-19', 'duanwu'],
  ['2026-06-21', 'fuqin'],
  ['2026-07-01', 'shuqi'],
  ['2026-08-19', 'qixi'],
  ['2026-09-01', 'kaixue'],
  ['2026-09-10', 'jiaoshi'],
  ['2026-09-25', 'zhongqiu'],
  ['2026-10-01', 'guoqing'],
  ['2026-10-18', 'chongyang'],
  ['2026-10-31', 'wansheng'],
  ['2026-11-11', 'shuang11'],
  ['2026-11-26', 'ganen'],
  ['2026-11-27', 'heiwu'],
  ['2026-12-12', 'shuang12'],
  ['2026-12-22', 'dongzhi'],
  ['2026-12-24', 'pingan'],
  ['2026-12-31', 'kuanian'],
  // 2027
  ['2027-01-01', 'yuandan'],
  ['2027-01-10', 'nianhuo'],
  ['2027-01-15', 'laba'],
  ['2027-01-30', 'xiaonian'],
  ['2027-02-05', 'chuxi'],
  ['2027-02-14', 'qingrenjie'],
  ['2027-02-20', 'yuanxiao'],
  ['2027-03-08', 'nvshen'],
  ['2027-03-09', 'longtaitou'],
  ['2027-03-15', 'quanyi'],
  ['2027-04-01', 'yurenjie'],
  ['2027-04-05', 'qingming'],
  ['2027-05-01', 'wuyi'],
  ['2027-05-09', 'muqin'],
  ['2027-05-20', 'w520'],
  ['2027-06-01', 'liuyi'],
  ['2027-06-09', 'duanwu'],
  ['2027-06-18', 'w618'],
  ['2027-06-20', 'fuqin'],
  ['2027-07-01', 'shuqi'],
  ['2027-08-08', 'qixi'],
  ['2027-09-01', 'kaixue'],
  ['2027-09-10', 'jiaoshi'],
  ['2027-09-15', 'zhongqiu'],
  ['2027-10-01', 'guoqing'],
  ['2027-10-08', 'chongyang'],
  ['2027-10-31', 'wansheng'],
  ['2027-11-11', 'shuang11'],
  ['2027-11-25', 'ganen'],
  ['2027-11-26', 'heiwu'],
  ['2027-12-12', 'shuang12'],
  ['2027-12-22', 'dongzhi'],
  ['2027-12-24', 'pingan'],
  ['2027-12-31', 'kuanian'],
  // 2028
  ['2028-01-01', 'yuandan'],
  ['2028-01-04', 'laba'],
  ['2028-01-10', 'nianhuo'],
  ['2028-01-19', 'xiaonian'],
  ['2028-01-25', 'chuxi'],
  ['2028-02-09', 'yuanxiao'],
  ['2028-02-14', 'qingrenjie'],
  ['2028-02-26', 'longtaitou'],
  ['2028-03-08', 'nvshen'],
  ['2028-03-15', 'quanyi'],
  ['2028-04-01', 'yurenjie'],
  ['2028-04-04', 'qingming'],
  ['2028-05-01', 'wuyi'],
  ['2028-05-14', 'muqin'],
  ['2028-05-20', 'w520'],
  ['2028-05-28', 'duanwu'],
  ['2028-06-01', 'liuyi'],
  ['2028-06-18', 'w618'],
  ['2028-06-18', 'fuqin'],
  ['2028-07-01', 'shuqi'],
  ['2028-08-26', 'qixi'],
  ['2028-09-01', 'kaixue'],
  ['2028-09-10', 'jiaoshi'],
  ['2028-10-01', 'guoqing'],
  ['2028-10-03', 'zhongqiu'],
  ['2028-10-26', 'chongyang'],
  ['2028-10-31', 'wansheng'],
  ['2028-11-11', 'shuang11'],
  ['2028-11-23', 'ganen'],
  ['2028-11-24', 'heiwu'],
  ['2028-12-12', 'shuang12'],
  ['2028-12-21', 'dongzhi'],
  ['2028-12-24', 'pingan'],
  ['2028-12-31', 'kuanian'],
];

const DAY_MS = 86_400_000;
const WEEKDAYS = ['日', '一', '二', '三', '四', '五', '六'];

export function buildUpcomingMarketingNodes(now = new Date()): MarketingCalendarNode[] {
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  return SCHEDULE.map(([date, key]) => {
    const def = FESTIVALS[key];
    const [y, m, d] = date.split('-').map(Number);
    const dateObj = new Date(y, m - 1, d);
    const days = Math.round((dateObj.getTime() - today.getTime()) / DAY_MS);
    return {
      ...def,
      key,
      id: `${date}-${key}`,
      date,
      dateObj,
      days,
    };
  })
    .filter((n) => n.days >= 0)
    .sort((a, b) => a.days - b.days || a.date.localeCompare(b.date));
}

export function formatCalendarDateCn(d: Date): string {
  return `${d.getFullYear()}年${d.getMonth() + 1}月${d.getDate()}日 周${WEEKDAYS[d.getDay()]}`;
}

export function formatCountdownText(days: number): string {
  return days === 0 ? '就是今天' : `${days} 天后`;
}
