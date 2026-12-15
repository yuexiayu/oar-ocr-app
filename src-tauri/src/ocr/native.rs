use super::{page, Page, Point, Region};
use image::{ImageDecoder, ImageReader, Limits, RgbImage};
use oar_ocr::{
    core::config::{OrtExecutionProvider, OrtSessionConfig},
    domain::tasks::TextDetectionConfig,
    oarocr::{OAROCRBuilder, OAROCR},
    processors::LimitType,
};
use std::{
    env,
    io::Cursor,
    path::{Path, PathBuf},
};

const DET: &str = "pp-ocrv6_tiny_det.onnx";
const REC: &str = "pp-ocrv6_tiny_rec.onnx";
const DICT: &str = "ppocrv6_tiny_dict.txt";

pub(super) fn model_dir() -> Option<PathBuf> {
    let mut dirs = Vec::new();
    if let Some(home) = env::var_os("OAR_HOME").filter(|v| !v.is_empty()) {
        dirs.push(PathBuf::from(home));
    } else {
        if let Ok(exe) = env::current_exe() {
            if let Some(dir) = exe.parent() {
                dirs.push(dir.join("models"));
            }
        }
        #[cfg(debug_assertions)]
        dirs.push(Path::new(env!("CARGO_MANIFEST_DIR")).join("../runtime/models"));
        if let Some(home) = env::home_dir() {
            dirs.push(home.join(".oar"));
        }
    }
    dirs.into_iter().find(|path| {
        [DET, REC, DICT]
            .iter()
            .all(|name| path.join(name).is_file())
    })
}

pub(super) fn decode(bytes: &[u8]) -> Result<RgbImage, String> {
    let mut reader = ImageReader::new(Cursor::new(bytes))
        .with_guessed_format()
        .map_err(|e| format!("读取图片失败，{e}"))?;
    let mut limits = Limits::default();
    limits.max_alloc = Some(256 * 1024 * 1024);
    reader.limits(limits);
    let decoder = reader
        .into_decoder()
        .map_err(|e| format!("无法解码图片，{e}"))?;
    let (width, height) = decoder.dimensions();
    if width.max(height) > 16384 || u64::from(width) * u64::from(height) > 32_000_000 {
        return Err("图片尺寸过大，请缩小至 3200 万像素以内且单边不超过 16384 像素".into());
    }
    image::DynamicImage::from_decoder(decoder)
        .map(|img| img.into_rgb8())
        .map_err(|e| format!("无法解码图片，{e}"))
}

pub(super) struct Resident {
    model: OAROCR,
    pool: rayon::ThreadPool,
}

impl Resident {
    pub(super) fn load(dir: &Path) -> Result<Self, String> {
        let threads = std::thread::available_parallelism().map_or(4, |n| n.get().min(8));
        let pool = rayon::ThreadPoolBuilder::new()
            .num_threads(threads.min(4))
            .build()
            .map_err(|e| e.to_string())?;
        // Explicit paths avoid network access. Match oar 0.11.2's PP-OCRv6 Tiny preset,
        // including the general-text resize policy applied after the preset.
        let model = OAROCRBuilder::new(dir.join(DET), dir.join(REC), dir.join(DICT))
            .text_detection_config(TextDetectionConfig {
                score_threshold: 0.2,
                box_threshold: 0.4,
                unclip_ratio: 1.4,
                max_candidates: 3000,
                limit_side_len: Some(960),
                limit_type: Some(LimitType::Max),
                max_side_len: Some(4000),
            })
            .ort_session(
                OrtSessionConfig::new()
                    .with_execution_providers(vec![OrtExecutionProvider::CPU])
                    .with_intra_threads(threads),
            )
            .build()
            .map_err(|e| format!("模型加载失败，请核对 Tiny 文件和字典。{e}"))?;
        Ok(Self { model, pool })
    }

    pub(super) fn predict(&self, image: RgbImage) -> Result<Page, String> {
        let result = self
            .pool
            .install(|| self.model.predict(vec![image]))
            .map_err(|e| format!("识别失败，{e}"))?
            .into_iter()
            .next()
            .ok_or("引擎未返回页面")?;
        let regions = result
            .text_regions
            .into_iter()
            .map(|region| Region {
                text: region.text.as_deref().unwrap_or_default().to_owned(),
                confidence: region.confidence.map(f64::from),
                points: region
                    .bounding_box
                    .points
                    .into_iter()
                    .map(|p| Point {
                        x: p.x.into(),
                        y: p.y.into(),
                    })
                    .collect(),
            })
            .collect();
        Ok(page(regions, result.orientation_angle.map(f64::from), 0))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn memory_decode() {
        assert!(decode(b"corrupt").is_err());
        let rgb = decode(include_bytes!("../../../tests/fixtures/课程通知.png")).unwrap();
        assert_eq!(rgb.dimensions(), (1120, 770));
    }
}
