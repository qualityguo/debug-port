// 编码下拉（review 修复）：数据日志与数据发送两份同构的 ASCII/HEX 下拉收拢
// 到一处。`hex: boolean` ↔ `'ascii' | 'hex'` 的双向折算在 logic.ts（纯逻辑
// 的家，向量见 EncodingSelect.test.tsx）——界面 state 与核心 update_options
// 的 hex/send_hex 键都是布尔，下拉 option 的 value 是字符串。
import { encodingFromValue, encodingToValue } from './logic'

interface Props {
  /** e2e 的缝原样：rx-encoding / tx-encoding 由调用方传入。 */
  className: string
  /** 悬停语义（票 config-popup/03：卡头下拉去文字标签，title 补语义）。 */
  title?: string
  hex: boolean
  /** 选下的编码（已折算回布尔——调用方直接落 update_options 的键）。 */
  onEncoding: (hex: boolean) => void
}

export function EncodingSelect({ className, title, hex, onEncoding }: Props) {
  return (
    <select
      className={className}
      title={title}
      value={encodingToValue(hex)}
      onChange={(event) => onEncoding(encodingFromValue(event.target.value))}
    >
      <option value="ascii">ASCII</option>
      <option value="hex">HEX</option>
    </select>
  )
}
