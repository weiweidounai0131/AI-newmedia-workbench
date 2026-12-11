use once_cell::sync::Lazy;
use regex::Regex;
use serde::{Deserialize, Serialize};
use tauri::AppHandle;

use crate::core::ai_proxy::{self, ChutuProvidersStatus, ImageResult, VisionPart};
use crate::core::caps::CapId;
use crate::core::prompt_parse::parse_prompt_output;

static DIRECTION_MARK_RE: Lazy<Regex> =
    Lazy::new(|| Regex::new(r"(?im)^#\s*方向\s*([一二三四1234])\s*$").unwrap());

fn parse_creative_directions(text: &str) -> Vec<String> {
    let matches: Vec<_> = DIRECTION_MARK_RE.find_iter(text).collect();
    let mut out = Vec::new();
    for (idx, m) in matches.iter().enumerate() {
        let start = m.end();
        let end = matches
            .get(idx + 1)
            .map(|n| n.start())
            .unwrap_or(text.len());
        let body = text[start..end].trim();
        if !body.is_empty() {
            out.push(body.to_string());
        }
    }
    out.truncate(4);
    out
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CreativeDirectionsReq {
    #[serde(default)]
    pub link: String,
    pub title: Option<String>,
    #[serde(default)]
    pub source_text: Option<String>,
    #[serde(default)]
    pub source_kind: Option<String>,
    pub integration: String,
}

#[derive(Debug, Serialize)]
pub struct CreativeDirectionsResp {
    pub directions: Vec<String>,
    pub model: String,
}

#[tauri::command]
pub async fn creative_directions(
    req: CreativeDirectionsReq,
) -> Result<CreativeDirectionsResp, String> {
    let link = req.link.trim();
    let src_text = req.source_text.as_deref().unwrap_or("").trim();
    if (link.is_empty() && src_text.is_empty()) || req.integration.trim().is_empty() {
        return Err("请先导入参考内容（链接/文稿/图片或视频识别内容）并填写结合信息".into());
    }
    let system = [
        "你是资深新媒体借势策划，擅长结合热点事件、优质素材与企业产品设计高传播力的借势内容方案。",
        "基于用户导入的参考内容（可能来自热榜链接、文稿、图片或视频识别）以及需要结合的业务信息，提出 4 个差异明显、可执行、合规的借势传播方向。",
        "每个方向写清核心切入点、适合表达形式和可融入的产品信息，避免空泛口号、避免直接照搬原文。",
        "必须严格只按以下格式输出，不要添加前言、结语或其他标题：",
        "#方向一\n内容\n#方向二\n内容\n#方向三\n内容\n#方向四\n内容",
    ]
    .join("\n");
    let mut blocks = Vec::new();
    if let Some(t) = req.title.as_deref().filter(|s| !s.trim().is_empty()) {
        blocks.push(format!("参考标题：{}", t.trim()));
    }
    if let Some(k) = req.source_kind.as_deref().filter(|s| !s.trim().is_empty()) {
        blocks.push(format!("来源类型：{}", k.trim()));
    }
    if !link.is_empty() {
        blocks.push(format!("参考链接：{link}"));
    }
    if !src_text.is_empty() {
        blocks.push(format!("导入参考内容：\n{src_text}"));
    }
    blocks.push(format!("需结合的业务/产品信息：\n{}", req.integration.trim()));
    let user = blocks.join("\n\n");
    let r = ai_proxy::generate_text(Some(&system), &user, None).await?;
    let directions = parse_creative_directions(&r.text);
    if directions.len() != 4 {
        return Err("AI 未按要求生成完整的 4 个借势方向，请重试".into());
    }
    Ok(CreativeDirectionsResp {
        directions,
        model: r.model,
    })
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CreativeGenerateReq {
    #[serde(default)]
    pub link: String,
    pub title: Option<String>,
    #[serde(default)]
    pub source_text: Option<String>,
    #[serde(default)]
    pub source_kind: Option<String>,
    pub integration: String,
    pub direction: String,
    pub requirement: Option<String>,
}

#[derive(Debug, Serialize)]
pub struct TextOutResp {
    pub out: String,
    pub model: String,
}

#[tauri::command]
pub async fn creative_generate(app: AppHandle, req: CreativeGenerateReq) -> Result<TextOutResp, String> {
    let link = req.link.trim();
    let src_text = req.source_text.as_deref().unwrap_or("").trim();
    if (link.is_empty() && src_text.is_empty())
        || req.integration.trim().is_empty()
        || req.direction.trim().is_empty()
    {
        return Err("参考内容、结合信息和借势方向不能为空".into());
    }
    let system = "你是新媒体借势内容创作专家。根据选定的借势方向，结合参考素材与业务信息，产出可直接用于运营发布的完整内容。严格执行用户对内容形式、长度和语气的要求；避免虚假承诺、夸大宣传与生硬蹭热点。直接输出最终内容，不要解释创作过程。";
    let mut blocks = Vec::new();
    if let Some(t) = req.title.as_deref().filter(|s| !s.trim().is_empty()) {
        blocks.push(format!("参考标题：{}", t.trim()));
    }
    if let Some(k) = req.source_kind.as_deref().filter(|s| !s.trim().is_empty()) {
        blocks.push(format!("来源类型：{}", k.trim()));
    }
    if !link.is_empty() {
        blocks.push(format!("参考链接：{link}"));
    }
    if !src_text.is_empty() {
        blocks.push(format!("导入参考内容：\n{src_text}"));
    }
    blocks.push(format!("需结合的业务/产品信息：\n{}", req.integration.trim()));
    blocks.push(format!("选定借势方向：\n{}", req.direction.trim()));
    blocks.push(format!(
        "本次创作要求：{}",
        req.requirement
            .as_deref()
            .filter(|s| !s.trim().is_empty())
            .unwrap_or("生成一版完整、可直接使用的新媒体借势传播文案。")
    ));
    let user = blocks.join("\n\n");
    let r = ai_proxy::generate_text_stream(&app, "creative-out", Some(system), &user, None).await?;
    Ok(TextOutResp {
        out: r.text,
        model: r.model,
    })
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CreativeOptimizeReq {
    pub content: String,
    pub hint: String,
}

#[tauri::command]
pub async fn creative_optimize(app: AppHandle, req: CreativeOptimizeReq) -> Result<TextOutResp, String> {
    if req.content.trim().is_empty() || req.hint.trim().is_empty() {
        return Err("借势内容和优化意见不能为空".into());
    }
    let system = "你是新媒体创意文案编辑。仅根据用户的优化意见润色现有创意内容，保留有效信息与内容结构，直接输出优化后的完整最终内容，不要解释修改过程。";
    let user = format!(
        "现有创意内容：\n{}\n\n优化意见：{}",
        req.content.trim(),
        req.hint.trim()
    );
    let r = ai_proxy::generate_text_stream(&app, "creative-out", Some(system), &user, None).await?;
    Ok(TextOutResp {
        out: r.text,
        model: r.model,
    })
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TishiciReq {
    pub source: Option<String>,
    pub desc: Option<String>,
    #[serde(rename = "type")]
    pub mode_type: Option<String>,
    pub image_count: Option<usize>,
    pub optimize_hint: Option<String>,
    pub previous_text: Option<String>,
    pub previous_img: Option<String>,
    pub previous_imgs: Option<Vec<String>>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TishiciResp {
    pub ok: bool,
    pub out_text: String,
    pub out_img: String,
    pub out_imgs: Vec<String>,
    pub parse_mode: String,
    pub note: String,
    pub model: String,
}

fn build_tishici_system(mode_type: &str, image_count: usize) -> String {
    if mode_type == "img" {
        let mut lines = vec![
            "你是新媒体视觉提示词写手。请根据用户给出的稿件内容、图需求与约束，直接输出一段用于 AI 生图的中文图片提示词。".to_string(),
            "提示词应包含主体、核心信息、视觉风格、构图、色调与画面文字处理要求。".to_string(),
            format!("本次需要 {image_count} 张配图。必须严格只按以下格式输出，不要额外解释、不要使用其他标题："),
            "#图片提示词1".to_string(),
            "这里写第 1 张图片的中文提示词".to_string(),
        ];
        if image_count > 1 {
            lines.push("#图片提示词2\n这里写第 2 张图片的中文提示词".to_string());
        }
        if image_count > 2 {
            lines.push(format!("依此类推，直到 #图片提示词{image_count}"));
        }
        lines.push(format!(
            "#图片提示词1 至 #图片提示词{image_count} 都必须各自单独占一行；不得漏掉任何一张图片提示词。"
        ));
        return lines.join("\n");
    }

    let mut lines = vec![
        "你是新媒体内容助手。请根据用户给出的稿件内容、图需求与约束，一次性生成可直接发布的小红书或微信朋友圈图文内容。".to_string(),
        "第一部分「文字」要自然口语、有发布感；第二部分「图片提示词」要用于 AI 生图，包含主体、风格、构图、色调与文字处理要求。".to_string(),
        format!("本次需要 {image_count} 张配图。必须严格只按以下格式输出，不要额外解释、不要使用其他标题："),
        "#文字".to_string(),
        "这里写可发布的图文文案".to_string(),
        "------".to_string(),
        "#图片提示词1".to_string(),
        "这里写第 1 张图片的中文提示词".to_string(),
    ];
    if image_count > 1 {
        lines.push("#图片提示词2\n这里写第 2 张图片的中文提示词".to_string());
    }
    if image_count > 2 {
        lines.push(format!("依此类推，直到 #图片提示词{image_count}"));
    }
    lines.push(format!(
        "其中 #文字、------、#图片提示词1 至 #图片提示词{image_count} 都必须各自单独占一行；不得漏掉任何一张图片提示词。"
    ));
    lines.join("\n")
}

#[tauri::command]
pub async fn gen_tishici(req: TishiciReq) -> Result<TishiciResp, String> {
    let mode_type = req.mode_type.as_deref().unwrap_or("tp");
    if mode_type != "tp" && mode_type != "img" {
        return Err("type 必须为 tp 或 img".into());
    }
    let count = req.image_count.unwrap_or(1).clamp(1, 9);
    let mut sections = Vec::new();
    if let Some(d) = req.desc.as_deref().filter(|s| !s.trim().is_empty()) {
        sections.push(format!("要求：{}", d.trim()));
    }
    if let Some(s) = req.source.as_deref().filter(|s| !s.trim().is_empty()) {
        sections.push(format!("参考素材：\n{}", s.trim()));
    }
    if let Some(pt) = req.previous_text.as_deref().filter(|s| !s.trim().is_empty()) {
        sections.push(format!("当前文字文案：\n{}", pt.trim()));
    }
    if let Some(imgs) = req.previous_imgs.as_ref() {
        let non_empty: Vec<_> = imgs.iter().filter(|s| !s.trim().is_empty()).collect();
        if !non_empty.is_empty() {
            let formatted = non_empty
                .iter()
                .enumerate()
                .map(|(i, s)| format!("#图片提示词{}\n{}", i + 1, s.trim()))
                .collect::<Vec<_>>()
                .join("\n\n");
            sections.push(format!("当前图片提示词：\n{formatted}"));
        }
    } else if let Some(pi) = req.previous_img.as_deref().filter(|s| !s.trim().is_empty()) {
        sections.push(format!("当前图片提示词：\n{}", pi.trim()));
    }
    if let Some(oh) = req.optimize_hint.as_deref().filter(|s| !s.trim().is_empty()) {
        sections.push(format!("优化方向：{}", oh.trim()));
    }

    let system = build_tishici_system(mode_type, count);
    let user = sections.join("\n\n");
    let r = ai_proxy::generate_text(Some(&system), &user, None).await?;
    let parsed = parse_prompt_output(&r.text, mode_type, count);

    Ok(TishiciResp {
        ok: true,
        out_text: parsed.out_text,
        out_img: parsed.out_img,
        out_imgs: parsed.out_imgs,
        parse_mode: parsed.parse_mode,
        note: parsed.note,
        model: r.model,
    })
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct XigaoRecognizeReq {
    pub media_type: String,
    pub parts: Vec<VisionPart>,
    pub system: Option<String>,
}

#[derive(Debug, Serialize)]
pub struct XigaoRecognizeResp {
    pub recog: String,
    pub model: String,
}

#[tauri::command]
pub async fn xigao_recognize(req: XigaoRecognizeReq) -> Result<XigaoRecognizeResp, String> {
    if req.parts.is_empty() {
        return Err("识别素材不能为空".into());
    }
    let cap = if req.media_type == "video" {
        CapId::VisionVideo
    } else {
        CapId::VisionImg
    };
    let r = ai_proxy::recognize_media(cap, &req.parts, req.system.as_deref()).await?;
    Ok(XigaoRecognizeResp {
        recog: r.text,
        model: r.model,
    })
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct XigaoRewriteReq {
    pub source: String,
    pub req: Option<String>,
    pub optimize_hint: Option<String>,
    /// 内容来源类型："video" | "image" | "text" | "link"
    #[serde(default)]
    pub source_kind: Option<String>,
    /// 输出模式："auto"（默认，视频自动输出分镜脚本表，其他输出图文改写） | "script" | "article"
    #[serde(default)]
    pub output_mode: Option<String>,
}

#[tauri::command]
pub async fn xigao_rewrite(app: AppHandle, req: XigaoRewriteReq) -> Result<TextOutResp, String> {
    if req.source.trim().is_empty() {
        return Err("待改写内容不能为空".into());
    }
    let mode = req.output_mode.as_deref().unwrap_or("auto").trim();
    let kind = req.source_kind.as_deref().unwrap_or("text").trim();
    let is_video_script = mode == "script" || (mode != "article" && kind == "video");

    let mut parts = Vec::new();
    if let Some(r) = req.req.as_deref().filter(|s| !s.trim().is_empty()) {
        parts.push(format!("改写要求：{}", r.trim()));
    }
    parts.push(format!("待改写参考内容：\n{}", req.source.trim()));
    if let Some(h) = req.optimize_hint.as_deref().filter(|s| !s.trim().is_empty()) {
        parts.push(format!("进一步优化意见：{}", h.trim()));
    }

    let system = if is_video_script {
        [
            "你是资深短视频导演兼分镜编剧，擅长把参考视频内容改写为结构严谨、可直接投入拍摄或 AI 复刻生成的专业短视频分镜脚本。",
            "输出必须严格包含以下两部分，禁止闲聊和开场白：",
            "一、顶部简明元数据（3~5 行，第一行必须给出成片标题）：",
            "- **建议标题**：写一个 10~24 字精炼吸睛、适合直接作为成片标题与文件名的中文新标题（不要带引号、书名号或多余标点）。",
            "- **视频主题与风格定位**：写清目标受众、整体色调/画风质感与情绪节奏。",
            "- **核心视觉资产清单**：列出需要在多镜头中保持一致的主要人物/出镜形象、核心场景与关键道具（便于后续 AI 生图统一资产）。",
            "二、核心分镜脚本表格（必须使用标准 Markdown 表格，至少 4~8 个镜头，总时长紧凑有钩子）：",
            "| 镜头 | 时长（秒） | 画面与景别描述 | 运镜与视觉风格 | 配音 / 口播文案 | 字幕 / 音效提示 |",
            "| --- | --- | --- | --- | --- | --- |",
            "| 镜头一 | 0-3s（3秒） | ... | ... | ... | ... |",
            "| 镜头二 | 3-7s（4秒） | ... | ... | ... | ... |",
            "要求：每一行表格单元格保持单行紧凑（不要在单元格内硬换行），口播文案原创自然、去原视频水印和照搬话术，画面描述具体到主体动作、构图景别和光影氛围。",
        ]
        .join("\n")
    } else {
        "你是资深新媒体内容编辑，负责把参考内容改写成符合平台调性的高质量原创文案，保留核心信息与观点价值、去除生硬搬运和水印话术，表达自然流畅有吸引力。请务必在输出第一行以「标题：xxx」给出一个 10~24 字精炼吸睛的新标题（不加引号），空一行后直接输出改写后的完整正文，不要解释过程。".to_string()
    };
    let r = ai_proxy::generate_text_stream(&app, "xigao-rewrite", Some(&system), &parts.join("\n\n"), None).await?;
    Ok(TextOutResp {
        out: r.text,
        model: r.model,
    })
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ChutuReq {
    pub prompt: String,
    pub provider: Option<String>,
    pub size: Option<String>,
    pub quality: Option<String>,
    pub optimize_hint: Option<String>,
    #[serde(default)]
    pub ref_imgs: Vec<VisionPart>,
}

#[tauri::command]
pub async fn chutu_generate(req: ChutuReq) -> Result<ImageResult, String> {
    if req.prompt.trim().is_empty() {
        return Err("图片提示词不能为空".into());
    }
    let full_prompt = match req.optimize_hint.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
        Some(hint) => format!("{}\n\n用户修改意见：{hint}", req.prompt.trim()),
        None => req.prompt.trim().to_string(),
    };
    // 统一以「设置 → 图片生成配置」当前勾选项为唯一事实源
    let use_codex = crate::core::settings::is_active_image_codex_cli()
        || req.provider.as_deref() == Some("codex");
    if use_codex {
        ai_proxy::generate_codex_image(&full_prompt, req.size.as_deref(), &req.ref_imgs).await
    } else {
        ai_proxy::generate_image(
            &full_prompt,
            req.size.as_deref(),
            req.quality.as_deref(),
            &req.ref_imgs,
        )
        .await
    }
}

#[tauri::command]
pub async fn chutu_providers() -> ChutuProvidersStatus {
    ai_proxy::chutu_providers_status().await
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PaibanImageItem {
    pub id: String,
    pub name: String,
    pub caption: Option<String>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PaibanFormatReq {
    pub content: String,
    pub title: Option<String>,
    /// "preserve"（默认，保真排版，不篡改原意） | "polish"（轻润色排版，优化标题与节奏）
    pub mode: Option<String>,
    /// true = AI 自由设计（不绑定固定模板，由 AI 自主挑选基础风格、主色调、布局骨架并拼合全部语义容器）
    pub free_design: Option<bool>,
    pub theme_id: Option<String>,
    pub theme_name: Option<String>,
    pub theme_desc: Option<String>,
    /// 主题布局类型：card / timeline / hero / standard
    pub theme_layout: Option<String>,
    /// 当前选中主题的精细排版策略（卡片推荐、H2 编号避重、视觉节奏）
    pub theme_guide: Option<String>,
    pub instruction: Option<String>,
    #[serde(default)]
    pub images: Vec<PaibanImageItem>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PaibanFormatResp {
    pub out: String,
    pub model: String,
    pub suggested_theme_id: Option<String>,
    pub custom_accent: Option<String>,
    pub custom_layout: Option<String>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PaibanOptimizeReq {
    /// 当前已排好版的 Markdown 源码
    pub markdown: String,
    /// 用户的定向修改意见
    pub hint: String,
    pub theme_name: Option<String>,
    pub theme_layout: Option<String>,
    pub theme_guide: Option<String>,
    #[serde(default)]
    pub images: Vec<PaibanImageItem>,
}

fn strip_outer_markdown_fence(raw: &str) -> String {
    let trimmed = raw.trim();
    if trimmed.starts_with("```") && trimmed.ends_with("```") {
        let mut lines_iter = trimmed.lines();
        let _first = lines_iter.next();
        let collected: Vec<&str> = lines_iter.collect();
        if collected.last().map(|l| l.trim() == "```").unwrap_or(false) {
            return collected[..collected.len().saturating_sub(1)]
                .join("\n")
                .trim()
                .to_string();
        }
    }
    trimmed.to_string()
}

fn paiban_container_spec() -> &'static str {
    concat!(
        "【容器使用铁律（宁缺毋滥）】\n",
        "- 大部分正文保持干净普通段落、普通有序/无序列表（`1. ` / `- `）与少量 `**加粗**`。\n",
        "- 短文（≤400字）只用 0~1 个容器（例如仅把文末「小提醒：…」包成 `> [!warning] 小提醒`）；长文最多 1~3 个。\n",
        "- 严禁把简短的 `1. / 2. / 3.` 清单改成多个 `##` 二级标题！清单就用普通有序列表 `1. ...`。\n",
        "- 常用容器：`> [!warning] 小提醒` / `> [!tip] 贴士` / `> [!important] 重点` / `:::intro[引言]...:::` / `:::steps[标题]`(`步骤|说明`)`:::` / `>> 金句` / `:::stat`(`数值|说明`)`:::` / `:::compare[标题]`(`左|右`)`:::`。"
    )
}

fn parse_free_design_header(cleaned: &str) -> (String, Option<String>, Option<String>, Option<String>) {
    let trimmed = cleaned.trim();
    if let Some(rest) = trimmed.strip_prefix("<!--") {
        if let Some(end_idx) = rest.find("-->") {
            let inside = rest[..end_idx].trim();
            if let Some(json_str) = inside
                .strip_prefix("THEME:")
                .or_else(|| inside.strip_prefix("theme:"))
            {
                let body = rest[end_idx + 3..].trim().to_string();
                if let Ok(v) = serde_json::from_str::<serde_json::Value>(json_str.trim()) {
                    let base = v.get("base").and_then(|x| x.as_str()).map(|s| s.trim().to_string()).filter(|s| !s.is_empty());
                    let accent = v.get("accent").and_then(|x| x.as_str()).map(|s| s.trim().to_string()).filter(|s| !s.is_empty());
                    let layout = v.get("layout").and_then(|x| x.as_str()).map(|s| s.trim().to_string()).filter(|s| !s.is_empty());
                    return (body, base, accent, layout);
                }
                return (body, None, None, None);
            }
        }
    }
    (trimmed.to_string(), None, None, None)
}

fn format_image_manifest(images: &[PaibanImageItem]) -> String {
    if images.is_empty() {
        return "图片素材清单：无（本次无需插入图片占位符）。".to_string();
    }
    let mut lines = vec!["已勾选待插入的图片素材清单（必须全部编排进正文最契合的段落后）：".to_string()];
    for (idx, img) in images.iter().enumerate() {
        let cap = img
            .caption
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(|s| format!("，落位说明：{s}"))
            .unwrap_or_default();
        lines.push(format!(
            "{}. 占位地址：`asset://{}` ｜ 素材名：{}{}",
            idx + 1,
            img.id.trim(),
            img.name.trim(),
            cap
        ));
    }
    lines.join("\n")
}

#[tauri::command]
pub async fn paiban_format(app: AppHandle, req: PaibanFormatReq) -> Result<PaibanFormatResp, String> {
    if req.content.trim().is_empty() {
        return Err("待排版正文不能为空".into());
    }
    let is_polish = req.mode.as_deref() == Some("polish");
    let is_free = req.free_design.unwrap_or(false);

    let mode_rule = if is_polish {
        "【排版模式：轻润色节奏（严格克制，绝非改写！）】这是排版任务，不是重写文章！必须完整保留原文全部段落、事实与核心表述，仅允许极其克制地优化断句、标点与个别生硬衔接词；严禁大删大改、严禁扩写或凭空新增原稿没有的段落、案例、导语、总结或互动引导。"
    } else {
        "【排版模式：原稿保真（最高铁律：一字不增、一字不删、一字不改！）】这是纯视觉排版任务，文案已经定稿！严禁新增任何原稿中不存在的文字（严禁擅自编造主标题、小标题、导语、总结、点赞在看引导、END 文案或过渡句），严禁删减或改写原文句子！你只能对原文已有文字做分段空行、Markdown 列表/标题标记、少量关键词 `**加粗**`、保留图片占位符以及在极少数天然契合的段落（如原文自带的「小提醒」）上恰到好处地套用容器。"
    };

    let theme_name = req.theme_name.as_deref().unwrap_or("默认主题").trim();
    let theme_layout = req.theme_layout.as_deref().unwrap_or("standard").trim();
    let theme_guide = req.theme_guide.as_deref().unwrap_or("").trim();

    let style_block = if is_free {
        concat!(
            "【AI 自由视觉设计模式（仅自由搭配视觉配色与版式，严禁借机改写或扩写文案！）】\n",
            "请根据原文的体裁与气质，自主挑选最契合的基础主题、定制主色调和布局骨架，并在输出的**第一行**严格按如下 JSON 注释格式声明你的视觉方案：\n",
            "<!--THEME:{\"base\":\"基础主题ID\",\"accent\":\"#六位十六进制主色\",\"layout\":\"standard|card|timeline|hero\"}-->\n",
            "可选基础主题 ID 参考：data-report(数据简报), interview(圆桌访谈), notion-doc(极简文档), glass-light(琉璃), kami-ink(纸墨), magazine(杂志), newspaper(报纸), bytedance(字节蓝), sspai(少数派), github(极客代码), warm-card(暖光卡片), apple-gradient(苹果极简), cyber-neon(赛博霓虹), timeline-green(翠绿时间轴), zen-minimal(极简留白禅), hero-purple(英雄靛紫), terracotta(赤陶), mint-fresh(薄荷), chinese(中国风), wechat-native(微信原生)。\n",
            "从第二行开始输出排版后的正文，仍必须 100% 遵守上方的原文保真纪律与容器克制原则！"
        )
        .to_string()
    } else {
        let mut tb = format!("【当前视觉主题：{theme_name}（布局骨架：{theme_layout}）】");
        if !theme_guide.is_empty() {
            tb.push('\n');
            tb.push_str(theme_guide);
        }
        tb
    };

    let system = [
        "你是极度克制、审美品位顶级的微信公众号排版设计师。你的唯一职责是把用户定稿的文章排得清晰好看，而不是替用户改写或扩写文章。",
        mode_rule,
        &style_block,
        "",
        "【必须遵守的排版纪律】",
        "1. 直接输出最终排版 Markdown（自由设计模式仅首行带 <!--THEME:{...}-->），严禁前言解释，严禁最外层 ```markdown 代码块包裹。",
        "2. 忠于原文边界：若原文没有标题或小标题，在「原稿保真」模式下不要凭空硬加新标题；把原文自然的段落层次和列表用干净的 Markdown 呈现即可。",
        "3. **克制使用容器**：绝大多数正文直接保持普通段落和普通列表，让主题的字体、留白、序号样式发挥美感。严禁把整篇文章每一段都包进卡片容器！只有原文中天然属于提醒/警告/独立金句/明确对比的局部（例如文末的「小提醒：…」），才精准包裹 1 处对应容器，做到恰到好处。",
        "4. 重点克制提亮：每段最多加粗 1~2 处最关键短语，中文标点一律放在 `**` 外部（如 `**关键结论**，`）。",
        "5. 【图片编排铁律】原文中已包含的 `![...](asset://...)` 必须原位保留，下方提供的待插入图片清单也必须全部编排进最契合的段落后，严格保持 `asset://图片ID` 逐字一致，严禁遗漏或编造外部链接。",
        "",
        paiban_container_spec(),
    ]
    .join("\n");

    let mut user_parts = Vec::new();
    if let Some(title) = req.title.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
        user_parts.push(format!("文章参考标题：{title}"));
    }
    if !is_free {
        if let Some(desc) = req.theme_desc.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
            user_parts.push(format!("主题视觉气质：{theme_name} — {desc}"));
        }
    }
    user_parts.push(format_image_manifest(&req.images));
    if let Some(inst) = req
        .instruction
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
    {
        user_parts.push(format!("用户额外排版要求：{inst}"));
    }
    user_parts.push(format!("待排版原文如下：\n{}", req.content.trim()));

    let user = user_parts.join("\n\n");
    let r = ai_proxy::generate_text_stream(&app, "paiban-out", Some(&system), &user, Some(0.25)).await?;
    let stripped = strip_outer_markdown_fence(&r.text);
    let (body, suggested_theme_id, custom_accent, custom_layout) = if is_free {
        parse_free_design_header(&stripped)
    } else {
        (stripped, None, None, None)
    };

    Ok(PaibanFormatResp {
        out: body,
        model: r.model,
        suggested_theme_id,
        custom_accent,
        custom_layout,
    })
}

#[tauri::command]
pub async fn paiban_optimize(app: AppHandle, req: PaibanOptimizeReq) -> Result<TextOutResp, String> {
    if req.markdown.trim().is_empty() {
        return Err("当前排版源码为空，请先执行 AI 智能排版或输入内容".into());
    }
    if req.hint.trim().is_empty() {
        return Err("请先输入排版优化意见".into());
    }

    let theme_name = req.theme_name.as_deref().unwrap_or("默认主题").trim();
    let theme_layout = req.theme_layout.as_deref().unwrap_or("standard").trim();
    let theme_guide = req.theme_guide.as_deref().unwrap_or("").trim();

    let mut theme_block = format!("【当前视觉主题：{theme_name}（布局骨架：{theme_layout}）】");
    if !theme_guide.is_empty() {
        theme_block.push('\n');
        theme_block.push_str(theme_guide);
    }

    let system = [
        "你是资深微信公众号视觉排版编辑。你正在对一份**已经排好版的 Markdown 源码**进行精准局部优化。",
        &theme_block,
        "",
        "【优化原则】",
        "1. 严格围绕用户的修改意见调整对应段落、标题层级、语义卡片容器或图片位置；未提及的既有排版结构、文字和 `asset://` 图片占位符尽量保持完整不动。",
        "2. 直接输出优化后的完整 Markdown 正文，禁止前言解释、禁止外层 ```markdown 围栏。",
        "3. 加粗中文标点一律放在 `**` 外部；确保已有的 `asset://图片ID` 不被误删或改写。",
        "",
        paiban_container_spec(),
    ]
    .join("\n");

    let user = [
        format!("用户修改意见：{}", req.hint.trim()),
        format_image_manifest(&req.images),
        format!("当前排版源码如下：\n{}", req.markdown.trim()),
    ]
    .join("\n\n");

    let r = ai_proxy::generate_text_stream(&app, "paiban-out", Some(&system), &user, Some(0.25)).await?;
    Ok(TextOutResp {
        out: strip_outer_markdown_fence(&r.text),
        model: r.model,
    })
}
