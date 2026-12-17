# 02: 「记录」勾选框被晚到的页面清单顶回去（乐观更新 vs 轮询事实的竞态）

**Type:** bug
**Status:** needs-triage

Spec: `.scratch/device-pop-cap/spec.md`（本票第三轮验证期的附带发现；与设备下拉无关。出问题的绑定 effect 出自票 migration/26「刷新后的勾选框如实」。）

## 现象

e2e `ui/e2e/record.spec.ts` 两条场景偶发（本机整文件 20 轮 3 挂；给场景加帧级记录器后 40 轮 0 挂——时序敏感，观测即扰动）：

- 「路径保留」：开记录成功、`toBeChecked()` 过之后紧接着 `uncheck()`，报 `Clicking the checkbox did not change its state`。
- 「落盘内容」：`uncheck()` 过了，紧接着再点「记录」，类型弹窗不出（`.record-kind-log` 10 秒等不到）。

人手上的样子：点了停，勾选框在片刻后自己弹回勾上；此时再点一下，等于把它取消，弹窗不出。

## 根因（代码事实 + 复现形态推定；帧级实锤未抓到）

`SendReceivePage.tsx` 把勾选框绑到页面状态的 effect：

```ts
useEffect(() => {
  void Promise.resolve().then(() => setRecordOn(page.recording))
}, [page.recording])
```

- `recording` 不在核心的 `pages_signature` 里（`core.rs`：位置、稳定键、三态、回到已关闭的原因、客户端个数）——记录开关的变化**不广播** `pages_changed`，只靠外壳的 500ms 轮询回到界面。
- 乐观更新（`toggleRecord` 里的 `setRecordOn(false)`）与清单事实没有先后关系：轮询请求若在核心处理 `record off` **之前**被处理（回答里 `recording: true`），而回答在外壳**应用在点击之后**，`page.recording` 在界面这边就是一次 false→true 的变化 → effect 把勾选框重新勾上。窗口 = 一次请求的往返时延（e2e 下经 Playwright 的 WebSocket 代理，数毫秒到数十毫秒）/ 500ms。
- 同形的还有数据源的绑定（紧随其后的 `page.send_file` 那条）；`send_text` 的同款绑定值得顺带核一遍。
- 复现到的三次（20 轮循环的第 3、16、20 轮）：失败前**没有任何连接断开**——外壳与页面的 WebSocket 都活到收尾，核心与 PTY 调试机收尾时正常 SIGTERM，核心 stderr 无 panic。纯界面层。

## 修法候选

1. **乐观更新期间挂起绑定**（必做）：记下乐观值，清单值与它一致之前不跟。不管清单怎么晚到，都不该顶掉人的操作。
2. `recording` / `send_file` 进 `pages_signature`，改走广播：清单迟到从 ≤500ms 缩到毫秒级。只是让「刷新后如实」更快，替代不了 1。

## 未解：另一种形态，别和上面的竞态混为一谈

同日最早两次失败（22:03、22:07）除「弹窗不出」外，失败快照里还有状态栏「和核心的连接断了」+ 页签「串口 · … 关闭」。此后 100+ 次场景执行未再出现。两次都落在机器同时有别的构建/实例活动的时间段（`ui/dist` 22:04:57、`target/debug/debug-port` 22:05:01 被重建，桌面 Edge 22:05–22:07 开着）；systemd-oomd 无击杀记录，journal 无异常。原因未明。

## Comments
