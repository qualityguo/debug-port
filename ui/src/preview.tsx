/* dev-only 的布局预览页（vite dev 开 /preview.html），不进构建产物。
   全部组件留在单文件且不导出，fast refresh 不适用——关掉那条规则。 */
/* eslint-disable react-refresh/only-export-components */
// 布局预览入口（dev-only，`npx vite` 后开 /preview.html）：不连核心，用假
// 数据照搬外壳与两个页面的类名结构，纯看布局与观感。不进 vite build 的
// 产物（rollup 输入只有 index.html），嵌进可执行文件的界面不受影响。
// 主题切换直接落根元素的 data-theme，与 shell/theme.ts 的落法一致。
import { StrictMode, useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import './App.css'

type PageKind = 'terminal' | 'send_receive'

// 页签栏与「+」种类菜单的样例（plus-direct-create/01 定形态，dev-only）：菜单
// 常开摆出来看观感（position: static 照 exemptions-popover 样例的惯例——这里
// 连锚定一并撤掉，挂在页签栏 markup 里看结构）。菜单只有两项种类按钮（静态，
// 不接线）；建页即走、没有表单——旧版「＋ 新建连接」面板随草稿退役。
const PlusMenu = () => (
  <div className="tab-add-wrap" style={{ position: 'static' }}>
    <button type="button" className="tab-add" aria-expanded title="新建页面">
      +
    </button>
    <div className="tab-menu" role="menu" style={{ position: 'static' }}>
      <button type="button" role="menuitem">收发页</button>
      <button type="button" role="menuitem">终端页</button>
    </div>
  </div>
)

const Tabbar = ({
  pages,
  current,
  onSelect,
}: {
  pages: { key: number; title: string; kind: PageKind; conn?: boolean }[]
  current: number
  onSelect: (key: number) => void
}) => (
  <header className="tabbar">
    <div className="tab-tabs" role="tablist">
      {pages.map((page) => (
        <div
          key={page.key}
          className={`tab${page.key === current ? ' tab-current' : ''}`}
          role="tab"
          aria-selected={page.key === current}
          onClick={() => onSelect(page.key)}
        >
          <button type="button" className="tab-conn" aria-label="此页的连接" aria-expanded={false} title="此页的连接：改参数、断开">
            <span
              className={`tab-dot tab-dot-${page.conn === true ? 'open' : 'closed'}`}
              aria-hidden="true"
            />
          </button>
          <span className="tab-title" title={page.title}>
            {page.title}
          </span>
          <button className="tab-close" aria-label={`关闭 ${page.title}`}>×</button>
        </div>
      ))}
    </div>
    {/* 右端：「+」= 新建（plus-direct-create/01）。菜单样例常开摆观感。 */}
    <PlusMenu />
  </header>
)

const TerminalPage = () => (
  // 连接段住页签「⋯」的连接弹层（票 config-popup/02 立段、票 panel-create-draft/
  // 02 定宿主；plus-direct-create/01 起新建归「+」菜单），预览页不摆弹层，
  // 页面正文只剩终端区。
  <div className="term-page">
    <div className="term-main">
      <div className="ai-intent">
        <button className="ai-intent-line" aria-expanded="true">
          🤖 正在做：查看内核日志尾部
        </button>
        <ul className="ai-intent-history" role="list">
          <li>
            <span className="ai-intent-what">查看内核日志尾部</span>
            <code>dmesg | tail -n 50</code>
          </li>
          <li>
            <span className="ai-intent-what">确认调试机温度</span>
            <code>cat /sys/class/thermal/thermal_zone0/temp</code>
          </li>
        </ul>
        {/* 票 ui-polish3/01：「记录」并入状态行，term-bar 行已撤。 */}
        <div className="term-record">
          <button className="btn-ghost">记录</button>
        </div>
      </div>
      <div className="terminal-wrap">
        <div className="terminal" />
      </div>
    </div>
  </div>
)

const SendReceivePage = () => (
  // 连接段与两设置组同上：正文只剩右双卡片，占满整行。
  <div className="send-receive">
    <div className="sr-panes">
      <div className="ai-intent">
        <label className="term-record" title="把收发的数据整理保存到文件">
          <input type="checkbox" /> 记录
        </label>
      </div>
      <section className="receive-area" aria-label="数据日志">
        <div className="options-row sr-card-head">
          <span className="sr-card-title">数据日志</span>
          <select className="rx-encoding" title="编码" defaultValue="hex">
            <option value="ascii">ASCII</option>
            <option value="hex">HEX</option>
          </select>
          <select className="rx-charset" title="字符集" defaultValue="gbk">
            <option value="gbk">GBK</option>
            <option value="utf-8">UTF8</option>
          </select>
          {/* 右端图标组（票 config-popup/03，弹层常开摆观感，position: static
              照菜单样例的惯例）：暂停两态（⏸ 灰 / ▶ 常亮）、锁定、日志模式
              选中常亮，「⋯」配自动换行 + 周期 + 收发分区显示（票 04 接入）。
              2026-12-19 与发送卡头同款：包进 sr-head-icons 组，4px 密排。 */}
          <span className="sr-head-icons">
            <button className="icon-btn" title="停止/开始接收显示">
              <svg viewBox="0 0 16 16" width="14" height="14">
                <rect x="4" y="3" width="3" height="10" rx="1" fill="currentColor" />
                <rect x="9" y="3" width="3" height="10" rx="1" fill="currentColor" />
              </svg>
            </button>
            <button className="icon-btn" title="锁定">
              <svg viewBox="0 0 16 16" width="14" height="14">
                <rect x="4" y="7" width="8" height="6" rx="1.5" fill="currentColor" />
                <path d="M5.5 7V5a2.5 2.5 0 0 1 5 0v2" stroke="currentColor" strokeWidth="1.5" fill="none" />
              </svg>
            </button>
            <button className="icon-btn icon-btn-lit" title="日志模式">
              <svg viewBox="0 0 16 16" width="14" height="14">
                <path d="M3 4.5h10M3 8h10M3 11.5h6" stroke="currentColor" strokeWidth="1.6" fill="none" strokeLinecap="round" />
              </svg>
            </button>
            <span className="sr-more-anchor">
            <button className="icon-btn" title="更多">
              <svg viewBox="0 0 16 16" width="14" height="14">
                <circle cx="3" cy="8" r="1.4" fill="currentColor" />
                <circle cx="8" cy="8" r="1.4" fill="currentColor" />
                <circle cx="13" cy="8" r="1.4" fill="currentColor" />
              </svg>
            </button>
            <div className="sr-more-pop" style={{ position: 'static' }}>
              <div className="sr-group-title">接收设置</div>
              <div className="sr-more-row">
                <label>
                  <input type="checkbox" defaultChecked /> 自动换行
                </label>
                <input className="opt-wrap-interval" defaultValue="200" />ms
              </div>
              <div className="sr-more-row">
                <label>
                  <input type="checkbox" /> 收发分区显示
                </label>
              </div>
            </div>
            </span>
          </span>
        </div>
        <textarea className="receive-text" readOnly defaultValue={'54 65 73 74 0d 0a…'} />
      </section>
      <div className="splitter" />
      <section className="send-area" aria-label="数据发送">
        <div className="options-row sr-card-head">
          <span className="sr-card-title">数据发送</span>
          <label>
            编码{' '}
            <select className="tx-encoding" defaultValue="ascii">
              <option value="ascii">ASCII</option>
              <option value="hex">HEX</option>
            </select>
          </label>
          <label>
            字符集{' '}
            <select className="tx-charset" defaultValue="gbk">
              <option value="gbk">GBK</option>
              <option value="utf-8">UTF8</option>
            </select>
          </label>
          {/* 校验和（票 sr-head-icons-checksum）：左簇第三位，选项 None/ADD8/XOR8。 */}
          <label>
            校验和{' '}
            <select className="opt-checksum" defaultValue="off">
              <option value="off">None</option>
              <option value="sum8">ADD8</option>
              <option value="xor">XOR8</option>
            </select>
          </label>
          {/* 发送设置图标组（票 config-popup/05）：转义/回车常亮开关、校验紧凑
              下拉、文件图标、定时发送闹钟（整组靠右；条数计数退役，
              2026-12-19 用户口径）。 */}
          <span className="send-head-icons">
            <button type="button" className="icon-btn icon-send-escape" title="解析转义（发送前解析 \n \t \x.. 转义）" aria-pressed={false}>
              <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">
                <text x="1.5" y="12" fontSize="10" fontFamily="monospace" fill="currentColor">
                  {'\n'}
                </text>
              </svg>
            </button>
            <button type="button" className="icon-btn icon-send-newline icon-btn-lit" title="自动回车" aria-pressed>
              <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">
                <path d="M7 4.5L3 8.5l4 4" stroke="currentColor" strokeWidth="1.6" fill="none" strokeLinecap="round" strokeLinejoin="round" />
                <path d="M3 8.5h6.5a3 3 0 0 0 3-3v-2" stroke="currentColor" strokeWidth="1.6" fill="none" strokeLinecap="round" />
              </svg>
            </button>
            <button type="button" className="icon-btn icon-send-file" title="文件数据源" aria-pressed={false}>
              <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">
                <path d="M5 2.5h4l3 3V13a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V3.5a1 1 0 0 1 1-1z" stroke="currentColor" strokeWidth="1.3" fill="none" />
                <path d="M9 2.5v3h3" stroke="currentColor" strokeWidth="1.3" fill="none" />
              </svg>
            </button>
            <button type="button" className="icon-btn icon-autosend" title="定时发送" aria-pressed={false} aria-expanded={false}>
              <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">
                <circle cx="8" cy="8.5" r="5.2" stroke="currentColor" strokeWidth="1.5" fill="none" />
                <path d="M8 5.8v2.9l2 1.2" stroke="currentColor" strokeWidth="1.5" fill="none" strokeLinecap="round" />
                <path d="M6 1.5h4" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
              </svg>
            </button>
          </span>
        </div>
        <textarea className="send-text" defaultValue="ATZ\r\n" />
        <div className="options-row">
          <button className="btn-secondary">发送</button>
          <button className="clear-counters btn-ghost">清零</button>
        </div>
      </section>
    </div>
  </div>
)

const Dialogs = () => (
  <>
    <div className="confirm-backdrop">
      <div className="confirm approval-dialog" role="dialog" aria-modal="true" aria-label="审批框样例">
        <p>写入页面：SSH · ssh://root@192.168.1.20:22（HEX）：</p>
        <pre className="approval-text">AT+CWJAP="ssid","password"\r\n</pre>
        <p className="approval-intent">🤖 意图：配置模组连上测试热点</p>
        <p className="approval-hint">还有 0 条待批（Enter 批准，Esc 拒绝）</p>
        <label className="approval-again">
          <input type="checkbox" /> 本次不再询问（「AT+CWJAP」类）
        </label>
        <div className="confirm-actions">
          <button className="approval-allow-once btn-primary">允许</button>
          <button className="approval-deny">拒绝</button>
          <button className="approval-collapse btn-ghost">暂不处理</button>
        </div>
      </div>
    </div>
    <div className="exemptions-standalone" style={{ position: 'fixed', right: '1rem', bottom: '3rem', zIndex: 30 }}>
      <div className="exemptions-popover" style={{ position: 'static' }}>
        <ul className="approval-exemptions-list" style={{ margin: 0 }}>
          <li>
            <span className="approval-exemption-class">send_hex</span>
            <button className="approval-exemption-clear">清除</button>
          </li>
          <li>
            <button className="approval-exemptions-clear-all">全部清除</button>
          </li>
        </ul>
      </div>
    </div>
  </>
)

function Preview() {
  const [current, setCurrent] = useState(1)
  const [theme, setTheme] = useState<'light' | 'dark'>('light')
  const pages = [
    { key: 1, title: 'SSH · ssh://root@192.168.1.20:22', kind: 'terminal' as const, conn: true },
    { key: 2, title: '收发页', kind: 'send_receive' as const },
  ]
  // 主题落根元素的 data-theme，与 shell/theme.ts 的落法一致。
  useEffect(() => {
    document.documentElement.dataset.theme = theme
  }, [theme])
  const active = pages.find((page) => page.key === current)!
  return (
    <main className="shell">
      <div
        style={{
          position: 'fixed',
          top: '0.4rem',
          right: '0.6rem',
          zIndex: 40,
          display: 'flex',
          gap: '0.4rem',
        }}
      >
        <button className="btn-secondary" onClick={() => setTheme('light')}>
          浅色
        </button>
        <button className="btn-secondary" onClick={() => setTheme('dark')}>
          深色
        </button>
      </div>
      <Tabbar pages={pages} current={current} onSelect={setCurrent} />
      <section className="page-area">
        {active.kind === 'terminal' ? <TerminalPage /> : <SendReceivePage />}
      </section>
      <footer className="statusbar">
        <span className="status state-pill state-pill-open">已连接</span>
        {/* 当前页连接药丸（2026-12-19 用户口径）：左簇第二位，先是内核、再是页面。 */}
        <span className="page-status state-pill state-pill-open">已打开 /dev/ttyUSB0</span>
        {/* 临时提示钉正中固定槽位（2026-12-19 用户口径）。 */}
        <span className="notice notice-ok">已新建「串口 /dev/ttyUSB0」</span>
        {/* 右簇容器（2026-12-19 用户口径）：整簇吃 auto 贴右端，成员缺席不瘪。 */}
        <div className="statusbar-right">
          {/* 收发计数回状态栏（票 config-popup/03；2026-12-19 用户口径定址：右簇、
              免问白名单左边——临时提示钉正中，计数理论上在它右边）。 */}
          <span className="counters">
            收 <span className="rx-count">12 340</span> · 发 <span className="tx-count">6</span>
            <button className="clear-counters btn-ghost" title="收发计数清零">清零</button>
          </span>
          <div className="exemptions-standalone">
            <button className="btn-ghost approval-exemptions-toggle">免问白名单（1）</button>
          </div>
          <button className="ai-toggle btn-ghost">AI 写：允许</button>
          <button className="exit btn-ghost">退出</button>
        </div>
      </footer>
      <Dialogs />
    </main>
  )
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <Preview />
  </StrictMode>,
)
