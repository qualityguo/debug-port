// 审批框的组合层（票 arch-deepening-2/05，spec 决定 4）：App 里最热的审批框
// cluster 收拢到一处——approvals/approvalOpen/approvalAgain 三份散状态、
// resolveApproval 整张审批单的落定（批准后自动切目标页，approval-follow-page/01
// 的三路汇一处）、框开着时的键盘裁决 effect（一键化）、免问白名单面板的 UI
// 接线（同一审批域：审批单上勾免问 → 核心记账 → 状态栏面板展示；分开会造成
// 两个 module 抢同一开合状态）。
// 纯件不动（票面既定）：单据清单归 shell/approval（ApprovalGate，存核心）、
// 白名单清单归 shell/exemptions（票 05 起只剩清单）——这里只收组合，不造
// 状态机。
// 开合的真相：框的开合（一键化）是本 module 的视图态——审批框是模态的确认
// 框，不在弹层互斥集里；免问白名单面板是弹层互斥集（shell/usePopRegistry，
// 票 arch-deepening-2/04）的 'exemptions' 位，本 module 经把手开/收/查它，
// 不再是 App 特判的成员。超时/总闸拨挡的落定都在核心，界面只认
// approval_resolved 事件，谁答的都一样。
// JSX 留在 App（只抽 hook、不统一 JSX 的既定纪律）：App 经下面的事件路
// （init/followPending/followResolved）喂单据，其余接线全免。
import { useCallback, useEffect, useMemo, useState } from 'react'
import type { PageInfo } from '../generated/PageInfo'
import type { Response } from '../generated/Response'
import type { CoreConnection } from '../protocol/connection'
import type { NoticeTone } from './notice'
import { ApprovalGate, keyToChoice, type ApprovalChoice, type PendingApproval } from './approval'
import { Exemptions } from './exemptions'
import { pageOfKey } from './pagePos'
import type { PopRegistry } from './usePopRegistry'

type Notify = (text: string, durationMs?: number, tone?: NoticeTone) => void

export interface ApprovalsOptions {
  /** 外壳连接的现查：裁决（resolve_approval）与白名单的查/清走它。还没连上
   *  （null）时裁决是无操作——单据仍存核心，连接回来再批。 */
  connection: () => CoreConnection | null
  /** 在场的页面清单：自动切页的守卫用它——目标页已被关（key 不在清单里）
   *  就不切，界面不跳空。 */
  pages: readonly PageInfo[]
  /** 选中的写回（外壳本地态，只切做裁决的这个窗口）：批准后自动切目标页。 */
  selectPage: (key: number) => void
  /** 状态栏提示：审批没送出去、豁免没清掉。 */
  notify: Notify
  /** 弹层互斥集（票 arch-deepening-2/04）：免问白名单面板是 'exemptions' 位，
   *  开合的真相归它——本 hook 只开/收/查这一位，不碰别的成员。 */
  pops: PopRegistry
}

