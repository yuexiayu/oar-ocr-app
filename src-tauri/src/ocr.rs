use serde::{Deserialize, Serialize};
use std::{
    env,
    fs::File,
    io::{Read, Write},
    path::PathBuf,
    process::{Command, Stdio},
    time::{Duration, Instant},
};
use wait_timeout::ChildExt;

#[derive(Serialize, Deserialize, Debug)]
struct Point {
    x: f64,
    y: f64,
}

#[derive(Deserialize, Default)]
struct Bounds {
    points: Vec<Point>,
}

#[derive(Deserialize)]
struct RawRegion {
    text: Option<String>,
    confidence: Option<f64>,
    bounding_box: Option<Bounds>,
}

#[derive(Deserialize)]
struct RawPage {
    text_regions: Vec<RawRegion>,
    orientation_angle: Option<f64>,
}

#[derive(Serialize, Debug)]
struct Region {
    text: String,
    confidence: Option<f64>,
    points: Vec<Point>,
}

#[derive(Serialize, Debug)]
pub struct Page {
    text: String,
    regions: Vec<Region>,
    elapsed_ms: u128,
    orientation_angle: Option<f64>,
}

pub fn validate(ext: &str, size: usize) -> Result<(), String> {
    if !matches!(
        ext,
        "png" | "jpg" | "jpeg" | "webp" | "bmp" | "gif" | "tif" | "tiff"
    ) {
        return Err("不支持的图片格式".into());
    }
    if size == 0 || size > 60 * 1024 * 1024 {
        return Err("请选择非空且不超过 60 MiB 的图片".into());
    }
    Ok(())
}

pub fn executable() -> Result<PathBuf, String> {
    if let Some(path) = env::var_os("OAR_EXE").map(PathBuf::from) {
        return path
            .canonicalize()
            .ok()
            .filter(|p| p.is_file())
            .ok_or_else(|| "OAR_EXE 未指向有效的识别程序".into());
    }
    let name = format!("oar{}", env::consts::EXE_SUFFIX);
    let adjacent = env::current_exe()
        .ok()
        .and_then(|p| p.parent().map(|p| p.join(&name)));
    let paths = env::var_os("PATH").unwrap_or_default();
    adjacent
        .into_iter()
        .chain(
            env::split_paths(&paths)
                .filter(|d| d.is_absolute())
                .map(|p| p.join(&name)),
        )
        .find(|p| p.is_file())
        .ok_or_else(|| "未找到 oar，请设置 OAR_EXE 或将 oar 放到客户端旁，再启动应用。".into())
}

fn parse(stdout: &[u8], elapsed_ms: u128) -> Result<Page, String> {
    let raw: RawPage = serde_json::from_slice(stdout)
        .map_err(|e| format!("识别输出格式不兼容，请核对 oar 版本。{e}"))?;
    let regions: Vec<_> = raw
        .text_regions
        .into_iter()
        .map(|item| Region {
            text: item.text.unwrap_or_default(),
            confidence: item.confidence,
            points: item.bounding_box.unwrap_or_default().points,
        })
        .collect();
    let text = regions
        .iter()
        .map(|r| r.text.as_str())
        .filter(|t| !t.is_empty())
        .collect::<Vec<_>>()
        .join("\n");
    Ok(Page {
        text,
        regions,
        elapsed_ms,
        orientation_angle: raw.orientation_angle,
    })
}

fn run(exe: PathBuf, bytes: &[u8], ext: &str) -> std::io::Result<Result<Page, String>> {
    let dir = tempfile::tempdir()?;
    let input = dir.path().join(format!("input.{ext}"));
    File::create(&input)?.write_all(bytes)?;
    let output = dir.path().join("output.json");
    let errors = dir.path().join("error.log");
    let mut cmd = Command::new(exe);
    cmd.args(["ocr", "--device", "cpu", "--format", "json"])
        .arg(input)
        .stdin(Stdio::null())
        .stdout(File::create(&output)?)
        .stderr(File::create(&errors)?);
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x08000000); // CREATE_NO_WINDOW
    }
    let start = Instant::now();
    let mut child = cmd.spawn()?;
    let Some(status) = child.wait_timeout(Duration::from_secs(600))? else {
        let _ = child.kill();
        child.wait()?;
        return Ok(Err("识别超时，请检查模型是否就绪或缩小图片。".into()));
    };
    let elapsed = start.elapsed().as_millis();
    drop(cmd);
    if !status.success() {
        let bytes = std::fs::read(errors)?;
        let reason = String::from_utf8_lossy(&bytes[bytes.len().saturating_sub(1200)..]);
        return Ok(Err(format!(
            "识别失败（{status}），请检查模型和运行库。{reason}"
        )));
    }
    let mut buf = Vec::new();
    File::open(output)?
        .take(32 * 1024 * 1024)
        .read_to_end(&mut buf)?;
    Ok(parse(&buf, elapsed))
}

pub fn recognize(bytes: &[u8], ext: &str) -> Result<Page, String> {
    validate(ext, bytes.len())?;
    run(executable()?, bytes, ext).map_err(|e| format!("调用识别程序失败，{e}"))?
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn upload_limits() {
        assert!(validate("png", 60 * 1024 * 1024).is_ok());
        assert!(validate("jpg", 60 * 1024 * 1024 + 1).is_err());
        assert!(validate("bmp", 0).is_err());
        assert!(validate("../file", 1).is_err());
    }
    #[test]
    fn regions_retain_order_missing_scores_and_duplicates() {
        let data = r#"{"text_regions":[{"text":"中文","confidence":0.9,"bounding_box":{"points":[{"x":5,"y":6}]}},{"text":null},{"text":"中文"}]}"#;
        let page = parse(data.as_bytes(), 25).unwrap();
        assert_eq!(page.text, "中文\n中文");
        assert_eq!(page.regions[0].points[0].x, 5.);
        assert_eq!(page.regions[1].confidence, None);
        assert_eq!(page.regions.len(), 3);
        assert!(parse(br#"{"text_regions":[]}"#, 1)
            .unwrap()
            .regions
            .is_empty());
        assert!(parse(b"{}", 0).is_err());
    }
    #[test]
    #[ignore = "requires oar and its models"]
    fn local_ocr() {
        let page = recognize(
            include_bytes!("../../tests/fixtures/web-screenshot.png"),
            "png",
        )
        .unwrap();
        println!("{}", page.text);
        assert!(page.text.to_uppercase().contains("OCR"));
        assert!(page.regions.iter().any(|r| r.points.len() >= 4));
    }
}
