// AI 意图行的浮层 JSX（票 arch-deepening-2/01 盘点：两页逐字同形——空提示
// 默认就画、申报了意图才换可点按钮、点开浮出近期带意图标记的命令）。状态机
// 在 useIntentLine.ts；渲染成 fragment——两页的 `.ai-intent` 行里还挂着本页
// 的「保存」图标与面板（2026-12-19 用户口径同容器），包裹 div 留在页面。
import type { IntentLineState } from './useIntentLine'

/** 意图行本体（见上）。 */
export function IntentLine({ intent }: { intent: IntentLineState }) {
  return (
    <>
      {intent.view.active !== null ? (
        <button
          className="ai-intent-line"
          /* 全文进 title：长意图在行内被省略号截断（用户反馈「太宽」）后，
             悬停仍能读全。 */
          title={`AI 申报的当前意图：${intent.view.active}（点开看近期带意图的命令）`}
          aria-expanded={intent.open}
          onClick={intent.toggle}
        >
          🤖 正在做：{intent.view.active}
        </button>
      ) : (
        /* 空提示：不可点（没有历史可展开），指针不装手型（CSS 的
           ai-intent-line-empty 档）。 */
        <span className="ai-intent-line ai-intent-line-empty" title="AI 还没申报意图">
          🤖 正在做：
        </span>
      )}
      {intent.view.active !== null && intent.open && intent.view.entries.length > 0 && (
        <ul className="ai-intent-history" role="list">
          {intent.view.entries.map((entry, index) => (
            <li key={index}>
              <span className="ai-intent-what">{entry.intent}</span>
              <code>{entry.text}</code>
            </li>
          ))}
        </ul>
      )}
    </>
  )
}
