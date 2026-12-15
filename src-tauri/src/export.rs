use std::{io::Write, path::Path};
use tauri::ipc::{InvokeBody, Request};
use tauri_plugin_dialog::DialogExt;

fn format(ext: &str, data: &[u8]) -> Result<(&'static str, &'static str), String> {
    match ext {
        "txt" if !data.is_empty() && std::str::from_utf8(data).is_ok() => Ok(("纯文本", "txt")),
        "docx" if data.starts_with(b"PK\x03\x04") => Ok(("Word 文档", "docx")),
        "xlsx" if data.starts_with(b"PK\x03\x04") => Ok(("Excel 工作簿", "xlsx")),
        "png" if data.starts_with(b"\x89PNG\r\n\x1a\n") => Ok(("扫描图片", "png")),
        "pdf" if data.is_empty() => Ok(("PDF 文档", "pdf")),
        _ => Err("文件格式或内容无效，请重新导出".into()),
    }
}

fn suggested_name(encoded: &str, ext: &str) -> String {
    let name = percent_encoding::percent_decode_str(encoded).decode_utf8_lossy();
    let stem: String = name
        .chars()
        .filter(|c| !c.is_control() && !r#"\/:*?"<>|"#.contains(*c))
        .take(80)
        .collect();
    let stem = stem.trim_matches(['.', ' ']);
    if stem.is_empty() {
        format!("识别结果.{ext}")
    } else {
        format!("{stem}-识别结果.{ext}")
    }
}

// Only replace the destination after writing the complete file, including PDF rendering.
fn save_to(
    path: &Path,
    ext: &str,
    data: &[u8],
    print: impl FnOnce(&Path) -> Result<(), String>,
) -> Result<(), String> {
    if !path
        .extension()
        .is_some_and(|s| s.eq_ignore_ascii_case(ext))
    {
        return Err(format!("请选择 .{ext} 文件"));
    }
    let parent = path.parent().ok_or("保存位置无效")?;
    let mut temp = tempfile::Builder::new()
        .suffix(&format!(".{ext}"))
        .tempfile_in(parent)
        .map_err(|e| format!("无法在目标目录创建文件，{e}"))?;
    if ext != "pdf" {
        temp.write_all(data).map_err(|e| format!("写入失败，{e}"))?;
    }
    let staged = temp.into_temp_path();
    if ext == "pdf" {
        print(&staged)?;
        use std::io::Read;
        let mut signature = [0; 5];
        std::fs::File::open(&staged)
            .and_then(|mut f| f.read_exact(&mut signature))
            .map_err(|e| format!("PDF 生成失败，{e}"))?;
        if &signature != b"%PDF-" {
            return Err("未生成有效的 PDF，请重试".into());
        }
    }
    staged
        .persist(path)
        .map_err(|e| format!("保存失败，请检查文件是否被占用或更换目录。{e}"))
}

#[cfg(windows)]
fn print_pdf(window: &tauri::WebviewWindow, path: &Path) -> Result<(), String> {
    use webview2_com::{
        Microsoft::Web::WebView2::Win32::{ICoreWebView2Environment6, ICoreWebView2_7},
        PrintToPdfCompletedHandler,
    };
    use windows_core::{Interface, HSTRING};
    let target = HSTRING::from(path.as_os_str());
    let (tx, rx) = std::sync::mpsc::channel();
    window
        .with_webview(move |view| {
            let done = tx.clone();
            let callback = PrintToPdfCompletedHandler::create(Box::new(move |result, success| {
                let _ = done.send(match result {
                    Ok(()) if success => Ok(()),
                    Ok(()) => Err("无法写入 PDF，请换一个保存位置".to_string()),
                    Err(e) => Err(format!("PDF 渲染失败，{e}")),
                });
                Ok(())
            }));
            // All WebView2 COM calls run on the owning UI thread. Only the worker waits.
            let render = || -> windows_core::Result<()> {
                unsafe {
                    let engine: ICoreWebView2_7 = view.controller().CoreWebView2()?.cast()?;
                    let env: ICoreWebView2Environment6 = view.environment().cast()?;
                    let settings = env.CreatePrintSettings()?;
                    settings.SetPageWidth(210.0 / 25.4)?;
                    settings.SetPageHeight(297.0 / 25.4)?;
                    settings.SetShouldPrintHeaderAndFooter(false)?;
                    engine.PrintToPdf(&target, &settings, &callback)
                }
            };
            if let Err(e) = render() {
                let _ = tx.send(Err(format!("请检查 WebView2 版本和保存位置，{e}")));
            }
        })
        .map_err(|e| e.to_string())?;
    rx.recv_timeout(std::time::Duration::from_secs(120))
        .map_err(|_| "未收到 PDF 渲染结果，请重试".to_owned())?
}

#[cfg(not(windows))]
fn print_pdf(_: &tauri::WebviewWindow, _: &Path) -> Result<(), String> {
    Err("桌面 PDF 导出目前支持 Windows，请使用浏览器预览打印".into())
}

#[tauri::command]
pub async fn save_document(
    window: tauri::WebviewWindow,
    request: Request<'_>,
) -> Result<bool, String> {
    let header = |key: &str| {
        request
            .headers()
            .get(key)
            .and_then(|v| v.to_str().ok())
            .unwrap_or("")
    };
    let InvokeBody::Raw(bytes) = request.body() else {
        return Err("文件数据无效".into());
    };
    let (label, ext) = format(header("x-format"), bytes)?;
    let name = suggested_name(header("x-name"), ext);
    let name = if ext == "png" {
        name.replace("-识别结果.png", "-扫描.png")
    } else {
        name
    };
    let data = bytes.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let selected = window
            .dialog()
            .file()
            .set_parent(&window)
            .add_filter(label, &[ext])
            .set_file_name(name)
            .blocking_save_file();
        let Some(file) = selected else {
            return Ok(false);
        };
        let path = file.into_path().map_err(|e| e.to_string())?;
        save_to(&path, ext, &data, |p| print_pdf(&window, p))?;
        Ok(true)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn safe_names_and_formats() {
        assert_eq!(
            suggested_name("%E8%AF%BE%2F%E7%A8%8B", "docx"),
            "课程-识别结果.docx"
        );
        assert_eq!(suggested_name("..%5C", "pdf"), "识别结果.pdf");
        assert!(format("png", b"\x89PNG\r\n\x1a\n").is_ok());
        assert!(format("png", b"bad").is_err());
        assert!(format("exe", b"PK\x03\x04").is_err());
        assert!(format("docx", b"text").is_err());
        assert!(format("pdf", b"text").is_err());
        assert!(format("xlsx", b"PK\x03\x04").is_ok());
    }

    #[test]
    fn incomplete_exports_preserve_existing_file() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("课表.PDF");
        std::fs::write(&path, b"old").unwrap();
        assert!(save_to(&path, "txt", b"new", |_| unreachable!()).is_err());
        assert!(save_to(&path, "pdf", &[], |_| Err("failure".into())).is_err());
        assert!(save_to(&path, "pdf", &[], |_| Ok(())).is_err());
        assert_eq!(std::fs::read(&path).unwrap(), b"old");
        assert_eq!(std::fs::read_dir(dir.path()).unwrap().count(), 1);
        let txt = dir.path().join("课程.txt");
        std::fs::write(&txt, b"old").unwrap();
        save_to(&txt, "txt", "中文\n001".as_bytes(), |_| unreachable!()).unwrap();
        assert_eq!(std::fs::read_to_string(txt).unwrap(), "中文\n001");
    }
}
