import { useMemo, useState } from 'react';
import { Input } from '@heroui/react';
import { m } from 'motion/react';
import { Icon } from '../icons';
import { MOTION_SPRING } from '../motion';
import {
  MARKETING_INDUSTRIES,
  MARKETING_RANGES,
  buildUpcomingMarketingNodes,
  formatCalendarDateCn,
  formatCountdownText,
} from '../data/marketingCalendar';

function countdownLevel(days: number): 'today' | 'soon' | 'near' | 'normal' {
  if (days === 0) return 'today';
  if (days <= 7) return 'soon';
  if (days <= 21) return 'near';
  return 'normal';
}

export default function Rili() {
  const allNodes = useMemo(() => buildUpcomingMarketingNodes(), []);
  const [search, setSearch] = useState('');
  const [industry, setIndustry] = useState<string>('全部');
  const [rangeDays, setRangeDays] = useState<number>(90);
  const [selectedId, setSelectedId] = useState<string | null>(() => allNodes[0]?.id ?? null);

  const nextNode = allNodes[0] ?? null;

  const filteredNodes = useMemo(() => {
    const q = search.trim().toLowerCase();
    return allNodes.filter((n) => {
      if (n.days > rangeDays) return false;
      if (industry !== '全部' && !n.fit.includes(industry)) return false;
      if (q && !n.name.toLowerCase().includes(q) && !n.type.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [allNodes, rangeDays, industry, search]);

  const prepDaysLeft = nextNode ? nextNode.days - nextNode.lead : 0;

  return (
    <div className="rili-wrap">
      {/* 1. 下一个营销节点 Hero 卡片 */}
      {nextNode && (
        <section className="rili-hero">
          <div className="rili-hero-left">
            <span className="rili-hero-emoji" aria-hidden="true">{nextNode.emoji}</span>
            <div className="rili-hero-meta">
              <div className="rili-hero-eyebrow">下一个营销节点</div>
              <h2 className="rili-hero-title">{nextNode.name}</h2>
              <div className="rili-hero-sub">
                <span>{formatCalendarDateCn(nextNode.dateObj)}</span>
                <span className="rili-dot">·</span>
                <span>建议提前 {nextNode.lead} 天开始预热</span>
              </div>
            </div>
          </div>

          <div className="rili-hero-count">
            <div className="rili-hero-num">{nextNode.days}</div>
            <div className="rili-hero-unit">{nextNode.days === 0 ? '今天' : '天后'}</div>
          </div>

          <div className="rili-hero-tip">
            {prepDaysLeft > 0 ? (
              <span>
                ⏳ 距离<b>建议开始筹备</b>还有 <strong>{prepDaysLeft}</strong> 天，现在定方案刚刚好。
              </span>
            ) : (
              <span>
                🔥 已进入预热期，<strong className="hot">今天就该发第一条内容了</strong>。
              </span>
            )}
          </div>
        </section>
      )}

      {/* 2. 搜索 / 行业 / 时间范围筛选栏 */}
      <section className="panel rili-filter-panel">
        <div className="panel-body rili-filter-grid">
          <div className="rili-filter-col search">
            <div className="rili-filter-label">
              <Icon name="search" className="ic" size={13} />
              <span>搜索节日</span>
            </div>
            <Input
              size="sm"
              variant="bordered"
              value={search}
              onValueChange={setSearch}
              isClearable
              onClear={() => setSearch('')}
              placeholder="输入节日名，如：中秋 / 情人节"
              aria-label="搜索节日"
            />
          </div>

          <div className="rili-filter-col industry">
            <div className="rili-filter-label">
              <span>适合我的行业</span>
            </div>
            <div className="rili-chips">
              {MARKETING_INDUSTRIES.map((ind) => (
                <button
                  key={ind}
                  type="button"
                  className={`rili-chip ${industry === ind ? 'on' : ''}`}
                  onClick={() => setIndustry(ind)}
                >
                  {ind}
                </button>
              ))}
            </div>
          </div>

          <div className="rili-filter-col range">
            <div className="rili-filter-label">
              <span>时间范围</span>
            </div>
            <div className="rili-chips">
              {MARKETING_RANGES.map((r) => (
                <button
                  key={r.value}
                  type="button"
                  className={`rili-chip ${rangeDays === r.value ? 'on' : ''}`}
                  onClick={() => setRangeDays(r.value)}
                >
                  {r.label}
                </button>
              ))}
            </div>
          </div>
        </div>
      </section>

      {/* 3. 接下来的营销节点卡片网格 */}
      <section className="panel rili-list-panel">
        <div className="panel-head">
          <h3>
            <Icon name="calendar" className="ic" size={18} /> 接下来的营销节点
          </h3>
          <div className="spacer" />
          <span className="tiny">共 {filteredNodes.length} 个节点</span>
        </div>
        <div className="panel-body">
          {filteredNodes.length > 0 ? (
            <div className="rili-grid">
              {filteredNodes.map((node) => {
                const active = selectedId === node.id;
                const level = countdownLevel(node.days);
                return (
                  <m.button
                    key={node.id}
                    type="button"
                    className={`rili-card ${active ? 'on' : ''}`}
                    onClick={() => setSelectedId(node.id)}
                    whileHover={{ y: -2, transition: MOTION_SPRING.snappy }}
                    whileTap={{ scale: 0.99, transition: MOTION_SPRING.snappy }}
                  >
                    <span className={`rili-cd ${level}`}>{formatCountdownText(node.days)}</span>
                    <div className="rili-card-top">
                      <span className="rili-card-emoji" aria-hidden="true">{node.emoji}</span>
                      <div className="rili-card-head">
                        <div className="rili-card-name">{node.name}</div>
                        <div className="rili-card-date">{node.date}</div>
                      </div>
                    </div>
                    <div className="rili-card-tags">
                      <span className="rili-tag type">{node.type}</span>
                      {node.fit.slice(0, 3).map((tag) => (
                        <span className="rili-tag" key={tag}>{tag}</span>
                      ))}
                    </div>
                  </m.button>
                );
              })}
            </div>
          ) : (
            <div className="rili-empty">
              <Icon name="calendar" className="ic" size={30} />
              <div>没有符合条件的营销节点，换个行业或时间范围试试</div>
            </div>
          )}
        </div>
      </section>
    </div>
  );
}
