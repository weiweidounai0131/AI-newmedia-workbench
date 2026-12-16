pub mod cdp;
pub mod commands;
pub mod core;
pub mod downloader;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    core::logger::install_panic_hook();
    core::logger::info(
        "app",
        format!(
            "starting AI新媒体工作台 v{} ({}/{})",
            env!("CARGO_PKG_VERSION"),
            std::env::consts::OS,
            std::env::consts::ARCH
        ),
    );

    let app = tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_process::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .invoke_handler(tauri::generate_handler![
            // 系统健康与静默开发日志
            commands::system::get_system_health,
            commands::system::check_ffmpeg_status,
            commands::system::write_client_log,
            commands::system::open_external_url,
            commands::system::copy_rich_html,
            // 自动更新（阿里云 OSS + Cloudflare R2 + GitHub Releases 三源自动切换）
            commands::updater::get_update_status,
            commands::updater::check_for_updates,
            commands::updater::install_pending_update,
            // 四能力 AI 设置与安全存储
            commands::settings::get_settings,
            commands::settings::set_capability,
            commands::settings::set_provider_key,
            commands::settings::save_provider,
            commands::settings::delete_capability_config,
            commands::settings::fetch_provider_models,
            commands::settings::verify_capability,
            commands::settings::set_root_dir,
            commands::settings::set_xhs_download_dir,
            // AI 业务能力（创意 / 提示词 / 洗稿 / 出图 / 新媒体排版）
            commands::ai::creative_directions,
            commands::ai::creative_generate,
            commands::ai::creative_optimize,
            commands::ai::gen_tishici,
            commands::ai::xigao_recognize,
            commands::ai::xigao_rewrite,
            commands::ai::chutu_generate,
            commands::ai::chutu_providers,
            commands::ai::paiban_format,
            commands::ai::paiban_optimize,
            // 轻量级 AI 无限画布（本地多画布持久化 + 文本/生图/Seedance&即梦视频节点执行）
            commands::canvas::canvas_list,
            commands::canvas::canvas_load,
            commands::canvas::canvas_save,
            commands::canvas::canvas_save_asset,
            commands::canvas::canvas_delete,
            commands::canvas::canvas_run_text,
            commands::canvas::canvas_run_image,
            commands::canvas::canvas_video_start,
            commands::canvas::canvas_video_status,
            commands::canvas::canvas_save_video,
            commands::canvas::canvas_merge_videos,
            commands::canvas::canvas_trim_video,
            commands::canvas::canvas_ai_plan,
            commands::canvas::canvas_ai_optimize,
            // 热榜内容
            commands::content::get_hot_ranks,
            commands::content::get_hot_rank_by_platform,
            // 本地素材库与纯 Rust Word/Excel/HTML 导出
            commands::library::list_library,
            commands::library::set_library_root,
            commands::library::initialize_library,
            commands::library::export_library_file,
            commands::library::build_word_download,
            commands::library::parse_word_base64,
            commands::library::read_library_word,
            commands::library::open_library_file,
            commands::library::read_library_image_data_url,
            commands::library::save_topics_xlsx,
            commands::library::save_script_xlsx,
            commands::library::save_word_docx,
            commands::library::save_image_base64,
            commands::library::save_html_file,
            // Phase 3 Rust 原生 CDP 引擎（扫码登录 / 登录态 / 主动搜索 / 冷却）
            commands::scrape::scrape_status,
            commands::scrape::scrape_cooldowns,
            commands::scrape::scrape_login_qr,
            commands::scrape::scrape_login_session,
            commands::scrape::scrape_login,
            commands::scrape::scrape_logout,
            commands::scrape::search_content,
            commands::scrape::open_verify_window,
            // Phase 4 Rust 原生下载器与来源识别（替代 wechat-mp-tools）
            commands::download::xigao_douyin_start,
            commands::download::xigao_douyin_status,
            commands::download::xigao_douyin_source,
            commands::download::xigao_xhs_start,
            commands::download::xigao_xhs_status,
            commands::download::xigao_xhs_source,
            commands::download::xigao_recognize_source,
            commands::download::xigao_recognize_link,
        ])
        .build(tauri::generate_context!())
        .expect("error while building AI新媒体工作台");

    app.run(|_app_handle, event| {
        if let tauri::RunEvent::Exit = event {
            // 退出工作台时干净回收本次拉起的浏览器进程，同时保留磁盘 Profile 登录态
            cdp::manager::shutdown_all_sync();
        }
    });
}
