// 外壳自己的文件选择对话框（票 22）。ADR 0005：浏览器拿不到本地路径，路径经
// 本地接口向核心选取——对话框只是挑路径的界面：列目录走 `list_dir`（文件由核心
// 读写，这里一个字节都不碰），选中的路径由页面经 `select_path` 存进核心。
// 收发页的记录文件与数据源、终端页的记录共用这一个组件。
//
// 最小必要集（对照旧版 QFileDialog 的常用路径，不复刻它全部功能）：列目录、
// 进入目录、上级、文件名框（手敲文件名或完整路径）、保存、取消。
import { useCallback, useEffect, useRef, useState } from 'react'
import type { ListDirResult } from '../generated/ListDirResult'
import { parentPath, resolveTarget } from './fileDialog'

interface Props {
  /** 对话框标题（「选择记录文件」「选择数据源文件」这类）。 */
  title: string
  /** 文件名框的初值：核心里存着的选中路径（刷新后还在），或界面的建议名。 */
  initialName?: string
  /** 列目录的通路（页面自己的连接）；列不了（目录没了、没权限）把错误亮在框里。 */
  listDir: (path?: string) => Promise<ListDirResult>
  /** 「保存」：选中的路径（绝对路径），交给页面去 select_path。 */
  onPick: (path: string) => void
  /** 「取消」：什么都不选，页面的勾弹回。 */
  onCancel: () => void
}

export function FileDialog({ title, initialName = '', listDir, onPick, onCancel }: Props) {
  const [dir, setDir] = useState<ListDirResult | null>(null)
  const [name, setName] = useState(initialName)
  const [error, setError] = useState<string | null>(null)
  // 列目录的通路跟着最新的引用走（挂载只列一次，不重挂；TerminalPage 的
  // notifyRef 同款写法）。
  const listDirRef = useRef(listDir)
  useEffect(() => {
    listDirRef.current = listDir
  })

  const enter = useCallback(async (path?: string) => {
    try {
      const listed = await listDirRef.current(path)
      setError(null)
      setDir(listed)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    }
  }, [])

  // 打开就从家目录列起（list_dir 不给路径的约定）；点条目、上级走 enter。
  useEffect(() => {
    let alive = true
    listDirRef.current().then(
      (listed) => {
        if (alive) {
          setError(null)
          setDir(listed)
        }
      },
      (cause: unknown) => {
        if (alive) {
          setError(cause instanceof Error ? cause.message : String(cause))
        }
      },
    )
    return () => {
      alive = false
    }
  }, [])

  // Esc 取消（ui-polish2/02）：模态框 Esc 返回是桌面软件的肌肉记忆。
  const cancelRef = useRef(onCancel)
  useEffect(() => {
    cancelRef.current = onCancel
  })
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        cancelRef.current()
      }
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [])

  const ok = () => {
    if (dir === null) {
      return
    }
    const target = resolveTarget(dir.path, name)
    if (target !== null) {
      onPick(target)
    }
  }

  const up = parentPath(dir?.path ?? '/')
  const canSave = dir !== null && name.trim() !== ''

  return (
    <div className="dialog-overlay">
      <div className="file-dialog" role="dialog" aria-label={title}>
        <div className="file-dialog-title">{title}</div>
        <div className="file-dialog-path">{dir?.path ?? '…'}</div>
        <div className="file-dialog-list">
          {(dir?.entries ?? []).map((entry) => (
            <button
              key={entry.path}
              type="button"
              className={`file-entry${entry.is_dir ? ' file-entry-dir' : ''}`}
              title={entry.path}
              onClick={() => {
                if (entry.is_dir) {
                  void enter(entry.path)
                } else {
                  setName(entry.name)
                }
              }}
            >
              {entry.name}
              {entry.is_dir ? '/' : ''}
            </button>
          ))}
        </div>
        {error !== null && <div className="file-dialog-error">{error}</div>}
        <div className="file-dialog-row">
          <button
            type="button"
            className="file-dialog-up"
            disabled={dir === null || up === null}
            onClick={() => {
              if (up !== null) {
                void enter(up)
              }
            }}
          >
            上级
          </button>
          <input
            className="file-dialog-name"
            value={name}
            placeholder="文件名或完整路径"
            onChange={(event) => setName(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter') {
                ok()
              }
            }}
          />
          <button type="button" className="file-dialog-ok" disabled={!canSave} onClick={ok}>
            保存
          </button>
          <button type="button" className="file-dialog-cancel" onClick={onCancel}>
            取消
          </button>
        </div>
      </div>
    </div>
  )
}
