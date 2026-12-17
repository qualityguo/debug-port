// 弹层/面板的收层钩子（评审修复：外壳的页面设置面板与收发页两枚卡头弹层的
// 「pointerdown 外点 + Esc 收起、锚点内按下不算外点」effect 逐字三写，收拢到
// 一处，差异点用参数表达）。机制本体是 config-popup/01 定下的面板收起语义，
// 票 03/05 的卡头弹层照搬——现在反过来，三处共用这一份。
// 锚点内的按下不算外点：弹层里的输入、下拉、勾选不误关；一处豁免多个锚点
// （如面板的入口与页签行）用逗号选择器表达，closest 认多选。
import { useEffect } from 'react'

/** `open` 期间挂 pointerdown 与 keydown：目标不在 `anchors`（closest 的多选
 *  选择器）里就算外点、Esc 一律收起，都走 `close`。`close` 要钉稳（useCallback），
 *  不然每次渲染都重挂监听。 */
export function useOutsideDismiss(open: boolean, anchors: string, close: () => void): void {
  useEffect(() => {
    if (!open) {
      return
    }
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Element | null
      if (target?.closest(anchors) === null) {
        close()
      }
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        close()
      }
    }
    document.addEventListener('pointerdown', onPointerDown)
    document.addEventListener('keydown', onKeyDown)
    return () => {
      document.removeEventListener('pointerdown', onPointerDown)
      document.removeEventListener('keydown', onKeyDown)
    }
  }, [open, anchors, close])
}
