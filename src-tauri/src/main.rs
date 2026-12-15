#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod ocr;

use ocr::OcrQueue;
use tauri::ipc::{InvokeBody, Request};
use tauri_plugin_dialog::DialogExt;

#[tauri::command]
fn engine_backend(queue: tauri::State<'_, OcrQueue>) -> Result<&'static str, String> {
    queue.backend()
}

#[tauri::command]
fn cancel_ocr(queue: tauri::State<'_, OcrQueue>, job_id: String) -> bool {
    queue.cancel(&job_id)
}

#[tauri::command]
async fn recognize(
    request: Request<'_>,
    queue: tauri::State<'_, OcrQueue>,
) -> Result<ocr::Page, String> {
    let header = |key: &str| {
        request
            .headers()
            .get(key)
            .and_then(|v| v.to_str().ok())
            .unwrap_or("")
    };
    let InvokeBody::Raw(bytes) = request.body() else {
        return Err("需要图片二进制数据".into());
    };
    let result = queue.submit(header("x-job-id"), bytes, header("x-image-ext"))?;
    result.await.map_err(|_| "识别线程已停止".to_owned())?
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
        .manage(OcrQueue::new())
        .plugin(tauri_plugin_dialog::init())
        .invoke_handler(tauri::generate_handler![
            engine_backend,
            cancel_ocr,
            recognize,
            save_text
        ])
        .run(tauri::generate_context!())
        .expect("桌面应用启动失败");
}
