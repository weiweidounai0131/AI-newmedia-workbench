use base64::{engine::general_purpose::STANDARD as B64, Engine as _};
use chrono::Utc;
use once_cell::sync::Lazy;
use reqwest::multipart::{Form, Part};
use reqwest::Client;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::{HashMap, HashSet};
use std::sync::Mutex;
use std::time::Duration;
use tauri::{AppHandle, Emitter};

use crate::core::caps::{validate_base_url, CapId, ProviderProtocol};
use crate::core::logger;
use crate::core::settings::{self, ProviderRequestSnapshot};

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct VisionPart {
    #[serde(rename = "type")]
    pub part_type: String, // "image" | "video"
    pub data: String,      // base64
    pub mime: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
pub struct TextResult {
    pub text: String,
    pub model: String,
}

#[derive(Debug, Clone, Serialize)]
pub struct ImageOutput {
    pub b64: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ImageResult {
    pub images: Vec<ImageOutput>,
    pub model: String,
    pub used_edit: bool,
    pub provider: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ModelListResult {
    pub models: Vec<String>,
    pub fetched_at: String,
}

/// 自动探测外网代理（优先环境变量；macOS 从 Finder 启动未继承终端变量时自动读取 scutil --proxy；Windows 读取注册表）
/// 仅用于外网 AI API 与 Codex CLI，不影响本机 127.0.0.1 CDP 直连。
fn detect_system_proxy() -> Option<String> {
    for key in ["HTTPS_PROXY", "https_proxy", "HTTP_PROXY", "http_proxy", "ALL_PROXY", "all_proxy"] {
        if let Ok(val) = std::env::var(key) {
            let trimmed = val.trim();
            if !trimmed.is_empty() {
                return Some(trimmed.to_string());
            }
        }
    }

    #[cfg(target_os = "macos")]
    {
        if let Ok(out) = std::process::Command::new("scutil").arg("--proxy").output() {
            if out.status.success() {
                let text = String::from_utf8_lossy(&out.stdout);
                let get_val = |k: &str| -> Option<String> {
                    for line in text.lines() {
                        let t = line.trim();
                        if let Some(rest) = t.strip_prefix(k) {
                            if let Some((_, v)) = rest.split_once(':') {
                                let v = v.trim();
                                if !v.is_empty() {
                                    return Some(v.to_string());
                                }
                            }
                        }
                    }
                    None
                };
                if get_val("HTTPSEnable").as_deref() == Some("1") {
                    if let (Some(h), Some(p)) = (get_val("HTTPSProxy"), get_val("HTTPSPort")) {
                        return Some(format!("http://{h}:{p}"));
                    }
                }
                if get_val("HTTPEnable").as_deref() == Some("1") {
                    if let (Some(h), Some(p)) = (get_val("HTTPProxy"), get_val("HTTPPort")) {
                        return Some(format!("http://{h}:{p}"));
                    }
                }
                if get_val("SOCKSEnable").as_deref() == Some("1") {
                    if let (Some(h), Some(p)) = (get_val("SOCKSProxy"), get_val("SOCKSPort")) {
                        return Some(format!("socks5://{h}:{p}"));
                    }
                }
            }
        }
    }

    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        if let Ok(out) = std::process::Command::new("reg")
            .args([
                "query",
                r"HKCU\Software\Microsoft\Windows\CurrentVersion\Internet Settings",
            ])
            .creation_flags(CREATE_NO_WINDOW)
            .output()
        {
            if out.status.success() {
                let text = String::from_utf8_lossy(&out.stdout);
                let enabled = text.lines().any(|l| l.contains("ProxyEnable") && l.contains("0x1"));
                if enabled {
                    for line in text.lines() {
                        if line.contains("ProxyServer") {
                            if let Some(val) = line.split_whitespace().last() {
                                let v = val.trim();
                                if !v.is_empty() {
                                    return Some(if v.contains("://") {
                                        v.to_string()
                                    } else {
                                        format!("http://{v}")
                                    });
                                }
                            }
                        }
                    }
                }
            }
        }
    }

    None
}

fn is_loopback_base_url(base_url: &str) -> bool {
    if let Ok(parsed) = url::Url::parse(base_url) {
        if let Some(host) = parsed.host_str() {
            let h = host.to_lowercase();
            return h == "127.0.0.1" || h == "localhost" || h == "::1" || h == "[::1]";
        }
    }
    false
}

fn build_http_client_for(base_url: &str, timeout_secs: u64) -> Result<Client, String> {
    let mut builder = Client::builder().timeout(Duration::from_secs(timeout_secs));
    // 本机中转网关（如 http://127.0.0.1:3050/v1）必须直连，严禁绕道系统外网代理
    if is_loopback_base_url(base_url) {
        builder = builder.no_proxy();
    } else if let Some(proxy_url) = detect_system_proxy() {
        if let Ok(proxy) = reqwest::Proxy::all(&proxy_url) {
            builder = builder.proxy(proxy);
        }
    }
    builder
        .build()
        .map_err(|e| format!("初始化 HTTP 客户端失败：{e}"))
}

async fn log_and_map_http_error(
    resp: reqwest::Response,
    cap: Option<CapId>,
    model: &str,
    protocol: ProviderProtocol,
) -> String {
    let status = resp.status().as_u16();
    let raw_body = resp.text().await.unwrap_or_default();
    let snippet: String = raw_body.trim().chars().take(300).collect();
    crate::core::logger::error(
        "ai_proxy",
        format!(
            "http error status={status} cap={:?} proto={:?} model={model} body={snippet}",
            cap, protocol
        ),
    );
    let base_msg = map_http_error(status, cap);
    if !snippet.is_empty() && status >= 400 && status != 401 && status != 403 {
        // 尝试提取 JSON 中的 error.message 以便用户快速定位（如模型不支持视觉/超限等）
        if let Ok(v) = serde_json::from_str::<Value>(&raw_body) {
            if let Some(msg) = v
                .pointer("/error/message")
                .or_else(|| v.get("message"))
                .and_then(|m| m.as_str())
                .map(str::trim)
                .filter(|s| !s.is_empty())
            {
                let short: String = msg.chars().take(180).collect();
                return format!("{base_msg}：{short}");
            }
        }
    }
    base_msg
}

fn map_http_error(status: u16, cap: Option<CapId>) -> String {
    match status {
        401 | 403 => {
            let label = cap.map(|c| c.label()).unwrap_or("上游服务");
            format!("{label}鉴权失败（HTTP {status}），请检查 API Key")
        }
        404 => "接口未找到（HTTP 404），请检查 API 根地址与所选协议".into(),
        429 => "上游请求限频（HTTP 429），请稍后重试".into(),
        _ => format!("AI 上游请求失败（HTTP {status}）"),
    }
}

fn endpoint(base_url: &str, suffix: &str) -> String {
    format!("{}{}", base_url.trim_end_matches('/'), suffix)
}

fn gemini_endpoint(base_url: &str, suffix: &str) -> String {
    let trimmed = base_url.trim_end_matches('/');
    if trimmed.ends_with("/v1beta") || trimmed.ends_with("/v1alpha") {
        format!("{trimmed}{suffix}")
    } else if let Some(stripped) = trimmed.strip_suffix("/v1") {
        format!("{stripped}/v1beta{suffix}")
    } else {
        format!("{trimmed}/v1beta{suffix}")
    }
}

fn extract_chat_text(body: &Value) -> String {
    let content = &body["choices"][0]["message"]["content"];
    if let Some(s) = content.as_str() {
        return s.to_string();
    }
    if let Some(arr) = content.as_array() {
        return arr
            .iter()
            .filter_map(|p| {
                if p.get("type").and_then(|v| v.as_str()) == Some("text") {
                    p.get("text").and_then(|v| v.as_str())
                } else {
                    None
                }
            })
            .collect::<Vec<_>>()
            .join("\n");
    }
    String::new()
}

fn extract_responses_text(body: &Value) -> String {
    if let Some(s) = body.get("output_text").and_then(|v| v.as_str()) {
        if !s.is_empty() {
            return s.to_string();
        }
    }
    let mut parts = Vec::new();
    if let Some(outputs) = body.get("output").and_then(|v| v.as_array()) {
        for item in outputs {
            if item.get("type").and_then(|v| v.as_str()) == Some("message") {
                if let Some(content) = item.get("content").and_then(|v| v.as_array()) {
                    for c in content {
                        if c.get("type").and_then(|v| v.as_str()) == Some("output_text") {
                            if let Some(t) = c.get("text").and_then(|v| v.as_str()) {
                                parts.push(t);
                            }
                        }
                    }
                }
            }
        }
    }
    parts.join("\n")
}

fn extract_anthropic_text(body: &Value) -> String {
    let Some(arr) = body.get("content").and_then(|v| v.as_array()) else {
        return String::new();
    };
    arr.iter()
        .filter_map(|p| {
            if p.get("type").and_then(|v| v.as_str()) == Some("text") {
                p.get("text").and_then(|v| v.as_str())
            } else {
                None
            }
        })
        .collect::<Vec<_>>()
        .join("\n")
}

pub async fn fetch_provider_models(
    provider_id: Option<&str>,
    raw_base_url: Option<&str>,
    protocol: Option<ProviderProtocol>,
    raw_api_key: Option<&str>,
) -> Result<ModelListResult, String> {
    let stored = settings::load_stored()?;
    let saved = provider_id.and_then(|id| settings::provider_by_id(&stored, id));

    let base_url_input = raw_base_url
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string)
        .or_else(|| saved.as_ref().map(|p| p.base_url.clone()))
        .ok_or_else(|| "请先填写 API 根地址".to_string())?;
    let base_url = validate_base_url(&base_url_input)?;

    let proto = protocol
        .or_else(|| saved.as_ref().map(|p| p.protocol))
        .ok_or_else(|| "请先选择 API 协议".to_string())?;

    let api_key = raw_api_key
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string)
        .or_else(|| saved.as_ref().and_then(|p| settings::get_key_plaintext(&stored, &p.key_id)))
        .ok_or_else(|| "请先填写 API Key；也可手工添加模型 ID".to_string())?;

    let client = build_http_client_for(&base_url, 20)?;
    let url = if proto == ProviderProtocol::GeminiNative {
        gemini_endpoint(&base_url, "/models")
    } else {
        endpoint(&base_url, "/models")
    };
    let mut req = client.get(&url);
    match proto {
        ProviderProtocol::AnthropicMessages => {
            req = req
                .header("x-api-key", &api_key)
                .header("anthropic-version", "2023-06-01");
        }
        ProviderProtocol::GeminiNative => {
            req = req.header("x-goog-api-key", &api_key);
        }
        _ => {
            req = req.bearer_auth(&api_key);
        }
    }

    let resp = req
        .send()
        .await
        .map_err(|e| format!("获取模型列表超时或网络失败：{e}"))?;
    if !resp.status().is_success() {
        return Err(log_and_map_http_error(resp, None, "models", proto).await);
    }

    let body: Value = resp
        .json()
        .await
        .map_err(|e| format!("模型列表解析失败：{e}"))?;
    let mut seen = HashSet::new();
    let mut models = Vec::new();
    if let Some(arr) = body.get("data").and_then(|v| v.as_array()) {
        for item in arr {
            if let Some(id) = item.get("id").and_then(|v| v.as_str()) {
                let t = id.trim();
                if !t.is_empty() && seen.insert(t.to_string()) {
                    models.push(t.to_string());
                }
            }
        }
    }
    // 兼容 Google Gemini /v1beta/models 返回的 models[].name（去掉 models/ 前缀）
    if let Some(arr) = body.get("models").and_then(|v| v.as_array()) {
        for item in arr {
            if let Some(name) = item.get("name").and_then(|v| v.as_str()) {
                let t = name.trim().trim_start_matches("models/");
                if !t.is_empty() && seen.insert(t.to_string()) {
                    models.push(t.to_string());
                }
            }
        }
    }
    if models.is_empty() {
        return Err("接口连接成功，但模型列表为空；可以手工添加模型 ID".into());
    }

    Ok(ModelListResult {
        models,
        fetched_at: Utc::now().to_rfc3339(),
    })
}

