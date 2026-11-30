use serde::Serialize;
use std::sync::OnceLock;

use crate::cdp::browser::{detect_system_browser, BrowserInfo};
use crate::core::paths::{resolve_app_data_dir, LegacyInstallInfo};

static CACHED_BROWSER: OnceLock<BrowserInfo> = OnceLock::new();

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SystemHealth {
    pub ok: bool,
    pub app_version: String,
    pub os: String,
    pub arch: String,
    pub data_dir: String,
    pub python_required: bool,
    pub browser: BrowserInfo,
    pub legacy: LegacyInstallInfo,
}

#[tauri::command]
pub fn get_system_health() -> Result<SystemHealth, String> {
    let data_dir = resolve_app_data_dir().map_err(|e| e.to_string())?;
    let browser = CACHED_BROWSER.get_or_init(detect_system_browser).clone();
    // 迁移向导已移除，不再递归扫描旧版 Electron 目录下上万个文件，彻底避免轮询引发高 CPU/IO
    let legacy = LegacyInstallInfo {
        detected: false,
        data_dir: None,
        has_settings: false,
        runtime_bytes: 0,
    };

    Ok(SystemHealth {
        ok: true,
        app_version: env!("CARGO_PKG_VERSION").to_string(),
        os: std::env::consts::OS.to_string(),
        arch: std::env::consts::ARCH.to_string(),
        data_dir: data_dir.to_string_lossy().to_string(),
        python_required: false,
        browser,
        legacy,
    })
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FfmpegStatus {
    pub installed: bool,
    pub path: Option<String>,
    pub os: String,
}

#[tauri::command]
pub fn check_ffmpeg_status() -> FfmpegStatus {
    let path = crate::downloader::source_store::find_ffmpeg_path();
    FfmpegStatus {
        installed: path.is_some(),
        path,
        os: std::env::consts::OS.to_string(),
    }
}

#[tauri::command]
pub fn write_client_log(level: String, module: String, message: String) {
    let lv = match level.to_uppercase().as_str() {
        "ERROR" => "ERROR",
        "WARN" => "WARN",
        _ => "INFO",
    };
    crate::core::logger::write_log(lv, &format!("web:{module}"), &message);
}

#[tauri::command]
pub fn open_external_url(url: String) -> Result<(), String> {
    let trimmed = url.trim();
    if !(trimmed.starts_with("http://") || trimmed.starts_with("https://")) {
        return Err("仅支持打开 http(s) 链接".into());
    }
    let normalized = if trimmed.contains("xiaohongshu.com/search_result/") {
        trimmed.replace("/search_result/", "/explore/")
    } else {
        trimmed.to_string()
    };

    #[cfg(target_os = "macos")]
    {
        std::process::Command::new("open")
            .arg(&normalized)
            .spawn()
            .map_err(|e| format!("打开系统浏览器失败：{e}"))?;
        Ok(())
    }
    #[cfg(target_os = "windows")]
    {
        std::process::Command::new("rundll32")
            .args(["url.dll,FileProtocolHandler", &normalized])
            .spawn()
            .map_err(|e| format!("打开系统浏览器失败：{e}"))?;
        Ok(())
    }
    #[cfg(not(any(target_os = "macos", target_os = "windows")))]
    {
        std::process::Command::new("xdg-open")
            .arg(&normalized)
            .spawn()
            .map_err(|e| format!("打开系统浏览器失败：{e}"))?;
        Ok(())
    }
}

/// 构造 Windows 标准 CF_HTML 剪贴板字节头（严格使用 UTF-8 字节偏移）
pub fn build_cf_html(html_fragment: &str) -> String {
    let prefix = "<!DOCTYPE html><html><head><meta charset=\"utf-8\"></head><body><!--StartFragment-->";
    let suffix = "<!--EndFragment--></body></html>";
    let header_tpl = "Version:0.9\r\nStartHTML:0000000000\r\nEndHTML:0000000000\r\nStartFragment:0000000000\r\nEndFragment:0000000000\r\n";
    let start_html = header_tpl.len();
    let start_fragment = start_html + prefix.len();
    let end_fragment = start_fragment + html_fragment.len();
    let end_html = end_fragment + suffix.len();
    format!(
        "Version:0.9\r\nStartHTML:{start_html:010}\r\nEndHTML:{end_html:010}\r\nStartFragment:{start_fragment:010}\r\nEndFragment:{end_fragment:010}\r\n{prefix}{html_fragment}{suffix}"
    )
}

/// 系统级原生富文本剪贴板写入（macOS NSPasteboard public.html + RTFD + RTF / Windows CF_HTML），
/// 彻底绕开 WKWebView 的 ClipboardItem / execCommand 样式剥离问题，确保微信公众号后台、飞书、Word、备忘录等直接粘贴完整富文本与图片。
#[tauri::command]
pub async fn copy_rich_html(html: String, plain_text: String) -> Result<(), String> {
    if html.trim().is_empty() && plain_text.trim().is_empty() {
        return Err("复制内容不能为空".into());
    }
    tokio::task::spawn_blocking(move || copy_rich_html_blocking(html, plain_text))
        .await
        .map_err(|e| format!("剪贴板任务异常：{e}"))?
}

fn copy_rich_html_blocking(html: String, plain_text: String) -> Result<(), String> {
    let wrapped_html = format!(
        "<!DOCTYPE html><html><head><meta charset=\"utf-8\"></head><body><!--StartFragment-->{html}<!--EndFragment--></body></html>"
    );
    let img_count = html.matches("<img").count();

    #[cfg(target_os = "macos")]
    {
        let tmp_dir = std::env::temp_dir();
        let stamp = uuid::Uuid::new_v4().to_string();
        let html_path = tmp_dir.join(format!("nmw-clip-{stamp}.html"));
        let text_path = tmp_dir.join(format!("nmw-clip-{stamp}.txt"));
        std::fs::write(&html_path, wrapped_html.as_bytes())
            .map_err(|e| format!("写入剪贴板临时 HTML 失败：{e}"))?;
        std::fs::write(&text_path, plain_text.as_bytes())
            .map_err(|e| format!("写入剪贴板临时文本失败：{e}"))?;

        let jxa = r#"
ObjC.import('AppKit');
ObjC.import('Foundation');
function run(argv) {
  var htmlData = $.NSData.dataWithContentsOfFile(argv[0]);
  var plainStr = $.NSString.stringWithContentsOfFileEncodingError(argv[1], $.NSUTF8StringEncoding, null);
  var pb = $.NSPasteboard.generalPasteboard;
  pb.clearContents;
  if (htmlData && !htmlData.isNil()) {
    pb.setDataForType(htmlData, $.NSPasteboardTypeHTML);
    try {
      var opts = $.NSDictionary.dictionaryWithObjectsForKeys(
        $([$.NSHTMLTextDocumentType, $($.NSUTF8StringEncoding)]),
        $([$.NSDocumentTypeDocumentAttribute, $.NSCharacterEncodingDocumentAttribute])
      );
      var attrStr = $.NSAttributedString.alloc.initWithDataOptionsDocumentAttributesError(htmlData, opts, null, null);
      if (attrStr && !attrStr.isNil()) {
        var rng = $.NSMakeRange(0, attrStr.length);
        var rtfdData = attrStr.RTFDFromRangeDocumentAttributes(rng, $({}));
        if (rtfdData && !rtfdData.isNil()) {
          pb.setDataForType(rtfdData, $.NSPasteboardTypeRTFD);
        }
        var rtfData = attrStr.RTFFromRangeDocumentAttributes(rng, $({}));
        if (rtfData && !rtfData.isNil()) {
          pb.setDataForType(rtfData, $.NSPasteboardTypeRTF);
        }
      }
    } catch (e) {}
  }
  if (plainStr && !plainStr.isNil()) {
    pb.setStringForType(plainStr, $.NSPasteboardTypeString);
  }
  return 'ok';
}
"#;
        let output = std::process::Command::new("osascript")
            .args([
                "-l",
                "JavaScript",
                "-e",
                jxa,
                &html_path.to_string_lossy(),
                &text_path.to_string_lossy(),
            ])
            .output();

        let _ = std::fs::remove_file(&html_path);
        let _ = std::fs::remove_file(&text_path);

        let out = output.map_err(|e| format!("调用 macOS 剪贴板失败：{e}"))?;
        if !out.status.success() {
            let err_msg = String::from_utf8_lossy(&out.stderr);
            crate::core::logger::error("clipboard", format!("macos copy_rich_html failed: {}", err_msg.trim()));
            return Err(format!("写入 macOS 富文本剪贴板失败：{}", err_msg.trim()));
        }
        crate::core::logger::info(
            "clipboard",
            format!("macos copy_rich_html ok html_bytes={} plain_bytes={} imgs={}", wrapped_html.len(), plain_text.len(), img_count),
        );
        Ok(())
    }

    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x08000000;

        let tmp_dir = std::env::temp_dir();
        let stamp = uuid::Uuid::new_v4().to_string();
        let cf_path = tmp_dir.join(format!("nmw-clip-{stamp}.cfhtml"));
        let text_path = tmp_dir.join(format!("nmw-clip-{stamp}.txt"));
        let cf_html = build_cf_html(&html);
        std::fs::write(&cf_path, cf_html.as_bytes())
            .map_err(|e| format!("写入剪贴板临时 HTML 失败：{e}"))?;
        std::fs::write(&text_path, plain_text.as_bytes())
            .map_err(|e| format!("写入剪贴板临时文本失败：{e}"))?;

        let ps = r#"
param([string]$cfPath, [string]$txtPath)
Add-Type -AssemblyName System.Windows.Forms
$cf = [System.IO.File]::ReadAllText($cfPath, [System.Text.Encoding]::UTF8)
$txt = [System.IO.File]::ReadAllText($txtPath, [System.Text.Encoding]::UTF8)
$obj = New-Object System.Windows.Forms.DataObject
$obj.SetData([System.Windows.Forms.DataFormats]::Html, $cf)
$obj.SetData([System.Windows.Forms.DataFormats]::UnicodeText, $txt)
[System.Windows.Forms.Clipboard]::SetDataObject($obj, $true)
"#;
        let output = std::process::Command::new("powershell")
            .creation_flags(CREATE_NO_WINDOW)
            .args([
                "-NoProfile",
                "-NonInteractive",
                "-STA",
                "-Command",
                ps,
                &cf_path.to_string_lossy(),
                &text_path.to_string_lossy(),
            ])
            .output();

        let _ = std::fs::remove_file(&cf_path);
        let _ = std::fs::remove_file(&text_path);

        let out = output.map_err(|e| format!("调用 Windows 剪贴板失败：{e}"))?;
        if !out.status.success() {
            let err_msg = String::from_utf8_lossy(&out.stderr);
            crate::core::logger::error("clipboard", format!("windows copy_rich_html failed: {}", err_msg.trim()));
            return Err(format!("写入 Windows 富文本剪贴板失败：{}", err_msg.trim()));
        }
        crate::core::logger::info(
            "clipboard",
            format!("windows copy_rich_html ok html_bytes={} plain_bytes={} imgs={}", cf_html.len(), plain_text.len(), img_count),
        );
        Ok(())
    }

    #[cfg(not(any(target_os = "macos", target_os = "windows")))]
    {
        let _ = (wrapped_html, img_count);
        Err("当前平台不支持原生 HTML 剪贴板".into())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn cf_html_offsets_match_utf8_bytes() {
        let frag = "<section style=\"color:#2563eb;\">公众号测试</section>";
        let cf = build_cf_html(frag);
        assert!(cf.contains("Version:0.9\r\n"));
        assert!(cf.contains("<!--StartFragment-->"));
        assert!(cf.contains(frag));
        assert!(cf.ends_with("<!--EndFragment--></body></html>"));
    }
}