export function useApprovals(options: ApprovalsOptions) {
  const { connection, pages, selectPage, notify, pops } = options

  // ---- 单据清单（纯件 ApprovalGate）：单据存核心，这份只画——初值连上查
  //      一次（init），之后跟着 approval_pending / approval_resolved 事件走
  //      （followPending / followResolved），多标签/多外壳天然一致。 ----
  const [approvals, setApprovals] = useState<PendingApproval[]>([])
  const gate = useMemo(() => {
    const instance = new ApprovalGate()
    instance.onChange = setApprovals
    return instance
  }, [])
  const init = useCallback((items: PendingApproval[]) => gate.init(items), [gate])
  const followPending = useCallback((info: PendingApproval) => gate.followPending(info), [gate])
  const followResolved = useCallback((request: number) => gate.followResolved(request), [gate])

  // ---- 框的开合（一键化，票 01 评审）：有新单据自动弹出；框上收起（「暂不
  //      处理」）后靠状态栏的待批提示唤回。收起过的框别抢着再开——只在计数
  //      破纪录（新单据来到）时弹。挂着单据收起不算拒批——单据仍存核心。 ----
  const [open, setOpen] = useState(true)
  // 渲染期直接调整状态（React 认可的模式），不走 effect。
  const [seenPending, setSeenPending] = useState(0)
  if (approvals.length > seenPending) {
    setSeenPending(approvals.length)
    setOpen(true)
  }
  // 「本次不再询问」的勾选（ui-polish3）：换单据（批完一张来了下一张）勾选
  // 回默认不勾——每张都是新的决定。
  const [again, setAgain] = useState(false)
  const [seenRequest, setSeenRequest] = useState<number | null>(null)
  if ((approvals[0]?.request ?? null) !== seenRequest) {
    setSeenRequest(approvals[0]?.request ?? null)
    setAgain(false)
  }
  const collapse = useCallback(() => setOpen(false), [])
  const summon = useCallback(() => setOpen(true), [])

  // ---- 裁决（整张审批单，approval-follow-page/01）：鼠标、键盘 Enter、勾
  //      「本次不再询问」三条批准路都汇进 resolve，切一处就条条一致。勾选的
  //      折算（allow-once → allow-class）在这里一处做。只有允许才切目标页
  //      ——拒绝是拒绝，不打扰人手头的事（暂不处理只收框，根本不进这里）。
  //      守卫：目标页已被关（key 不在清单里）就不切，界面不跳空；已在本页时
  //      selectPage 同值，React 免渲染、票 19 的设置写回也不触发。选择发给
  //      核心，单据由 approval_resolved 事件收起；失败送状态栏提示。 ----
  const resolve = useCallback(
    (approval: PendingApproval, choice: ApprovalChoice) => {
      const folded = choice === 'allow-once' && again ? 'allow-class' : choice
      const conn = connection()
      if (conn === null) {
        return
      }
      if (choice !== 'deny' && pageOfKey(pages, approval.page) !== null) {
        selectPage(approval.page)
      }
      conn
        .call('resolve_approval', { request: approval.request, choice: folded })
        .then((answer: Response) => {
          if (!answer.ok) {
            throw new Error(answer.error ?? '没说原因')
          }
        })
        .catch((error: unknown) =>
          notify(`审批没送出去：${error instanceof Error ? error.message : String(error)}`),
        )
    },
    [again, connection, notify, pages, selectPage],
  )

  // ---- 键盘裁决（一键化，票 01 评审；ui-polish3 收敛）：框开着时的 Enter 批、
  //      Esc 拒——走同一条 resolve（勾选折算含在内），别的键不认。人在输入
  //      控件里敲字时不劫持按键；框收起（「暂不处理」）后不认。 ----
  useEffect(() => {
    const approval = approvals[0]
    if (!open || approval === undefined) {
      return
    }
    const onKey = (event: KeyboardEvent) => {
      const target = event.target as Element | null
      if (
        target !== null &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          (target instanceof HTMLElement && target.isContentEditable))
      ) {
        return
      }
      const choice = keyToChoice(event.key)
      if (choice === null) {
        return
      }
      resolve(approval, choice)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open, approvals, resolve])

  // ---- 免问白名单面板（同一审批域；票 01 评审、ai-write-waiting 解耦）：
  //      清单存核心（纯件 Exemptions，只剩清单），面板开着查一次现状
  //      （首查与清除后的重查都走 refreshExemptions），清除走 clear_exemptions
  //      后重查。开合的真相在互斥集的 'exemptions' 位（arch-deepening-2/04
  //      起的一员），跟着它查；不再以审批框开着为前提——状态栏的独立入口
  //      随时可看，总闸开着（不弹框）也一样。 ----
  const [exemptions, setExemptions] = useState<string[]>([])
  const exemptionsPanel = useMemo(() => {
    const panel = new Exemptions()
    panel.onChange = (snapshot) => setExemptions(snapshot.classes)
    return panel
  }, [])
  const exemptionsOpen = pops.isOpen({ kind: 'exemptions' })
  const refreshExemptions = useCallback(() => {
    const conn = connection()
    if (conn === null) {
      return
    }
    conn
      .call('list_exemptions', {})
      .then((answer: Response) => {
        if (answer.ok) {
          const result = answer.result as { classes?: string[] } | null
          exemptionsPanel.set(result?.classes ?? [])
        }
      })
      .catch(() => {})
  }, [connection, exemptionsPanel])
  useEffect(() => {
    if (exemptionsOpen) {
      refreshExemptions()
    }
  }, [exemptionsOpen, refreshExemptions])
  /** 状态栏独立入口的开关：开 = 让位入座（互斥集里别的成员一律收，纪元加一），
   *  再点收起。这个浮层没有外点收层，互斥与收起都只在开关这一拍显式做。 */
  const toggleExemptions = useCallback(() => {
    if (pops.isOpen({ kind: 'exemptions' })) {
      pops.close()
    } else {
      pops.open({ kind: 'exemptions' })
    }
  }, [pops])
  /** 清豁免（票 01 评审）：class 给了只清那一条，没给全清；清完重查现状。 */
  const clearExemption = useCallback(
    (classToClear?: string) => {
      const conn = connection()
      if (conn === null) {
        return
      }
      conn
        .call('clear_exemptions', classToClear === undefined ? {} : { class: classToClear })
        .then((answer: Response) => {
          if (!answer.ok) {
            notify(`豁免没清掉：${answer.error ?? '没说原因'}`)
            return
          }
          refreshExemptions()
        })
        .catch(() => notify('豁免没清掉：和核心的连接断了'))
    },
    [connection, notify, refreshExemptions],
  )

  return {
    // 单据与框（框体 JSX 在 App，经这份把手画）
    approvals,
    open,
    again,
    setAgain,
    collapse,
    summon,
    resolve,
    // 事件路（外壳连接的 onEvent / 连上初查喂进来）
    init,
    followPending,
    followResolved,
    // 免问白名单面板（清单展示与入口 JSX 在 App）
    exemptions,
    exemptionsOpen,
    toggleExemptions,
    clearExemption,
  }
}