async fn call_text_with_snapshot(
    snapshot: &ProviderRequestSnapshot,
    system: Option<&str>,
    user: &str,
    temperature: f32,
    timeout_secs: u64,
) -> Result<TextResult, String> {
    if snapshot.provider.id == settings::CODEX_CLI_PROVIDER_ID {
        let text = run_codex_cli(system, user, &[], timeout_secs).await?;
        return Ok(TextResult {
            text,
            model: "Codex CLI".to_string(),
        });
    }
    if snapshot.provider.id == settings::CLAUDE_CLI_PROVIDER_ID {
        let text = run_claude_cli(system, user, &[], timeout_secs).await?;
        return Ok(TextResult {
            text,
            model: "Claude CLI".to_string(),
        });
    }
    let client = build_http_client_for(&snapshot.provider.base_url, timeout_secs)?;
    let resp = match snapshot.provider.protocol {
        ProviderProtocol::OpenaiChatCompletions => {
            let mut messages = Vec::new();
            if let Some(sys) = system.filter(|s| !s.trim().is_empty()) {
                messages.push(json!({ "role": "system", "content": sys }));
            }
            messages.push(json!({ "role": "user", "content": user }));
            client
                .post(endpoint(&snapshot.provider.base_url, "/chat/completions"))
                .bearer_auth(&snapshot.api_key)
                .json(&json!({
                    "model": snapshot.model,
                    "temperature": temperature,
                    "messages": messages,
                }))
                .send()
                .await
        }
        ProviderProtocol::OpenaiResponses => {
            let mut payload = json!({
                "model": snapshot.model,
                "input": user,
                "temperature": temperature,
            });
            if let Some(sys) = system.filter(|s| !s.trim().is_empty()) {
                payload["instructions"] = json!(sys);
            }
            client
                .post(endpoint(&snapshot.provider.base_url, "/responses"))
                .bearer_auth(&snapshot.api_key)
                .json(&payload)
                .send()
                .await
        }
        ProviderProtocol::AnthropicMessages => {
            let mut payload = json!({
                "model": snapshot.model,
                "max_tokens": 4096,
                "temperature": temperature,
                "messages": [{ "role": "user", "content": user }],
            });
            if let Some(sys) = system.filter(|s| !s.trim().is_empty()) {
                payload["system"] = json!(sys);
            }
            client
                .post(endpoint(&snapshot.provider.base_url, "/messages"))
                .header("x-api-key", &snapshot.api_key)
                .header("anthropic-version", "2023-06-01")
                .json(&payload)
                .send()
                .await
        }
        ProviderProtocol::GeminiNative => {
            return Err("Google Gemini 原生协议仅用于图片生成槽位".into());
        }
        ProviderProtocol::VolcengineArkVideo
        | ProviderProtocol::OrbisVideoTasks
        | ProviderProtocol::OpenaiVideoGenerations => {
            return Err("视频生成协议仅用于视频生成槽位".into());
        }
    }
    .map_err(|e| format!("AI 请求失败，请检查网络或代理设置：{e}"))?;

    if !resp.status().is_success() {
        return Err(
            log_and_map_http_error(resp, Some(snapshot.cap), &snapshot.model, snapshot.provider.protocol)
                .await,
        );
    }
    let body: Value = resp
        .json()
        .await
        .map_err(|e| format!("AI 响应 JSON 解析失败：{e}"))?;

    let text = match snapshot.provider.protocol {
        ProviderProtocol::OpenaiChatCompletions => extract_chat_text(&body),
        ProviderProtocol::OpenaiResponses => extract_responses_text(&body),
        ProviderProtocol::AnthropicMessages => extract_anthropic_text(&body),
        ProviderProtocol::GeminiNative
        | ProviderProtocol::VolcengineArkVideo
        | ProviderProtocol::OrbisVideoTasks
        | ProviderProtocol::OpenaiVideoGenerations => String::new(),
    };
    if text.trim().is_empty() {
        return Err("上游返回空内容".into());
    }

    Ok(TextResult {
        text,
        model: snapshot.model.clone(),
    })
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AiStreamEvent {
    pub channel: String,
    pub text: String,
    pub done: bool,
}

struct SseFrameOutcome {
    delta: Option<String>,
    /// 明确的流结束事件（如 [DONE]、response.completed、message_stop）
    stream_done: bool,
    /// OpenAI Chat Completions 等发出了 finish_reason，通常紧跟 [DONE] 或直接结束
    finish_signaled: bool,
    /// 若流式过程未产出 delta，结束帧里可能携带完整文本（如 Responses API）
    fallback_full: Option<String>,
}

fn parse_sse_frame(protocol: ProviderProtocol, data_str: &str) -> SseFrameOutcome {
    if data_str == "[DONE]" {
        return SseFrameOutcome {
            delta: None,
            stream_done: true,
            finish_signaled: true,
            fallback_full: None,
        };
    }
    let Ok(val) = serde_json::from_str::<Value>(data_str) else {
        return SseFrameOutcome {
            delta: None,
            stream_done: false,
            finish_signaled: false,
            fallback_full: None,
        };
    };
    match protocol {
        ProviderProtocol::OpenaiChatCompletions => {
            let delta = val
                .pointer("/choices/0/delta/content")
                .and_then(|v| v.as_str())
                .filter(|s| !s.is_empty())
                .map(str::to_string);
            let finish_signaled = val
                .pointer("/choices/0/finish_reason")
                .and_then(|v| v.as_str())
                .map(|s| !s.is_empty())
                .unwrap_or(false);
            SseFrameOutcome {
                delta,
                stream_done: false,
                finish_signaled,
                fallback_full: None,
            }
        }
        ProviderProtocol::OpenaiResponses => {
            let ev_type = val.get("type").and_then(|v| v.as_str()).unwrap_or("");
            if ev_type == "response.output_text.delta" {
                let delta = val
                    .get("delta")
                    .and_then(|v| v.as_str())
                    .filter(|s| !s.is_empty())
                    .map(str::to_string);
                SseFrameOutcome {
                    delta,
                    stream_done: false,
                    finish_signaled: false,
                    fallback_full: None,
                }
            } else if matches!(
                ev_type,
                "response.completed" | "response.done" | "response.incomplete" | "response.failed"
            ) {
                let fallback_full = val
                    .get("response")
                    .map(extract_responses_text)
                    .filter(|s| !s.trim().is_empty());
                SseFrameOutcome {
                    delta: None,
                    stream_done: true,
                    finish_signaled: true,
                    fallback_full,
                }
            } else {
                SseFrameOutcome {
                    delta: None,
                    stream_done: false,
                    finish_signaled: false,
                    fallback_full: None,
                }
            }
        }
        ProviderProtocol::AnthropicMessages => {
            let ev_type = val.get("type").and_then(|v| v.as_str()).unwrap_or("");
            if ev_type == "content_block_delta" {
                let delta = val
                    .pointer("/delta/text")
                    .and_then(|v| v.as_str())
                    .filter(|s| !s.is_empty())
                    .map(str::to_string);
                SseFrameOutcome {
                    delta,
                    stream_done: false,
                    finish_signaled: false,
                    fallback_full: None,
                }
            } else if ev_type == "message_stop" {
                SseFrameOutcome {
                    delta: None,
                    stream_done: true,
                    finish_signaled: true,
                    fallback_full: None,
                }
            } else if ev_type == "message_delta" {
                let finish_signaled = val
                    .pointer("/delta/stop_reason")
                    .and_then(|v| v.as_str())
                    .map(|s| !s.is_empty())
                    .unwrap_or(false);
                SseFrameOutcome {
                    delta: None,
                    stream_done: false,
                    finish_signaled,
                    fallback_full: None,
                }
            } else {
                SseFrameOutcome {
                    delta: None,
                    stream_done: false,
                    finish_signaled: false,
                    fallback_full: None,
                }
            }
        }
        ProviderProtocol::GeminiNative
        | ProviderProtocol::VolcengineArkVideo
        | ProviderProtocol::OrbisVideoTasks
        | ProviderProtocol::OpenaiVideoGenerations => SseFrameOutcome {
            delta: None,
            stream_done: false,
            finish_signaled: false,
            fallback_full: None,
        },
    }
}

/// 真 SSE 流式文本生成：边收边推给前端展示框，若上游未开启 SSE 则自动兼容普通 JSON 响应
pub async fn generate_text_stream(
    app: &AppHandle,
    channel: &str,
    system: Option<&str>,
    user: &str,
    temperature: Option<f32>,
) -> Result<TextResult, String> {
    let t_start = std::time::Instant::now();
    let snapshot = settings::resolve_request(CapId::Text, None)?;
    if settings::is_local_cli_provider(&snapshot.provider.id) {
        let _ = app.emit(
            "ai-stream",
            AiStreamEvent {
                channel: channel.to_string(),
                text: String::new(),
                done: false,
            },
        );
        let res = call_text_with_snapshot(&snapshot, system, user, temperature.unwrap_or(0.7), 180).await?;
        crate::core::logger::info(
            "ai_stream",
            format!(
                "done channel={channel} model={} total_ms={} out_chars={}",
                res.model,
                t_start.elapsed().as_millis(),
                res.text.chars().count()
            ),
        );
        let _ = app.emit(
            "ai-stream",
            AiStreamEvent {
                channel: channel.to_string(),
                text: res.text.clone(),
                done: true,
            },
        );
        return Ok(res);
    }
    let client = build_http_client_for(&snapshot.provider.base_url, 150)?;
    let temp = temperature.unwrap_or(0.7);
    let sys_chars = system.map(|s| s.chars().count()).unwrap_or(0);
    let user_chars = user.chars().count();
    crate::core::logger::info(
        "ai_stream",
        format!(
            "start channel={channel} proto={:?} model={} sys_chars={sys_chars} user_chars={user_chars} temp={temp}",
            snapshot.provider.protocol, snapshot.model
        ),
    );

    let _ = app.emit(
        "ai-stream",
        AiStreamEvent {
            channel: channel.to_string(),
            text: String::new(),
            done: false,
        },
    );

    let mut resp = match snapshot.provider.protocol {
        ProviderProtocol::OpenaiChatCompletions => {
            let mut messages = Vec::new();
            if let Some(sys) = system.filter(|s| !s.trim().is_empty()) {
                messages.push(json!({ "role": "system", "content": sys }));
            }
            messages.push(json!({ "role": "user", "content": user }));
            client
                .post(endpoint(&snapshot.provider.base_url, "/chat/completions"))
                .bearer_auth(&snapshot.api_key)
                .json(&json!({
                    "model": snapshot.model,
                    "temperature": temp,
                    "stream": true,
                    "messages": messages,
                }))
                .send()
                .await
        }
        ProviderProtocol::OpenaiResponses => {
            let mut payload = json!({
                "model": snapshot.model,
                "input": user,
                "temperature": temp,
                "stream": true,
            });
            if let Some(sys) = system.filter(|s| !s.trim().is_empty()) {
                payload["instructions"] = json!(sys);
            }
            client
                .post(endpoint(&snapshot.provider.base_url, "/responses"))
                .bearer_auth(&snapshot.api_key)
                .json(&payload)
                .send()
                .await
        }
        ProviderProtocol::AnthropicMessages => {
            let mut payload = json!({
                "model": snapshot.model,
                "max_tokens": 4096,
                "temperature": temp,
                "stream": true,
                "messages": [{ "role": "user", "content": user }],
            });
            if let Some(sys) = system.filter(|s| !s.trim().is_empty()) {
                payload["system"] = json!(sys);
            }
            client
                .post(endpoint(&snapshot.provider.base_url, "/messages"))
                .header("x-api-key", &snapshot.api_key)
                .header("anthropic-version", "2023-06-01")
                .json(&payload)
                .send()
                .await
        }
        ProviderProtocol::GeminiNative => {
            return Err("Google Gemini 原生协议仅用于图片生成槽位".into());
        }
        ProviderProtocol::VolcengineArkVideo
        | ProviderProtocol::OrbisVideoTasks
        | ProviderProtocol::OpenaiVideoGenerations => {
            return Err("视频生成协议仅用于视频生成槽位".into());
        }
    }
    .map_err(|e| format!("AI 流式请求失败，请检查网络或代理设置：{e}"))?;

    if !resp.status().is_success() {
        return Err(
            log_and_map_http_error(resp, Some(snapshot.cap), &snapshot.model, snapshot.provider.protocol)
                .await,
        );
    }

    let content_type = resp
        .headers()
        .get("content-type")
        .and_then(|v| v.to_str().ok())
        .unwrap_or("")
        .to_lowercase();

    // 兼容非 SSE 网关直接返回 JSON
    if content_type.contains("application/json") {
        let body: Value = resp
            .json()
            .await
            .map_err(|e| format!("AI 响应解析失败：{e}"))?;
        let text = match snapshot.provider.protocol {
            ProviderProtocol::OpenaiChatCompletions => extract_chat_text(&body),
            ProviderProtocol::OpenaiResponses => extract_responses_text(&body),
            ProviderProtocol::AnthropicMessages => extract_anthropic_text(&body),
            ProviderProtocol::GeminiNative
            | ProviderProtocol::VolcengineArkVideo
            | ProviderProtocol::OrbisVideoTasks
            | ProviderProtocol::OpenaiVideoGenerations => String::new(),
        };
        if text.trim().is_empty() {
            return Err("上游返回空内容".into());
        }
        let _ = app.emit(
            "ai-stream",
            AiStreamEvent {
                channel: channel.to_string(),
                text: text.clone(),
                done: true,
            },
        );
        return Ok(TextResult {
            text,
            model: snapshot.model,
        });
    }

    let mut full_text = String::new();
    let mut raw_buf = String::new();
    let mut raw_all = String::new();
    let mut saw_finish_signal = false;
    let mut ttft_ms: Option<u128> = None;
    let headers_ms = t_start.elapsed().as_millis();
    crate::core::logger::info(
        "ai_stream",
        format!("connected channel={channel} headers_ms={headers_ms} content_type={content_type}"),
    );

    'stream: loop {
        // 首字前容忍 75s（慢思考模型）；已有输出后空闲 15s 或收到 finish_reason 后 400ms 即自动收尾，
        // 彻底避免部分中转站发完正文后保持 Keep-Alive 不关闭 TCP 导致前端长时间转圈。
        let idle_secs = if saw_finish_signal {
            Duration::from_millis(400)
        } else if !full_text.is_empty() {
            Duration::from_secs(15)
        } else {
            Duration::from_secs(75)
        };

        let next_chunk = match tokio::time::timeout(idle_secs, resp.chunk()).await {
            Ok(Ok(Some(c))) => c,
            Ok(Ok(None)) => break 'stream,
            Ok(Err(e)) => {
                if !full_text.trim().is_empty() {
                    break 'stream;
                }
                crate::core::logger::error(
                    "ai_stream",
                    format!("chunk error channel={channel} elapsed_ms={} err={e}", t_start.elapsed().as_millis()),
                );
                return Err(format!("读取 AI 流式数据中断：{e}"));
            }
            Err(_) => {
                if !full_text.trim().is_empty() {
                    crate::core::logger::info(
                        "ai_stream",
                        format!(
                            "idle_finish channel={channel} saw_finish={saw_finish_signal} elapsed_ms={} out_chars={}",
                            t_start.elapsed().as_millis(),
                            full_text.chars().count()
                        ),
                    );
                    break 'stream;
                }
                crate::core::logger::error(
                    "ai_stream",
                    format!("ttft timeout channel={channel} elapsed_ms={}", t_start.elapsed().as_millis()),
                );
                return Err("AI 首字响应超时，请稍后重试或切换模型".into());
            }
        };

        let piece = String::from_utf8_lossy(&next_chunk);
        raw_buf.push_str(&piece);
        if raw_all.len() < 128 * 1024 {
            raw_all.push_str(&piece);
        }

        while let Some(pos) = raw_buf.find('\n') {
            let line = raw_buf[..pos].trim().to_string();
            raw_buf.drain(..=pos);
            if line == "event: message_stop" || line == "event: response.completed" {
                saw_finish_signal = true;
                if !full_text.is_empty() {
                    break 'stream;
                }
                continue;
            }
            if let Some(data) = line.strip_prefix("data:") {
                let data = data.trim();
                if data.is_empty() {
                    continue;
                }
                let outcome = parse_sse_frame(snapshot.provider.protocol, data);
                if let Some(delta) = outcome.delta {
                    if ttft_ms.is_none() {
                        ttft_ms = Some(t_start.elapsed().as_millis());
                    }
                    full_text.push_str(&delta);
                    let _ = app.emit(
                        "ai-stream",
                        AiStreamEvent {
                            channel: channel.to_string(),
                            text: full_text.clone(),
                            done: false,
                        },
                    );
                }
                if full_text.trim().is_empty() {
                    if let Some(fb) = outcome.fallback_full {
                        full_text = fb;
                    }
                }
                if outcome.finish_signaled {
                    saw_finish_signal = true;
                }
                if outcome.stream_done {
                    break 'stream;
                }
            }
        }
    }

    // 处理末尾未带换行符的最后一行 data:
    let tail = raw_buf.trim();
    if let Some(data) = tail.strip_prefix("data:") {
        let data = data.trim();
        if !data.is_empty() {
            let outcome = parse_sse_frame(snapshot.provider.protocol, data);
            if let Some(delta) = outcome.delta {
                full_text.push_str(&delta);
            } else if full_text.trim().is_empty() {
                if let Some(fb) = outcome.fallback_full {
                    full_text = fb;
                }
            }
        }
    }

    // 兜底：若网关未带 application/json 头但也未返回 SSE 格式，尝试整包解析 JSON
    if full_text.trim().is_empty() {
        if let Ok(body) = serde_json::from_str::<Value>(raw_all.trim()) {
            full_text = match snapshot.provider.protocol {
                ProviderProtocol::OpenaiChatCompletions => extract_chat_text(&body),
                ProviderProtocol::OpenaiResponses => extract_responses_text(&body),
                ProviderProtocol::AnthropicMessages => extract_anthropic_text(&body),
                ProviderProtocol::GeminiNative
                | ProviderProtocol::VolcengineArkVideo
                | ProviderProtocol::OrbisVideoTasks
                | ProviderProtocol::OpenaiVideoGenerations => String::new(),
            };
        }
    }

    if full_text.trim().is_empty() {
        return Err("上游未返回有效内容".into());
    }

    crate::core::logger::info(
        "ai_stream",
        format!(
            "done channel={channel} model={} ttft_ms={} total_ms={} out_chars={}",
            snapshot.model,
            ttft_ms.unwrap_or(0),
            t_start.elapsed().as_millis(),
            full_text.chars().count()
        ),
    );

    let _ = app.emit(
        "ai-stream",
        AiStreamEvent {
            channel: channel.to_string(),
            text: full_text.clone(),
            done: true,
        },
    );

    Ok(TextResult {
        text: full_text,
        model: snapshot.model,
    })
}

