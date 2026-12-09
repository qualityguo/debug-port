//! 页引用换算：会话稳定键 → 流帧头上的页号。
//!
//! 核心并存三套页号：方法参数里的 `gui:N`（按位置，MCP 契约）、流帧头上的
//! 页号（位置 + 1，wire 帧格式）、会话的稳定键 [`PageKey`]（核心内部路由用）。
//! 「按 key 现查位置再 +1」这一步只在本模块实现：偏移不变式（方法参数从 0
//! 编 / 帧头从 1 编 / 0 核心自留）是一处实现，不再靠几处注释对齐。
//!
//! 现查纪律：换算不缓存位置，每次现查——换位、关页窗口里的正确性来源。

use dbg_core::wire::PageId;

use crate::page::{PageKey, PageSession};

/// 流帧头上的页号：位置 + 1，0 是核心自留的。
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) struct FramePage(pub u32);

impl From<FramePage> for PageId {
    fn from(page: FramePage) -> PageId {
        PageId(page.0)
    }
}

impl FramePage {
    /// 位置就在手边时的换算（调用点同步持有清单，位置不可能中途变）。
    /// +1 偏移同 [`frame_page_of`]，都落在这一处。
    pub(crate) fn at(position: usize) -> FramePage {
        FramePage(position as u32 + 1)
    }
}

/// 按稳定键现查位置，换算流帧页号。键不在清单（页面刚被关）给 `None`。
pub(crate) fn frame_page_of(pages: &[PageSession], key: PageKey) -> Option<FramePage> {
    pages
        .iter()
        .position(|session| session.key() == key)
        .map(FramePage::at)
}

#[cfg(test)]
mod tests {
    use dbg_core::wire::PageId;

    use super::*;
    use crate::page::{PageKey, PageKind, PageSession};

    /// 一页收发页，key 自取（测试里只关心相对位置）。
    fn page(key: u32) -> PageSession {
        PageSession::new(
            PageKey(key),
            PageKind::send_receive(crate::page::SendReceiveMode::Serial),
            "收发".to_owned(),
        )
    }

    fn pages(keys: &[u32]) -> Vec<PageSession> {
        keys.iter().map(|&key| page(key)).collect()
    }

    #[test]
    fn resolves_a_key_to_the_frame_page_one_past_its_position() {
        let pages = pages(&[1, 2, 3]);
        assert_eq!(frame_page_of(&pages, PageKey(1)), Some(FramePage(1)));
        assert_eq!(frame_page_of(&pages, PageKey(2)), Some(FramePage(2)));
    }

    #[test]
    fn resolves_a_page_at_the_tail_of_the_list() {
        let pages = pages(&[7, 8]);
        assert_eq!(frame_page_of(&pages, PageKey(8)), Some(FramePage(2)));
    }

    #[test]
    fn gives_none_when_the_key_is_not_in_the_list() {
        let pages = pages(&[1]);
        assert_eq!(frame_page_of(&pages, PageKey(9)), None);
        assert_eq!(frame_page_of(&[], PageKey(1)), None);
    }

    #[test]
    fn looks_the_position_up_anew_each_call_across_a_reorder_window() {
        // 换位窗口：同一份 key，前后两次现查各得各的位置，不缓存。
        let mut pages = pages(&[1, 2]);
        assert_eq!(frame_page_of(&pages, PageKey(2)), Some(FramePage(2)));
        pages.swap(0, 1);
        assert_eq!(frame_page_of(&pages, PageKey(2)), Some(FramePage(1)));
    }

    #[test]
    fn frame_page_converts_into_the_wire_page_id_verbatim() {
        let pages = pages(&[5]);
        let frame = frame_page_of(&pages, PageKey(5)).expect("key 在清单里");
        assert_eq!(PageId::from(frame), PageId(1));
    }
}
