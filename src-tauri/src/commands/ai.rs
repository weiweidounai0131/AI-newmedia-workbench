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
    pub link: String,
    pub title: Option<String>,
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
    if req.link.trim().is_empty() || req.integration.trim().is_empty() {
        return Err("热榜链接和结合信息不能为空".into());
    }
    let system = [
        "你是资深新媒体创意策划，擅长借势热榜为企业产品设计传播创意。",
        "基于热榜标题、热榜链接及用户提供的结合信息，提出 4 个差异明显、可执行、合规的借势宣传方向。",
        "每个方向写清核心切入点、适合表达形式和可融入的产品信息，避免空泛口号、避免直接照搬热榜原文。",
        "必须严格只按以下格式输出，不要添加前言、结语或其他标题：",
        "#方向一\n内容\n#方向二\n内容\n#方向三\n内容\n#方向四\n内容",
    ]
    .join("\n");
    let user = format!(
        "热榜标题：{}\n热榜链接：{}\n\n需结合的信息：{}",
        req.title.as_deref().filter(|s| !s.trim().is_empty()).unwrap_or("未提供"),
        req.link.trim(),
        req.integration.trim()
    );
    let r = ai_proxy::generate_text(Some(&system), &user, None).await?;
    let directions = parse_creative_directions(&r.text);
    if directions.len() != 4 {
        return Err("AI 未按要求生成完整的 4 个创意方向，请重试".into());
    }
    Ok(CreativeDirectionsResp {
        directions,
        model: r.model,
    })
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CreativeGenerateReq {
    pub link: String,
    pub title: Option<String>,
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
    if req.link.trim().is_empty()
        || req.integration.trim().is_empty()
        || req.direction.trim().is_empty()
    {
        return Err("热榜链接、结合信息和创作方向不能为空".into());
    }
    let system = "你是新媒体内容创作助手。根据选定的借势创意方向，产出可直接用于运营制作的完整内容。严格执行用户对内容形式、长度和语气的要求；避免虚假承诺、夸大宣传与生硬蹭热点。直接输出最终内容，不要解释创作过程。";
    let user = format!(
        "热榜标题：{}\n热榜链接：{}\n\n需结合的信息：{}\n\n选定创意方向：{}\n\n本次创作要求：{}",
        req.title.as_deref().filter(|s| !s.trim().is_empty()).unwrap_or("未提供"),
        req.link.trim(),
        req.integration.trim(),
        req.direction.trim(),
        req.requirement
            .as_deref()
            .filter(|s| !s.trim().is_empty())
            .unwrap_or("生成一版完整、可直接使用的新媒体传播文案。")
    );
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
        return Err("创意内容和优化意见不能为空".into());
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
}