pub async fn generate_text(
    system: Option<&str>,
    user: &str,
    temperature: Option<f32>,
) -> Result<TextResult, String> {
    let snapshot = settings::resolve_request(CapId::Text, None)?;
    call_text_with_snapshot(&snapshot, system, user, temperature.unwrap_or(0.7), 120).await
}

pub async fn recognize_media(
    cap: CapId,
    parts: &[VisionPart],
    system: Option<&str>,
) -> Result<TextResult, String> {
    let snapshot = settings::resolve_request(cap, None)?;
    let prompt_text = if cap == CapId::VisionVideo {
        "以下是一段短视频按时间均匀抽取的关键画面帧。请作为资深短视频导演兼编剧，系统拆解并输出：\n1. 【视频视觉风格与资产盘点】：整体色调/光影/画质风格、核心人物特征与着装、主要场景环境与关键道具。\n2. 【节奏与结构概览】：开头钩子、中段推进与结尾转化。\n3. 【逐镜头画面与口播还原】：按时间顺序逐镜头列出画面内容、景别/运镜特点、屏幕字幕及推测口播要点。\n请使用清晰完整的中文输出，方便后续改写为专业分镜脚本或在画布中复刻风格。"
    } else {
        "请忠实识别并提取上述素材中的全部关键信息、画面要点、视觉风格与可读文字，输出清晰完整的中文内容供后续借势或改写。"
    };
    if snapshot.provider.id == settings::CODEX_CLI_PROVIDER_ID {
        let text = run_codex_cli(system, prompt_text, parts, 180).await?;
        return Ok(TextResult {
            text,
            model: "Codex CLI".to_string(),
        });
    }
    if snapshot.provider.id == settings::CLAUDE_CLI_PROVIDER_ID {
        let text = run_claude_cli(system, prompt_text, parts, 180).await?;
        return Ok(TextResult {
            text,
            model: "Claude CLI".to_string(),
        });
    }
    let client = build_http_client_for(&snapshot.provider.base_url, 150)?;
    crate::core::logger::info(
        "ai_proxy",
        format!(
            "recognize_media cap={:?} proto={:?} model={} parts={} base_loopback={}",
            cap,
            snapshot.provider.protocol,
            snapshot.model,
            parts.len(),
            is_loopback_base_url(&snapshot.provider.base_url)
        ),
    );

    let resp = match snapshot.provider.protocol {
        ProviderProtocol::OpenaiChatCompletions => {
            let mut content_parts = Vec::new();
            for p in parts {
                let mime = p.mime.as_deref().unwrap_or(if p.part_type == "video" {
                    "video/mp4"
                } else {
                    "image/jpeg"
                });
                let data_url = format!("data:{mime};base64,{}", p.data);
                if p.part_type == "video" {
                    content_parts.push(json!({
                        "type": "video_url",
                        "video_url": { "url": data_url }
                    }));
                } else {
                    content_parts.push(json!({
                        "type": "image_url",
                        "image_url": { "url": data_url }
                    }));
                }
            }
            content_parts.push(json!({ "type": "text", "text": prompt_text }));

            let mut messages = Vec::new();
            if let Some(sys) = system.filter(|s| !s.trim().is_empty()) {
                messages.push(json!({ "role": "system", "content": sys }));
            }
            messages.push(json!({ "role": "user", "content": content_parts }));

            client
                .post(endpoint(&snapshot.provider.base_url, "/chat/completions"))
                .bearer_auth(&snapshot.api_key)
                .json(&json!({
                    "model": snapshot.model,
                    "messages": messages,
                }))
                .send()
                .await
        }
        ProviderProtocol::OpenaiResponses => {
            let mut content_parts = Vec::new();
            for p in parts {
                if p.part_type == "video" {
                    return Err("OpenAI Responses 协议暂不支持视频识别扩展".into());
                }
                let mime = p.mime.as_deref().unwrap_or("image/jpeg");
                content_parts.push(json!({
                    "type": "input_image",
                    "image_url": format!("data:{mime};base64,{}", p.data)
                }));
            }
            content_parts.push(json!({ "type": "input_text", "text": prompt_text }));
            let mut payload = json!({
                "model": snapshot.model,
                "input": [{ "role": "user", "content": content_parts }],
            });
            if let Some(sys) = system.filter(|s| !s.trim().is_empty()) {
                payload["instructions"] = json!(sys);
            }
            client
                .post(endpoint(&snapshot.provider.base_url, "/responses"))
                .bearer_auth(&snapshot.api_key)
                .json(&payload)
                .send()
                .await
        }
        ProviderProtocol::AnthropicMessages => {
            let mut content_parts = Vec::new();
            for p in parts {
                if p.part_type == "video" {
                    return Err("Anthropic Messages 协议暂不支持视频识别扩展".into());
                }
                let mime = p.mime.as_deref().unwrap_or("image/jpeg");
                content_parts.push(json!({
                    "type": "image",
                    "source": {
                        "type": "base64",
                        "media_type": mime,
                        "data": p.data
                    }
                }));
            }
            content_parts.push(json!({ "type": "text", "text": prompt_text }));
            let mut payload = json!({
                "model": snapshot.model,
                "max_tokens": 4096,
                "messages": [{ "role": "user", "content": content_parts }],
            });
            if let Some(sys) = system.filter(|s| !s.trim().is_empty()) {
                payload["system"] = json!(sys);
            }
            client
                .post(endpoint(&snapshot.provider.base_url, "/messages"))
                .header("x-api-key", &snapshot.api_key)
                .header("anthropic-version", "2023-06-01")
                .json(&payload)
                .send()
                .await
        }
        ProviderProtocol::GeminiNative => {
            return Err("Google Gemini 原生协议仅用于图片生成槽位".into());
        }
        ProviderProtocol::VolcengineArkVideo
        | ProviderProtocol::OrbisVideoTasks
        | ProviderProtocol::OpenaiVideoGenerations => {
            return Err("视频生成协议仅用于视频生成槽位".into());
        }
    }
    .map_err(|e| {
        crate::core::logger::error("ai_proxy", format!("recognize_media transport error: {e}"));
        format!("多模态识别请求失败：{e}")
    })?;

    if !resp.status().is_success() {
        return Err(
            log_and_map_http_error(resp, Some(cap), &snapshot.model, snapshot.provider.protocol)
                .await,
        );
    }
    let body: Value = resp.json().await.map_err(|e| e.to_string())?;
    let text = match snapshot.provider.protocol {
        ProviderProtocol::OpenaiChatCompletions => extract_chat_text(&body),
        ProviderProtocol::OpenaiResponses => extract_responses_text(&body),
        ProviderProtocol::AnthropicMessages => extract_anthropic_text(&body),
        ProviderProtocol::GeminiNative
        | ProviderProtocol::VolcengineArkVideo
        | ProviderProtocol::OrbisVideoTasks
        | ProviderProtocol::OpenaiVideoGenerations => String::new(),
    };
    if text.trim().is_empty() {
        return Err("多模态识别返回空内容".into());
    }

    Ok(TextResult {
        text,
        model: snapshot.model,
    })
}

/// 从对话/多模态响应文本中提取内嵌 Base64 data:image 或 Markdown 图片直链并下载为 Base64
async fn extract_images_from_text(client: &Client, text: &str) -> Vec<ImageOutput> {
    let mut images = Vec::new();
    if let Ok(re_data) = regex::Regex::new(r"data:image/[a-zA-Z0-9.+-]+;base64,([A-Za-z0-9+/=\r\n]+)") {
        for cap in re_data.captures_iter(text) {
            let b64: String = cap[1].chars().filter(|c| !c.is_whitespace()).collect();
            if b64.len() > 200 {
                images.push(ImageOutput { b64 });
            }
        }
    }
    if !images.is_empty() {
        return images;
    }
    if let Ok(re_md) = regex::Regex::new(r"!\[[^\]]*\]\((https?://[^)\s]+)\)") {
        for cap in re_md.captures_iter(text) {
            if let Ok(resp) = client.get(&cap[1]).send().await {
                if resp.status().is_success() {
                    if let Ok(bytes) = resp.bytes().await {
                        if !bytes.is_empty() {
                            images.push(ImageOutput {
                                b64: B64.encode(&bytes),
                            });
                        }
                    }
                }
            }
        }
    }
    images
}

async fn extract_images_from_openai_data(client: &Client, body: &Value) -> Vec<ImageOutput> {
    let mut images = Vec::new();
    if let Some(arr) = body.get("data").and_then(|v| v.as_array()) {
        for item in arr {
            if let Some(b64) = item.get("b64_json").and_then(|v| v.as_str()) {
                images.push(ImageOutput { b64: b64.to_string() });
            } else if let Some(url) = item.get("url").and_then(|v| v.as_str()) {
                if let Ok(img_resp) = client.get(url).send().await {
                    if img_resp.status().is_success() {
                        if let Ok(bytes) = img_resp.bytes().await {
                            if !bytes.is_empty() {
                                images.push(ImageOutput {
                                    b64: B64.encode(&bytes),
                                });
                            }
                        }
                    }
                }
            }
        }
    }
    images
}

