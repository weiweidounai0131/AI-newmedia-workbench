use serde::{Deserialize, Serialize};
use std::collections::HashMap;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub enum CapId {
    #[serde(rename = "text")]
    Text,
    #[serde(rename = "visionImg")]
    VisionImg,
    #[serde(rename = "visionVideo")]
    VisionVideo,
    #[serde(rename = "image")]
    Image,
    #[serde(rename = "videoGen")]
    VideoGen,
}

impl CapId {
    pub const ALL: [CapId; 5] = [
        CapId::Text,
        CapId::VisionImg,
        CapId::VisionVideo,
        CapId::Image,
        CapId::VideoGen,
    ];

    pub fn as_str(&self) -> &'static str {
        match self {
            CapId::Text => "text",
            CapId::VisionImg => "visionImg",
            CapId::VisionVideo => "visionVideo",
            CapId::Image => "image",
            CapId::VideoGen => "videoGen",
        }
    }

    pub fn label(&self) -> &'static str {
        match self {
            CapId::Text => "文字改写",
            CapId::VisionImg => "图片识别",
            CapId::VisionVideo => "视频识别",
            CapId::Image => "图片生成",
            CapId::VideoGen => "视频生成",
        }
    }

    // 仅供旧配置缺失字段时还原历史选择。
    pub fn legacy_provider_id(&self) -> &'static str {
        match self {
            CapId::Text => "deepseek",
            CapId::VisionImg => "zhipu",
            CapId::VisionVideo => "qwen",
            CapId::Image => "sudocode",
            CapId::VideoGen => "volcengine",
        }
    }

    pub fn legacy_model(&self) -> &'static str {
        match self {
            CapId::Text => "deepseek-chat",
            CapId::VisionImg => "glm-4v-flash",
            CapId::VisionVideo => "qwen-vl-max",
            CapId::Image => "gpt-image-2",
            CapId::VideoGen => "doubao-seedance-1-5-pro-251215",
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub enum ProviderProtocol {
    #[serde(rename = "openai-chat-completions")]
    OpenaiChatCompletions,
    #[serde(rename = "openai-responses")]
    OpenaiResponses,
    #[serde(rename = "anthropic-messages")]
    AnthropicMessages,
    #[serde(rename = "gemini-native")]
    GeminiNative,
    #[serde(rename = "volcengine-ark-video")]
    VolcengineArkVideo,
    #[serde(rename = "orbis-video-tasks")]
    OrbisVideoTasks,
    #[serde(rename = "openai-video-generations")]
    OpenaiVideoGenerations,
}

impl ProviderProtocol {
    pub fn supports_cap(&self, cap: CapId) -> bool {
        match self {
            // 三大通用协议全面放开给文字 / 图片识别 / 视频识别 / 图片生成 4 个能力槽位
            ProviderProtocol::OpenaiChatCompletions
            | ProviderProtocol::OpenaiResponses
            | ProviderProtocol::AnthropicMessages => cap != CapId::VideoGen,
            // Google Gemini 原生 generateContent 生图协议专供图片生成槽位
            ProviderProtocol::GeminiNative => cap == CapId::Image,
            // 火山方舟 Seedance / Orbis AI / 通用即梦视频中转协议专供视频生成槽位
            ProviderProtocol::VolcengineArkVideo
            | ProviderProtocol::OrbisVideoTasks
            | ProviderProtocol::OpenaiVideoGenerations => cap == CapId::VideoGen,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProviderModel {
    pub id: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub label: Option<String>,
    pub capabilities: Vec<CapId>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProviderRecord {
    pub id: String,
    pub label: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub portal: Option<String>,
    pub key_id: String,
    #[serde(rename = "baseURL")]
    pub base_url: String,
    pub protocol: ProviderProtocol,
    pub models: Vec<ProviderModel>,
    pub builtin: bool,
    pub revision: u32,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub scope_cap: Option<CapId>,
}

pub fn builtin_providers() -> Vec<ProviderRecord> {
    vec![
        ProviderRecord {
            id: "deepseek".into(),
            label: "DeepSeek".into(),
            portal: Some("https://platform.deepseek.com/".into()),
            key_id: "deepseek".into(),
            base_url: "https://api.deepseek.com".into(),
            protocol: ProviderProtocol::OpenaiChatCompletions,
            models: vec![ProviderModel {
                id: "deepseek-chat".into(),
                label: None,
                capabilities: vec![CapId::Text, CapId::VisionImg, CapId::VisionVideo],
            }],
            builtin: true,
            revision: 1,
            scope_cap: None,
        },
        ProviderRecord {
            id: "zhipu".into(),
            label: "智谱".into(),
            portal: Some("https://open.bigmodel.cn/".into()),
            key_id: "zhipu".into(),
            base_url: "https://open.bigmodel.cn/api/paas/v4/".into(),
            protocol: ProviderProtocol::OpenaiChatCompletions,
            models: vec![
                ProviderModel {
                    id: "glm-4.5-air".into(),
                    label: Some("GLM-4.5-Air".into()),
                    capabilities: vec![CapId::Text],
                },
                ProviderModel {
                    id: "glm-4v-flash".into(),
                    label: None,
                    capabilities: vec![CapId::VisionImg, CapId::VisionVideo],
                },
            ],
            builtin: true,
            revision: 1,
            scope_cap: None,
        },
        ProviderRecord {
            id: "qwen".into(),
            label: "通义千问".into(),
            portal: Some("https://bailian.console.aliyun.com/".into()),
            key_id: "qwen".into(),
            base_url: "https://dashscope.aliyuncs.com/compatible-mode/v1".into(),
            protocol: ProviderProtocol::OpenaiChatCompletions,
            models: vec![
                ProviderModel {
                    id: "qwen-plus".into(),
                    label: None,
                    capabilities: vec![CapId::Text],
                },
                ProviderModel {
                    id: "qwen-vl-max".into(),
                    label: None,
                    capabilities: vec![CapId::VisionImg, CapId::VisionVideo],
                },
            ],
            builtin: true,
            revision: 1,
            scope_cap: None,
        },
        ProviderRecord {
            id: "sudocode".into(),
            label: "SudoCode".into(),
            portal: Some("https://sudocode.chat/docs".into()),
            key_id: "sudocode".into(),
            base_url: "https://api.sudorelay.com/v1".into(),
            protocol: ProviderProtocol::OpenaiChatCompletions,
            models: vec![ProviderModel {
                id: "gpt-image-2".into(),
                label: None,
                capabilities: vec![CapId::Image],
            }],
            builtin: true,
            revision: 1,
            scope_cap: None,
        },
        ProviderRecord {
            id: "volcengine".into(),
            label: "火山方舟（Seedance）".into(),
            portal: Some("https://console.volcengine.com/ark".into()),
            key_id: "volcengine".into(),
            base_url: "https://ark.cn-beijing.volces.com/api/v3".into(),
            protocol: ProviderProtocol::VolcengineArkVideo,
            models: vec![
                ProviderModel {
                    id: "doubao-seedance-1-5-pro-251215".into(),
                    label: Some("Seedance 1.5 Pro".into()),
                    capabilities: vec![CapId::VideoGen],
                },
                ProviderModel {
                    id: "doubao-seedance-2-0-260128".into(),
                    label: Some("Seedance 2.0（音画同步）".into()),
                    capabilities: vec![CapId::VideoGen],
                },
                ProviderModel {
                    id: "doubao-seedance-1-0-pro-250528".into(),
                    label: Some("Seedance 1.0 Pro".into()),
                    capabilities: vec![CapId::VideoGen],
                },
            ],
            builtin: true,
            revision: 1,
            scope_cap: None,
        },
        ProviderRecord {
            id: "orbis".into(),
            label: "Orbis AI（Wan 3.0 视频中转）".into(),
            portal: Some("https://orbiorbi.com/docs/async-tasks/".into()),
            key_id: "orbis".into(),
            base_url: "https://api.orbiorbi.com/v1".into(),
            protocol: ProviderProtocol::OrbisVideoTasks,
            models: vec![ProviderModel {
                id: "wan-3.0".into(),
                label: Some("Wan 3.0（Orbis）".into()),
                capabilities: vec![CapId::VideoGen],
            }],
            builtin: true,
            revision: 2,
            scope_cap: None,
        },
    ]
}

pub fn builtin_provider_map() -> HashMap<String, ProviderRecord> {
    builtin_providers()
        .into_iter()
        .map(|p| (p.id.clone(), p))
        .collect()
}

pub fn validate_key_format(key_id: &str, key: &str) -> Result<(), String> {
    let trimmed = key.trim();
    if trimmed.is_empty() {
        return Err("API Key 不能为空".into());
    }
    if matches!(key_id, "deepseek" | "openai" | "sudocode") && !trimmed.starts_with("sk-") {
        return Err("该供应商 API Key 须以 sk- 开头".into());
    }
    Ok(())
}

pub fn validate_base_url(raw: &str) -> Result<String, String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Err("API 根地址不能为空".into());
    }
    let parsed = url::Url::parse(trimmed).map_err(|_| "API 根地址格式不正确，请填写完整的 http(s):// 地址".to_string())?;
    match parsed.scheme() {
        "http" | "https" => Ok(trimmed.trim_end_matches('/').to_string()),
        _ => Err("API 根地址仅支持 http 或 https 协议".into()),
    }
}
