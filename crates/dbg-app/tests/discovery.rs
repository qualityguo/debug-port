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
        instance_name: None,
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
async fn a_second_default_instance_in_the_same_directory_is_rejected() {
    let dir = instance_dir("discovery");
    let first = start_in(&dir).await;
    // 单实例守卫（票 single-instance）：同目录再起一个默认实例被拒，报错文案
    // 带现有实例的 gui_url 和逃生口提示。
    let error = match serve(Options {
        listen: "127.0.0.1:0".parse().unwrap(),
        pages: Vec::new(),
        instance_dir: Some(dir.clone()),
        instance_name: None,
        settings_path: Some(settings_file("discovery")),
        theme: dbg_core::wire::Theme::System,
        ui: Default::default(),
    })
    .await
    {
        Ok(_) => panic!("第二个默认实例该被拒"),
        Err(error) => error,
    };
    let message = error.to_string();
    assert!(message.contains(&first.url()), "{message}");
    assert!(message.contains("--instance"), "{message}");

    first.shutdown().await;
    // 原主退场后新实例接得上：过期文件不会把默认实例永久锁死。
    let instance = start_in(&dir).await;
    instance.shutdown().await;
}

#[tokio::test]
async fn default_and_named_instances_can_coexist_in_one_directory() {
    let dir = instance_dir("discovery");
    let default = start_in(&dir).await;
    let named = serve(Options {
        listen: "127.0.0.1:0".parse().unwrap(),
        pages: Vec::new(),
        instance_dir: Some(dir.clone()),
        instance_name: Some("lab".to_owned()),
        settings_path: Some(settings_file("discovery")),
        theme: dbg_core::wire::Theme::System,
        ui: Default::default(),
    })
    .await
    .unwrap();

    // 各落各的文件，互不挤占（票 single-instance：守卫按目标文件判）。
    let found = discovery::find_alive(&dir);
    assert_eq!(found.len(), 2);
    assert_eq!(found[0].token, default.token(), "默认实例排最前");
    assert_eq!(found[1].name.as_deref(), Some("lab"));
    assert_eq!(
        discovery::read_instance(&dir, Some("lab")).unwrap().token,
        named.token()
    );

    default.shutdown().await;
    named.shutdown().await;
}

#[tokio::test]
async fn a_file_left_by_a_dead_instance_is_not_mistaken_for_a_live_one() {
    let dir = instance_dir("discovery");
    discovery::write(
        &dir,
        None,
        &discovery::InstanceInfo {
            // 1 号进程肯定不是我们自己，也多半不是调试助手；用肯定不存在的巨大 pid 更稳。
            pid: u32::MAX - 1,
            id: "dead".to_owned(),
            addr: "127.0.0.1:1".parse().unwrap(),
            token: "deadbeef".to_owned(),
            name: None,
        },
    )
    .unwrap();

    assert!(discovery::find_alive(&dir).is_empty());

    // 死实例占着的目标文件可以让新实例接管。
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

// ---- 票 single-instance：命名实例各落各的文件，互不冲突 ----

#[tokio::test]
async fn simultaneous_claims_of_distinct_names_each_get_their_own_file() {
    let dir = instance_dir("discovery");
    // 地址是假的，没人在听；claim 和 find_alive 都只看文件，不真去连。
    let make_info = |id: &str| discovery::InstanceInfo {
        pid: std::process::id(),
        id: id.to_owned(),
        addr: "127.0.0.1:1".parse().unwrap(),
        token: id.to_owned(),
        name: Some(id.to_owned()),
    };

    // 四个申请同时起，抢各自名字的目标文件：谁都不该因为写盘时机而整个失败。
    let mut handles = Vec::new();
    for index in 1..=4 {
        let dir = dir.clone();
        let name = format!("racer-{index}");
        let info = make_info(&name);
        handles.push(std::thread::spawn(move || {
            discovery::claim(&dir, Some(&name), &info)
        }));
    }
    let mut paths = Vec::new();
    for handle in handles {
        let path = handle.join().unwrap().expect("同时申请也该各占各的文件");
        paths.push(path);
    }
    paths.sort();
    paths.dedup();
    assert_eq!(paths.len(), 4, "四个申请占的文件互不相同：{paths:?}");

    let found = discovery::find_alive(&dir);
    assert_eq!(found.len(), 4);
}

#[tokio::test]
async fn simultaneous_claims_of_the_same_name_allow_exactly_one_winner() {
    let dir = instance_dir("discovery");
    let make_info = |id: &str| discovery::InstanceInfo {
        pid: std::process::id(),
        id: id.to_owned(),
        addr: "127.0.0.1:1".parse().unwrap(),
        token: id.to_owned(),
        name: Some(id.to_owned()),
    };

    // 同一个名字四个申请同时起：最多一个占住文件（create_new 保证互斥）。
    // 竞争者的实例名都自称「same」（与目标文件同名），id/token 才是各自的。
    let mut handles = Vec::new();
    for index in 1..=4 {
        let dir = dir.clone();
        let mut info = make_info(&format!("same-{index}"));
        info.name = Some("same".to_owned());
        handles.push(std::thread::spawn(move || {
            discovery::claim(&dir, Some("same"), &info)
        }));
    }
    let winners = handles
        .into_iter()
        .map(|handle| handle.join().unwrap().is_ok())
        .filter(|won| *won)
        .count();
    assert_eq!(winners, 1, "同名的并发申请只能有一个赢家");
    assert_eq!(discovery::find_alive(&dir).len(), 1);
}
