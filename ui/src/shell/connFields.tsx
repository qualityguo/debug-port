// 连接表单的共享形态（票 panel-create-draft/01）：串口五参数行与设备下拉从
// 收发页、终端页里抽出来，面板建页的新建草稿第三处共用——config-popup 立下的
// 「不在面板里写第二份串口表单」的纪律，从口头约定落成字面上的同一份 JSX。
// 控件只换声明处：收发页的缝（conn-device、serial-baud 等）逐字段不变；终端页
// 的五参数行补上同名类（它的 e2e 按 label 文字定位，类是纯增量），设备下拉的
// 空态文案与「端口  描述」文案两边原样。
import { useCallback, useEffect, useId, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from 'react'
import {
  BAUD_RATES,
  DATA_BITS,
  FLOW_CONTROL,
  PARITY,
  STOP_BITS,
  type DeviceOption,
} from './serialOptions'
import type { SerialConnectForm } from './sendReceive/logic'
import { useOutsideDismiss } from './useOutsideDismiss'

/** 「端口  描述」的候选文案（两个空格照旧版下拉的排版）。 */
function deviceLabel(info: DeviceOption): string {
  return info.description === null ? info.port : `${info.port}  ${info.description}`
}

/** 设备下拉（票 device-pop-cap/01 自绘候选层）：原生 select 的候选高度归
 *  浏览器管，本机回退扫描把 32 个 8250 占位全端上来时一展开就近乎占满视口，
 *  CSS 够不着——换成触发钮 + 限高弹层（ui-polish3/04 退役的自绘候选在此
 *  回归，形态从输入建议层换成整体替换）。空态文案与「端口  描述」的候选
 *  渲染是唯一的（此前收发页/终端页各写一份）。扫描的节奏归调用方（收发页
 *  定时轮询、终端页聚焦才扫、草稿跟着收发页轮询），这里只画清单。
 *  开合照弹层既有机制：点击开/收、外点 + Esc 收（useOutsideDismiss）；键盘
 *  开层焦点进候选（focus 的最小滚动顺带把弹层滚进面板可视区），方向键/
 *  Home/End 走候选、Enter 点选。 */
export function DeviceSelect({
  className,
  value,
  options,
  disabled,
  onChange,
  onFocus,
}: {
  /** e2e 的缝：收发页 conn-device、终端页 term-port，调用方各自传。 */
  className: string
  value: string
  options: ReadonlyArray<DeviceOption>
  disabled: boolean
  onChange: (device: string) => void
  onFocus?: () => void
}) {
  const [open, setOpen] = useState(false)
  const optionRefs = useRef<Array<HTMLButtonElement | null>>([])
  const triggerRef = useRef<HTMLButtonElement>(null)
  const close = useCallback(() => setOpen(false), [])
  // 锚点用实例专属选择器：面板里可能同时挂着页面表单与草稿两份下拉（同名
  // 类），共用一个类选择器会把别家的钮认成自家锚点，外点收层就失效了。
  const anchorId = useId()
  useOutsideDismiss(open, `[data-device-anchor='${anchorId}']`, close)
  // 开层把焦点送进候选：选中项优先，value 不在清单时落第一条（原生 select
  // 的显示规则——value 配不上任何选项时浏览器亮第一个）。
  useEffect(() => {
    if (!open) {
      return
    }
    const at = options.findIndex((info) => info.port === value)
    optionRefs.current[at >= 0 ? at : 0]?.focus()
    // 只跟开层走：扫描轮询会换 options，重跑会抢走键盘用户的焦点。
    // eslint-disable-next-line react-hooks/exhaustive-deps -- 同上，依赖故意收窄
  }, [open])
  const shown = options.find((info) => info.port === value) ?? options[0]

  const moveFocus = (event: ReactKeyboardEvent) => {
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp' && event.key !== 'Home' && event.key !== 'End') {
      return
    }
    event.preventDefault()
    const buttons = optionRefs.current.filter((el) => el !== null)
    if (buttons.length === 0) {
      return
    }
    const at = buttons.indexOf(document.activeElement as HTMLButtonElement)
    const next =
      event.key === 'ArrowDown'
        ? Math.min(at + 1, buttons.length - 1)
        : event.key === 'ArrowUp'
          ? Math.max(at - 1, 0)
          : event.key === 'Home'
            ? 0
            : buttons.length - 1
    buttons[next]?.focus()
  }

  return (
    <div className="device-wrap" data-device-anchor={anchorId}>
      {/* 行标签不能是 <label>：label 会把候选行按钮的点击转投给触发钮（选中
          即开层又被关掉）。可及名由 aria-label 交代。触发钮挂 device-trigger
          皮肤（select 同款度量），e2e 的缝类名照旧在最外。 */}
      <button
        type="button"
        ref={triggerRef}
        className={`device-trigger ${className}`}
        disabled={disabled}
        aria-label="设备"
        aria-haspopup="listbox"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
        onFocus={onFocus}
        onKeyDown={(event) => {
          if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
            event.preventDefault()
            setOpen(true)
          }
        }}
      >
        <span className="device-trigger-text">
          {shown ? deviceLabel(shown) : '(未检测到串口设备)'}
        </span>
      </button>
      {open && (
        <div className="device-pop" role="listbox" aria-label="串口设备" onKeyDown={moveFocus}>
          {options.length === 0 ? (
            <div className="device-empty">(未检测到串口设备)</div>
          ) : (
            options.map((info, at) => (
              <button
                type="button"
                key={info.port}
                role="option"
                aria-selected={info.port === value}
                className="device-option"
                ref={(el) => {
                  optionRefs.current[at] = el
                }}
                onClick={() => {
                  onChange(info.port)
                  close()
                  // 焦点回触发钮：候选行随即卸载，不接住的话键盘用户的位置
                  // 就掉到 body 上去了（preventScroll：弹层收起无需滚动）。
                  triggerRef.current?.focus({ preventScroll: true })
                }}
              >
                {deviceLabel(info)}
              </button>
            ))
          )}
        </div>
      )}
    </div>
  )
}

