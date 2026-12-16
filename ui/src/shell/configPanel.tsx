// 页面设置面板（票 config-popup/01）：菜单栏「页面设置」入口弹出的非模态浮层。
// 开合归外壳本地 state（默认关、不持久化——纯视图态，配置值仍全在核心，
// ADR 0002）；本票只搭骨架：顶部「新建页面」区（页签行加号与种类菜单退役后
// 建页的唯一入口）+ 分隔线之下的连接段占位——真实连接表单由票 02 迁进来。
import type { PageInfo } from '../generated/PageInfo'

export function ConfigPanel({
  current,
  onCreatePage,
}: {
  /** 当前选中的页面：面板内容跟着页签切换（连接段按它的种类渲染——票 02）。 */
  current: PageInfo | null
  /** 建页走外壳的 new_page 通路：新页签自动选中、状态栏提示都在外壳这边。 */
  onCreatePage: (kind: 'send_receive' | 'terminal') => void
}) {
  return (
    // 锚点与收起机制都在外壳（.config-anchor 定位、外点/Esc 收起），这里只画
    // 内容；id 给入口的 aria-controls 用。
    <div className="config-panel" id="config-panel">
      <div className="config-create">
        <div className="panel-title">新建页面</div>
        <div className="create-grid">
          <button className="btn-secondary" onClick={() => onCreatePage('send_receive')}>
            ＋ 收发页
          </button>
          <button className="btn-secondary" onClick={() => onCreatePage('terminal')}>
            ＋ 终端页
          </button>
        </div>
      </div>
      <div className="panel-sep" />
      {/* 连接段占位（本票只留骨架）：真实表单票 02 迁进来；占位报当前页名，
          让「面板跟着页签切换」看得见。 */}
      <div className="config-conn">
        <div className="panel-title">连接</div>
        {current === null ? (
          <p className="config-conn-empty">没有页面。</p>
        ) : (
          <p className="config-conn-empty">「{current.title}」的连接设置将出现在这里。</p>
        )}
      </div>
    </div>
  )
}