pub async fn generate_image(
    prompt: &str,
    size: Option<&str>,
    quality: Option<&str>,
    ref_imgs: &[VisionPart],
) -> Result<ImageResult, String> {
    let snapshot = settings::resolve_request(CapId::Image, None)?;
    let client = build_http_client_for(&snapshot.provider.base_url, 300)?;
    let size_val = size.unwrap_or("1024x1536");
    let quality_val = quality.unwrap_or("auto");
    let used_edit = !ref_imgs.is_empty();

    match snapshot.provider.protocol {
        ProviderProtocol::OpenaiChatCompletions => {
            // 优先走标准 OpenAI Images（/images/generations & /images/edits）
            let resp = if used_edit {
                let mut form = Form::new()
                    .text("model", snapshot.model.clone())
                    .text("prompt", prompt.to_string())
                    .text("size", size_val.to_string())
                    .text("quality", quality_val.to_string());
                for (idx, ref_img) in ref_imgs.iter().take(14).enumerate() {
                    let raw_b64 = ref_img.data.split(',').next_back().unwrap_or("");
                    let bytes = B64
                        .decode(raw_b64)
                        .map_err(|e| format!("第 {} 张参考图解码失败：{e}", idx + 1))?;
                    let mime = ref_img.mime.as_deref().unwrap_or("image/png");
                    let ext = if mime.contains("jpeg") || mime.contains("jpg") {
                        "jpg"
                    } else if mime.contains("webp") {
                        "webp"
                    } else {
                        "png"
                    };
                    let part = Part::bytes(bytes)
                        .file_name(format!("reference-{}.{ext}", idx + 1))
                        .mime_str(mime)
                        .map_err(|e| e.to_string())?;
                    form = form.part("image", part);
                }
                client
                    .post(endpoint(&snapshot.provider.base_url, "/images/edits"))
                    .bearer_auth(&snapshot.api_key)
                    .multipart(form)
                    .send()
                    .await
                    .map_err(|e| format!("参考图编辑出图失败：{e}"))?
            } else {
                client
                    .post(endpoint(&snapshot.provider.base_url, "/images/generations"))
                    .bearer_auth(&snapshot.api_key)
                    .json(&json!({
                        "model": snapshot.model,
                        "prompt": prompt,
                        "size": size_val,
                        "quality": quality_val,
                        "n": 1
                    }))
                    .send()
                    .await
                    .map_err(|e| format!("API 出图请求失败：{e}"))?
            };

            if resp.status().is_success() {
                let body: Value = resp.json().await.map_err(|e| e.to_string())?;
                let images = extract_images_from_openai_data(&client, &body).await;
                if !images.is_empty() {
                    return Ok(ImageResult {
                        images,
                        model: snapshot.model,
                        used_edit,
                        provider: "api".to_string(),
                    });
                }
            } else {
                let status = resp.status().as_u16();
                let first_err = log_and_map_http_error(
                    resp,
                    Some(CapId::Image),
                    &snapshot.model,
                    snapshot.provider.protocol,
                )
                .await;
                // 若中转站不支持 /images/* 端点（常见于 404/405/400 的对话式生图模型），自动兜底尝试 /chat/completions 生图
                if !matches!(status, 400 | 404 | 405 | 422) {
                    return Err(first_err);
                }
                crate::core::logger::info(
                    "ai_proxy",
                    format!("images endpoint returned HTTP {status}, falling back to /chat/completions for model={}", snapshot.model),
                );
                let mut content = vec![json!({
                    "type": "text",
                    "text": format!("请直接生成图片（尺寸 {size_val}，画质 {quality_val}）：\n{prompt}")
                })];
                for ref_img in ref_imgs.iter().take(6) {
                    let mime = ref_img.mime.as_deref().unwrap_or("image/png");
                    let data_url = if ref_img.data.starts_with("data:") {
                        ref_img.data.clone()
                    } else {
                        format!("data:{mime};base64,{}", ref_img.data)
                    };
                    content.push(json!({ "type": "image_url", "image_url": { "url": data_url } }));
                }
                let chat_resp = client
                    .post(endpoint(&snapshot.provider.base_url, "/chat/completions"))
                    .bearer_auth(&snapshot.api_key)
                    .json(&json!({
                        "model": snapshot.model,
                        "messages": [{ "role": "user", "content": content }]
                    }))
                    .send()
                    .await
                    .map_err(|_| first_err.clone())?;
                if !chat_resp.status().is_success() {
                    return Err(first_err);
                }
                let chat_body: Value = chat_resp.json().await.map_err(|_| first_err.clone())?;
                let mut images = Vec::new();
                if let Some(arr) = chat_body.pointer("/choices/0/message/images").and_then(|v| v.as_array()) {
                    for item in arr {
                        if let Some(url) = item.pointer("/image_url/url").and_then(|v| v.as_str()) {
                            images.extend(extract_images_from_text(&client, url).await);
                        }
                    }
                }
                if images.is_empty() {
                    let text = extract_chat_text(&chat_body);
                    images = extract_images_from_text(&client, &text).await;
                }
                if images.is_empty() {
                    return Err(first_err);
                }
                return Ok(ImageResult {
                    images,
                    model: snapshot.model,
                    used_edit,
                    provider: "api".to_string(),
                });
            }

            Err("上游未返回可用图片数据".into())
        }

        ProviderProtocol::OpenaiResponses => {
            let mut input_content = vec![json!({
                "type": "input_text",
                "text": format!("请根据以下要求生成成品图片（尺寸 {size_val}，画质 {quality_val}）：\n{prompt}")
            })];
            for ref_img in ref_imgs.iter().take(6) {
                let mime = ref_img.mime.as_deref().unwrap_or("image/png");
                let data_url = if ref_img.data.starts_with("data:") {
                    ref_img.data.clone()
                } else {
                    format!("data:{mime};base64,{}", ref_img.data)
                };
                input_content.push(json!({ "type": "input_image", "image_url": data_url }));
            }
            let payload = json!({
                "model": snapshot.model,
                "input": [{ "role": "user", "content": input_content }],
                "tools": [{
                    "type": "image_generation",
                    "size": size_val,
                    "quality": quality_val
                }]
            });
            let resp = client
                .post(endpoint(&snapshot.provider.base_url, "/responses"))
                .bearer_auth(&snapshot.api_key)
                .json(&payload)
                .send()
                .await
                .map_err(|e| format!("Responses 出图请求失败：{e}"))?;
            if !resp.status().is_success() {
                return Err(
                    log_and_map_http_error(resp, Some(CapId::Image), &snapshot.model, snapshot.provider.protocol)
                        .await,
                );
            }
            let body: Value = resp.json().await.map_err(|e| e.to_string())?;
            let mut images = Vec::new();
            if let Some(arr) = body.get("output").and_then(|v| v.as_array()) {
                for item in arr {
                    if item.get("type").and_then(|v| v.as_str()) == Some("image_generation_call") {
                        if let Some(b64) = item.get("result").and_then(|v| v.as_str()) {
                            if !b64.trim().is_empty() {
                                images.push(ImageOutput { b64: b64.trim().to_string() });
                            }
                        }
                    }
                }
            }
            if images.is_empty() {
                let text = extract_responses_text(&body);
                images = extract_images_from_text(&client, &text).await;
            }
            if images.is_empty() {
                return Err("Responses 上游未返回可用图片数据".into());
            }
            Ok(ImageResult {
                images,
                model: snapshot.model,
                used_edit,
                provider: "api".to_string(),
            })
        }

        ProviderProtocol::AnthropicMessages => {
            let mut content = Vec::new();
            for ref_img in ref_imgs.iter().take(6) {
                let mime = ref_img.mime.as_deref().unwrap_or("image/png");
                let raw_b64 = ref_img.data.split(',').next_back().unwrap_or("");
                content.push(json!({
                    "type": "image",
                    "source": { "type": "base64", "media_type": mime, "data": raw_b64 }
                }));
            }
            content.push(json!({
                "type": "text",
                "text": format!("请直接生成图片（尺寸 {size_val}，画质 {quality_val}）：\n{prompt}")
            }));
            let resp = client
                .post(endpoint(&snapshot.provider.base_url, "/messages"))
                .header("x-api-key", &snapshot.api_key)
                .header("anthropic-version", "2023-06-01")
                .json(&json!({
                    "model": snapshot.model,
                    "max_tokens": 4096,
                    "messages": [{ "role": "user", "content": content }]
                }))
                .send()
                .await
                .map_err(|e| format!("Anthropic 协议出图请求失败：{e}"))?;
            if !resp.status().is_success() {
                return Err(
                    log_and_map_http_error(resp, Some(CapId::Image), &snapshot.model, snapshot.provider.protocol)
                        .await,
                );
            }
            let body: Value = resp.json().await.map_err(|e| e.to_string())?;
            let text = extract_anthropic_text(&body);
            let images = extract_images_from_text(&client, &text).await;
            if images.is_empty() {
                return Err("当前 Anthropic 协议上游未返回可用图片数据，请确认该模型支持图像生成".into());
            }
            Ok(ImageResult {
                images,
                model: snapshot.model,
                used_edit,
                provider: "api".to_string(),
            })
        }

        ProviderProtocol::GeminiNative => {
            let mut parts = vec![json!({
                "text": format!("请严格按以下要求生成成品图片（推荐画幅 {size_val}）：\n{prompt}")
            })];
            for ref_img in ref_imgs.iter().take(6) {
                let mime = ref_img.mime.as_deref().unwrap_or("image/png");
                let raw_b64 = ref_img.data.split(',').next_back().unwrap_or("");
                parts.push(json!({
                    "inlineData": { "mimeType": mime, "data": raw_b64 }
                }));
            }
            let aspect = match size_val {
                "1024x1024" => Some("1:1"),
                "1536x1024" => Some("3:2"),
                "1024x1536" => Some("2:3"),
                _ => None,
            };
            let mut gen_cfg = json!({
                "responseModalities": ["TEXT", "IMAGE"]
            });
            if let Some(ar) = aspect {
                gen_cfg["imageConfig"] = json!({ "aspectRatio": ar });
            }
            let url = gemini_endpoint(
                &snapshot.provider.base_url,
                &format!("/models/{}:generateContent", snapshot.model),
            );
            let resp = client
                .post(&url)
                .header("x-goog-api-key", &snapshot.api_key)
                .json(&json!({
                    "contents": [{ "role": "user", "parts": parts }],
                    "generationConfig": gen_cfg
                }))
                .send()
                .await
                .map_err(|e| format!("Google Gemini 出图请求失败：{e}"))?;
            if !resp.status().is_success() {
                return Err(
                    log_and_map_http_error(resp, Some(CapId::Image), &snapshot.model, snapshot.provider.protocol)
                        .await,
                );
            }
            let body: Value = resp.json().await.map_err(|e| e.to_string())?;
            let mut images = Vec::new();
            if let Some(cands) = body.get("candidates").and_then(|v| v.as_array()) {
                for cand in cands {
                    if let Some(p_arr) = cand.pointer("/content/parts").and_then(|v| v.as_array()) {
                        for p in p_arr {
                            if let Some(b64) = p
                                .pointer("/inlineData/data")
                                .or_else(|| p.pointer("/inline_data/data"))
                                .and_then(|v| v.as_str())
                            {
                                if !b64.trim().is_empty() {
                                    images.push(ImageOutput { b64: b64.trim().to_string() });
                                }
                            }
                        }
                    }
                }
            }
            if images.is_empty() {
                return Err("Google Gemini 上游未返回图片数据（可能触发安全过滤或模型不支持生图）".into());
            }
            Ok(ImageResult {
                images,
                model: snapshot.model,
                used_edit,
                provider: "api".to_string(),
            })
        }
        ProviderProtocol::VolcengineArkVideo
        | ProviderProtocol::OrbisVideoTasks
        | ProviderProtocol::OpenaiVideoGenerations => {
            Err("当前协议仅用于视频生成槽位，请在「图片生成」槽位选择图像协议".into())
        }
    }
}

fn enriched_child_path() -> String {
    let base = std::env::var("PATH").unwrap_or_default();
    let mut extras: Vec<String> = Vec::new();
    #[cfg(target_os = "macos")]
    {
        extras.push("/opt/homebrew/bin".into());
        extras.push("/usr/local/bin".into());
    }
    if let Some(home) = dirs::home_dir() {
        extras.push(home.join(".local").join("bin").to_string_lossy().to_string());
        extras.push(home.join(".codex").join("bin").to_string_lossy().to_string());
        extras.push(home.join(".npm-global").join("bin").to_string_lossy().to_string());
    }
    if !base.is_empty() {
        extras.push(base);
    }
    let sep = if cfg!(target_os = "windows") { ";" } else { ":" };
    extras.join(sep)
}

fn find_bin_in_path_env(names: &[&str]) -> Option<String> {
    let path_str = enriched_child_path();
    let sep = if cfg!(target_os = "windows") { ';' } else { ':' };
    for dir in path_str.split(sep).filter(|s| !s.trim().is_empty()) {
        for name in names {
            let p = std::path::Path::new(dir).join(name);
            if p.is_file() {
                return Some(p.to_string_lossy().to_string());
            }
        }
    }
    None
}

/// 快速同步探测本机 Codex CLI 是否存在（用于设置页模型列表展示，耗时 < 1ms）
pub fn is_codex_cli_available_sync() -> bool {
    codex_cli_path_sync().is_some()
}

/// 检查本机 Codex CLI 是否已完成订阅登录（~/.codex/auth.json）
pub fn is_codex_cli_logged_in_sync() -> bool {
    let Some(home) = dirs::home_dir() else {
        return false;
    };
    let auth_path = home.join(".codex").join("auth.json");
    std::fs::read_to_string(&auth_path)
        .ok()
        .and_then(|s| serde_json::from_str::<Value>(&s).ok())
        .map(|v| {
            v.get("auth_mode").and_then(|m| m.as_str()) == Some("chatgpt")
                || v.pointer("/tokens/access_token")
                    .and_then(|t| t.as_str())
                    .is_some()
        })
        .unwrap_or(false)
}

pub fn codex_cli_path_sync() -> Option<String> {
    let mut candidates: Vec<std::path::PathBuf> = Vec::new();
    if let Ok(custom) = std::env::var("NEWMEDIA_CODEX_CLI") {
        let t = custom.trim();
        if !t.is_empty() {
            candidates.push(std::path::PathBuf::from(t));
        }
    }
    #[cfg(target_os = "macos")]
    {
        candidates.push(std::path::PathBuf::from(
            "/Applications/ChatGPT.app/Contents/Resources/codex",
        ));
        candidates.push(std::path::PathBuf::from(
            "/Applications/ChatGPT.app/Contents/Resources/codex-cli/CodexCLI.app/Contents/MacOS/codex",
        ));
        candidates.push(std::path::PathBuf::from("/opt/homebrew/bin/codex"));
        candidates.push(std::path::PathBuf::from("/usr/local/bin/codex"));
    }
    if let Some(home) = dirs::home_dir() {
        let bin = if cfg!(target_os = "windows") {
            "codex.exe"
        } else {
            "codex"
        };
        candidates.push(home.join(".local").join("bin").join(bin));
        candidates.push(home.join(".codex").join("bin").join(bin));
        candidates.push(home.join(".npm-global").join("bin").join(bin));
        #[cfg(target_os = "windows")]
        {
            candidates.push(home.join("AppData").join("Roaming").join("npm").join("codex.cmd"));
            candidates.push(home.join("AppData").join("Roaming").join("npm").join("codex.exe"));
        }
    }
    for path in candidates {
        if path.is_file() {
            return Some(path.to_string_lossy().to_string());
        }
    }
    let names: &[&str] = if cfg!(target_os = "windows") {
        &["codex.exe", "codex.cmd"]
    } else {
        &["codex"]
    };
    find_bin_in_path_env(names)
}

/// 快速同步探测本机 Claude Code CLI 是否存在（耗时 < 1ms）
pub fn is_claude_cli_available_sync() -> bool {
    claude_cli_path_sync().is_some()
}

pub fn claude_cli_path_sync() -> Option<String> {
    let mut candidates: Vec<std::path::PathBuf> = Vec::new();
    if let Ok(custom) = std::env::var("NEWMEDIA_CLAUDE_CLI") {
        let t = custom.trim();
        if !t.is_empty() {
            candidates.push(std::path::PathBuf::from(t));
        }
    }
    #[cfg(target_os = "macos")]
    {
        candidates.push(std::path::PathBuf::from("/opt/homebrew/bin/claude"));
        candidates.push(std::path::PathBuf::from("/usr/local/bin/claude"));
    }
    if let Some(home) = dirs::home_dir() {
        let bin = if cfg!(target_os = "windows") {
            "claude.exe"
        } else {
            "claude"
        };
        candidates.push(home.join(".local").join("bin").join(bin));
        candidates.push(home.join(".claude").join("local").join(bin));
        candidates.push(home.join(".npm-global").join("bin").join(bin));
        #[cfg(target_os = "windows")]
        {
            candidates.push(home.join("AppData").join("Roaming").join("npm").join("claude.cmd"));
            candidates.push(home.join("AppData").join("Roaming").join("npm").join("claude.exe"));
        }
    }
    for path in candidates {
        if path.is_file() {
            return Some(path.to_string_lossy().to_string());
        }
    }
    let names: &[&str] = if cfg!(target_os = "windows") {
        &["claude.exe", "claude.cmd"]
    } else {
        &["claude"]
    };
    find_bin_in_path_env(names)
}

