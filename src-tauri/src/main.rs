#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod ocr;

use std::sync::Mutex;
use tauri::ipc::{InvokeBody, Request};
use tauri_plugin_dialog::DialogExt;

static OCR_LOCK: Mutex<()> = Mutex::new(());

#[tauri::command]
fn engine_available() -> bool {
    ocr::executable().is_ok()
}

#[tauri::command]
async fn recognize(request: Request<'_>) -> Result<ocr::Page, String> {
    let ext = request
        .headers()
        .get("x-image-ext")
        .and_then(|v| v.to_str().ok())
        .unwrap_or("");
    let InvokeBody::Raw(bytes) = request.body() else {
        return Err("需要图片二进制数据".into());
    };
    ocr::validate(ext, bytes.len())?;
    let (bytes, ext) = (bytes.clone(), ext.to_owned());
    tauri::async_runtime::spawn_blocking(move || {
        let _guard = OCR_LOCK.try_lock().map_err(|_| "识别任务正在运行")?;
        ocr::recognize(&bytes, &ext)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn save_text(app: tauri::AppHandle, text: String) -> Result<bool, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let selection = app
            .dialog()
            .file()
            .add_filter("文本文件", &["txt"])
            .set_file_name("识别结果.txt")
            .blocking_save_file();
        let Some(file) = selection else {
            return Ok(false);
        };
        let path = file.into_path().map_err(|e| e.to_string())?;
        if !path
            .extension()
            .is_some_and(|s| s.eq_ignore_ascii_case("txt"))
        {
            return Err("请选择 .txt 文件".into());
        }
        std::fs::write(path, text).map_err(|e| format!("保存失败，{e}"))?;
        Ok(true)
    })
    .await
    .map_err(|e| e.to_string())?
}

fn main() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .invoke_handler(tauri::generate_handler![
            engine_available,
            recognize,
            save_text
        ])
        .run(tauri::generate_context!())
        .expect("桌面应用启动失败");
}
