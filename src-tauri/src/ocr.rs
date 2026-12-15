mod native;
mod queue;
pub use queue::OcrQueue;

use serde::{Deserialize, Serialize};
use std::{
    env,
    fs::File,
    io::{Read, Write},
    path::PathBuf,
    process::{Command, Stdio},
    sync::atomic::{AtomicBool, Ordering},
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

fn executable() -> Result<PathBuf, String> {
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

fn page(regions: Vec<Region>, orientation_angle: Option<f64>, elapsed_ms: u128) -> Page {
    let text = regions
        .iter()
        .map(|r| r.text.as_str())
        .filter(|t| !t.is_empty())
        .collect::<Vec<_>>()
        .join("\n");
    Page {
        text,
        regions,
        elapsed_ms,
        orientation_angle,
    }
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
    Ok(page(regions, raw.orientation_angle, elapsed_ms))
}

const CANCELLED: &str = "已取消识别";

fn check_cancel(stop: &AtomicBool) -> Result<(), String> {
    if stop.load(Ordering::Acquire) {
        Err(CANCELLED.into())
    } else {
        Ok(())
    }
}

#[derive(Clone)]
enum Backend {
    Native(PathBuf),
    Cli(PathBuf),
}

impl Backend {
    fn detect() -> Result<Self, String> {
        let mode = env::var("OAR_BACKEND").unwrap_or_else(|_| "auto".into());
        if mode == "cli" {
            return executable().map(Self::Cli);
        }
        if !matches!(mode.as_str(), "auto" | "native") {
            return Err("OAR_BACKEND 只支持 auto、native 或 cli".into());
        }
        if let Some(dir) = native::model_dir() {
            return Ok(Self::Native(dir));
        }
        if mode == "auto" {
            if let Ok(exe) = executable() {
                return Ok(Self::Cli(exe));
            }
        }
        Err("未找到完整的 Tiny 模型，请运行 scripts/prepare-models.ps1 并检查 OAR_HOME。".into())
    }

    fn name(&self) -> &'static str {
        match self {
            Self::Native(_) => "native",
            Self::Cli(_) => "cli",
        }
    }
}

fn run_cli(
    exe: &PathBuf,
    bytes: &[u8],
    ext: &str,
    stop: &AtomicBool,
) -> std::io::Result<Result<Page, String>> {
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
    let status = loop {
        if stop.load(Ordering::Acquire) || start.elapsed() >= Duration::from_secs(600) {
            let _ = child.kill();
            child.wait()?;
            return Ok(
                check_cancel(stop).and(Err("识别超时，请检查模型是否就绪或缩小图片。".into()))
            );
        }
        if let Some(status) = child.wait_timeout(Duration::from_millis(50))? {
            break status;
        }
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

// This object lives exclusively on the OCR worker. No model lock on the IPC thread.
struct Engine {
    backend: Backend,
    resident: Option<native::Resident>,
}

impl Engine {
    fn new(backend: Backend) -> Self {
        Self {
            backend,
            resident: None,
        }
    }

    fn recognize(&mut self, bytes: &[u8], ext: &str, stop: &AtomicBool) -> Result<Page, String> {
        validate(ext, bytes.len())?;
        check_cancel(stop)?;
        let started = Instant::now();
        let mut result = match &self.backend {
            Backend::Native(dir) => {
                let image = native::decode(bytes)?;
                check_cancel(stop)?;
                if self.resident.is_none() {
                    self.resident = Some(native::Resident::load(dir)?);
                }
                check_cancel(stop)?;
                self.resident.as_ref().unwrap().predict(image)?
            }
            Backend::Cli(exe) => {
                run_cli(exe, bytes, ext, stop).map_err(|e| format!("调用识别程序失败，{e}"))??
            }
        };
        check_cancel(stop)?;
        result.elapsed_ms = started.elapsed().as_millis();
        Ok(result)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    const NOTICE: &[u8] = include_bytes!("../../tests/fixtures/课程通知.png");
    const SCREENSHOT: &[u8] = include_bytes!("../../tests/fixtures/web-screenshot.png");
    const BENCHMARK: &[u8] = include_bytes!("../../tests/fixtures/benchmark-web.png");

    fn equivalent(expected: &Page, actual: &Page) {
        assert_eq!(expected.text, actual.text);
        assert_eq!(expected.regions.len(), actual.regions.len());
        assert_eq!(expected.orientation_angle, actual.orientation_angle);
        for (a, b) in expected.regions.iter().zip(&actual.regions) {
            assert_eq!(a.text, b.text);
            match (a.confidence, b.confidence) {
                (Some(x), Some(y)) => assert!((x - y).abs() < 1e-5, "confidence {x} vs {y}"),
                (None, None) => (),
                _ => panic!("missing confidence"),
            }
            assert_eq!(a.points.len(), b.points.len());
            for (p, q) in a.points.iter().zip(&b.points) {
                assert!((p.x - q.x).abs() < 0.01 && (p.y - q.y).abs() < 0.01);
            }
        }
    }

    #[test]
    #[ignore = "run in release mode with both Tiny and oar CLI 0.11.2"]
    fn compare_backends() {
        let stop = AtomicBool::new(false);
        for (name, input) in [("notice", NOTICE), ("screenshot", BENCHMARK)] {
            let mut native = Engine::new(Backend::Native(native::model_dir().unwrap()));
            let mut cli = Engine::new(Backend::Cli(executable().unwrap()));
            let mut native_times = vec![];
            let mut cli_times = vec![];
            for n in 0..11 {
                let a = cli.recognize(input, "png", &stop).unwrap();
                let b = native.recognize(input, "png", &stop).unwrap();
                equivalent(&a, &b);
                if n == 0 {
                    println!(
                        "{name} {} regions, first CLI/native: {}/{} ms",
                        a.regions.len(),
                        a.elapsed_ms,
                        b.elapsed_ms
                    );
                } else {
                    cli_times.push(a.elapsed_ms);
                    native_times.push(b.elapsed_ms);
                }
            }
            cli_times.sort();
            native_times.sort();
            println!("{name} repeat CLI: {cli_times:?} ms, native: {native_times:?} ms");
        }
    }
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
    #[ignore = "requires local Tiny models"]
    fn local_ocr() {
        let mut engine = Engine::new(Backend::Native(
            native::model_dir().expect("missing Tiny models"),
        ));
        let stop = AtomicBool::new(false);
        let page = engine.recognize(SCREENSHOT, "png", &stop).unwrap();
        // A second call must succeed without reopening the model files.
        engine.backend = Backend::Native(PathBuf::from("does-not-exist"));
        let notice = engine.recognize(NOTICE, "png", &stop).unwrap();
        assert!(notice.text.contains("实验主题"));
        assert!(page.text.to_uppercase().contains("OCR"));
        assert!(page.regions.iter().any(|r| r.points.len() >= 4));
    }
}