#[tauri::command]
pub async fn xigao_rewrite(app: AppHandle, req: XigaoRewriteReq) -> Result<TextOutResp, String> {
    if req.source.trim().is_empty() {
        return Err("待改写稿件不能为空".into());
    }
    let mut parts = Vec::new();
    if let Some(r) = req.req.as_deref().filter(|s| !s.trim().is_empty()) {
        parts.push(format!("洗稿要求：{}", r.trim()));
    }
    parts.push(format!("待改写稿件：\n{}", req.source.trim()));
    if let Some(h) = req.optimize_hint.as_deref().filter(|s| !s.trim().is_empty()) {
        parts.push(format!("优化方向：{}", h.trim()));
    }
    let system = "你是资深新媒体编辑，负责把素材改写成符合平台调性的原创文案，保留核心信息、去水印话术、自然口语化。";
    let r = ai_proxy::generate_text_stream(&app, "xigao-rewrite", Some(system), &parts.join("\n\n"), None).await?;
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
        "【全套微信兼容语义容器手册（AI 必须根据正文语义主动识别并套用，不要让重点/步骤/提醒/引言全堆成纯文字！）】\n",
        "1. 引言/卷首导读卡（文章开头背景、导语、切入点 → 强烈推荐）：\n",
        "   :::intro[引言]\n",
        "   1~2 句精炼导语\n",
        "   :::\n",
        "2. 多类型语义提示框 Callout（遇到以下内容**必须**自动套用）：\n",
        "   - 「小提醒 / 注意事项 / 避坑 / 切记 / 小贴士」→ `> [!warning] 小提醒` 或 `> [!tip] 实用贴士`\n",
        "   - 「核心结论 / 关键发现 / 一句话总结」→ `> [!important] 核心洞察`\n",
        "   - 「补充背景 / 延伸说明」→ `> [!note] 补充说明` 或 `> [!callout] 要点`\n",
        "   语法示例：\n",
        "   > [!warning] 小提醒\n",
        "   > 提醒正文内容\n",
        "3. 步骤/操作流程卡（遇到「三步/第一步/第二步/操作攻略/教程方法」**必须**自动套用）：\n",
        "   :::steps[操作步骤]\n",
        "   第一步 | 具体动作说明\n",
        "   第二步 | 具体动作说明\n",
        "   :::\n",
        "4. 快捷金句卡（提炼值得划线的金句或破局结论）：\n",
        "   - 白底轻阴影金句卡：`>> 一句精炼金句`\n",
        "   - 居中顶线高亮金句卡：`>>> 一句高光金句`\n",
        "   - 带署名大引号金句卡：\n",
        "     :::quote[署名或来源]\n",
        "     金句正文\n",
        "     :::\n",
        "5. 数据指标横排卡（文章含 2~3 个明确数字/对比指标时适用）：\n",
        "   :::stat\n",
        "   99% | 指标说明一\n",
        "   3 步 | 指标说明二\n",
        "   :::\n",
        "6. 双列对比卡（前后对比、优劣方案对比）：\n",
        "   :::compare[对比标题]\n",
        "   传统做法 | 痛点或局限\n",
        "   推荐做法 | 优势或效果\n",
        "   :::\n",
        "7. 时间线卡（阶段演进、历程复盘）：\n",
        "   :::timeline[时间脉络]\n",
        "   阶段一 | 关键节点内容\n",
        "   阶段二 | 关键节点内容\n",
        "   :::\n",
        "8. 访谈/对话气泡（文章确含问答或多人对话时使用）：\n",
        "   :::dialogue[对话主题]\n",
        "   提问者: 内容\n",
        "   受访者: 内容\n",
        "   :::\n",
        "9. 多图横滑画廊（3 张及以上连续配图时适用）：\n",
        "   :::gallery[图集标题]\n",
        "   ![图1](asset://id1)\n",
        "   ![图2](asset://id2)\n",
        "   :::\n",
        "10. 文末寄语 / 互动收尾 & 结束符：\n",
        "   :::byline[写在最后]\n",
        "   总结或引导评论互动的话\n",
        "   :::\n",
        "   :::end[觉得有用，点个赞或在看吧]\n",
        "   :::"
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
        "【排版模式：轻润色节奏】完整保留原文事实与核心观点，可适度打磨过渡句、提炼更有网感的小标题与金句，让微信公众号移动端阅读节奏更抓人。"
    } else {
        "【排版模式：原稿保真】严格忠于原文事实、观点与用词风格，不凭空编造案例、不删减关键信息，重点通过结构分节、主动匹配语义容器、重点加粗与插图落位提升排版质感。"
    };

    let theme_name = req.theme_name.as_deref().unwrap_or("默认主题").trim();
    let theme_layout = req.theme_layout.as_deref().unwrap_or("standard").trim();
    let theme_guide = req.theme_guide.as_deref().unwrap_or("").trim();

    let style_block = if is_free {
        concat!(
            "【AI 自由视觉设计模式（不套用固定模板）】\n",
            "请先完整阅读文章体裁与情绪，自行从下方版式基因库中挑选最契合的基础风格、主色调和布局骨架进行拼合设计，并在输出的**第一行**严格按如下 JSON 注释格式声明你的视觉方案：\n",
            "<!--THEME:{\"base\":\"基础主题ID\",\"accent\":\"#六位十六进制主色\",\"layout\":\"standard|card|timeline|hero\"}-->\n",
            "可选基础主题 ID 参考：data-report(数据简报), interview(圆桌访谈), notion-doc(极简文档), glass-light(琉璃), kami-ink(纸墨), magazine(杂志), newspaper(报纸), bytedance(字节蓝), sspai(少数派), github(极客代码), warm-card(暖光卡片), apple-gradient(苹果极简), cyber-neon(赛博霓虹), timeline-green(翠绿时间轴), zen-minimal(极简留白禅), hero-purple(英雄靛紫), terracotta(赤陶), mint-fresh(薄荷), chinese(中国风), wechat-native(微信原生)。\n",
            "从第二行开始直接输出你的精美 Markdown 排版正文！"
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
        "你是顶级微信公众号视觉排版总监，精通中文移动端阅读节奏与全套微信兼容语义容器排版。",
        mode_rule,
        &style_block,
        "",
        "【必须遵守的智能排版铁律】",
        "1. 直接输出最终排版 Markdown（自由设计模式仅首行带 <!--THEME:{...}-->），严禁前言解释，严禁最外层 ```markdown 代码块包裹。",
        "2. 标题层级：首行给一个吸睛的 `# 主标题`；正文拆成 2~5 个节奏清晰的 `##` 二级小标题。",
        "3. **主动容器化（最核心价值）**：绝不能把整篇文章只排成平铺直叙的普通段落！仔细扫描正文结构，凡是遇到「开篇引言/背景」「操作步骤/方法流程」「小提醒/注意事项/避坑」「核心洞察/金句」「数据指标」「方案对比」「对话问答」「文末总结互动」，都必须**主动套用**下方最贴合的语义容器（一篇中等长度文章通常应自然融入 2~5 处不同语义容器，有张有弛）。",
        "4. 移动端呼吸感：单段不超过 3~4 句；关键短语用 `**加粗**` 提亮，中文标点一律放在 `**` 外部（如 `**关键结论**，`）。中文正文统一使用全角中文标点。",
        "5. 【图片编排铁律】如果原文中已包含 `![...](asset://...)` 或下方提供了待插入的图片素材清单，必须把每一张图片都保留或编排到最契合语境的段落之后，严格保留 `asset://图片ID` 逐字一致，严禁遗漏或编造外部图片链接。",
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
    let r = ai_proxy::generate_text_stream(&app, "paiban-out", Some(&system), &user, None).await?;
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

    let r = ai_proxy::generate_text_stream(&app, "paiban-out", Some(&system), &user, None).await?;
    Ok(TextOutResp {
        out: strip_outer_markdown_fence(&r.text),
        model: r.model,
    })
}