async fn claude_cli_path() -> Option<String> {
    if let Some(found) = claude_cli_path_sync() {
        return Some(found);
    }
    let probe = tokio::process::Command::new("claude")
        .env("PATH", enriched_child_path())
        .arg("--version")
        .output()
        .await;
    if probe.map(|o| o.status.success()).unwrap_or(false) {
        return Some("claude".to_string());
    }
    None
}

fn write_vision_parts_to_dir(
    parts: &[VisionPart],
    dir: &std::path::Path,
) -> Result<Vec<std::path::PathBuf>, String> {
    let mut paths = Vec::new();
    for (idx, part) in parts.iter().enumerate() {
        let raw_b64 = part
            .data
            .split_once(";base64,")
            .map(|(_, b)| b)
            .unwrap_or(part.data.as_str())
            .trim();
        let bytes = B64
            .decode(raw_b64)
            .map_err(|e| format!("解析第 {} 张图片 base64 失败：{e}", idx + 1))?;
        let ext = match part.mime.as_deref().unwrap_or("") {
            m if m.contains("png") => "png",
            m if m.contains("webp") => "webp",
            m if m.contains("gif") => "gif",
            _ => "jpg",
        };
        let p = dir.join(format!("img-{}.{}", idx + 1, ext));
        std::fs::write(&p, bytes).map_err(|e| format!("写入临时识别图片失败：{e}"))?;
        paths.push(p);
    }
    Ok(paths)
}

/// 通过本机 Codex CLI 执行文本生成 / 视觉识别（stdin 传入提示词，-o 拿干净输出）
async fn run_codex_cli(
    system: Option<&str>,
    user: &str,
    parts: &[VisionPart],
    timeout_secs: u64,
) -> Result<String, String> {
    if !is_codex_cli_logged_in_sync() {
        return Err("未检测到 Codex 订阅登录，请先在终端完成 Codex 登录".into());
    }
    let cli = codex_cli_path()
        .await
        .ok_or_else(|| "未检测到本机 Codex CLI".to_string())?;
    let temp_dir = std::env::temp_dir().join(format!("newmedia-codex-run-{}", uuid::Uuid::new_v4()));
    std::fs::create_dir_all(&temp_dir).map_err(|e| format!("创建临时目录失败：{e}"))?;
    let out_file = temp_dir.join("last_message.txt");

    let run_res = async {
        let img_paths = write_vision_parts_to_dir(parts, &temp_dir)?;
        let prompt = match system.map(str::trim).filter(|s| !s.is_empty()) {
            Some(sys) => format!("【系统要求】\n{sys}\n\n【用户任务】\n{user}"),
            None => user.to_string(),
        };

        let mut cmd = tokio::process::Command::new(&cli);
        cmd.env("PATH", enriched_child_path())
            .current_dir(&temp_dir)
            .stdin(std::process::Stdio::piped())
            .stdout(std::process::Stdio::piped())
            .stderr(std::process::Stdio::piped())
            .args([
                "exec",
                "--skip-git-repo-check",
                "--sandbox",
                "read-only",
                "-c",
                "model_reasoning_effort=\"low\"",
                "-o",
            ])
            .arg(&out_file);
        for p in &img_paths {
            cmd.arg("-i").arg(p);
        }
        cmd.arg("-");

        #[cfg(target_os = "windows")]
        {
            const CREATE_NO_WINDOW: u32 = 0x08000000;
            cmd.creation_flags(CREATE_NO_WINDOW);
        }

        let mut child = cmd.spawn().map_err(|e| format!("启动 Codex CLI 失败：{e}"))?;
        if let Some(mut stdin) = child.stdin.take() {
            use tokio::io::AsyncWriteExt;
            stdin
                .write_all(prompt.as_bytes())
                .await
                .map_err(|e| format!("向 Codex CLI 写入提示词失败：{e}"))?;
            let _ = stdin.shutdown().await;
        }
        let output = tokio::time::timeout(Duration::from_secs(timeout_secs), child.wait_with_output())
            .await
            .map_err(|_| format!("Codex CLI 响应超时（>{timeout_secs}s）"))?
            .map_err(|e| format!("等待 Codex CLI 失败：{e}"))?;

        if !output.status.success() {
            let err_s = String::from_utf8_lossy(&output.stderr);
            let out_s = String::from_utf8_lossy(&output.stdout);
            let detail = if !err_s.trim().is_empty() {
                err_s.trim()
            } else {
                out_s.trim()
            };
            return Err(format!(
                "Codex CLI 执行失败：{}",
                detail.chars().take(280).collect::<String>()
            ));
        }

        let text = std::fs::read_to_string(&out_file)
            .ok()
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty())
            .unwrap_or_else(|| String::from_utf8_lossy(&output.stdout).trim().to_string());
        if text.is_empty() {
            return Err("Codex CLI 未返回任何内容".into());
        }
        Ok(text)
    }
    .await;

    let _ = std::fs::remove_dir_all(&temp_dir);
    run_res
}

/// 通过本机 Claude Code CLI 执行文本生成 / 视觉识别（stdin 传入提示词，-p 非交互输出）
async fn run_claude_cli(
    system: Option<&str>,
    user: &str,
    parts: &[VisionPart],
    timeout_secs: u64,
) -> Result<String, String> {
    let cli = claude_cli_path()
        .await
        .ok_or_else(|| "未检测到本机 Claude CLI".to_string())?;
    let temp_dir = std::env::temp_dir().join(format!("newmedia-claude-run-{}", uuid::Uuid::new_v4()));
    std::fs::create_dir_all(&temp_dir).map_err(|e| format!("创建临时目录失败：{e}"))?;

    let run_res = async {
        let img_paths = write_vision_parts_to_dir(parts, &temp_dir)?;
        let prompt = if img_paths.is_empty() {
            user.to_string()
        } else {
            let files_desc = img_paths
                .iter()
                .map(|p| format!("- {}", p.to_string_lossy()))
                .collect::<Vec<_>>()
                .join("\n");
            format!("请先使用 Read 工具查看以下图片文件，再根据要求输出完整中文结果：\n{files_desc}\n\n任务要求：\n{user}")
        };

        let mut cmd = tokio::process::Command::new(&cli);
        cmd.env("PATH", enriched_child_path())
            .current_dir(&temp_dir)
            .stdin(std::process::Stdio::piped())
            .stdout(std::process::Stdio::piped())
            .stderr(std::process::Stdio::piped())
            .args(["-p", "--output-format", "text", "--no-session-persistence"]);

        if let Some(sys) = system.map(str::trim).filter(|s| !s.is_empty()) {
            cmd.arg("--append-system-prompt").arg(sys);
        }
        if img_paths.is_empty() {
            cmd.args(["--tools", ""]);
        } else {
            cmd.arg("--add-dir")
                .arg(&temp_dir)
                .args(["--allowedTools", "Read"]);
        }

        #[cfg(target_os = "windows")]
        {
            const CREATE_NO_WINDOW: u32 = 0x08000000;
            cmd.creation_flags(CREATE_NO_WINDOW);
        }

        let mut child = cmd.spawn().map_err(|e| format!("启动 Claude CLI 失败：{e}"))?;
        if let Some(mut stdin) = child.stdin.take() {
            use tokio::io::AsyncWriteExt;
            stdin
                .write_all(prompt.as_bytes())
                .await
                .map_err(|e| format!("向 Claude CLI 写入提示词失败：{e}"))?;
            let _ = stdin.shutdown().await;
        }
        let output = tokio::time::timeout(Duration::from_secs(timeout_secs), child.wait_with_output())
            .await
            .map_err(|_| format!("Claude CLI 响应超时（>{timeout_secs}s）"))?
            .map_err(|e| format!("等待 Claude CLI 失败：{e}"))?;

        let stdout = String::from_utf8_lossy(&output.stdout).trim().to_string();
        let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();
        let combined_lower = format!("{stdout}\n{stderr}").to_lowercase();
        if combined_lower.contains("not logged in")
            || combined_lower.contains("please run /login")
            || combined_lower.contains("invalid api key")
        {
            return Err("本机 Claude CLI 尚未登录，请先在终端运行 claude 并完成 /login 登录".into());
        }
        if !output.status.success() {
            let detail = if !stderr.is_empty() { &stderr } else { &stdout };
            return Err(format!(
                "Claude CLI 执行失败：{}",
                detail.chars().take(280).collect::<String>()
            ));
        }
        if stdout.is_empty() {
            return Err("Claude CLI 未返回任何内容".into());
        }
        Ok(stdout)
    }
    .await;

    let _ = std::fs::remove_dir_all(&temp_dir);
    run_res
}

/// 识别本机 Codex CLI 路径（兼容 Finder 启动时丢失终端 PATH 的 macOS 场景与 Windows 场景）
async fn codex_cli_path() -> Option<String> {
    if let Some(found) = codex_cli_path_sync() {
        return Some(found);
    }
    let probe = tokio::process::Command::new("codex")
        .env("PATH", enriched_child_path())
        .arg("--version")
        .output()
        .await;
    if probe.map(|o| o.status.success()).unwrap_or(false) {
        return Some("codex".to_string());
    }
    None
}

fn codex_aspect(size: Option<&str>) -> &'static str {
    match size {
        Some("1024x1024") => "1:1",
        Some("1536x1024") => "3:2 横版",
        _ => "2:3 竖版",
    }
}

fn extract_codex_thread_id(stdout: &str) -> Option<String> {
    for line in stdout.lines() {
        if let Ok(val) = serde_json::from_str::<Value>(line) {
            if val.get("type").and_then(|v| v.as_str()) == Some("thread.started") {
                if let Some(tid) = val.get("thread_id").and_then(|v| v.as_str()) {
                    return Some(tid.to_string());
                }
            }
        }
    }
    None
}

/// 从用户 ~/.codex/config.toml 中读取顶层 model = "..."（不触碰任何密钥字段）
fn read_user_codex_model(home: &std::path::Path) -> Option<String> {
    let text = std::fs::read_to_string(home.join(".codex").join("config.toml")).ok()?;
    for line in text.lines() {
        let trimmed = line.trim();
        if trimmed.starts_with('[') {
            break; // 只读顶层字段，不读子表
        }
        if let Some(rest) = trimmed.strip_prefix("model") {
            let rest = rest.trim_start();
            if let Some(val) = rest.strip_prefix('=') {
                let cleaned = val.trim().trim_matches('"').trim_matches('\'').trim();
                if !cleaned.is_empty() {
                    return Some(cleaned.to_string());
                }
            }
        }
    }
    None
}

