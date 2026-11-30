// 平台视觉标识色与热榜/搜索类型定义（不含任何演示假数据）

export const PLAT_COLORS: Record<string, string> = {
  抖音: '#7c3aed',
  小红书: '#f43f5e',
  微博: '#f97316',
  知乎: '#2563eb',
  搜索: '#888888',
};

export interface HotItem {
  t: string;
  heat: string;
  tag?: string;
  link?: string;
}

export interface SearchItem {
  t: string;
  l: string;
  c: string;
  tags: string[];
  url?: string;
}
