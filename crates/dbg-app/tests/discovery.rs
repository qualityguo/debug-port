//! 实例发现文件：MCP 服务靠它找到在运行的实例和令牌。只有本人可读。

use dbg_app::{
    Options, discovery, serve,
    testutil::{instance_dir, settings_file},
};

async fn start_in(dir: &std::path::Path) -> dbg_app::Instance {
    serve(Options {
        listen: "127.0.0.1:0".parse().unwrap(),
        pages: Vec::new(),
        instance_dir: Some(dir.to_path_buf()),
        settings_path: Some(settings_file("discovery")),
        theme: dbg_core::wire::Theme::System,
        ui: Default::default(),
    })
    .await
    .unwrap()
}

#[cfg(unix)]
fn mode(path: &std::path::Path) -> u32 {
    use std::os::unix::fs::PermissionsExt;
    std::fs::metadata(path).unwrap().permissions().mode() & 0o777
}

#[tokio::test]
async fn an_instance_writes_a_file_saying_where_it_is_and_its_token() {
    let dir = instance_dir("discovery");
    let instance = start_in(&dir).await;

    let found = discovery::find_alive(&dir);
    assert_eq!(found.len(), 1);
    assert_eq!(found[0].pid, std::process::id());
    assert_eq!(found[0].addr, instance.addr());
    assert_eq!(found[0].token, instance.token());
    assert_eq!(found[0].url(), instance.url());

    instance.shutdown().await;
    assert!(discovery::find_alive(&dir).is_empty(), "关掉后文件也收走");
}

#[cfg(unix)]
#[tokio::test]
async fn only_the_owner_can_read_the_file() {
    let dir = instance_dir("discovery");
    let instance = start_in(&dir).await;

    let file = dir.join("instance.json");
    assert_eq!(mode(&file), 0o600, "发现文件仅本人可读写");
    assert_eq!(mode(&dir), 0o700, "目录仅本人可进");
    instance.shutdown().await;
}

#[tokio::test]
async fn a_second_instance_takes_the_next_slot() {
    let dir = instance_dir("discovery");
    let first = start_in(&dir).await;
    let second = start_in(&dir).await;

    let found = discovery::find_alive(&dir);
    assert_eq!(found.len(), 2);
    let tokens: Vec<&str> = found.iter().map(|info| info.token.as_str()).collect();
    assert!(tokens.contains(&first.token()));
    assert!(tokens.contains(&second.token()));

    first.shutdown().await;
    let found = discovery::find_alive(&dir);
    assert_eq!(found.len(), 1);
    assert_eq!(found[0].token, second.token());

    second.shutdown().await;
}

#[tokio::test]
async fn a_file_left_by_a_dead_instance_is_not_mistaken_for_a_live_one() {
    let dir = instance_dir("discovery");
    discovery::write(
        &dir,
        &discovery::InstanceInfo {
            // 1 号进程肯定不是我们自己，也多半不是调试助手；用肯定不存在的巨大 pid 更稳。
            pid: u32::MAX - 1,
            id: "dead".to_owned(),
            addr: "127.0.0.1:1".parse().unwrap(),
            token: "deadbeef".to_owned(),
        },
    )
    .unwrap();

    assert!(discovery::find_alive(&dir).is_empty());

    // 死实例占着的槽位可以让给新实例。
    let instance = start_in(&dir).await;
    let found = discovery::find_alive(&dir);
    assert_eq!(found.len(), 1);
    assert_eq!(found[0].token, instance.token());
    instance.shutdown().await;
}

#[tokio::test]
async fn the_default_dir_is_under_the_user_s_runtime_dir() {
    let dir = discovery::default_dir().unwrap();
    assert!(dir.starts_with(std::env::temp_dir()) || dir.to_string_lossy().contains("debug-port"));
}

#[tokio::test]
async fn simultaneous_claims_each_take_a_slot() {
    let dir = instance_dir("discovery");
    // 地址是假的，没人在听；claim 和 find_alive 都只看文件，不真去连。
    let make_info = |id: &str| discovery::InstanceInfo {
        pid: std::process::id(),
        id: id.to_owned(),
        addr: "127.0.0.1:1".parse().unwrap(),
        token: id.to_owned(),
    };

    // 四个申请同时起，抢同一个目录：谁都不该因为别人抢先一步而整个失败。
    let mut handles = Vec::new();
    for index in 1..=4 {
        let dir = dir.clone();
        let info = make_info(&format!("racer-{index}"));
        handles.push(std::thread::spawn(move || discovery::claim(&dir, &info)));
    }
    let mut paths = Vec::new();
    for handle in handles {
        let path = handle.join().unwrap().expect("同时申请也该各占一个槽位");
        paths.push(path);
    }
    paths.sort();
    paths.dedup();
    assert_eq!(paths.len(), 4, "四个申请占的槽位互不相同：{paths:?}");

    let found = discovery::find_alive(&dir);
    assert_eq!(found.len(), 4);
}

// ---- M3 定稿核对（方案附录 A.3）：槽位是 instance.json 加 instance-2 到 -8 ----

#[tokio::test]
async fn slots_are_instance_json_then_instance_2_to_8_and_no_more() {
    let dir = instance_dir("discovery");
    // 地址是假的，没人在听；都拿我们自己（活着）的进程号占满 1..=8。
    let make_info = |id: &str| discovery::InstanceInfo {
        pid: std::process::id(),
        id: id.to_owned(),
        addr: "127.0.0.1:1".parse().unwrap(),
        token: id.to_owned(),
    };

    for slot in 1..=8 {
        let path = discovery::claim(&dir, &make_info(&format!("full-{slot}"))).unwrap();
        let expected = if slot == 1 {
            dir.join("instance.json")
        } else {
            dir.join(format!("instance-{slot}.json"))
        };
        assert_eq!(path, expected, "第 {slot} 个槽位的文件名");
    }

    // 第九个没有槽位可用：报错说清楚，而不是挤掉活着的实例。
    let error = discovery::claim(&dir, &make_info("full-9")).unwrap_err();
    assert!(error.to_string().contains("没有空槽位"), "{error}");
}