/// 100% 还原旧版本机 Codex CLI 订阅出图逻辑（无需 API Key）
/// 使用临时精简 CODEX_HOME（仅复用 auth.json + model_reasoning_effort="low"），
/// 彻底跳过无效 MCP 重试、海量 Skills 扫描与阻塞的 SessionEnd Hook，大幅缩短生图耗时。
pub async fn generate_codex_image(
    prompt: &str,
    size: Option<&str>,
    ref_imgs: &[VisionPart],
) -> Result<ImageResult, String> {
    let started_at = std::time::Instant::now();
    let status = chutu_providers_status().await;
    if !status.codex.available {
        return Err(status.codex.message);
    }
    let cli = codex_cli_path()
        .await
        .ok_or_else(|| "未检测到可用的 Codex CLI 或订阅登录".to_string())?;
    let home = dirs::home_dir().ok_or_else(|| "无法定位用户主目录".to_string())?;
    let user_generated_root = home.join(".codex").join("generated_images");
    let _ = std::fs::create_dir_all(&user_generated_root);

    let temp_dir = std::env::temp_dir().join(format!("newmedia-codex-img-{}", uuid::Uuid::new_v4()));
    let fast_codex_home = temp_dir.join("codex-home");
    let fast_generated_root = fast_codex_home.join("generated_images");
    std::fs::create_dir_all(&fast_generated_root).map_err(|e| e.to_string())?;

    let result: Result<ImageResult, String> = async {
        // 1. 构造精简隔离 CODEX_HOME：仅复制 auth.json + 极简 config.toml（reasoning=low，零无效 MCP/Hooks/Skills）
        let src_auth = home.join(".codex").join("auth.json");
        std::fs::copy(&src_auth, fast_codex_home.join("auth.json"))
            .map_err(|e| format!("读取本机 Codex 登录凭证失败：{e}"))?;

        let effective_model = std::env::var("NEWMEDIA_CODEX_IMAGEGEN_MODEL")
            .ok()
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty())
            .or_else(|| read_user_codex_model(&home));

        let mut fast_cfg = String::new();
        if let Some(ref m) = effective_model {
            fast_cfg.push_str(&format!("model = \"{m}\"\n"));
        }
        fast_cfg.push_str("model_reasoning_effort = \"low\"\n");
        std::fs::write(fast_codex_home.join("config.toml"), &fast_cfg)
            .map_err(|e| format!("写入临时 Codex 配置失败：{e}"))?;

        let mut ref_paths = Vec::new();
        for (idx, ref_img) in ref_imgs.iter().take(14).enumerate() {
            let raw_b64 = ref_img.data.split(',').next_back().unwrap_or("");
            let bytes = B64
                .decode(raw_b64)
                .map_err(|e| format!("第 {} 张参考图解码失败：{e}", idx + 1))?;
            let mime = ref_img.mime.as_deref().unwrap_or("image/png");
            let ext = if mime.contains("jpeg") || mime.contains("jpg") {
                "jpg"
            } else if mime.contains("webp") {
                "webp"
            } else {
                "png"
            };
            let file = temp_dir.join(format!("reference-{}.{ext}", idx + 1));
            std::fs::write(&file, bytes).map_err(|e| format!("写入临时参考图失败：{e}"))?;
            ref_paths.push(file);
        }

        let mut cmd = tokio::process::Command::new(&cli);
        #[cfg(target_os = "windows")]
        cmd.creation_flags(0x0800_0000);
        cmd.env("PATH", enriched_child_path())
            .env("CODEX_HOME", &fast_codex_home);
        // 自动注入系统代理供 Codex CLI 访问外网，同时显式豁免本地回环地址
        if let Some(proxy_url) = detect_system_proxy() {
            crate::core::logger::info(
                "codex",
                format!(
                    "start fast codex imagegen: model={} reasoning=low proxy={proxy_url}",
                    effective_model.as_deref().unwrap_or("default")
                ),
            );
            cmd.env("HTTP_PROXY", &proxy_url)
                .env("HTTPS_PROXY", &proxy_url)
                .env("ALL_PROXY", &proxy_url)
                .env("http_proxy", &proxy_url)
                .env("https_proxy", &proxy_url)
                .env("all_proxy", &proxy_url)
                .env("NO_PROXY", "127.0.0.1,localhost,::1")
                .env("no_proxy", "127.0.0.1,localhost,::1");
        } else {
            crate::core::logger::info(
                "codex",
                format!(
                    "start fast codex imagegen: model={} reasoning=low proxy=none",
                    effective_model.as_deref().unwrap_or("default")
                ),
            );
        }
        cmd.args([
            "exec",
            "--json",
            "--ephemeral",
            "--skip-git-repo-check",
            "--sandbox",
            "danger-full-access",
            "-C",
            &temp_dir.to_string_lossy(),
            "--add-dir",
            &fast_generated_root.to_string_lossy(),
            "--add-dir",
            &user_generated_root.to_string_lossy(),
        ]);
        for rp in &ref_paths {
            cmd.arg("-i").arg(rp);
        }
        cmd.stdin(std::process::Stdio::piped())
            .stdout(std::process::Stdio::piped())
            .stderr(std::process::Stdio::piped());

        let mut child = cmd
            .spawn()
            .map_err(|e| format!("启动 Codex CLI 失败：{e}"))?;

        let prefix = if ref_paths.is_empty() {
            "$imagegen Call imagegen immediately once without extra analysis:"
        } else {
            "$imagegen Edit the attached reference image(s) immediately once without extra analysis:"
        };
        let full_prompt = format!("{prefix} {prompt}\nAspect ratio: {}.", codex_aspect(size));

        if let Some(mut stdin) = child.stdin.take() {
            use tokio::io::AsyncWriteExt;
            let _ = stdin.write_all(full_prompt.as_bytes()).await;
            let _ = stdin.shutdown().await;
        }

        let output = tokio::time::timeout(Duration::from_secs(300), child.wait_with_output())
            .await
            .map_err(|_| "Codex 订阅出图超时（5 分钟）".to_string())?
            .map_err(|e| format!("执行 Codex CLI 失败：{e}"))?;

        let elapsed_ms = started_at.elapsed().as_millis();
        let stdout = String::from_utf8_lossy(&output.stdout).to_string();
        let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();
        if !output.status.success() {
            crate::core::logger::error(
                "codex",
                format!(
                    "codex exec failed after {elapsed_ms}ms ({}): stdout={} | stderr={}",
                    output.status, stdout, stderr
                ),
            );
            let json_err = stdout.lines().rev().find_map(|line| {
                let val = serde_json::from_str::<Value>(line).ok()?;
                let kind = val.get("type")?.as_str()?;
                if kind == "turn.failed" {
                    val.pointer("/error/message").and_then(|v| v.as_str()).map(str::to_string)
                } else if kind == "error" {
                    val.get("message").and_then(|v| v.as_str()).map(str::to_string)
                } else {
                    None
                }
            });
            let msg = json_err.unwrap_or_else(|| {
                let detail = if !stderr.is_empty() { &stderr } else { &stdout };
                detail
                    .chars()
                    .rev()
                    .take(300)
                    .collect::<String>()
                    .chars()
                    .rev()
                    .collect()
            });
            return Err(format!("Codex 订阅出图失败：{msg}"));
        }

        let usage_summary = stdout
            .lines()
            .rev()
            .find_map(|line| {
                let val = serde_json::from_str::<Value>(line).ok()?;
                if val.get("type")?.as_str()? == "turn.completed" {
                    val.get("usage").map(|u| u.to_string())
                } else {
                    None
                }
            })
            .unwrap_or_else(|| "unknown".into());
        crate::core::logger::info(
            "codex",
            format!("codex imagegen completed in {elapsed_ms}ms; usage={usage_summary}"),
        );

        let thread_id = extract_codex_thread_id(&stdout)
            .ok_or_else(|| "Codex 未返回图片任务标识，无法读取生成文件".to_string())?;

        // 同时检查隔离 CODEX_HOME 与默认 ~/.codex 两个 generated_images 位置
        let candidate_dirs = [
            fast_generated_root.join(&thread_id),
            user_generated_root.join(&thread_id),
        ];
        let mut found_file: Option<std::path::PathBuf> = None;
        for dir in &candidate_dirs {
            let mut imgs: Vec<String> = Vec::new();
            if let Ok(entries) = std::fs::read_dir(dir) {
                for e in entries.flatten() {
                    let name = e.file_name().to_string_lossy().to_string();
                    let lower = name.to_lowercase();
                    if lower.ends_with(".png")
                        || lower.ends_with(".jpg")
                        || lower.ends_with(".jpeg")
                        || lower.ends_with(".webp")
                    {
                        imgs.push(name);
                    }
                }
            }
            imgs.sort();
            if let Some(chosen) = imgs
                .iter()
                .find(|n| n.starts_with("ig_") || n.starts_with("call_"))
                .or_else(|| imgs.first())
            {
                found_file = Some(dir.join(chosen));
                break;
            }
        }

        let img_path = found_file
            .ok_or_else(|| "Codex 已完成，但未在本地写出图片文件".to_string())?;
        let bytes = std::fs::read(&img_path)
            .map_err(|e| format!("读取 Codex 生成图片失败：{e}"))?;
        let _ = std::fs::remove_dir_all(user_generated_root.join(&thread_id));
        if bytes.len() < 1024 {
            return Err("Codex 返回的图片文件异常".into());
        }

        Ok(ImageResult {
            images: vec![ImageOutput {
                b64: B64.encode(&bytes),
            }],
            model: "gpt-image-2（Codex 订阅）".to_string(),
            used_edit: !ref_paths.is_empty(),
            provider: "codex".to_string(),
        })
    }
    .await;

    let _ = std::fs::remove_dir_all(&temp_dir);
    result
}

pub async fn verify_capability(
    cap: CapId,
    provider_id: Option<&str>,
    model: Option<&str>,
) -> Result<String, String> {
    let snapshot = settings::resolve_request_for(cap, provider_id, model)?;
    if snapshot.provider.id == settings::CODEX_CLI_PROVIDER_ID {
        let status = chutu_providers_status().await;
        if !status.codex.available {
            return Err(status.codex.message);
        }
        // 所有能力均执行一次轻量实时对话连通性验证，避免仅检测到本地文件却实际网络/登录态不通
        run_codex_cli(None, "请仅回复 OK", &[], 60).await?;
        settings::mark_verified(&snapshot)?;
        return Ok(format!(
            "Codex CLI{}",
            status
                .codex
                .version
                .map(|v| format!(" ({v})"))
                .unwrap_or_default()
        ));
    }
    if snapshot.provider.id == settings::CLAUDE_CLI_PROVIDER_ID {
        run_claude_cli(None, "请仅回复 OK", &[], 60).await?;
        settings::mark_verified(&snapshot)?;
        return Ok("Claude CLI（本机订阅）".to_string());
    }
    match cap {
        CapId::VideoGen => {
            // 视频生成槽位避免触发高额计费：火山方舟探测任务列表接口，Orbis 探测 /v1/tasks 鉴权，通用中转探测 /models
            if snapshot.provider.protocol == ProviderProtocol::VolcengineArkVideo {
                let tasks_url = volcengine_ark_tasks_url(&snapshot.provider.base_url);
                let probe_url = format!("{tasks_url}?page_size=1");
                let client = build_http_client_for(&snapshot.provider.base_url, 20)?;
                let resp = client
                    .get(&probe_url)
                    .bearer_auth(&snapshot.api_key)
                    .send()
                    .await
                    .map_err(|e| format!("火山方舟视频接口连通性检测失败：{e}"))?;
                let code = resp.status().as_u16();
                if code == 401 || code == 403 {
                    return Err(log_and_map_http_error(
                        resp,
                        Some(CapId::VideoGen),
                        &snapshot.model,
                        snapshot.provider.protocol,
                    )
                    .await);
                }
                if !resp.status().is_success() && code != 400 && code != 404 {
                    return Err(log_and_map_http_error(
                        resp,
                        Some(CapId::VideoGen),
                        &snapshot.model,
                        snapshot.provider.protocol,
                    )
                    .await);
                }
            } else if snapshot.provider.protocol == ProviderProtocol::OrbisVideoTasks {
                // Orbis 轻量探测：查询不存在任务 ID，仅拦截 401/403 鉴权错误，404/400 说明线路和 Key 已通过鉴权且不计费
                let tasks_url = orbis_tasks_url(&snapshot.provider.base_url);
                let probe_url = format!("{}/probe_auth_check", tasks_url.trim_end_matches('/'));
                let client = build_http_client_for(&snapshot.provider.base_url, 20)?;
                let resp = client
                    .get(&probe_url)
                    .bearer_auth(&snapshot.api_key)
                    .send()
                    .await
                    .map_err(|e| format!("Orbis AI 接口连通性检测失败：{e}"))?;
                let code = resp.status().as_u16();
                if code == 401 || code == 403 {
                    return Err(log_and_map_http_error(
                        resp,
                        Some(CapId::VideoGen),
                        &snapshot.model,
                        snapshot.provider.protocol,
                    )
                    .await);
                }
                if code >= 500 {
                    return Err(log_and_map_http_error(
                        resp,
                        Some(CapId::VideoGen),
                        &snapshot.model,
                        snapshot.provider.protocol,
                    )
                    .await);
                }
            } else {
                let list = fetch_provider_models(
                    Some(&snapshot.provider.id),
                    Some(&snapshot.provider.base_url),
                    Some(snapshot.provider.protocol),
                    Some(&snapshot.api_key),
                )
                .await;
                if let Err(e) = list {
                    if !e.contains("模型列表为空") {
                        return Err(e);
                    }
                }
            }
        }
        CapId::Image => {
            // 出图槽位避免消耗生图费用：以 GET /models 核验鉴权与通道可达性
            let list = fetch_provider_models(
                Some(&snapshot.provider.id),
                Some(&snapshot.provider.base_url),
                Some(snapshot.provider.protocol),
                Some(&snapshot.api_key),
            )
            .await;
            // 若 /models 失败但仅返回空列表，也说明鉴权已通过
            if let Err(e) = list {
                if !e.contains("模型列表为空") {
                    return Err(e);
                }
            }
        }
        _ => {
            call_text_with_snapshot(&snapshot, None, "请仅回复 OK", 0.0, 25).await?;
        }
    }
    settings::mark_verified(&snapshot)?;
    Ok(snapshot.model)
}

#[derive(Debug, Clone, Serialize)]
pub struct ChutuProvidersStatus {
    pub codex: ProviderAvail,
    pub api: ProviderAvail,
}

#[derive(Debug, Clone, Serialize)]
pub struct ProviderAvail {
    pub available: bool,
    pub message: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub version: Option<String>,
}

pub async fn chutu_providers_status() -> ChutuProvidersStatus {
    let codex = async {
        let Some(home) = dirs::home_dir() else {
            return ProviderAvail {
                available: false,
                message: "未检测到可用的 Codex CLI 或订阅登录".into(),
                version: None,
            };
        };
        let auth_path = home.join(".codex").join("auth.json");
        let auth_ok = std::fs::read_to_string(&auth_path)
            .ok()
            .and_then(|s| serde_json::from_str::<Value>(&s).ok())
            .map(|v| {
                v.get("auth_mode").and_then(|m| m.as_str()) == Some("chatgpt")
                    || v.pointer("/tokens/access_token").and_then(|t| t.as_str()).is_some()
            })
            .unwrap_or(false);
        if !auth_ok {
            return ProviderAvail {
                available: false,
                message: "未检测到 Codex 订阅登录，请先在终端完成 Codex 登录".into(),
                version: None,
            };
        }
        let Some(cli) = codex_cli_path().await else {
            return ProviderAvail {
                available: false,
                message: "未检测到可用的 Codex CLI 或订阅登录".into(),
                version: None,
            };
        };
        let ver = tokio::process::Command::new(&cli)
            .env("PATH", enriched_child_path())
            .arg("--version")
            .output()
            .await
            .ok()
            .filter(|o| o.status.success())
            .map(|o| String::from_utf8_lossy(&o.stdout).trim().to_string())
            .filter(|s| !s.is_empty());

        ProviderAvail {
            available: true,
            message: "已检测到本机 Codex 订阅，可直接出图".into(),
            version: ver,
        }
    }
    .await;

    ChutuProvidersStatus {
        codex,
        api: ProviderAvail {
            available: true,
            message: "使用设置页已配置的出图 API Key".into(),
            version: None,
        },
    }
}

