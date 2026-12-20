// 全量设置写的跨写者串行队列（shell 级并发原语）。票 arch-deepening-2/05 自
// shell/sendReceive/logic.ts 搬家（spec 决定 4）：外壳的页签写回也用这条队列，
// 原先住 sendReceive/ 里让 App 跨目录 import——locality 放错位置。照
// tabSummary.ts 先例归 shell/ 顶层；sendReceive/ 回归「收发页的家」。
// **写序语义一字不动**：settings 跨写者竞态残余是维护者裁决 wontfix（60c8423），
// 本票只抽 seam、搬家原语，不碰 ordering。

/**
 * 全量设置写的**跨写者**串行队列。票 23 的
 * saver 只排自己实例内的写；但全量写者不止 saver——外壳的页签写回
 * （App 的 tabs effect）是裸的「读全量→写全量」，与任何 saver 实例并发时，
 * 二者的读/写两拍可以交错（A 读、B 读、A 写、B 写 → B 拿 A 写之前的快照
 * 整份顶回去），草稿确认那拍正好同时触发两条（参数记忆 + 新建页签的
 * tabs 写回），e2e 各项记忆场景就此偶发丢键。全部浏览器侧写者跑在同一
 * 条 JS 线程上，这条模块级队列就是全序；core 侧的 update_options 是
 * 单消息按键合并，与本队列的先后仍可能交错（残余风险 2026-12-19 裁决接受，不再追）。
 */
let settingsWriteTail: Promise<unknown> = Promise.resolve()

export function serializeSettingsWrite<T>(task: () => Promise<T>): Promise<T> {
  const next = settingsWriteTail.then(task, task)
  settingsWriteTail = next.catch(() => {})
  return next
}