/** 串口五参数的行式选择（波特率/数据位/停止位/校验位/流控）：每字段一行
 *  （term-row，标签 span 在左），选项表与默认值归 serialOptions 的一份。
 *  收发页/终端页/新建草稿三处同一份 JSX；值的变化以补丁上报（Partial），
 *  调用方各自持有 SerialConnectForm 状态。 */
export function SerialParamRows({
  value,
  onChange,
  disabled,
}: {
  value: SerialConnectForm
  onChange: (patch: Partial<SerialConnectForm>) => void
  disabled: boolean
}) {
  return (
    <>
      <label className="term-row">
        <span>波特率</span>
        <select
          className="serial-baud"
          value={value.baud}
          disabled={disabled}
          onChange={(event) => onChange({ baud: event.target.value })}
        >
          {BAUD_RATES.map((rate) => (
            <option key={rate}>{rate}</option>
          ))}
        </select>
      </label>
      <label className="term-row">
        <span>数据位</span>
        <select
          className="serial-data-bits"
          value={value.dataBits}
          disabled={disabled}
          onChange={(event) => onChange({ dataBits: event.target.value })}
        >
          {DATA_BITS.map((bits) => (
            <option key={bits}>{bits}</option>
          ))}
        </select>
      </label>
      <label className="term-row">
        <span>停止位</span>
        <select
          className="serial-stop-bits"
          value={value.stopBits}
          disabled={disabled}
          onChange={(event) => onChange({ stopBits: event.target.value })}
        >
          {STOP_BITS.map((bits) => (
            <option key={bits}>{bits}</option>
          ))}
        </select>
      </label>
      <label className="term-row">
        <span>校验位</span>
        <select
          className="serial-parity"
          value={value.parity}
          disabled={disabled}
          onChange={(event) => onChange({ parity: event.target.value })}
        >
          {PARITY.map((choice) => (
            <option key={choice.value} value={choice.value}>
              {choice.label}
            </option>
          ))}
        </select>
      </label>
      <label className="term-row">
        <span>流控</span>
        <select
          className="serial-flow-control"
          value={value.flowControl}
          disabled={disabled}
          onChange={(event) => onChange({ flowControl: event.target.value })}
        >
          {FLOW_CONTROL.map((choice) => (
            <option key={choice.value} value={choice.value}>
              {choice.label}
            </option>
          ))}
        </select>
      </label>
    </>
  )
}