// ═══════════════════════════════════════════════════════════════════════════
// 视频生成异步引擎（原生支持火山方舟 Seedance + 即梦 / 通用视频中转）
// ═══════════════════════════════════════════════════════════════════════════

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct VideoGenRequest {
    pub prompt: String,
    #[serde(default)]
    pub first_frame_image: Option<String>, // data:image/...;base64,... 或 https://...
    #[serde(default)]
    pub last_frame_image: Option<String>,
    #[serde(default)]
    pub aspect_ratio: Option<String>, // "16:9" | "9:16" | "1:1" | "4:3" | "3:4"
    #[serde(default)]
    pub duration: Option<u32>, // 2..=30（如 Wan 3.0 支持 2~30s）
    #[serde(default)]
    pub resolution: Option<String>, // "480p" | "720p" | "1080p"
    #[serde(default)]
    pub generate_audio: Option<bool>,
    #[serde(default)]
    pub reference_urls: Vec<String>, // 手填的公网参考图 URL
    #[serde(default)]
    pub reference_images: Vec<String>, // 画布自动汇聚的全部参考图（首帧图 + 关联数字资产图，支持 data:image/... 或 http(s)://）
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct VideoStartResult {
    pub task_id: String,
    pub model: String,
    pub status: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub video_url: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct VideoTaskStatus {
    pub task_id: String,
    pub status: String, // "queued" | "running" | "succeeded" | "failed"
    pub progress: u8,
    pub message: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub video_url: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub model: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub error: Option<String>,
}

#[derive(Debug, Clone)]
struct VideoTaskEntry {
    remote_id: String,
    poll_url: String,
    base_url: String,
    api_key: String,
    protocol: ProviderProtocol,
    model: String,
    immediate_url: Option<String>,
}

static VIDEO_TASKS: Lazy<Mutex<HashMap<String, VideoTaskEntry>>> =
    Lazy::new(|| Mutex::new(HashMap::new()));

/// 公网临时直链内存缓存（同一张数字资产定妆图在 90 分钟内被多个分镜复用时秒级命中，免重复上传）
static TEMP_IMAGE_URL_CACHE: Lazy<Mutex<HashMap<String, (String, std::time::Instant)>>> =
    Lazy::new(|| Mutex::new(HashMap::new()));

fn fingerprint_data_url(data_url: &str) -> String {
    use std::collections::hash_map::DefaultHasher;
    use std::hash::{Hash, Hasher};
    let mut h = DefaultHasher::new();
    data_url.len().hash(&mut h);
    data_url.hash(&mut h);
    format!("{:016x}_{}", h.finish(), data_url.len())
}

fn decode_image_data_url(data_url: &str) -> Result<(Vec<u8>, String, String), String> {
    let trimmed = data_url.trim();
    let rest = trimmed
        .strip_prefix("data:")
        .ok_or_else(|| "参考图不是合法的 data:image URL".to_string())?;
    let (meta, b64) = rest
        .split_once(',')
        .ok_or_else(|| "参考图 data URL 缺少 base64 分隔符".to_string())?;
    let mime = meta
        .split(';')
        .next()
        .unwrap_or("image/png")
        .trim()
        .to_lowercase();
    let ext = match mime.as_str() {
        "image/jpeg" | "image/jpg" => "jpg",
        "image/webp" => "webp",
        "image/gif" => "gif",
        _ => "png",
    };
    let clean_b64: String = b64.chars().filter(|c| !c.is_whitespace()).collect();
    let bytes = base64::engine::general_purpose::STANDARD
        .decode(clean_b64.as_bytes())
        .map_err(|e| format!("参考图 base64 解码失败：{e}"))?;
    if bytes.is_empty() {
        return Err("参考图解码后为空".into());
    }
    Ok((bytes, mime, ext.to_string()))
}

/// 当单张 PNG 体积超过 1.2MB 时，使用本机 FFmpeg 无痛转为高画质 JPEG（约 180~350KB），大幅加速临时直链上传与上游下载
async fn maybe_compress_image_for_upload(
    bytes: Vec<u8>,
    mime: String,
    ext: String,
) -> (Vec<u8>, String, String) {
    if bytes.len() <= 1_200_000 || ext == "jpg" {
        return (bytes, mime, ext);
    }
    let Some(ffmpeg) = crate::downloader::source_store::find_ffmpeg_path() else {
        return (bytes, mime, ext);
    };
    let tmp_dir = std::env::temp_dir().join(format!("nmw_ref_img_{}", uuid::Uuid::new_v4().simple()));
    if std::fs::create_dir_all(&tmp_dir).is_err() {
        return (bytes, mime, ext);
    }
    let in_path = tmp_dir.join(format!("in.{ext}"));
    let out_path = tmp_dir.join("out.jpg");
    let compressed = if std::fs::write(&in_path, &bytes).is_ok() {
        let status = tokio::process::Command::new(&ffmpeg)
            .arg("-y")
            .arg("-hide_banner")
            .arg("-loglevel")
            .arg("error")
            .arg("-i")
            .arg(&in_path)
            .arg("-vf")
            .arg("scale='min(1600,iw)':-2")
            .arg("-q:v")
            .arg("3")
            .arg(&out_path)
            .status()
            .await;
        match status {
            Ok(s) if s.success() => std::fs::read(&out_path).ok().filter(|v| !v.is_empty()),
            _ => None,
        }
    } else {
        None
    };
    let _ = std::fs::remove_dir_all(&tmp_dir);
    if let Some(jpg_bytes) = compressed {
        logger::info(
            "video_ref_upload",
            format!(
                "compressed ref image {} -> {} bytes (jpg)",
                bytes.len(),
                jpg_bytes.len()
            ),
        );
        (jpg_bytes, "image/jpeg".to_string(), "jpg".to_string())
    } else {
        (bytes, mime, ext)
    }
}

async fn upload_bytes_to_uguu(bytes: &[u8], mime: &str, ext: &str) -> Result<String, String> {
    let client = build_http_client_for("https://uguu.se/upload", 45)?;
    let part = reqwest::multipart::Part::bytes(bytes.to_vec())
        .file_name(format!("ref_{}.{ext}", &uuid::Uuid::new_v4().simple().to_string()[..8]))
        .mime_str(mime)
        .map_err(|e| format!("构造上传表单失败：{e}"))?;
    let form = reqwest::multipart::Form::new().part("files[]", part);
    let resp = client
        .post("https://uguu.se/upload")
        .multipart(form)
        .send()
        .await
        .map_err(|e| format!("uguu.se 上传失败：{e}"))?;
    if !resp.status().is_success() {
        return Err(format!("uguu.se 返回 HTTP {}", resp.status()));
    }
    let body: Value = resp
        .json()
        .await
        .map_err(|e| format!("uguu.se 响应解析失败：{e}"))?;
    let url = body
        .pointer("/files/0/url")
        .and_then(|v| v.as_str())
        .map(str::trim)
        .unwrap_or("");
    if url.starts_with("http://") || url.starts_with("https://") {
        Ok(url.to_string())
    } else {
        Err(format!("uguu.se 未返回有效直链：{body}"))
    }
}

async fn upload_bytes_to_pomf2(bytes: &[u8], mime: &str, ext: &str) -> Result<String, String> {
    let client = build_http_client_for("https://pomf2.lain.la/upload.php", 45)?;
    let part = reqwest::multipart::Part::bytes(bytes.to_vec())
        .file_name(format!("ref_{}.{ext}", &uuid::Uuid::new_v4().simple().to_string()[..8]))
        .mime_str(mime)
        .map_err(|e| format!("构造备用上传表单失败：{e}"))?;
    let form = reqwest::multipart::Form::new().part("files[]", part);
    let resp = client
        .post("https://pomf2.lain.la/upload.php")
        .multipart(form)
        .send()
        .await
        .map_err(|e| format!("pomf2 上传失败：{e}"))?;
    if !resp.status().is_success() {
        return Err(format!("pomf2 返回 HTTP {}", resp.status()));
    }
    let body: Value = resp
        .json()
        .await
        .map_err(|e| format!("pomf2 响应解析失败：{e}"))?;
    let url = body
        .pointer("/files/0/url")
        .and_then(|v| v.as_str())
        .map(str::trim)
        .unwrap_or("");
    if url.starts_with("http://") || url.starts_with("https://") {
        Ok(url.to_string())
    } else {
        Err(format!("pomf2 未返回有效直链：{body}"))
    }
}

/// 将任意参考图（公网 URL 或本地 data:image/...;base64,...）统一解析为 Orbis 等云端接口可拉取的公网直链
async fn resolve_public_image_url(input: &str) -> Result<String, String> {
    let trimmed = input.trim();
    if trimmed.starts_with("http://") || trimmed.starts_with("https://") {
        return Ok(trimmed.to_string());
    }
    if !trimmed.starts_with("data:") {
        return Err("参考图格式不支持（仅支持画布图片或 http(s):// 公网链接）".into());
    }
    let fp = fingerprint_data_url(trimmed);
    if let Ok(cache) = TEMP_IMAGE_URL_CACHE.lock() {
        if let Some((cached_url, ts)) = cache.get(&fp) {
            if ts.elapsed().as_secs() < 5400 {
                logger::info("video_ref_upload", format!("cache hit fp={fp} url={cached_url}"));
                return Ok(cached_url.clone());
            }
        }
    }

    let (raw_bytes, raw_mime, raw_ext) = decode_image_data_url(trimmed)?;
    let (bytes, mime, ext) = maybe_compress_image_for_upload(raw_bytes, raw_mime, raw_ext).await;

    let mut errs = Vec::new();
    let uploaded = match upload_bytes_to_uguu(&bytes, &mime, &ext).await {
        Ok(u) => {
            logger::info("video_ref_upload", format!("uploaded via uguu.se bytes={} url={u}", bytes.len()));
            Some(u)
        }
        Err(e) => {
            logger::warn("video_ref_upload", format!("uguu.se failed: {e}; trying pomf2"));
            errs.push(e);
            match upload_bytes_to_pomf2(&bytes, &mime, &ext).await {
                Ok(u) => {
                    logger::info("video_ref_upload", format!("uploaded via pomf2 bytes={} url={u}", bytes.len()));
                    Some(u)
                }
                Err(e2) => {
                    logger::warn("video_ref_upload", format!("pomf2 failed: {e2}"));
                    errs.push(e2);
                    None
                }
            }
        }
    };

    let url = uploaded.ok_or_else(|| {
        format!(
            "本地参考图自动上传公网临时直链失败（为避免丢失首帧图与数字资产已中止提交）：{}",
            errs.join(" | ")
        )
    })?;
    if let Ok(mut cache) = TEMP_IMAGE_URL_CACHE.lock() {
        cache.insert(fp, (url.clone(), std::time::Instant::now()));
    }
    Ok(url)
}

fn volcengine_ark_tasks_url(base_url: &str) -> String {
    let trimmed = base_url.trim().trim_end_matches('/');
    if trimmed.ends_with("/contents/generations/tasks") {
        return trimmed.to_string();
    }
    if trimmed.ends_with("/api/v3") || trimmed.ends_with("/api/v1") || trimmed.ends_with("/v1") || trimmed.ends_with("/v3") {
        return format!("{trimmed}/contents/generations/tasks");
    }
    if trimmed.contains("volces.com") || trimmed.contains("bytepluses.com") {
        return format!("{trimmed}/api/v3/contents/generations/tasks");
    }
    format!("{trimmed}/contents/generations/tasks")
}

fn orbis_tasks_url(base_url: &str) -> String {
    let trimmed = base_url.trim().trim_end_matches('/');
    if trimmed.ends_with("/tasks") {
        return trimmed.to_string();
    }
    if trimmed.ends_with("/v1") || trimmed.ends_with("/api/v1") {
        return format!("{trimmed}/tasks");
    }
    format!("{trimmed}/v1/tasks")
}

fn openai_video_candidate_urls(base_url: &str) -> Vec<String> {
    let trimmed = base_url.trim().trim_end_matches('/');
    if trimmed.ends_with("/videos/generations")
        || trimmed.ends_with("/video/generations")
        || trimmed.ends_with("/videos")
        || trimmed.ends_with("/contents/generations/tasks")
    {
        return vec![trimmed.to_string()];
    }
    vec![
        endpoint(trimmed, "/videos/generations"),
        endpoint(trimmed, "/video/generations"),
        endpoint(trimmed, "/videos"),
    ]
}

fn extract_video_url_from_json(body: &Value) -> Option<String> {
    let candidates = [
        body.pointer("/metadata/url"),
        body.pointer("/metadata/video_url"),
        body.pointer("/content/video_url"),
        body.pointer("/video_url"),
        body.pointer("/url"),
        body.pointer("/output/video_url"),
        body.pointer("/output/url"),
        body.pointer("/data/video_url"),
        body.pointer("/data/url"),
        body.pointer("/data/output"),
        body.pointer("/data/0/url"),
        body.pointer("/data/0/video_url"),
        body.pointer("/videos/0/url"),
        body.pointer("/result/video_url"),
        body.pointer("/result/url"),
    ];
    for c in candidates {
        if let Some(s) = c.and_then(|v| v.as_str()) {
            let t = s.trim();
            if t.starts_with("http://") || t.starts_with("https://") {
                return Some(t.to_string());
            }
        }
    }
    None
}

fn extract_video_task_id(body: &Value) -> Option<String> {
    let candidates = [
        body.get("id"),
        body.get("task_id"),
        body.get("taskId"),
        body.pointer("/data/id"),
        body.pointer("/data/task_id"),
        body.pointer("/data/taskId"),
    ];
    for c in candidates {
        if let Some(s) = c.and_then(|v| v.as_str()) {
            let t = s.trim();
            if !t.is_empty() {
                return Some(t.to_string());
            }
        }
    }
    None
}

fn normalize_video_status(raw: &str) -> (&'static str, u8, &'static str) {
    let lower = raw.trim().to_lowercase();
    match lower.as_str() {
        "succeeded" | "success" | "completed" | "done" | "finished" => ("succeeded", 100, "视频生成完成"),
        "failed" | "error" | "cancelled" | "canceled" | "expired" => ("failed", 0, "视频生成失败"),
        "running" | "processing" | "in_progress" | "generating" => ("running", 55, "AI 正在渲染视频帧…"),
        _ => ("queued", 18, "任务已提交，排队等待渲染…"),
    }
}

pub async fn start_video_generation(req: VideoGenRequest) -> Result<VideoStartResult, String> {
    let prompt_clean = req.prompt.trim();
    // 汇总全部参考图（顺序：首帧图 -> 尾帧图 -> reference_images（关联数字资产等）-> 手填 reference_urls），去重保序
    let mut all_ref_inputs: Vec<String> = Vec::new();
    let mut push_unique = |s: &str| {
        let t = s.trim();
        if !t.is_empty() && !all_ref_inputs.iter().any(|x| x == t) {
            all_ref_inputs.push(t.to_string());
        }
    };
    if let Some(first) = req.first_frame_image.as_deref() {
        push_unique(first);
    }
    if let Some(last) = req.last_frame_image.as_deref() {
        push_unique(last);
    }
    for img in &req.reference_images {
        push_unique(img);
    }
    for u in &req.reference_urls {
        push_unique(u);
    }

    if prompt_clean.is_empty() && all_ref_inputs.is_empty() {
        return Err("请填写视频画面描述，或连接一张上游图片作为首帧参考".into());
    }
    let snapshot = settings::resolve_request(CapId::VideoGen, None)?;
    let client = build_http_client_for(&snapshot.provider.base_url, 60)?;

    let ratio = req
        .aspect_ratio
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or("16:9");
    let resolution = req
        .resolution
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or("720p");
    let duration = req.duration.unwrap_or(5).clamp(2, 30);

    logger::info(
        "video_gen",
        format!(
            "start proto={:?} model={} dur={}s res={} ratio={} audio={} raw_refs={} prompt_chars={}",
            snapshot.provider.protocol,
            snapshot.model,
            duration,
            resolution,
            ratio,
            req.generate_audio.unwrap_or(true),
            all_ref_inputs.len(),
            prompt_clean.chars().count()
        ),
    );

    let (remote_id, poll_url, immediate_url) = match snapshot.provider.protocol {
        ProviderProtocol::VolcengineArkVideo => {
            let tasks_url = volcengine_ark_tasks_url(&snapshot.provider.base_url);
            // 火山方舟 Seedance 同时支持文本尾部参数标记（兼容 1.0 / 1.5 / 2.0）
            let mut text_with_flags = if prompt_clean.is_empty() {
                "让画面自然流畅地动起来，电影质感镜头运动".to_string()
            } else {
                prompt_clean.to_string()
            };
            if !text_with_flags.contains("--rt") && !text_with_flags.contains("--ratio") {
                text_with_flags.push_str(&format!(" --rt {ratio}"));
            }
            if !text_with_flags.contains("--rs") && !text_with_flags.contains("--resolution") {
                text_with_flags.push_str(&format!(" --rs {resolution}"));
            }
            if !text_with_flags.contains("--dur") && !text_with_flags.contains("--duration") {
                text_with_flags.push_str(&format!(" --dur {duration}"));
            }

            let mut content = vec![json!({ "type": "text", "text": text_with_flags })];
            if let Some(img) = req.first_frame_image.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
                let mut obj = json!({
                    "type": "image_url",
                    "image_url": { "url": img }
                });
                if req.last_frame_image.as_deref().map(str::trim).filter(|s| !s.is_empty()).is_some() {
                    obj["role"] = json!("first_frame");
                }
                content.push(obj);
            }
            if let Some(last_img) = req.last_frame_image.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
                content.push(json!({
                    "type": "image_url",
                    "image_url": { "url": last_img },
                    "role": "last_frame"
                }));
            }

            let mut payload = json!({
                "model": snapshot.model,
                "content": content,
            });
            if req.generate_audio == Some(true) {
                payload["generate_audio"] = json!(true);
            }

            let resp = client
                .post(&tasks_url)
                .bearer_auth(&snapshot.api_key)
                .json(&payload)
                .send()
                .await
                .map_err(|e| format!("提交 Seedance 视频任务失败：{e}"))?;
            if !resp.status().is_success() {
                return Err(log_and_map_http_error(
                    resp,
                    Some(CapId::VideoGen),
                    &snapshot.model,
                    snapshot.provider.protocol,
                )
                .await);
            }
            let body: Value = resp
                .json()
                .await
                .map_err(|e| format!("视频任务响应解析失败：{e}"))?;
            let direct_url = extract_video_url_from_json(&body);
            let rid = extract_video_task_id(&body).unwrap_or_else(|| uuid::Uuid::new_v4().to_string());
            let poll = format!("{}/{}", tasks_url.trim_end_matches('/'), rid);
            (rid, poll, direct_url)
        }
        ProviderProtocol::OrbisVideoTasks => {
            // Orbis AI 原生异步视频协议（POST /v1/tasks，GET /v1/tasks/{id}，结果在 metadata.url）
            let tasks_url = orbis_tasks_url(&snapshot.provider.base_url);
            // 自动将本地 Base64 首帧图与上游数字资产定妆图全部上传为公网临时直链，确保 Wan 3.0 真正收到全部参考图
            let mut public_images: Vec<String> = Vec::new();
            for item in all_ref_inputs.iter().take(10) {
                let pub_url = resolve_public_image_url(item).await?;
                if !public_images.iter().any(|x| x == &pub_url) {
                    public_images.push(pub_url);
                }
            }

            let prompt_final = if prompt_clean.is_empty() {
                "严格参考输入的首帧画面与角色/场景视觉资产，让画面自然流畅地动起来，电影质感镜头运动".to_string()
            } else if public_images.len() > 1 && !prompt_clean.contains("参考图") && !prompt_clean.contains("第一张") {
                format!(
                    "严格以第1张参考图作为镜头首帧构图与画风基准，并保持与其余{}张角色/场景定妆参考图完全一致的外观、画风与配色。{}",
                    public_images.len() - 1,
                    prompt_clean
                )
            } else {
                prompt_clean.to_string()
            };

            let mut payload = json!({
                "model": snapshot.model,
                "prompt": prompt_final,
                "duration_sec": duration,
                "resolution": resolution,
                "aspect_ratio": ratio,
                "enable_audio": req.generate_audio.unwrap_or(true),
            });
            if !public_images.is_empty() {
                payload["input_images"] = json!(public_images);
            }
            logger::info(
                "video_gen",
                format!(
                    "orbis submit url={} model={} dur={}s input_images_count={} urls={:?}",
                    tasks_url,
                    snapshot.model,
                    duration,
                    public_images.len(),
                    public_images
                ),
            );

            let resp = client
                .post(&tasks_url)
                .bearer_auth(&snapshot.api_key)
                .json(&payload)
                .send()
                .await
                .map_err(|e| format!("提交 Orbis AI 视频任务失败：{e}"))?;
            if !resp.status().is_success() {
                return Err(log_and_map_http_error(
                    resp,
                    Some(CapId::VideoGen),
                    &snapshot.model,
                    snapshot.provider.protocol,
                )
                .await);
            }
            let body: Value = resp
                .json()
                .await
                .map_err(|e| format!("Orbis AI 视频响应解析失败：{e}"))?;
            let direct_url = extract_video_url_from_json(&body);
            let rid = extract_video_task_id(&body)
                .ok_or_else(|| "Orbis AI 未返回任务 id，请检查模型线路与 Key 绑定".to_string())?;
            logger::info(
                "video_gen",
                format!("orbis accepted task_id={rid} direct_url={}", direct_url.is_some()),
            );
            let poll = format!("{}/{}", tasks_url.trim_end_matches('/'), rid);
            (rid, poll, direct_url)
        }
        ProviderProtocol::OpenaiVideoGenerations => {
            let candidates = openai_video_candidate_urls(&snapshot.provider.base_url);
            let mut payload = json!({
                "model": snapshot.model,
                "prompt": if prompt_clean.is_empty() { "让画面自然流畅地动起来" } else { prompt_clean },
                "aspect_ratio": ratio,
                "ratio": ratio,
                "duration": duration,
                "resolution": resolution,
            });
            let mut imgs: Vec<String> = Vec::new();
            if let Some(img) = req.first_frame_image.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
                payload["image_url"] = json!(img);
                imgs.push(img.to_string());
            }
            if let Some(last_img) = req.last_frame_image.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
                imgs.push(last_img.to_string());
            }
            if !imgs.is_empty() {
                payload["images"] = json!(imgs);
            }

            let mut last_err: Option<String> = None;
            let mut success_res: Option<(String, String, Option<String>)> = None;
            for (idx, url) in candidates.iter().enumerate() {
                let resp = client
                    .post(url)
                    .bearer_auth(&snapshot.api_key)
                    .json(&payload)
                    .send()
                    .await
                    .map_err(|e| format!("提交视频生成任务失败：{e}"))?;
                if resp.status().as_u16() == 404 && idx + 1 < candidates.len() {
                    last_err = Some(format!("接口 {url} 返回 404，自动尝试备用端点"));
                    continue;
                }
                if !resp.status().is_success() {
                    return Err(log_and_map_http_error(
                        resp,
                        Some(CapId::VideoGen),
                        &snapshot.model,
                        snapshot.provider.protocol,
                    )
                    .await);
                }
                let body: Value = resp
                    .json()
                    .await
                    .map_err(|e| format!("视频任务响应解析失败：{e}"))?;
                let direct_url = extract_video_url_from_json(&body);
                let rid = extract_video_task_id(&body).unwrap_or_else(|| uuid::Uuid::new_v4().to_string());
                let poll = format!("{}/{}", url.trim_end_matches('/'), rid);
                success_res = Some((rid, poll, direct_url));
                break;
            }
            match success_res {
                Some(v) => v,
                None => return Err(last_err.unwrap_or_else(|| "视频接口请求失败，请检查 Base URL 与协议".into())),
            }
        }
        _ => {
            return Err("当前视频生成槽位未使用视频协议，请在「设置 → 视频生成」中选择火山方舟（Seedance）或即梦/视频中转协议".into());
        }
    };

    let local_id = format!("vid_{}", uuid::Uuid::new_v4().simple());
    let status_str = if immediate_url.is_some() {
        "succeeded"
    } else {
        "queued"
    };
    {
        let mut map = VIDEO_TASKS
            .lock()
            .map_err(|_| "视频任务状态锁异常".to_string())?;
        map.insert(
            local_id.clone(),
            VideoTaskEntry {
                remote_id,
                poll_url,
                base_url: snapshot.provider.base_url.clone(),
                api_key: snapshot.api_key.clone(),
                protocol: snapshot.provider.protocol,
                model: snapshot.model.clone(),
                immediate_url: immediate_url.clone(),
            },
        );
    }

    Ok(VideoStartResult {
        task_id: local_id,
        model: snapshot.model,
        status: status_str.to_string(),
        video_url: immediate_url,
    })
}

