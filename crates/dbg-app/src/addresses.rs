//! 本机的 IPv4 地址：TCP Server 页选监听地址用的那份列表。
//!
//! 旧版 `net.py` 的 `local_addresses` 用 Qt 的 `QNetworkInterface`；这里用
//! `getifaddrs` 自己数：IPv4、去过重、回环地址排最后（真实网卡优先）。

/// 枚举本机的 IPv4 地址，去重，回环地址排最后（旧版 `local_addresses` 的顺序）。
pub fn local_addresses() -> Vec<String> {
    let mut head: *mut libc::ifaddrs = std::ptr::null_mut();
    // SAFETY: getifaddrs 给一张网卡地址链表，用完 freeifaddrs 释放，中间只读。
    if unsafe { libc::getifaddrs(&mut head) } != 0 {
        // 枚举不了就只剩回环：本机调试总有 127.0.0.1 可用（旧版界面 `hosts or
        // ["127.0.0.1"]` 的兜底）。
        return vec!["127.0.0.1".to_owned()];
    }
    let mut addresses: Vec<String> = Vec::new();
    let mut cursor = head;
    while !cursor.is_null() {
        let entry = unsafe { &*cursor };
        if !entry.ifa_addr.is_null()
            && unsafe { (*entry.ifa_addr).sa_family } as i32 == libc::AF_INET
        {
            // SAFETY: sa_family 是 AF_INET，这块内存就是 sockaddr_in。
            let addr = unsafe { &*(entry.ifa_addr as *const libc::sockaddr_in) };
            let ip = std::net::Ipv4Addr::from(u32::from_be(addr.sin_addr.s_addr)).to_string();
            // 同一个地址会跟着每个接口名来一遍，去重。
            if !addresses.contains(&ip) {
                addresses.push(ip);
            }
        }
        cursor = entry.ifa_next;
    }
    // SAFETY: 释放 getifaddrs 给的链表。
    unsafe { libc::freeifaddrs(head) };
    if addresses.is_empty() {
        return vec!["127.0.0.1".to_owned()];
    }
    // 稳定排序：回环的沉到末尾，真实网卡保持枚举顺序。
    addresses.sort_by_key(|ip| ip.starts_with("127."));
    addresses
}
