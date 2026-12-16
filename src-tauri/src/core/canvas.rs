use chrono::Utc;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::fs;
use std::path::{Path, PathBuf};

use crate::core::paths::resolve_app_data_dir;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CanvasSummary {
    pub id: String,
    pub name: String,
    pub updated_at: String,
    pub node_count: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CanvasDocument {
    pub id: String,
    pub name: String,
    #[serde(default)]
    pub updated_at: String,
    #[serde(default)]
    pub nodes: Vec<Value>,
    #[serde(default)]
    pub edges: Vec<Value>,
    #[serde(default)]
    pub viewport: Option<Value>,
}

fn canvases_dir() -> Result<PathBuf, String> {
    let dir = resolve_app_data_dir()
        .map_err(|e| format!("无法获取应用数据目录：{e}"))?
        .join("canvases");
    if !dir.exists() {
        fs::create_dir_all(&dir).map_err(|e| format!("创建画布存储目录失败：{e}"))?;
    }
    Ok(dir)
}

fn sanitize_canvas_id(raw: &str) -> Result<String, String> {
    let clean: String = raw
        .trim()
        .chars()
        .filter(|c| c.is_ascii_alphanumeric() || *c == '-' || *c == '_')
        .collect();
    if clean.is_empty() || clean.len() > 80 {
        return Err("无效的画布 ID".into());
    }
    Ok(clean)
}

fn canvas_file_path(dir: &Path, id: &str) -> Result<PathBuf, String> {
    let safe = sanitize_canvas_id(id)?;
    Ok(dir.join(format!("{safe}.json")))
}

pub fn list_canvases() -> Result<Vec<CanvasSummary>, String> {
    let dir = canvases_dir()?;
    let mut items: Vec<CanvasSummary> = Vec::new();
    let entries = fs::read_dir(&dir).map_err(|e| format!("读取画布目录失败：{e}"))?;
    for entry in entries.flatten() {
        let path = entry.path();
        if path.extension().and_then(|s| s.to_str()) != Some("json") {
            continue;
        }
        if let Ok(raw) = fs::read_to_string(&path) {
            if let Ok(doc) = serde_json::from_str::<CanvasDocument>(&raw) {
                items.push(CanvasSummary {
                    id: doc.id,
                    name: if doc.name.trim().is_empty() {
                        "未命名画布".into()
                    } else {
                        doc.name
                    },
                    updated_at: doc.updated_at,
                    node_count: doc.nodes.len(),
                });
            }
        }
    }
    items.sort_by(|a, b| b.updated_at.cmp(&a.updated_at));
    Ok(items)
}

pub fn load_canvas(id: &str) -> Result<CanvasDocument, String> {
    let dir = canvases_dir()?;
    let path = canvas_file_path(&dir, id)?;
    if !path.exists() {
        return Err("画布不存在或已被删除".into());
    }
    let raw = fs::read_to_string(&path).map_err(|e| format!("读取画布文件失败：{e}"))?;
    serde_json::from_str::<CanvasDocument>(&raw).map_err(|e| format!("画布文件解析失败：{e}"))
}

pub fn save_canvas(mut doc: CanvasDocument) -> Result<CanvasSummary, String> {
    let dir = canvases_dir()?;
    let safe_id = sanitize_canvas_id(&doc.id)?;
    doc.id = safe_id.clone();
    if doc.name.trim().is_empty() {
        doc.name = "未命名画布".into();
    }
    doc.updated_at = Utc::now().to_rfc3339();

    let path = canvas_file_path(&dir, &safe_id)?;
    let tmp_path = dir.join(format!("{safe_id}.json.tmp"));
    let json_text = serialize_canvas(&mut doc)?;
    fs::write(&tmp_path, json_text).map_err(|e| format!("写入临时画布文件失败：{e}"))?;
    fs::rename(&tmp_path, &path).map_err(|e| format!("保存画布文件失败：{e}"))?;

    Ok(CanvasSummary {
        id: doc.id,
        name: doc.name,
        updated_at: doc.updated_at,
        node_count: doc.nodes.len(),
    })
}

pub fn delete_canvas(id: &str) -> Result<(), String> {
    let dir = canvases_dir()?;
    let path = canvas_file_path(&dir, id)?;
    if path.exists() {
        fs::remove_file(&path).map_err(|e| format!("删除画布失败：{e}"))?;
    }
    Ok(())
}

fn serialize_canvas(doc: &mut CanvasDocument) -> Result<String, String> {
    for node in &mut doc.nodes {
        let compose = node["type"] == "compose";
        let image = node["type"] == "image";
        let Some(data) = node.get_mut("data").and_then(Value::as_object_mut) else {
            continue;
        };
        if compose {
            data.remove("composedDataUrl");
        } else if image
            && data
                .get("imageLocalPath")
                .and_then(Value::as_str)
                .is_some_and(|p| !p.trim().is_empty())
            && data
                .get("imageUrl")
                .and_then(Value::as_str)
                .is_some_and(|url| url.starts_with("data:image/"))
        {
            data.remove("imageUrl");
        }
    }
    serde_json::to_string_pretty(doc).map_err(|e| format!("序列化画布失败：{e}"))
}

#[test]
fn save_canvas_strips_only_backed_images() {
    use serde_json::json;
    let url = "data:image/png;base64,AAAA";
    let mut doc: CanvasDocument = serde_json::from_value(json!({
        "id":"test","name":"test","nodes":[
            {"type":"image","data":{"imageUrl":url,"imageLocalPath":"assets/img.png"}},
            {"type":"image","data":{"imageUrl":url}},
            {"type":"image","data":{"imageUrl":url,"imageLocalPath":" "}},
            {"type":"image","data":{"imageUrl":"https://example.com/a","imageLocalPath":"a"}},
            {"type":"compose","data":{"composedDataUrl":url,"composedLocalPath":"c"}}
        ]
    }))
    .unwrap();
    let saved: CanvasDocument = serde_json::from_str(&serialize_canvas(&mut doc).unwrap()).unwrap();
    let data = |i: usize| &saved.nodes[i]["data"];
    assert!(data(0).get("imageUrl").is_none());
    assert_eq!(data(0)["imageLocalPath"], "assets/img.png");
    assert_eq!(data(1)["imageUrl"], url);
    assert_eq!(data(2)["imageUrl"], url);
    assert_eq!(data(3)["imageUrl"], "https://example.com/a");
    assert!(data(4).get("composedDataUrl").is_none());
}
