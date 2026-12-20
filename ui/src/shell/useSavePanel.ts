// 「保存」面板的状态机与胶水（票 arch-deepening-2/01，spec 决定 1）：终端页
// 与收发页在 arch-deepening/02 盘点之后各自长出的同形双写——五 atoms、外点
// 收层、openSavePop 播种、save_snapshot/select_path/record/list_dir 胶水、
// 核心真值沿上对齐——收拢到一处，差异经参数表达（盘点清单见票评）。
// 纪律：
// - 本地接口零改动：调用形状照旧（ADR 0005：路径归核心选、核心读写）。
// - 接受依赖，不创造依赖：call/notify 由页面注入，hook 不自开连接（连接
//   生命周期归 usePageShell）。
// - 面板 JSX 留在页面（盘点：JSX 非逐字同形，差异三处——aria/说明文案与
//   「记录类型」下拉行；升共享组件是后续票）。hook 返回值与页面消费点的
//   对照见票评。
import { useCallback, useEffect, useState } from 'react'
import type { ListDirResult } from '../generated/ListDirResult'
import type { RecordKind } from '../generated/RecordKind'
import type { NoticeTone } from './notice'
import { useOutsideDismiss } from './useOutsideDismiss'

type CallAnswer = { ok: boolean; error: string | null; result: unknown }
type Notify = (text: string, durationMs?: number, tone?: NoticeTone) => void

export interface SavePanelOptions {
  /** 页 id（本地接口带页参数照旧；page.id 是渲染闭包里的现值）。 */
  pageId: string
  /** 页面自己的调用通路（收发页的 call / 终端页按 connectionRef 包的同形
   *  通路）：hook 只递方法与参数。 */
  call: (method: string, params: unknown) => Promise<CallAnswer>
  notify: Notify
  /** 页面信息侧的记录真值（info.recording / page.recording）：核心报的就是
   *  入口的值——只在变化沿上对齐（票 26 两页同款），流程里的乐观更新不受
   *  影响。 */
  coreRecording: boolean
  /** 打开面板播种路径框的选中路径（info.selected_path / page.selected_path，
   *  刷新后核心还记得的那份）。 */
  selectedPath: string | null | undefined
  /** 「保存当前数据」的文本来源（终端 buffer 并排文本 / 收发混合日志）。 */
  snapshotText: () => string
}

export function useSavePanel(options: SavePanelOptions) {
  const { pageId, call, notify, coreRecording, selectedPath, snapshotText } = options
  const [savePop, setSavePop] = useState(false)
  const [livePath, setLivePath] = useState('')
  const [liveKind, setLiveKind] = useState<RecordKind>('log')
  // 拆分档叫 liveSplit 不叫 split：收发页的 split 已被「收发分区显示」占着
  // （rx_tx_split 的布尔），同名会撞。
  const [liveSplit, setLiveSplit] = useState<'' | 'Mb10' | 'Mb50'>('')
  const [recording, setRecording] = useState(false)
  /** 开着的保存文件对话框：'now' = 保存当前数据，'live' = 实时保存挑路径。 */
  const [saveDialog, setSaveDialog] = useState<null | 'now' | 'live'>(null)

  // 核心报的就是入口的值：只在变化沿上对齐，setState 挪进微任务（效果里
  // 同步 setState 会级联渲染，lint 也拦）。
  useEffect(() => {
    void Promise.resolve().then(() => setRecording(coreRecording))
  }, [coreRecording])

  const closeSavePop = useCallback(() => setSavePop(false), [])
  // 点别处收起、Esc 收起（收层机制归 shell/useOutsideDismiss）：锚点含面板
  // 本体、入口图标与文件对话框——对话框开着时在里面挑位置不算外点（它在
  // pointerdown 那一拍就豁免，click 里收对话框不会把面板顺手收走）。
  useOutsideDismiss(savePop, '.record-pop, .term-download, .file-dialog', closeSavePop)

  /** 打开/收起面板：打开那一下路径框先吃页面存着的选中路径（空框才播，
   *  已填的不顶掉）。 */
  const toggleSavePop = () => {
    if (!savePop && livePath === '' && selectedPath) {
      setLivePath(selectedPath)
    }
    setSavePop(!savePop)
  }

  /** 列目录的通路：对话框用页面自己的连接调 list_dir（ADR 0005）。 */
  const listDir = async (path?: string): Promise<ListDirResult> => {
    const answer = await call('list_dir', { path: path ?? null })
    if (!answer.ok) {
      throw new Error(answer.error ?? '列目录失败')
    }
    return answer.result as ListDirResult
  }

  /** 「保存当前数据」：对话框挑完位置就落盘（save_snapshot，一次性，不追加）。 */
  const saveNow = async (path: string) => {
    setSaveDialog(null)
    const answer = await call('save_snapshot', {
      page: pageId,
      path,
      text: snapshotText(),
    })
    if (!answer.ok) {
      notify(answer.error ?? '保存没成', undefined, 'danger')
      return
    }
    notify(`已保存：${path}`, undefined, 'ok')
  }

  /** 实时保存挑完路径：只填进路径框，存不存等「开始保存」（那一步才
   *  select_path + record，界面状态和实际一致）。 */
  const pickLivePath = (path: string) => {
    setSaveDialog(null)
    setLivePath(path)
  }

  /** 「开始保存」（实时保存）：select_path 存进核心再按面板里的类型与拆分档
   *  开记录；开不成报错带原因、图标不亮。 */
  const startLive = async () => {
    if (livePath === '') {
      notify('请先选择保存路径', undefined, 'danger')
      return
    }
    await call('select_path', { page: pageId, path: livePath })
    const answer = await call('record', {
      page: pageId,
      on: true,
      kind: liveKind,
      split: liveSplit === '' ? null : liveSplit,
    })
    if (!answer.ok) {
      setRecording(false)
      notify(answer.error ?? '记录没开成', undefined, 'danger')
      return
    }
    setRecording(true)
    notify(`记录中：${livePath}`, undefined, 'ok')
  }

  /** 「停止保存」：record 关（界面状态和实际一致，取消就还是没开）。 */
  const stopLive = () => {
    setRecording(false)
    void call('record', { page: pageId, on: false }).then(() => notify('已停止记录', undefined, 'ok'))
  }

  const openSaveDialog = (kind: 'now' | 'live') => setSaveDialog(kind)
  const closeSaveDialog = useCallback(() => setSaveDialog(null), [])

  return {
    /** 入口图标：aria-expanded 与点开。 */
    savePop,
    toggleSavePop,
    /** 图标亮灭与面板锁存（真值沿上对齐 + 流程乐观更新合流后的结果）。 */
    recording,
    /** 面板体：路径框、记录类型下拉、拆分档（终端页不渲染类型行，恒 'log'）。 */
    livePath,
    setLivePath,
    liveKind,
    setLiveKind,
    liveSplit,
    setLiveSplit,
    startLive,
    stopLive,
    /** 「保存当前数据」与「挑位置」共用的对话框开合与两路分派。 */
    saveDialog,
    openSaveDialog,
    closeSaveDialog,
    saveNow,
    pickLivePath,
    /** 对话框列目录（收发页的数据源对话框也吃这一份）。 */
    listDir,
  }
}
