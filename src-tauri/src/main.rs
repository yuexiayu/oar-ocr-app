#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod ai;
mod export;
mod ocr;

use std::env;
use ocr::OcrQueue;
use tauri::ipc::{InvokeBody, Request};
use tauri::Manager;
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

fn main() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .setup(|app| {
            // Offline NSIS builds place the pinned models under Tauri's resource directory.
            // Keep an explicit OAR_HOME override for developers and advanced users.
            if env::var_os("OAR_HOME").is_none() {
                if let Ok(resources) = app.path().resource_dir() {
                    let models = resources.join("models");
                    let required = [
                        "pp-ocrv6_tiny_det.onnx",
                        "pp-ocrv6_tiny_rec.onnx",
                        "ppocrv6_tiny_dict.txt",
                    ];
                    if required.iter().all(|name| models.join(name).is_file()) {
                        env::set_var("OAR_HOME", models);
                    }
                }
            }
            app.manage(OcrQueue::new());
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            engine_backend,
            cancel_ocr,
            recognize,
            export::save_document,
            ai::ask_ai,
            ai::remember_ai_key,
            ai::forget_ai_key
        ])
        .run(tauri::generate_context!())
        .expect("桌面应用启动失败");
}
