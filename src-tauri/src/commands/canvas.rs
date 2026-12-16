use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::{HashMap, HashSet};

use crate::core::ai_proxy::{
    self, ImageResult, VideoGenRequest, VideoStartResult, VideoTaskStatus, VisionPart,
};
use crate::core::canvas::{self, CanvasDocument, CanvasSummary};
use crate::core::caps::CapId;
use crate::core::logger;

#[tauri::command]
pub async fn canvas_list() -> Result<Vec<CanvasSummary>, String> {
    canvas::list_canvases()
}

#[tauri::command]
pub async fn canvas_load(id: String) -> Result<CanvasDocument, String> {
    canvas::load_canvas(&id)
}

#[tauri::command]
pub async fn canvas_save(doc: CanvasDocument) -> Result<CanvasSummary, String> {
    canvas::save_canvas(doc)
}

#[tauri::command]
pub async fn canvas_delete(id: String) -> Result<(), String> {
    canvas::delete_canvas(&id)
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CanvasRunTextReq {
    pub prompt: String,
    #[serde(default)]
    pub upstream_texts: Vec<String>,
    #[serde(default)]
    pub system_hint: Option<String>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CanvasRunTextResp {
    pub text: String,
    pub model: String,
}

#[tauri::command]
pub async fn canvas_run_text(req: CanvasRunTextReq) -> Result<CanvasRunTextResp, String> {
    let prompt = req.prompt.trim();
    let upstream: Vec<String> = req
        .upstream_texts
        .into_iter()
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .collect();
    if prompt.is_empty() && upstream.is_empty() {
        return Err("请输入文字指令，或连接上游便签/文本节点".into());
    }
    let system = req
        .system_hint
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or(
            "你是新媒体创作工作台画布助手。请根据上游参考内容和当前指令，直接输出清晰、精炼、可直接用于配图或视频生成的最终文案/脚本/提示词，不要附加多余开场白或过程解释。",
        );
    let user = if upstream.is_empty() {
        prompt.to_string()
    } else if prompt.is_empty() {
        format!("请基于以下参考内容进行提炼与创作优化：\n\n{}", upstream.join("\n\n---\n\n"))
    } else {
        format!(
            "【上游参考内容】\n{}\n\n【当前指令】\n{}",
            upstream.join("\n\n---\n\n"),
            prompt
        )
    };
    let r = ai_proxy::generate_text(Some(system), &user, None).await?;
    Ok(CanvasRunTextResp {
        text: r.text,
        model: r.model,
    })
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CanvasRunImageReq {
    pub prompt: String,
    #[serde(default)]
    pub aspect: Option<String>,
    #[serde(default)]
    pub ref_images: Vec<String>,
}

fn parse_data_url_to_vision_part(raw: &str) -> Option<VisionPart> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return None;
    }
    if let Some(rest) = trimmed.strip_prefix("data:") {
        let (meta, b64) = rest.split_once(",")?;
        let mime = meta.split(';').next().unwrap_or("image/png").trim().to_string();
        if b64.trim().is_empty() {
            return None;
        }
        return Some(VisionPart {
            part_type: "image".into(),
            data: b64.trim().to_string(),
            mime: Some(mime),
        });
    }
    if !trimmed.starts_with("http://") && !trimmed.starts_with("https://") {
        return Some(VisionPart {
            part_type: "image".into(),
            data: trimmed.to_string(),
            mime: Some("image/png".into()),
        });
    }
    None
}

#[tauri::command]
pub async fn canvas_run_image(req: CanvasRunImageReq) -> Result<ImageResult, String> {
    let prompt = req.prompt.trim();
    if prompt.is_empty() {
        return Err("请输入生图提示词，或连接上游文本节点".into());
    }
    let aspect = req.aspect.as_deref().unwrap_or("16:9");
    let size = match aspect {
        "9:16" => "1024x1536",
        "1:1" => "1024x1024",
        "3:4" => "1024x1536",
        "4:3" => "1536x1024",
        _ => "1536x1024",
    };
    let ref_imgs: Vec<VisionPart> = req
        .ref_images
        .iter()
        .filter_map(|s| parse_data_url_to_vision_part(s))
        .collect();
    if crate::core::settings::is_active_image_codex_cli() {
        ai_proxy::generate_codex_image(prompt, Some(size), &ref_imgs).await
    } else {
        ai_proxy::generate_image(prompt, Some(size), None, &ref_imgs).await
    }
}

#[tauri::command]
pub async fn canvas_video_start(req: VideoGenRequest) -> Result<VideoStartResult, String> {
    ai_proxy::start_video_generation(req).await
}

#[tauri::command]
pub async fn canvas_video_status(task_id: String) -> Result<VideoTaskStatus, String> {
    ai_proxy::poll_video_generation(&task_id).await
}

#[tauri::command]
pub async fn canvas_save_video(video_url: String, path: String) -> Result<u64, String> {
    let trimmed = video_url.trim();
    if !trimmed.starts_with("http://") && !trimmed.starts_with("https://") {
        let local = trimmed.strip_prefix("file://").unwrap_or(trimmed);
        let src = std::path::Path::new(local);
        if src.exists() {
            let bytes = std::fs::copy(src, &path)
                .map_err(|e| format!("保存本地视频失败：{e}"))?;
            return Ok(bytes);
        }
    }
    ai_proxy::download_video_to_path(trimmed, &path).await
}

// ═══════════════════════════════════════════════════════════════════════════
// 视频合成节点后端：使用本机 FFmpeg 将上游多镜头视频标准化并无缝拼接为完整 MP4
// ═══════════════════════════════════════════════════════════════════════════

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MergeClipInput {
    pub title: String,
    pub url: String,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CanvasMergeVideosReq {
    pub clips: Vec<MergeClipInput>,
    #[serde(default)]
    pub output_name: Option<String>,
    #[serde(default)]
    pub aspect: Option<String>,
    #[serde(default)]
    pub transition: Option<String>, // "cut" | "fade"
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CanvasMergeVideosResp {
    pub local_path: String,
    pub file_name: String,
    pub file_size: u64,
    pub clip_count: usize,
}

fn target_resolution_for_aspect(aspect: &str) -> (u32, u32) {
    match aspect.trim() {
        "9:16" => (720, 1280),
        "1:1" => (1080, 1080),
        "3:4" => (810, 1080),
        "4:3" => (1080, 810),
        _ => (1280, 720),
    }
}

async fn probe_video_info(ffmpeg: &str, path: &std::path::Path) -> (bool, f64) {
    let output = tokio::process::Command::new(ffmpeg)
        .arg("-hide_banner")
        .arg("-i")
        .arg(path)
        .output()
        .await;
    let Ok(out) = output else {
        return (false, 5.0);
    };
    let stderr = String::from_utf8_lossy(&out.stderr);
    let has_audio = stderr.contains("Audio:");
    let mut dur = 5.0_f64;
    if let Some(pos) = stderr.find("Duration:") {
        let rest = &stderr[pos + 9..];
        if let Some(end) = rest.find(',') {
            let parts: Vec<&str> = rest[..end].trim().split(':').collect();
            if parts.len() == 3 {
                let h: f64 = parts[0].parse().unwrap_or(0.0);
                let m: f64 = parts[1].parse().unwrap_or(0.0);
                let s: f64 = parts[2].parse().unwrap_or(0.0);
                let total = h * 3600.0 + m * 60.0 + s;
                if total > 0.2 {
                    dur = total;
                }
            }
        }
    }
    (has_audio, dur)
}

#[tauri::command]
pub async fn canvas_merge_videos(req: CanvasMergeVideosReq) -> Result<CanvasMergeVideosResp, String> {
    if req.clips.is_empty() {
        return Err("请至少连接 1 个已生成视频的上游分镜节点".into());
    }
    let ffmpeg = crate::downloader::source_store::find_ffmpeg_path()
        .ok_or_else(|| "未检测到本机 FFmpeg，无法拼接视频。请先安装 FFmpeg（macOS 可运行 brew install ffmpeg）后重试。".to_string())?;

    let (w, h) = target_resolution_for_aspect(req.aspect.as_deref().unwrap_or("9:16"));
    let use_fade = req.transition.as_deref() == Some("fade");

    let run_id = uuid::Uuid::new_v4().simple().to_string();
    let work_dir = std::env::temp_dir().join(format!("nmw_canvas_merge_{}", &run_id[..10]));
    std::fs::create_dir_all(&work_dir).map_err(|e| format!("创建临时合成目录失败：{e}"))?;

    let mut normalized_paths: Vec<std::path::PathBuf> = Vec::new();
    let clip_total = req.clips.len();

    let merge_result: Result<CanvasMergeVideosResp, String> = async {
        for (idx, clip) in req.clips.iter().enumerate() {
            let url = clip.url.trim();
            if url.is_empty() {
                continue;
            }
            let raw_path = work_dir.join(format!("raw_{idx:02}.mp4"));
            if url.starts_with("http://") || url.starts_with("https://") {
                ai_proxy::download_video_to_path(url, &raw_path.to_string_lossy())
                    .await
                    .map_err(|e| format!("下载第 {} 个分镜「{}」失败：{e}", idx + 1, clip.title))?;
            } else {
                let local = url.strip_prefix("file://").unwrap_or(url);
                let src = std::path::Path::new(local);
                if !src.exists() {
                    return Err(format!("第 {} 个分镜「{}」本地视频文件不存在", idx + 1, clip.title));
                }
                std::fs::copy(src, &raw_path)
                    .map_err(|e| format!("复制第 {} 个分镜失败：{e}", idx + 1))?;
            }

            let (has_audio, dur_sec) = probe_video_info(&ffmpeg, &raw_path).await;
            let norm_path = work_dir.join(format!("norm_{idx:02}.mp4"));

            let mut vf = format!(
                "scale={w}:{h}:force_original_aspect_ratio=decrease,pad={w}:{h}:(ow-iw)/2:(oh-ih)/2:black,fps=30,format=yuv420p,setsar=1"
            );
            let mut af = String::new();
            if use_fade && clip_total > 1 && dur_sec > 0.9 {
                let fade_d = 0.30_f64;
                if idx > 0 {
                    vf.push_str(&format!(",fade=t=in:st=0:d={fade_d:.2}"));
                    af.push_str(&format!("afade=t=in:st=0:d={fade_d:.2}"));
                }
                if idx + 1 < clip_total {
                    let out_st = (dur_sec - fade_d).max(0.1);
                    vf.push_str(&format!(",fade=t=out:st={out_st:.2}:d={fade_d:.2}"));
                    if !af.is_empty() {
                        af.push(',');
                    }
                    af.push_str(&format!("afade=t=out:st={out_st:.2}:d={fade_d:.2}"));
                }
            }

            let mut cmd = tokio::process::Command::new(&ffmpeg);
            cmd.arg("-y").arg("-hide_banner").arg("-loglevel").arg("error");
            cmd.arg("-i").arg(&raw_path);
            if !has_audio {
                cmd.arg("-f")
                    .arg("lavfi")
                    .arg("-i")
                    .arg("anullsrc=channel_layout=stereo:sample_rate=44100");
                cmd.arg("-map").arg("0:v:0").arg("-map").arg("1:a:0");
            } else {
                cmd.arg("-map").arg("0:v:0").arg("-map").arg("0:a:0");
            }
            cmd.arg("-vf").arg(&vf);
            if !af.is_empty() {
                cmd.arg("-af").arg(&af);
            }
            cmd.args([
                "-c:v", "libx264",
                "-preset", "veryfast",
                "-crf", "20",
                "-c:a", "aac",
                "-b:a", "128k",
                "-ar", "44100",
                "-ac", "2",
                "-shortest",
                "-movflags", "+faststart",
            ]);
            cmd.arg(&norm_path);

            let out = cmd
                .output()
                .await
                .map_err(|e| format!("调用 FFmpeg 处理第 {} 个镜头失败：{e}", idx + 1))?;
            if !out.status.success() {
                let err_msg = String::from_utf8_lossy(&out.stderr);
                return Err(format!(
                    "FFmpeg 标准化第 {} 个镜头「{}」失败：{}",
                    idx + 1,
                    clip.title,
                    err_msg.trim()
                ));
            }
            normalized_paths.push(norm_path);
        }

        if normalized_paths.is_empty() {
            return Err("没有有效的视频片段可用于拼接".into());
        }

        // 生成输出目录（持久化保存在本地数据目录下，方便随时播放与重新打开画布）
        let export_dir = crate::core::paths::resolve_app_data_dir()
            .map_err(|e| format!("定位本地数据目录失败：{e}"))?
            .join("canvas_exports");
        std::fs::create_dir_all(&export_dir)
            .map_err(|e| format!("创建视频输出目录失败：{e}"))?;
        let safe_base: String = req
            .output_name
            .as_deref()
            .unwrap_or("AI画布成片")
            .chars()
            .map(|c| if matches!(c, '\\' | '/' | ':' | '*' | '?' | '"' | '<' | '>' | '|') { '_' } else { c })
            .collect::<String>()
            .trim()
            .to_string();
        let base_name = if safe_base.is_empty() { "AI画布成片".to_string() } else { safe_base };
        let ts = chrono::Local::now().format("%Y%m%d_%H%M%S");
        let file_name = format!("{base_name}_{ts}.mp4");
        let out_path = export_dir.join(&file_name);

        if normalized_paths.len() == 1 {
            std::fs::copy(&normalized_paths[0], &out_path)
                .map_err(|e| format!("写入成片文件失败：{e}"))?;
        } else {
            let list_path = work_dir.join("concat_list.txt");
            let mut list_content = String::new();
            for p in &normalized_paths {
                let escaped = p.to_string_lossy().replace('\'', "'\\''");
                list_content.push_str(&format!("file '{escaped}'\n"));
            }
            std::fs::write(&list_path, list_content)
                .map_err(|e| format!("写入拼接清单失败：{e}"))?;

            let out = tokio::process::Command::new(&ffmpeg)
                .args([
                    "-y",
                    "-hide_banner",
                    "-loglevel",
                    "error",
                    "-f",
                    "concat",
                    "-safe",
                    "0",
                    "-i",
                ])
                .arg(&list_path)
                .args(["-c", "copy", "-movflags", "+faststart"])
                .arg(&out_path)
                .output()
                .await
                .map_err(|e| format!("FFmpeg 合并成片失败：{e}"))?;

            if !out.status.success() {
                let err_msg = String::from_utf8_lossy(&out.stderr);
                return Err(format!("FFmpeg 合并成片失败：{}", err_msg.trim()));
            }
        }

        let file_size = std::fs::metadata(&out_path).map(|m| m.len()).unwrap_or(0);
        Ok(CanvasMergeVideosResp {
            local_path: out_path.to_string_lossy().to_string(),
            file_name,
            file_size,
            clip_count: normalized_paths.len(),
        })
    }
    .await;

    let _ = std::fs::remove_dir_all(&work_dir);
    merge_result
}

// ═══════════════════════════════════════════════════════════════════════════
// AI 辅助搭流引擎：读取参考文稿/脚本 + 参考截图/视频关键帧 → 自动盘点资产并生成专业画布 DAG
// ═══════════════════════════════════════════════════════════════════════════

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PlanTextInput {
    pub title: String,
    pub content: String,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PlanImageInput {
    pub name: String,
    pub data_url: String,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CanvasAiPlanReq {
    #[serde(default)]
    pub workflow_mode: Option<String>,
    pub instruction: String,
    #[serde(default)]
    pub texts: Vec<PlanTextInput>,
    #[serde(default)]
    pub images: Vec<PlanImageInput>,
    #[serde(default)]
    pub aspect: Option<String>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CanvasAiPlanResp {
    pub canvas_name: String,
    pub summary: String,
    pub style_analysis: Option<String>,
    pub model: String,
    pub nodes: Vec<Value>,
    pub edges: Vec<Value>,
}

#[derive(Debug, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
struct RawPlanNode {
    compose_preset: Option<String>,
    compose_width: Option<f64>,
    compose_height: Option<f64>,
    compose_bg_color: Option<String>,
    compose_layers: Option<Value>,
    id: String,
    #[serde(rename = "type")]
    kind: String,
    #[serde(default)]
    column: Option<usize>,
    title: String,
    #[serde(default)]
    content: Option<String>,
    #[serde(default)]
    prompt: Option<String>,
    #[serde(default)]
    output: Option<String>,
    #[serde(default)]
    aspect: Option<String>,
    #[serde(default)]
    duration: Option<u32>,
    #[serde(default)]
    resolution: Option<String>,
    #[serde(default)]
    generate_audio: Option<bool>,
    #[serde(default)]
    trim_start: Option<f64>,
    #[serde(default)]
    trim_end: Option<f64>,
    #[serde(default)]
    trim_mode: Option<String>,
}

#[derive(Debug, Deserialize)]
struct RawPlanEdge {
    source: String,
    target: String,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct RawPlanOutput {
    #[serde(default)]
    canvas_name: Option<String>,
    #[serde(default)]
    summary: Option<String>,
    #[serde(default)]
    nodes: Vec<RawPlanNode>,
    #[serde(default)]
    edges: Vec<RawPlanEdge>,
}

fn extract_json_object(raw: &str) -> Option<&str> {
    let trimmed = raw.trim();
    let start = trimmed.find('{')?;
    let end = trimmed.rfind('}')?;
    if end > start {
        Some(&trimmed[start..=end])
    } else {
        None
    }
}

fn default_column_for_kind(kind: &str, title: &str) -> usize {
    match kind {
        "note" => 0,
        "text" => 1,
        "image" => {
            if title.contains("资产") || title.contains("人物") || title.contains("角色") || title.contains("场景") || title.contains("定妆") || title.contains("道具") {
                1
            } else {
                2
            }
        }
        "compose" => 2,
        "video" => 3,
        "trim" => 4,
        "merge" => 5,
        _ => 1,
    }
}

fn est_node_height(kind: &str) -> f64 {
    match kind {
        "note" => 260.0,
        "text" => 380.0,
        "image" => 390.0,
        "compose" => 530.0,
        "video" => 450.0,
        "trim" => 390.0,
        "merge" => 440.0,
        _ => 320.0,
    }
}

const POSTER_RULES: &str = "海报、图文封面采用三列 DAG。column 0 风格 note 或参考图，只连接需要参考的素材。column 1 拆成不带字的背景 image、独立 Logo/主视觉 image 和逐条标题、副标题、卖点 note 或 text，明确文案写 content。column 2 每张成图建一个 compose，标题为图片拼装，素材逐一连入对应 compose，系列封面分别连线。纯海报禁止 video、trim、merge。compose 可选字段 composePreset (3:4/1:1/16:9/9:16/4:3/custom)、composeWidth、composeHeight、composeBgColor、composeLayers 数组。每项用 sourceNodeId 指向连入节点 id，可给出像素 x,y,width,height,fontSize、color、align、bgEnabled、removeBg 等建议。不得返回图片数据或文件路径。";

#[tauri::command]
pub async fn canvas_ai_plan(req: CanvasAiPlanReq) -> Result<CanvasAiPlanResp, String> {
    let mode = match req.workflow_mode.as_deref() {
        Some("poster") => "poster",
        Some("video") => "video",
        _ => "auto",
    };
    let instruction = req.instruction.trim();
    let has_texts = req.texts.iter().any(|t| !t.content.trim().is_empty());
    let has_images = !req.images.is_empty();
    if instruction.is_empty() && !has_texts && !has_images {
        return Err("请至少导入参考素材（脚本/图片/视频）或填写搭建目标说明".into());
    }

    // 阶段 1：若有参考截图 / 视频抽帧，自动调用视觉模型提炼统一画风与角色/场景视觉锚点
    let mut style_analysis: Option<String> = None;
    let vision_parts: Vec<VisionPart> = req
        .images
        .iter()
        .take(4)
        .filter_map(|img| parse_data_url_to_vision_part(&img.data_url))
        .collect();
    if !vision_parts.is_empty() {
        let vision_sys = "你是资深影视美术指导与 AI 视觉总监。请仔细观察这些参考截图/视频关键帧，提炼出可直接复用于生图和生视频提示词的【视觉风格锚点】：包括整体色彩与调色、光线质感、镜头景别与摄影风格、主体人物外貌/发型/服饰特征、核心场景与关键道具细节。用精炼清晰的中文分段输出，250字以内。";
        if let Ok(vis) = ai_proxy::recognize_media(CapId::VisionImg, &vision_parts, Some(vision_sys)).await {
            if !vis.text.trim().is_empty() {
                style_analysis = Some(vis.text.trim().to_string());
            }
        }
    }

    let default_aspect = req
        .aspect
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or(if mode == "poster" { "3:4" } else { "9:16" });

    // 阶段 2：调用文本模型规划结构化专业画布 DAG
    let system = [
        "你是海报设计师、视频导演与节点式工作流架构师。用户导入了参考脚本/素材/视觉截图并提出创作目标，你需要帮用户自动搭建一套结构专业、分层清晰、可直接逐节点运行的画布工作流。",
        "画布支持 7 种节点 type：",
        POSTER_RULES,
        "- \"note\"：风格锚点、项目总览或数字资产表（字段：content）",
        "- \"text\"：AI 文本/提示词优化节点（字段：prompt, output）",
        "- \"image\"：AI 生图节点，用于生成「数字资产定妆图」（人物/场景/道具）或「分镜首帧画面」（字段：prompt, aspect）",
        "- \"video\"：AI 视频生成节点（Wan 3.0 等支持 2~15 秒任意整数秒 + 多张参考图输入），根据上游首帧图与数字资产图生成单镜头视频（字段：prompt, aspect, duration, resolution, generateAudio）",
        "- \"trim\"：视频裁剪节点（可选，字段：trimMode=\"manual\"|\"ai\", trimStart, trimEnd, prompt=裁剪要求）。当某个分镜是短转场/空镜/节奏快切（例如只需 1.5~2.5 秒）时，可在对应 video 与 merge 之间串接 1 个 trim 节点进行精准裁剪。",
        "- \"merge\"：视频合成节点，将所有上游分镜 video/trim 节点按顺序拼接成一条完整成片 MP4（字段：title, aspect）",
        "",
        "【仅视频工作流适用的分层架构规范（column 0 → 5，从左到右清晰流动）】：",
        "- column 0：1 个总览与视觉风格锚点 `note` 节点（总结全片画风、光影、人物一致性描述词）。",
        "- column 1：【数字资产盘点层】仔细阅读脚本与参考风格，提炼出片中反复出现的核心数字资产（如「数字资产 · 主角定妆」「数字资产 · 核心场景」「数字资产 · 关键道具」），每个核心资产建 1 个 `image` 节点（通常 2~4 个），写出高度具体的中文生图提示词，并把 column 0 的风格锚点连线到这些资产节点。",
        "- column 2：【镜头首帧画面层】严格 1:1 完整保留用户脚本中的所有分镜镜头（脚本有 7 个分镜就建 7 个镜头，有 9 个就建 9 个，严禁擅自删减或合并分镜！），为每个镜头建 1 个 `image` 节点（如「镜头一 · 首帧画面」），把该镜头出场的人物/场景/道具数字资产节点精准连线到对应首帧节点，并写好该镜头的首帧生图提示词。",
        "- column 3：【AI 视频生成层】为每个镜头配 1 个 `video` 节点（如「镜头一 · 3s视频」），由对应镜头首帧图连线驱动（系统运行时会自动一并携带该首帧图关联的数字资产图发送给 Wan 3.0 保证角色场景统一！）；按脚本该分镜的实际秒数填写精确整数 duration（Wan 3.0 支持 2~15 秒，请按需填 2/3/4/5/6/8/10，不要全部写死 5 秒！），写入专业运镜、动作与音效/台词提示词、resolution（\"720p\" 或 \"1080p\"）、aspect 与 generateAudio。",
        "- column 4：【视频裁剪层（按需）】若某些镜头需要精确到小数秒或只需要某段精华动作（如 1.5s 转场），在对应 video 后串联 `trim` 节点（填写 trimStart/trimEnd 或自然语言 prompt 裁剪要求）；无需裁剪的镜头直接从 column 3 连到 column 5 的 `merge`。",
        "- column 5：【成片合成输出层】只要工作流包含视频生成节点，必须在末尾放置 1 个 `merge` 节点（如「完整成片合成」），把全部最终镜头的 `trim` 或 `video` 节点按顺序全部连线到该 `merge` 节点，实现端到端闭环！",
        "如果用户明确只做图片/套图工作流，则不需要 `video`、`trim` 和 `merge` 节点。",
        "",
        "严格输出单个合法 JSON 对象，不要包含任何 Markdown 代码块包裹或多余解释文字：",
        "{",
        "  \"canvasName\": \"简短中文画布标题\",",
        "  \"summary\": \"一句话说明本次自动搭建的工作流结构（含完整分镜数与总时长估算）\",",
        "  \"nodes\": [",
        "    { \"id\": \"n1\", \"type\": \"note\", \"column\": 0, \"title\": \"...\", \"content\": \"...\" },",
        "    { \"id\": \"n2\", \"type\": \"image\", \"column\": 1, \"title\": \"...\", \"prompt\": \"...\", \"aspect\": \"9:16\" },",
        "    { \"id\": \"n3\", \"type\": \"video\", \"column\": 3, \"title\": \"...\", \"prompt\": \"...\", \"aspect\": \"9:16\", \"duration\": 3, \"resolution\": \"720p\", \"generateAudio\": true },",
        "    { \"id\": \"n4\", \"type\": \"merge\", \"column\": 5, \"title\": \"完整成片合成\", \"aspect\": \"9:16\" }",
        "  ],",
        "  \"edges\": [",
        "    { \"source\": \"n1\", \"target\": \"n2\" },",
        "    { \"source\": \"n3\", \"target\": \"n4\" }",
        "  ]",
        "}",
    ]
    .join("\n");

    let system = match mode {
        "poster" => format!("只搭建海报拼装流。{POSTER_RULES} 输出单个 JSON 对象，含 canvasName、summary、nodes、edges。节点包含 id、type、title、column、content 或 prompt、aspect 及可选拼装参数，连线包含 source 和 target。"),
        "video" => format!("{system}\n本次指定短视频模式，按视频规则规划。"),
        _ => format!("{system}\n按用户目标自动判断模式。海报和图文封面必须按海报规则，忽略视频示例。"),
    };
    let mut user_blocks = Vec::new();
    user_blocks.push(format!("默认画面比例建议：{default_aspect}"));
    if !instruction.is_empty() {
        user_blocks.push(format!("【用户搭建目标】\n{instruction}"));
    } else {
        user_blocks.push("【用户搭建目标】\n请按指定模式和导入的素材搭建工作流。".into());
    }
    if let Some(style) = style_analysis.as_deref() {
        user_blocks.push(format!("【视觉模型从参考图/视频截图提取的风格锚点】\n{style}"));
    } else if has_images {
        user_blocks.push(format!(
            "【用户已上传 {} 张参考图/视频截图】\n（未启用视觉自动分析，请结合参考图文件名与脚本规划风格并保留参考图节点连接。）",
            req.images.len()
        ));
    }
    for (idx, item) in req.texts.iter().enumerate() {
        let body = item.content.trim();
        if !body.is_empty() {
            let truncated: String = body.chars().take(4500).collect();
            user_blocks.push(format!("【导入文字素材 {}：{}】\n{}", idx + 1, item.title.trim(), truncated));
        }
    }

    let r = ai_proxy::generate_text(Some(&system), &user_blocks.join("\n\n"), Some(0.45)).await?;
    let json_slice = extract_json_object(&r.text)
        .ok_or_else(|| "AI 返回的工作流结构未能解析为 JSON，请重试或精简指令".to_string())?;
    let plan: RawPlanOutput = serde_json::from_str(json_slice)
        .map_err(|e| format!("AI 工作流 JSON 解析失败：{e}"))?;

    if plan.nodes.is_empty() {
        return Err("AI 未生成任何画布节点，请补充需求后重试".into());
    }

    let (final_nodes, final_edges) = build_graph(
        plan.nodes, plan.edges, mode, default_aspect, &req.images, style_analysis.as_deref(), &[],
    )?;
    Ok(CanvasAiPlanResp {
        canvas_name: plan
            .canvas_name
            .filter(|s| !s.trim().is_empty())
            .unwrap_or_else(|| "AI 自动搭建工作流".into()),
        summary: plan
            .summary
            .filter(|s| !s.trim().is_empty())
            .unwrap_or_else(|| format!("已自动生成 {} 个节点与 {} 条连线。", final_nodes.len(), final_edges.len())),
        style_analysis,
        model: r.model,
        nodes: final_nodes,
        edges: final_edges,
    })
}

fn build_graph(
    mut nodes: Vec<RawPlanNode>,
    mut edges: Vec<RawPlanEdge>,
    mode: &str,
    default_aspect: &str,
    images: &[PlanImageInput],
    style_analysis: Option<&str>,
    existing: &[ExistingNodeSummary],
) -> Result<(Vec<Value>, Vec<Value>), String> {
    for n in &mut nodes {
        n.kind = n.kind.trim().to_owned();
    }
    let has_video = mode != "poster"
        && nodes
            .iter()
            .any(|n| matches!(n.kind.as_str(), "video" | "trim"));
    let poster = mode == "poster"
        || (mode == "auto"
            && !has_video
            && nodes.iter().any(|n| n.kind == "compose")
            && !edges.iter().any(|e| {
                nodes
                    .iter()
                    .any(|n| n.kind == "compose" && n.id == e.source)
            }));
    nodes.retain(|n| {
        !(poster && matches!(n.kind.as_str(), "video" | "trim")) && (has_video || n.kind != "merge")
    });
    if nodes.is_empty() && images.is_empty() {
        return Err("工作流缺少可用节点".into());
    }
    let mut seen = HashSet::new();
    if nodes
        .iter()
        .any(|n| n.id.trim().is_empty() || !seen.insert(n.id.clone()))
    {
        return Err("节点 id 为空或重复，请重新生成".into());
    }
    if poster && !nodes.iter().any(|n| n.kind == "compose") {
        nodes.push(RawPlanNode {
            id: uuid::Uuid::new_v4().to_string(),
            kind: "compose".into(),
            title: "图片拼装".into(),
            ..Default::default()
        });
    }
    let outputs: HashSet<_> = nodes
        .iter()
        .filter(|n| n.kind == "compose")
        .map(|n| n.id.clone())
        .collect();
    if poster {
        for node in &mut nodes {
            if node.column.is_none() && matches!(node.kind.as_str(), "note" | "image")
                && (node.title.contains("风格") || node.title.contains("参考") || node.title.contains("总览"))
            {
                node.column = Some(0);
            }
        }
        let assets: Vec<_> = nodes
            .iter()
            .filter(|n| matches!(n.kind.as_str(), "image" | "note" | "text"))
            .collect();
        if assets.is_empty() && images.is_empty() {
            return Err("海报缺少图片或文案素材".into());
        }
        let is_anchor = |n: &RawPlanNode| {
            n.column == Some(0)
                && (n.title.contains("风格")
                    || n.title.contains("参考")
                    || n.title.contains("总览")
                    || edges
                        .iter()
                        .any(|e| e.source == n.id && !outputs.contains(&e.target)))
        };
        let anchors: HashSet<_> = assets
            .iter()
            .filter(|n| is_anchor(n))
            .map(|n| &n.id)
            .collect();
        let has_layers = assets.len() > anchors.len();
        let rank = |id: &str| {
            nodes.iter().find(|n| n.id == id).map(|n| {
                if n.kind == "compose" {
                    2
                } else if n.column == Some(0) {
                    0
                } else {
                    1
                }
            })
        };
        if existing.is_empty() {
            edges
                .retain(|e| matches!((rank(&e.source), rank(&e.target)), (Some(a),Some(b)) if a<b));
        }
        for target in &outputs {
            if !edges.iter().any(|e| &e.target == target) {
                for src in &assets {
                    if has_layers && anchors.contains(&src.id) {
                        continue;
                    }
                    edges.push(RawPlanEdge {
                        source: src.id.clone(),
                        target: target.clone(),
                    });
                }
            }
        }
    }
    // 把用户上传的参考截图/视频关键帧挂入 column 0，并对所有节点做零重叠分层排版
    let prefix = format!("ai_{}", &uuid::Uuid::new_v4().simple().to_string()[..6]);
    let mut id_map: HashMap<String, String> = HashMap::new();
    let mut col_nodes: HashMap<usize, Vec<(String, String, Value)>> = HashMap::new();
    let mut ref_node_ids: Vec<String> = Vec::new();
    let mut asset_node_ids: Vec<String> = Vec::new();
    let mut video_node_ids: Vec<String> = Vec::new();
    let mut trim_node_ids: Vec<String> = Vec::new();
    let mut merge_node_id: Option<String> = None;

    // 视频沿用原有的两张参考图，海报保留弹窗选中的全部参考图。
    for (idx, img) in images.iter().take(if poster { 6 } else { 2 }).enumerate() {
        let nid = format!("{prefix}_ref_{}", idx + 1);
        ref_node_ids.push(nid.clone());
        let data = json!({
            "title": format!("参考风格图 · {}", img.name.trim()),
            "prompt": style_analysis.unwrap_or_default(),
            "aspect": default_aspect,
            "imageUrl": img.data_url,
        });
        col_nodes
            .entry(0)
            .or_default()
            .push((nid, "image".into(), data));
    }

    for (idx, raw) in nodes.iter().enumerate() {
        let kind = match raw.kind.trim() {
            "note" | "text" | "image" | "compose" | "video" | "trim" | "merge" => {
                raw.kind.trim().to_string()
            }
            _ => "note".to_string(),
        };
        let nid = if existing.iter().any(|n| n.id == raw.id && n.kind == kind) {
            raw.id.clone()
        } else {
            format!("{prefix}_{}_{}", kind, idx + 1)
        };
        id_map.insert(raw.id.clone(), nid.clone());
        let col = if poster {
            match kind.as_str() {
                "compose" => 2,
                "note" | "image"
                    if raw.column == Some(0)
                        && !edges
                            .iter()
                            .any(|e| e.source == raw.id && outputs.contains(&e.target)) =>
                {
                    0
                }
                _ => 1,
            }
        } else {
            raw.column
                .unwrap_or_else(|| default_column_for_kind(&kind, &raw.title))
                .min(5)
        };
        if col == 1 && kind == "image" {
            asset_node_ids.push(nid.clone());
        }
        if kind == "video" {
            video_node_ids.push(nid.clone());
        }
        if kind == "trim" {
            trim_node_ids.push(nid.clone());
        }
        if kind == "merge" && merge_node_id.is_none() {
            merge_node_id = Some(nid.clone());
        }
        let aspect = raw
            .aspect
            .as_deref()
            .filter(|s| matches!(*s, "16:9" | "9:16" | "1:1" | "4:3" | "3:4"))
            .unwrap_or(default_aspect);
        let data = match kind.as_str() {
            "note" => json!({
                "title": raw.title,
                "content": raw.content.clone().or_else(|| raw.prompt.clone()).unwrap_or_default(),
            }),
            "text" => json!({
                "title": raw.title,
                "prompt": raw.prompt.clone().unwrap_or_default(),
                "output": raw.output.clone().or_else(|| raw.content.clone()).unwrap_or_default(),
            }),
            "image" => json!({
                "title": raw.title,
                "prompt": raw.prompt.clone().or_else(|| raw.content.clone()).unwrap_or_default(),
                "aspect": aspect,
                "imageUrl": "",
            }),
            "compose" => json!({
                "title": raw.title,
                "composePreset": raw.compose_preset.as_deref().or_else(|| {
                    if existing.iter().any(|n| n.id == raw.id) || raw.compose_width.is_some() || raw.compose_height.is_some() { None } else { Some(aspect) }
                }),
                "composeWidth": raw.compose_width,
                "composeHeight": raw.compose_height,
                "composeBgColor": raw.compose_bg_color,
                "composeLayers": raw.compose_layers,
            }),
            "video" => json!({
                "title": raw.title,
                "prompt": raw.prompt.clone().or_else(|| raw.content.clone()).unwrap_or_default(),
                "aspect": aspect,
                "duration": raw.duration.unwrap_or(5).clamp(2, 30),
                "resolution": raw.resolution.as_deref().unwrap_or("720p"),
                "generateAudio": raw.generate_audio.unwrap_or(true),
            }),
            "trim" => json!({
                "title": raw.title,
                "prompt": raw.prompt.clone().or_else(|| raw.content.clone()).unwrap_or_default(),
                "trimMode": raw.trim_mode.as_deref().unwrap_or(if raw.prompt.as_deref().map(str::trim).filter(|s| !s.is_empty()).is_some() { "ai" } else { "manual" }),
                "trimStart": raw.trim_start.unwrap_or(0.0),
                "trimEnd": raw.trim_end.unwrap_or(3.0),
            }),
            "merge" => json!({
                "title": raw.title,
                "aspect": aspect,
                "transition": "cut",
            }),
            _ => json!({ "title": raw.title }),
        };
        col_nodes.entry(col).or_default().push((nid, kind, data));
    }

    // 兜底闭环：只要搭建出了分镜视频节点但 AI 未建 merge 节点，自动补挂一个「完整成片合成」节点
    if (!video_node_ids.is_empty() || !trim_node_ids.is_empty()) && merge_node_id.is_none() {
        let mid = format!("{prefix}_merge_final");
        let merge_title = "完整成片合成";
        col_nodes.entry(5).or_default().push((
            mid.clone(),
            "merge".into(),
            json!({
                "title": merge_title,
                "aspect": default_aspect,
                "transition": "cut",
            }),
        ));
        merge_node_id = Some(mid);
    }

    // 计算无重叠坐标（若最后一列仅有 1 个 merge 节点，自动按视频列纵向居中）
    let mut final_nodes: Vec<Value> = Vec::new();
    let mut cols: Vec<usize> = col_nodes.keys().copied().collect();
    cols.sort_unstable();
    let col_gap = 400.0;
    let row_gap = 36.0;
    let max_col_height: f64 = cols
        .iter()
        .map(|c| {
            let items = &col_nodes[c];
            items
                .iter()
                .map(|(_, k, _)| est_node_height(k))
                .sum::<f64>()
                + row_gap * (items.len().saturating_sub(1) as f64)
        })
        .fold(0.0, f64::max);

    for (ci, col_idx) in cols.iter().enumerate() {
        let items = &col_nodes[col_idx];
        let col_height: f64 = items
            .iter()
            .map(|(_, k, _)| est_node_height(k))
            .sum::<f64>()
            + row_gap * (items.len().saturating_sub(1) as f64);
        let mut cursor_y =
            if items.len() == 1 && items[0].1 == "merge" && max_col_height > col_height {
                60.0 + (max_col_height - col_height) / 2.0
            } else {
                60.0
            };
        let x = 50.0 + (if poster { *col_idx } else { ci } as f64) * col_gap;
        for (nid, kind, data) in items {
            let mut data = data.clone();
            if kind == "compose" {
                if let Some(layers) = data.get_mut("composeLayers").and_then(Value::as_array_mut) {
                    layers.retain_mut(|layer| {
                        let Some(mapped) =
                            layer["sourceNodeId"].as_str().and_then(|id| id_map.get(id))
                        else {
                            return false;
                        };
                        layer["sourceNodeId"] = json!(mapped);
                        true
                    });
                }
            }
            final_nodes.push(json!({
                "id": nid,
                "type": kind,
                "position": { "x": x, "y": cursor_y },
                "data": data,
            }));
            cursor_y += est_node_height(kind) + row_gap;
        }
    }

    // 构建合法连线并去重
    let mut edge_seen: HashSet<(String, String)> = HashSet::new();
    let mut final_edges: Vec<Value> = Vec::new();
    let mut push_edge = |src: String, tgt: String| {
        if src == tgt {
            return;
        }
        if edge_seen.insert((src.clone(), tgt.clone())) {
            let eid = format!("{prefix}_e_{}", final_edges.len() + 1);
            final_edges.push(json!({
                "id": eid,
                "source": src,
                "target": tgt,
                "animated": false,
            }));
        }
    };

    for e in &edges {
        if let (Some(src), Some(tgt)) = (id_map.get(&e.source), id_map.get(&e.target)) {
            push_edge(src.clone(), tgt.clone());
        }
    }
    if poster && asset_node_ids.is_empty() {
        for output in &outputs {
            if let Some(target) = id_map.get(output) {
                for src in &ref_node_ids {
                    push_edge(src.clone(), target.clone());
                }
            }
        }
    }
    // 将用户上传的参考截图自动连线至第 1 列数字资产节点（方便图生图保持统一风格）
    if !ref_node_ids.is_empty() && !asset_node_ids.is_empty() {
        for reference in ref_node_ids
            .iter()
            .take(if poster { ref_node_ids.len() } else { 1 })
        {
            for aid in &asset_node_ids {
                push_edge(reference.clone(), aid.clone());
            }
        }
    }
    // 确保全部最终分镜（已走 trim 的连 trim，未走 trim 的连 video）全部连线汇入成片合成 merge 节点
    if let Some(mid) = merge_node_id {
        let trim_set: HashSet<&String> = trim_node_ids.iter().collect();
        let trimmed_sources: HashSet<String> = edges
            .iter()
            .filter_map(|e| Some((id_map.get(&e.source)?, id_map.get(&e.target)?)))
            .filter(|(_, tgt)| trim_set.contains(*tgt))
            .map(|(src, _)| src.clone())
            .collect();
        for tid in &trim_node_ids {
            push_edge(tid.clone(), mid.clone());
        }
        for vid in &video_node_ids {
            if !trimmed_sources.contains(vid) {
                push_edge(vid.clone(), mid.clone());
            }
        }
    }

    Ok((final_nodes, final_edges))
}

// ═══════════════════════════════════════════════════════════════════════════
// AI 优化当前画布：在现有节点与连线基础上增删改（保留未删除节点的原 id 以保留已生成资产）
// ═══════════════════════════════════════════════════════════════════════════

#[derive(Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ExistingNodeSummary {
    pub compose_preset: Option<String>,
    pub compose_width: Option<u32>,
    pub compose_height: Option<u32>,
    pub compose_layer_count: Option<usize>,
    pub id: String,
    #[serde(rename = "type")]
    pub kind: String,
    pub title: String,
    #[serde(default)]
    pub content: Option<String>,
    #[serde(default)]
    pub prompt: Option<String>,
    #[serde(default)]
    pub output: Option<String>,
    #[serde(default)]
    pub aspect: Option<String>,
    #[serde(default)]
    pub duration: Option<u32>,
    #[serde(default)]
    pub resolution: Option<String>,
    #[serde(default)]
    pub generate_audio: Option<bool>,
    #[serde(default)]
    pub transition: Option<String>,
    #[serde(default)]
    pub has_media: bool,
}

#[derive(Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ExistingEdgeSummary {
    pub source: String,
    pub target: String,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CanvasAiOptimizeReq {
    pub canvas_name: String,
    pub instruction: String,
    #[serde(default)]
    pub nodes: Vec<ExistingNodeSummary>,
    #[serde(default)]
    pub edges: Vec<ExistingEdgeSummary>,
    #[serde(default)]
    pub aspect: Option<String>,
}

#[tauri::command]
pub async fn canvas_ai_optimize(req: CanvasAiOptimizeReq) -> Result<CanvasAiPlanResp, String> {
    let instruction = req.instruction.trim();
    if instruction.is_empty() {
        return Err("请填写对当前画布的修改意见".into());
    }
    if req.nodes.is_empty() {
        return Err("当前画布为空，请先搭建工作流或使用上方的自动搭建".into());
    }

    let default_aspect = req
        .aspect
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or("9:16");

    let system = [
        "你是海报设计师、视频导演与节点式工作流架构师。用户已经有一套正在使用的画布工作流，现在希望你在【现有画布的基础上】根据用户的修改意见进行精准增删改。",
        "画布支持 7 种节点 type：\"note\" | \"text\" | \"image\" | \"compose\" | \"video\" | \"trim\" | \"merge\"。",
        POSTER_RULES,
        "原有 compose 保留 id，可增删改独立图层和连线。仅输出明确要求调整的拼装字段，未修改的坐标和样式省略。保留所有未要求删除的节点与边。",
        "【增量修改核心铁律】：",
        "1. 仔细对照现有节点清单与现有连线，只按用户要求做必要的修改、新增或删除，不要无故推倒重来。",
        "2. 凡是保留下来的原有节点（哪怕只是微调了提示词或标题），【必须原样保留它原来的 id】，这样系统会自动保留该节点已生成好的图片/视频产物！",
        "3. 新增加的节点使用新的短 id（如 new_img_1、new_vid_1、new_trim_1），并给出合理的 column（0=总览/参考, 1=数字资产定妆, 2=镜头首帧, 3=AI视频, 4=视频裁剪trim, 5=成片合成merge）。",
        "4. 视频节点 duration 支持 2~15 秒任意整数；若某镜头只需极短片段（如 1.5~2.5s 转场），可在 video 和 merge 之间串入 trim 节点。",
        "5. 若画布中存在 video/trim 节点，必须确保最终输出节点为 column 5 的 merge（视频合成）节点，且所有最终分镜（已走 trim 的连 trim，未走 trim 的连 video）全部连线指向该 merge 节点。",
        "6. 若用户要求删除某个镜头/节点，直接从 nodes 和 edges 中移除即可。",
        "",
        "严格输出单个合法 JSON 对象，不要包含任何 Markdown 代码块包裹或多余解释文字：",
        "{",
        "  \"canvasName\": \"画布名称（无须改名则沿用原名）\",",
        "  \"summary\": \"一句话说明本次对当前画布做了哪些具体调整\",",
        "  \"nodes\": [",
        "    { \"id\": \"保留原id或新id\", \"type\": \"note|text|image|compose|video|trim|merge\", \"column\": 0, \"title\": \"...\", \"content\": \"...\", \"prompt\": \"...\", \"aspect\": \"9:16\", \"duration\": 4, \"resolution\": \"720p\", \"generateAudio\": true, \"trimMode\": \"manual\", \"trimStart\": 0, \"trimEnd\": 2.5 }",
        "  ],",
        "  \"edges\": [",
        "    { \"source\": \"节点id\", \"target\": \"节点id\" }",
        "  ]",
        "}",
    ]
    .join("\n");

    let current_graph_json = serde_json::to_string_pretty(&json!({
        "canvasName": req.canvas_name,
        "nodes": req.nodes,
        "edges": req.edges,
    }))
    .unwrap_or_default();

    let current_graph_json = regex::Regex::new(r"(?i)data:image/[^,\s]+;base64,[A-Za-z0-9+/=]+")
        .map_err(|e| e.to_string())?
        .replace_all(&current_graph_json, "[图片]");
    let user = format!(
        "【当前画布结构（JSON）】\n{current_graph_json}\n\n【用户的优化修改意见】\n{instruction}"
    );

    let r = ai_proxy::generate_text(Some(&system), &user, Some(0.35)).await?;
    let json_slice = extract_json_object(&r.text)
        .ok_or_else(|| "AI 返回的优化结果未能解析为 JSON，请重试或换一种描述".to_string())?;
    let plan: RawPlanOutput = serde_json::from_str(json_slice)
        .map_err(|e| format!("AI 优化 JSON 解析失败：{e}"))?;

    if plan.nodes.is_empty() {
        return Err("AI 优化后未返回任何节点，已取消覆盖当前画布".into());
    }

    let (final_nodes, final_edges) = build_graph(
        plan.nodes, plan.edges, "auto", default_aspect, &[], None, &req.nodes,
    )?;

    Ok(CanvasAiPlanResp {
        canvas_name: plan
            .canvas_name
            .filter(|s| !s.trim().is_empty())
            .unwrap_or(req.canvas_name),
        summary: plan
            .summary
            .filter(|s| !s.trim().is_empty())
            .unwrap_or_else(|| format!("已按要求优化当前画布（{} 个节点，{} 条连线）。", final_nodes.len(), final_edges.len())),
        style_analysis: None,
        model: r.model,
        nodes: final_nodes,
        edges: final_edges,
    })
}

// ═══════════════════════════════════════════════════════════════════════════
// 画布视频裁剪节点：支持手动精确秒数裁剪 & AI 抽帧按要求智能裁剪（本地 FFmpeg）
// ═══════════════════════════════════════════════════════════════════════════

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CanvasTrimVideoReq {
    pub video_url: String,
    #[serde(default)]
    pub mode: Option<String>, // "manual" | "ai"
    #[serde(default)]
    pub start_sec: Option<f64>,
    #[serde(default)]
    pub end_sec: Option<f64>,
    #[serde(default)]
    pub instruction: Option<String>,
    #[serde(default)]
    pub output_name: Option<String>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CanvasTrimVideoResp {
    pub local_path: String,
    pub file_name: String,
    pub file_size: u64,
    pub start_sec: f64,
    pub end_sec: f64,
    pub duration_sec: f64,
    pub original_duration_sec: f64,
    pub reason: String,
}

fn try_parse_explicit_trim_range(instruction: &str, total: f64) -> Option<(f64, f64, String)> {
    let text = instruction.trim();
    if text.is_empty() {
        return None;
    }
    // 1. 显式区间：「1.5~4秒」「1到3.5秒」「0.5-3.0s」
    if let Ok(re_range) = regex::Regex::new(r"(\d+(?:\.\d+)?)\s*(?:s|秒)?\s*(?:~|～|-|—|到|至)\s*(\d+(?:\.\d+)?)\s*(?:s|秒)?") {
        if let Some(cap) = re_range.captures(text) {
            if let (Ok(a), Ok(b)) = (cap[1].parse::<f64>(), cap[2].parse::<f64>()) {
                if b > a + 0.2 {
                    return Some((a, b, format!("按指令精确截取 {a:.1}s ~ {b:.1}s")));
                }
            }
        }
    }
    // 2. 保留前 N 秒 / 只要前 N 秒
    if let Ok(re_head) = regex::Regex::new(r"(?:保留|截取|只要|取|留)\s*前\s*(\d+(?:\.\d+)?)\s*(?:s|秒)") {
        if let Some(cap) = re_head.captures(text) {
            if let Ok(d) = cap[1].parse::<f64>() {
                if d >= 0.4 {
                    return Some((0.0, d.min(total), format!("按指令保留前 {d:.1} 秒")));
                }
            }
        }
    }
    // 3. 保留后/最后 N 秒
    if let Ok(re_tail) = regex::Regex::new(r"(?:保留|截取|只要|取|留)\s*(?:最后|后|末尾)\s*(\d+(?:\.\d+)?)\s*(?:s|秒)") {
        if let Some(cap) = re_tail.captures(text) {
            if let Ok(d) = cap[1].parse::<f64>() {
                if d >= 0.4 {
                    let st = (total - d).max(0.0);
                    return Some((st, total, format!("按指令保留末尾 {d:.1} 秒（{st:.1}s ~ {total:.1}s）")));
                }
            }
        }
    }
    // 4. 去掉前 N 秒（若没有同时指定结束）
    if let Ok(re_drop_head) = regex::Regex::new(r"(?:去掉|裁掉|删掉|跳过)\s*(?:前|开头)\s*(\d+(?:\.\d+)?)\s*(?:s|秒)") {
        if let Some(cap) = re_drop_head.captures(text) {
            if let Ok(d) = cap[1].parse::<f64>() {
                if d > 0.0 && d + 0.4 < total {
                    return Some((d, total, format!("按指令去掉开头 {d:.1} 秒（保留 {d:.1}s ~ {total:.1}s）")));
                }
            }
        }
    }
    None
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct AiTrimDecision {
    start_sec: f64,
    end_sec: f64,
    #[serde(default)]
    reason: Option<String>,
}

#[tauri::command]
pub async fn canvas_trim_video(req: CanvasTrimVideoReq) -> Result<CanvasTrimVideoResp, String> {
    let url = req.video_url.trim();
    if url.is_empty() {
        return Err("请先连接已生成视频的上游节点".into());
    }
    let ffmpeg = crate::downloader::source_store::find_ffmpeg_path()
        .ok_or_else(|| "未检测到本机 FFmpeg，无法裁剪视频。请先安装 FFmpeg（macOS 可运行 brew install ffmpeg）后重试。".to_string())?;

    let run_id = uuid::Uuid::new_v4().simple().to_string();
    let work_dir = std::env::temp_dir().join(format!("nmw_canvas_trim_{}", &run_id[..10]));
    std::fs::create_dir_all(&work_dir).map_err(|e| format!("创建临时裁剪目录失败：{e}"))?;

    let trim_result: Result<CanvasTrimVideoResp, String> = async {
        let raw_path = work_dir.join("source.mp4");
        if url.starts_with("http://") || url.starts_with("https://") {
            ai_proxy::download_video_to_path(url, &raw_path.to_string_lossy())
                .await
                .map_err(|e| format!("下载上游视频失败：{e}"))?;
        } else {
            let local = url.strip_prefix("file://").unwrap_or(url);
            let src = std::path::Path::new(local);
            if !src.exists() {
                return Err("上游本地视频文件不存在".into());
            }
            std::fs::copy(src, &raw_path).map_err(|e| format!("复制上游视频失败：{e}"))?;
        }

        let (has_audio, total_dur) = probe_video_info(&ffmpeg, &raw_path).await;
        let mode = req.mode.as_deref().unwrap_or("manual").trim().to_lowercase();
        let instruction = req.instruction.as_deref().unwrap_or("").trim();

        let (mut start_sec, mut end_sec, reason) = if mode == "ai" && !instruction.is_empty() {
            if let Some(parsed) = try_parse_explicit_trim_range(instruction, total_dur) {
                parsed
            } else {
                // 抽取最多 6 帧关键画面交给视觉 AI 判断最佳起止秒数
                let frame_count = 6usize;
                let mut parts: Vec<VisionPart> = Vec::new();
                let mut stamps: Vec<String> = Vec::new();
                for i in 0..frame_count {
                    let ts = if frame_count > 1 {
                        (total_dur * (i as f64) / ((frame_count - 1) as f64)).min((total_dur - 0.08).max(0.0))
                    } else {
                        0.0
                    };
                    let frame_path = work_dir.join(format!("frame_{i}.jpg"));
                    let ok = tokio::process::Command::new(&ffmpeg)
                        .arg("-y")
                        .arg("-hide_banner")
                        .arg("-loglevel")
                        .arg("error")
                        .arg("-ss")
                        .arg(format!("{ts:.2}"))
                        .arg("-i")
                        .arg(&raw_path)
                        .arg("-frames:v")
                        .arg("1")
                        .arg("-vf")
                        .arg("scale='min(720,iw)':-2")
                        .arg("-q:v")
                        .arg("4")
                        .arg(&frame_path)
                        .status()
                        .await
                        .map(|s| s.success())
                        .unwrap_or(false);
                    if ok {
                        if let Ok(bytes) = std::fs::read(&frame_path) {
                            if !bytes.is_empty() {
                                use base64::Engine;
                                let b64 = base64::engine::general_purpose::STANDARD.encode(&bytes);
                                parts.push(VisionPart {
                                    part_type: "image".into(),
                                    mime: Some("image/jpeg".to_string()),
                                    data: b64,
                                });
                                stamps.push(format!("第{}张={ts:.2}s", parts.len()));
                            }
                        }
                    }
                }

                let sys = "你是资深短视频剪辑师。请根据视频关键帧与用户的裁剪要求，精准给出要保留片段的起始秒(startSec)与结束秒(endSec)。严格输出单个合法 JSON 对象，不要附加任何解释或代码块：{\"startSec\": 0.0, \"endSec\": 3.0, \"reason\": \"一句话说明选取理由\"}";
                let prompt = format!(
                    "原视频总时长：{total_dur:.2} 秒。\n关键帧时间点：{}\n用户裁剪要求：{instruction}\n请给出最精准的 startSec 和 endSec（必须在 0 到 {total_dur:.2} 之间，且 endSec - startSec >= 0.5）。",
                    stamps.join("、")
                );

                let ai_text = if !parts.is_empty() {
                    match ai_proxy::recognize_media(CapId::VisionVideo, &parts, Some(&format!("{sys}\n\n{prompt}"))).await {
                        Ok(r) => r.text,
                        Err(_) => match ai_proxy::recognize_media(CapId::VisionImg, &parts, Some(&format!("{sys}\n\n{prompt}"))).await {
                            Ok(r) => r.text,
                            Err(_) => ai_proxy::generate_text(Some(sys), &prompt, Some(0.2)).await?.text,
                        },
                    }
                } else {
                    ai_proxy::generate_text(Some(sys), &prompt, Some(0.2)).await?.text
                };

                let slice = extract_json_object(&ai_text)
                    .ok_or_else(|| "AI 未能返回有效的裁剪时间区间，请改用「保留 0~3 秒」或手动指定秒数".to_string())?;
                let dec: AiTrimDecision = serde_json::from_str(slice)
                    .map_err(|e| format!("AI 裁剪区间解析失败：{e}"))?;
                (
                    dec.start_sec,
                    dec.end_sec,
                    dec.reason
                        .filter(|s| !s.trim().is_empty())
                        .unwrap_or_else(|| format!("AI 剪辑截取 {:.1}s ~ {:.1}s", dec.start_sec, dec.end_sec)),
                )
            }
        } else {
            let st = req.start_sec.unwrap_or(0.0);
            let ed = req.end_sec.unwrap_or(total_dur.min(3.0));
            (st, ed, format!("手动精确裁剪 {st:.1}s ~ {ed:.1}s"))
        };

        start_sec = start_sec.clamp(0.0, (total_dur - 0.4).max(0.0));
        end_sec = end_sec.clamp(start_sec + 0.4, total_dur);
        let duration_sec = (end_sec - start_sec).max(0.4);

        let exports_dir = crate::core::paths::resolve_app_data_dir()
            .map_err(|e| format!("解析应用数据目录失败：{e}"))?
            .join("canvas_exports");
        std::fs::create_dir_all(&exports_dir).map_err(|e| format!("创建导出目录失败：{e}"))?;

        let raw_name = req
            .output_name
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .unwrap_or("裁剪片段");
        let safe_name: String = raw_name
            .chars()
            .map(|c| {
                if c.is_alphanumeric() || ('\u{4e00}'..='\u{9fff}').contains(&c) || c == '-' || c == '_' {
                    c
                } else {
                    '_'
                }
            })
            .take(40)
            .collect();
        let ts_tag = chrono::Local::now().format("%Y%m%d_%H%M%S");
        let file_name = format!("{safe_name}_trim_{ts_tag}.mp4");
        let out_path = exports_dir.join(&file_name);

        let mut cmd = tokio::process::Command::new(&ffmpeg);
        cmd.arg("-y")
            .arg("-hide_banner")
            .arg("-loglevel")
            .arg("error")
            .arg("-i")
            .arg(&raw_path)
            .arg("-ss")
            .arg(format!("{start_sec:.3}"))
            .arg("-t")
            .arg(format!("{duration_sec:.3}"))
            .arg("-c:v")
            .arg("libx264")
            .arg("-preset")
            .arg("veryfast")
            .arg("-crf")
            .arg("19")
            .arg("-pix_fmt")
            .arg("yuv420p");
        if has_audio {
            cmd.arg("-c:a").arg("aac").arg("-b:a").arg("128k");
        } else {
            cmd.arg("-an");
        }
        cmd.arg("-movflags").arg("+faststart").arg(&out_path);

        let out = cmd
            .output()
            .await
            .map_err(|e| format!("启动 FFmpeg 裁剪失败：{e}"))?;
        if !out.status.success() {
            let err_text = String::from_utf8_lossy(&out.stderr);
            return Err(format!("FFmpeg 裁剪失败：{}", err_text.trim()));
        }

        let meta = std::fs::metadata(&out_path).map_err(|e| format!("读取裁剪成品失败：{e}"))?;
        logger::info(
            "video_trim",
            format!(
                "done mode={mode} start={start_sec:.2}s end={end_sec:.2}s orig={total_dur:.2}s size={} out={}",
                meta.len(),
                out_path.display()
            ),
        );
        Ok(CanvasTrimVideoResp {
            local_path: out_path.to_string_lossy().to_string(),
            file_name,
            file_size: meta.len(),
            start_sec,
            end_sec,
            duration_sec,
            original_duration_sec: total_dur,
            reason,
        })
    }
    .await;

    let _ = std::fs::remove_dir_all(&work_dir);
    trim_result
}

#[cfg(test)]
mod tests {
    use super::try_parse_explicit_trim_range;

    #[test]
    fn parse_explicit_trim_instructions() {
        let (s, e, _) = try_parse_explicit_trim_range("保留 1.2~3.5 秒", 5.0).unwrap();
        assert!((s - 1.2).abs() < 1e-6 && (e - 3.5).abs() < 1e-6);

        let (s, e, _) = try_parse_explicit_trim_range("只保留前2.5秒", 5.0).unwrap();
        assert!((s - 0.0).abs() < 1e-6 && (e - 2.5).abs() < 1e-6);

        let (s, e, _) = try_parse_explicit_trim_range("去掉开头1秒", 5.0).unwrap();
        assert!((s - 1.0).abs() < 1e-6 && (e - 5.0).abs() < 1e-6);

        let (s, e, _) = try_parse_explicit_trim_range("保留最后 2 秒", 5.0).unwrap();
        assert!((s - 3.0).abs() < 1e-6 && (e - 5.0).abs() < 1e-6);
    }
}

fn parse_asset(
    url: &str,
    ext: Option<&str>,
    prefix: Option<&str>,
) -> Result<(String, Vec<u8>), String> {
    use base64::Engine;
    let (header, data) = url.split_once(',').ok_or("缺少图片数据")?;
    let mime = match header {
        "data:image/png;base64" => "png",
        "data:image/jpeg;base64" | "data:image/jpg;base64" => "jpg",
        "data:image/webp;base64" => "webp",
        _ => return Err("不支持的图片格式".into()),
    };
    let suffix = ext.unwrap_or(mime);
    if suffix != mime && !(mime == "jpg" && suffix == "jpeg") {
        return Err("图片扩展名与格式不符".into());
    }
    let bytes = base64::engine::general_purpose::STANDARD
        .decode(data)
        .map_err(|_| "无效的 Base64 图片")?;
    let valid = match mime {
        "png" => bytes.starts_with(b"\x89PNG\r\n\x1a\n"),
        "jpg" => bytes.starts_with(&[0xff, 0xd8, 0xff]),
        _ => bytes.starts_with(b"RIFF") && bytes.get(8..12) == Some(b"WEBP"),
    };
    if !valid {
        return Err("图片头与格式不符".into());
    }
    let name: String = prefix
        .unwrap_or_default()
        .chars()
        .filter(|c| c.is_alphanumeric() || matches!(c, '_' | '-'))
        .take(40)
        .collect();
    let name = if name.is_empty() { "compose" } else { &name };
    let ts = chrono::Utc::now().timestamp_millis();
    Ok((
        format!("{name}_{ts}_{}.{suffix}", uuid::Uuid::new_v4().simple()),
        bytes,
    ))
}

#[tauri::command]
pub async fn canvas_save_asset(
    data_url: String,
    ext: Option<String>,
    prefix: Option<String>,
) -> Result<Value, String> {
    use std::io::Write;
    let (name, bytes) = parse_asset(&data_url, ext.as_deref(), prefix.as_deref())?;
    let dir = crate::core::paths::resolve_app_data_dir()
        .map_err(|e| e.to_string())?
        .join("canvas_assets");
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    if dir.is_symlink() {
        return Err("素材目录不能是符号链接".into());
    }
    let path = dir.join(&name);
    let temp = path.with_extension("tmp");
    let mut file = std::fs::File::create_new(&temp).map_err(|e| e.to_string())?;
    let written = file.write_all(&bytes).and_then(|_| file.sync_all());
    drop(file);
    if let Err(e) = written.and_then(|_| std::fs::rename(&temp, &path)) {
        let _ = std::fs::remove_file(temp);
        return Err(format!("图片写入失败：{e}"));
    }
    Ok(json!({"localPath": path, "fileName": name, "sizeBytes": bytes.len()}))
}

#[cfg(test)]
mod asset_tests {
    use super::parse_asset;
    const PNG: &str = "data:image/png;base64,iVBORw0KGgo=";

    #[test]
    fn safe_asset_names() {
        let (name, bytes) = parse_asset(PNG, None, Some("../../海报\\:")).unwrap();
        assert!(name.starts_with("海报_") && name.ends_with(".png"));
        assert_eq!(std::path::Path::new(&name).components().count(), 1);
        assert_eq!(bytes.len(), 8);
        for ext in ["../png", "jpg", "png.exe", "/tmp"] {
            assert!(parse_asset(PNG, Some(ext), None).is_err());
        }
    }

    #[test]
    fn validates_asset_formats() {
        for mime in ["jpg", "jpeg"] {
            assert!(
                parse_asset(&format!("data:image/{mime};base64,/9j/"), Some(mime), None).is_ok()
            );
        }
        assert!(parse_asset("data:image/webp;base64,UklGRgAAAABXRUJQ", None, None).is_ok());
        for bad in [
            "",
            "data:image/png;base64,",
            "data:image/png;base64,!",
            "data:image/png;base64,/9j/",
            "data:image/svg+xml;base64,/9j/",
        ] {
            assert!(parse_asset(bad, None, None).is_err());
        }
    }
}

#[cfg(test)]
mod plan_tests {
    use super::*;

    fn graph(mode: &str, input: Value) -> (Vec<Value>, Vec<Value>) {
        let p: RawPlanOutput = serde_json::from_value(input).unwrap();
        build_graph(p.nodes, p.edges, mode, "3:4", &[], None, &[]).unwrap()
    }

    #[test]
    fn poster_fallback_columns_and_connections() {
        let req: CanvasAiPlanReq =
            serde_json::from_value(json!({"instruction":"封面","workflowMode":"poster"})).unwrap();
        let (nodes, edges) = graph(
            req.workflow_mode.as_deref().unwrap(),
            json!({"nodes":[
            {"id":"s","type":"note","title":"风格","column":0},
            {"id":"a","type":"image","title":"背景","column":4},
            {"id":"b","type":"text","title":"标题"},
            {"id":"v","type":"video","title":"视频"},
            {"id":"m","type":"merge","title":"成片"}
        ],"edges":[{"source":"s","target":"a"}]}),
        );
        assert_eq!(nodes.len(), 4);
        assert_eq!(nodes[3]["type"], "compose");
        assert_eq!(nodes[3]["data"]["composePreset"], "3:4");
        for (n, x) in nodes.iter().zip([50., 450., 450., 850.]) {
            assert_eq!(n["position"]["x"], x);
        }
        assert_eq!(
            edges
                .iter()
                .filter(|e| e["target"] == nodes[3]["id"])
                .count(),
            2
        );
        assert!(!nodes.iter().any(|n| n["type"] == "merge"));
    }

    #[test]
    fn auto_series_remaps_layer_ids() {
        let (nodes, edges) = graph(
            "auto",
            json!({"nodes":[
            {"id":"a","type":"image","title":"背景"},
            {"id":"b","type":"note","title":"标题"},
            {"id":"c","type":"compose","title":"封面","composePreset":"custom","composeWidth":820,"composeHeight":900,"composeBgColor":"#ffffff","composeLayers":[{"sourceNodeId":"a","x":22}]},
            {"id":"d","type":"compose","title":"封面二"}
        ],"edges":[{"source":"a","target":"c"},{"source":"b","target":"d"}]}),
        );
        assert_eq!(nodes.len(), 4);
        assert_eq!(edges.len(), 2);
        assert_eq!(
            nodes[2]["data"]["composeLayers"][0]["sourceNodeId"],
            nodes[0]["id"]
        );
        assert_eq!(nodes[2]["data"]["composeWidth"], 820.0);
        assert_eq!(nodes[3]["type"], "compose");
    }

    #[test]
    fn optimize_preserves_ids_and_partial_hints() {
        let old: Vec<ExistingNodeSummary> = serde_json::from_value(json!([
            {"id":"a","type":"image","title":"背景","hasMedia":true},
            {"id":"c","type":"compose","title":"拼装","composePreset":"1:1","composeLayerCount":1}
        ]))
        .unwrap();
        let plan:RawPlanOutput=serde_json::from_value(json!({"nodes":[
            {"id":"a","type":"image","title":"背景"},
            {"id":"b","type":"note","title":"标题"},
            {"id":"c","type":"compose","title":"拼装","composeLayers":[{"sourceNodeId":"b","fontSize":80}]}
        ],"edges":[{"source":"a","target":"c"},{"source":"b","target":"c"}]})).unwrap();
        let (nodes, edges) =
            build_graph(plan.nodes, plan.edges, "auto", "9:16", &[], None, &old).unwrap();
        assert_eq!(nodes[0]["id"], "a");
        assert_eq!(nodes[2]["id"], "c");
        assert!(nodes[2]["data"]["composePreset"].is_null());
        assert_ne!(nodes[1]["id"], "b");
        assert_eq!(
            nodes[2]["data"]["composeLayers"][0]["sourceNodeId"],
            edges[1]["source"]
        );
    }

    #[test]
    fn video_fallback_requires_video_or_trim() {
        for kind in ["video", "trim", "image"] {
            let (nodes, _) = graph(
                "auto",
                json!({"nodes":[{"id":"a","type":kind,"title":"test"}]}),
            );
            assert_eq!(nodes.iter().any(|n| n["type"] == "merge"), kind != "image");
        }
    }
}