pub async fn poll_video_generation(task_id: &str) -> Result<VideoTaskStatus, String> {
    let entry = {
        let map = VIDEO_TASKS
            .lock()
            .map_err(|_| "视频任务状态锁异常".to_string())?;
        map.get(task_id)
            .cloned()
            .ok_or_else(|| "未找到对应的视频生成任务，可能应用已重启".to_string())?
    };

    if let Some(url) = entry.immediate_url {
        return Ok(VideoTaskStatus {
            task_id: task_id.to_string(),
            status: "succeeded".into(),
            progress: 100,
            message: "视频生成完成".into(),
            video_url: Some(url),
            model: Some(entry.model),
            error: None,
        });
    }

    let client = build_http_client_for(&entry.base_url, 30)?;
    let resp = client
        .get(&entry.poll_url)
        .bearer_auth(&entry.api_key)
        .send()
        .await
        .map_err(|e| format!("查询视频任务状态失败：{e}"))?;

    if !resp.status().is_success() {
        return Err(log_and_map_http_error(
            resp,
            Some(CapId::VideoGen),
            &entry.model,
            entry.protocol,
        )
        .await);
    }

    let body: Value = resp
        .json()
        .await
        .map_err(|e| format!("视频状态 JSON 解析失败：{e}"))?;

    let raw_status = body
        .get("status")
        .or_else(|| body.get("state"))
        .or_else(|| body.pointer("/data/status"))
        .or_else(|| body.pointer("/data/state"))
        .and_then(|v| v.as_str())
        .unwrap_or("running");

    let video_url = extract_video_url_from_json(&body);
    let (norm_status, default_progress, default_msg) = if video_url.is_some() {
        ("succeeded", 100, "视频生成完成")
    } else {
        normalize_video_status(raw_status)
    };

    let progress = body
        .get("progress")
        .or_else(|| body.pointer("/data/progress"))
        .and_then(|v| {
            v.as_u64()
                .map(|n| n.min(100) as u8)
                .or_else(|| v.as_str().and_then(|s| s.trim_end_matches('%').parse::<u8>().ok()))
        })
        .unwrap_or(default_progress);

    let err_msg = if norm_status == "failed" {
        body.pointer("/error/message")
            .or_else(|| body.get("fail_reason"))
            .or_else(|| body.get("message"))
            .or_else(|| body.pointer("/data/fail_reason"))
            .and_then(|v| v.as_str())
            .map(str::to_string)
            .or_else(|| Some(format!("上游任务失败（{}）", entry.remote_id)))
    } else {
        None
    };

    if norm_status == "succeeded" {
        logger::info(
            "video_gen",
            format!(
                "succeeded task_id={} model={} url={}",
                entry.remote_id,
                entry.model,
                video_url.as_deref().unwrap_or("")
            ),
        );
    } else if norm_status == "failed" {
        logger::warn(
            "video_gen",
            format!(
                "failed task_id={} model={} err={}",
                entry.remote_id,
                entry.model,
                err_msg.as_deref().unwrap_or("unknown")
            ),
        );
    }

    Ok(VideoTaskStatus {
        task_id: task_id.to_string(),
        status: norm_status.to_string(),
        progress,
        message: err_msg.clone().unwrap_or_else(|| default_msg.to_string()),
        video_url,
        model: Some(entry.model),
        error: err_msg,
    })
}

pub async fn download_video_to_path(video_url: &str, target_path: &str) -> Result<u64, String> {
    let trimmed = video_url.trim();
    if !(trimmed.starts_with("http://") || trimmed.starts_with("https://")) {
        return Err("无效的视频链接".into());
    }
    let client = build_http_client_for(trimmed, 180)?;
    let resp = client
        .get(trimmed)
        .send()
        .await
        .map_err(|e| format!("下载视频失败：{e}"))?;
    if !resp.status().is_success() {
        return Err(format!("下载视频失败，上游返回 HTTP {}", resp.status()));
    }
    let bytes = resp
        .bytes()
        .await
        .map_err(|e| format!("读取视频内容失败：{e}"))?;
    if bytes.is_empty() {
        return Err("下载的视频文件为空".into());
    }
    if let Some(parent) = std::path::Path::new(target_path).parent() {
        let _ = std::fs::create_dir_all(parent);
    }
    std::fs::write(target_path, &bytes).map_err(|e| format!("写入本地视频文件失败：{e}"))?;
    Ok(bytes.len() as u64)
}
