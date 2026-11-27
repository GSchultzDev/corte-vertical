use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};
use tokio::io::{AsyncBufReadExt, AsyncReadExt, BufReader};
use tokio::process::Command;

pub const OUT_W: i32 = 1080;
pub const OUT_H: i32 = 1920;

#[cfg(windows)]
const CREATE_NO_WINDOW: u32 = 0x0800_0000;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GameplayConfig {
    pub zoom: f64,
    pub x: f64,
    pub y: f64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WebcamConfig {
    pub enabled: bool,
    pub crop_x: f64,
    pub crop_y: f64,
    pub crop_w: f64,
    pub crop_h: f64,
    pub x: f64,
    pub y: f64,
    pub scale: f64,
    pub border_radius: f64,
    #[serde(default)]
    pub lock_aspect: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LayoutConfig {
    pub blur_enabled: bool,
    pub blur_strength: u32,
    pub gameplay: GameplayConfig,
    pub webcam: WebcamConfig,
    pub loudnorm: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct VideoMeta {
    pub path: String,
    pub file_name: String,
    pub width: u32,
    pub height: u32,
    pub duration_sec: f64,
    pub fps: f64,
    pub has_audio: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RenderJob {
    pub id: String,
    pub meta: VideoMeta,
    pub layout: LayoutConfig,
    pub encoder: String,
    pub output_dir: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ComputedBoxes {
    pub gp_w: i32,
    pub gp_h: i32,
    pub gp_x: i32,
    pub gp_y: i32,
    pub crop_x: i32,
    pub crop_y: i32,
    pub crop_w: i32,
    pub crop_h: i32,
    pub wc_w: i32,
    pub wc_h: i32,
    pub wc_x: i32,
    pub wc_y: i32,
    pub wc_radius: i32,
}

/// Identical to JS `Math.floor(x + 0.5)` (`halfUpRound` in `src/layoutMath.ts`)
pub fn half_up_round(x: f64) -> i32 {
    (x + 0.5).floor() as i32
}

pub fn even_dim(v: f64) -> i32 {
    (half_up_round(v / 2.0) * 2).max(2)
}

pub fn even_pos(v: f64, max_pos: i32) -> i32 {
    let limit = ((max_pos.max(0)) / 2) * 2;
    (half_up_round(v / 2.0) * 2).clamp(0, limit)
}

/// Bit-for-bit mirror of `computeBoxes` in `src/layoutMath.ts`.
pub fn compute_boxes(raw_src_w: u32, raw_src_h: u32, cfg: &LayoutConfig) -> ComputedBoxes {
    let src_even_w = (((raw_src_w as i32) / 2) * 2).max(2);
    let src_even_h = (((raw_src_h as i32) / 2) * 2).max(2);

    let gp_w = even_dim((OUT_W as f64) * cfg.gameplay.zoom.max(0.2));
    let gp_h = even_dim((gp_w as f64) * ((src_even_h as f64) / (src_even_w as f64)));
    let gp_x = half_up_round(cfg.gameplay.x * (OUT_W as f64) - (gp_w as f64) / 2.0);
    let gp_y = half_up_round(cfg.gameplay.y * (OUT_H as f64) - (gp_h as f64) / 2.0);

    let crop_x = even_pos(cfg.webcam.crop_x * (src_even_w as f64), src_even_w - 2);
    let crop_y = even_pos(cfg.webcam.crop_y * (src_even_h as f64), src_even_h - 2);
    let crop_w = even_dim(cfg.webcam.crop_w * (src_even_w as f64)).min(src_even_w - crop_x);
    let crop_h = even_dim(cfg.webcam.crop_h * (src_even_h as f64)).min(src_even_h - crop_y);

    let wc_w = even_dim(cfg.webcam.scale.max(0.05) * (OUT_W as f64));
    let wc_h = even_dim((wc_w as f64) * ((crop_h as f64) / (crop_w as f64)));
    let wc_x = half_up_round(cfg.webcam.x * (OUT_W as f64) - (wc_w as f64) / 2.0);
    let wc_y = half_up_round(cfg.webcam.y * (OUT_H as f64) - (wc_h as f64) / 2.0);

    let min_side = wc_w.min(wc_h);
    let min_side_half = min_side / 2;
    let raw_radius = half_up_round(cfg.webcam.border_radius.clamp(0.0, 0.5) * (min_side as f64));
    let wc_radius = raw_radius.clamp(0, min_side_half);

    ComputedBoxes {
        gp_w,
        gp_h,
        gp_x,
        gp_y,
        crop_x,
        crop_y,
        crop_w,
        crop_h,
        wc_w,
        wc_h,
        wc_x,
        wc_y,
        wc_radius,
    }
}

pub fn build_filter_complex(src_w: u32, src_h: u32, cfg: &LayoutConfig) -> (ComputedBoxes, String) {
    let b = compute_boxes(src_w, src_h, cfg);
    let split_count = if cfg.webcam.enabled { 3 } else { 2 };
    let split_heads = if cfg.webcam.enabled {
        "[bg_src][gp_src][wc_src]"
    } else {
        "[bg_src][gp_src]"
    };

    let bg_chain = if cfg.blur_enabled {
        let radius = cfg.blur_strength.clamp(2, 25);
        format!(
            "[bg_src]scale=180:320:force_original_aspect_ratio=increase,crop=180:320,boxblur={radius}:2,scale=1080:1920:flags=bicubic[base]"
        )
    } else {
        "[bg_src]scale=1080:1920,drawbox=x=0:y=0:w=1080:h=1920:c=black:t=fill[base]".to_string()
    };

    let gp_chain = format!(
        "[gp_src]scale={}:{}:flags=lanczos[gp]",
        b.gp_w, b.gp_h
    );

    if !cfg.webcam.enabled {
        let fc = format!(
            "[0:v]split={split_count}{split_heads};{bg_chain};{gp_chain};[base][gp]overlay=x={}:y={}:format=auto,format=yuv420p[outv]",
            b.gp_x, b.gp_y
        );
        return (b, fc);
    }

    let gp_overlay = format!(
        "[base][gp]overlay=x={}:y={}:format=auto[bg_gp]",
        b.gp_x, b.gp_y
    );

    if b.wc_radius <= 0 {
        let wc_chain = format!(
            "[wc_src]crop={}:{}:{}:{},scale={}:{}:flags=lanczos[wc]",
            b.crop_w, b.crop_h, b.crop_x, b.crop_y, b.wc_w, b.wc_h
        );
        let fc = format!(
            "[0:v]split={split_count}{split_heads};{bg_chain};{gp_chain};{gp_overlay};{wc_chain};[bg_gp][wc]overlay=x={}:y={}:format=auto,format=yuv420p[outv]",
            b.wc_x, b.wc_y
        );
        return (b, fc);
    }

    // 1-frame anti-aliased rounded-rect alpha mask; alphamerge repeats EOF frame automatically
    let hw = b.wc_w / 2;
    let hh = b.wc_h / 2;
    let ix = (hw - b.wc_radius).max(0);
    let iy = (hh - b.wc_radius).max(0);
    let r = b.wc_radius;

    let wc_chain = format!(
        "[wc_src]crop={}:{}:{}:{},scale={}:{}:flags=lanczos,format=rgba[wc_raw];color=c=black:s={}x{},format=gray,geq=lum='clip(({r}+0.5-hypot(max(0,abs(X-{hw})-{ix}),max(0,abs(Y-{hh})-{iy})))*255,0,255)',trim=end_frame=1[wc_mask];[wc_raw][wc_mask]alphamerge[wc]",
        b.crop_w, b.crop_h, b.crop_x, b.crop_y, b.wc_w, b.wc_h, b.wc_w, b.wc_h
    );

    let fc = format!(
        "[0:v]split={split_count}{split_heads};{bg_chain};{gp_chain};{gp_overlay};{wc_chain};[bg_gp][wc]overlay=x={}:y={}:format=auto,format=yuv420p[outv]",
        b.wc_x, b.wc_y
    );
    (b, fc)
}

pub fn compute_unique_output_path(input_path: &str, custom_output_dir: &str) -> PathBuf {
    let input = Path::new(input_path);
    let stem = input
        .file_stem()
        .and_then(|s| s.to_str())
        .unwrap_or("corte");
    let base_dir = if !custom_output_dir.trim().is_empty() {
        PathBuf::from(custom_output_dir.trim())
    } else {
        input
            .parent()
            .map(Path::to_path_buf)
            .unwrap_or_else(|| PathBuf::from("."))
    };

    let first = base_dir.join(format!("{stem}_9x16.mp4"));
    if !first.exists() {
        return first;
    }
    for idx in 1..10000 {
        let candidate = base_dir.join(format!("{stem}_9x16_{idx}.mp4"));
        if !candidate.exists() {
            return candidate;
        }
    }
    first
}

pub fn build_ffmpeg_args(
    meta: &VideoMeta,
    layout: &LayoutConfig,
    encoder: &str,
    output_path: &Path,
) -> Vec<String> {
    let (_, mut fc) = build_filter_complex(meta.width, meta.height, layout);
    if meta.has_audio && layout.loudnorm {
        fc.push_str(";[0:a]loudnorm=I=-16:TP=-1.5:LRA=11[outa]");
    }

    let mut args: Vec<String> = vec![
        "-y".into(),
        "-hide_banner".into(),
        "-nostdin".into(),
        "-i".into(),
        meta.path.clone(),
        "-filter_complex".into(),
        fc,
        "-map".into(),
        "[outv]".into(),
    ];

    if meta.has_audio {
        if layout.loudnorm {
            args.extend(["-map".into(), "[outa]".into()]);
        } else {
            args.extend(["-map".into(), "0:a:0?".into()]);
        }
        args.extend(["-c:a".into(), "aac".into(), "-b:a".into(), "192k".into()]);
    }

    match encoder {
        "h264_nvenc" => {
            args.extend([
                "-c:v".into(),
                "h264_nvenc".into(),
                "-preset".into(),
                "p4".into(),
                "-cq".into(),
                "21".into(),
            ]);
        }
        "h264_amf" => {
            args.extend([
                "-c:v".into(),
                "h264_amf".into(),
                "-quality".into(),
                "balanced".into(),
                "-rc".into(),
                "cqp".into(),
                "-qp_i".into(),
                "21".into(),
                "-qp_p".into(),
                "21".into(),
            ]);
        }
        "h264_qsv" => {
            args.extend([
                "-c:v".into(),
                "h264_qsv".into(),
                "-global_quality".into(),
                "21".into(),
            ]);
        }
        _ => {
            args.extend([
                "-c:v".into(),
                "libx264".into(),
                "-preset".into(),
                "veryfast".into(),
                "-crf".into(),
                "20".into(),
            ]);
        }
    }

    args.extend([
        "-movflags".into(),
        "+faststart".into(),
        "-progress".into(),
        "pipe:1".into(),
        "-nostats".into(),
        output_path.to_string_lossy().into_owned(),
    ]);
    args
}

pub fn format_command_audit(ffmpeg_bin: &Path, args: &[String]) -> String {
    let mut parts = Vec::with_capacity(args.len() + 1);
    parts.push(quote_arg(&ffmpeg_bin.to_string_lossy()));
    for a in args {
        parts.push(quote_arg(a));
    }
    parts.join(" ")
}

fn quote_arg(s: &str) -> String {
    if s.contains(' ') || s.contains(';') || s.contains('[') || s.contains(']') || s.contains('\'') {
        format!("\"{}\"", s.replace('"', "\\\""))
    } else {
        s.to_string()
    }
}

pub fn new_hidden_command(bin: &Path) -> Command {
    let mut cmd = Command::new(bin);
    #[cfg(windows)]
    cmd.creation_flags(CREATE_NO_WINDOW);
    cmd
}

/// Locates bundled `ffmpeg.exe`/`ffprobe.exe`, WinGet shims/packages, or system PATH.
pub fn resolve_binary(tool: &str) -> PathBuf {
    let exe_name = if cfg!(windows) {
        format!("{tool}.exe")
    } else {
        tool.to_string()
    };

    if let Ok(cur_exe) = std::env::current_exe() {
        if let Some(dir) = cur_exe.parent() {
            let bundled = dir.join("binaries").join(&exe_name);
            if bundled.is_file() {
                return bundled;
            }
            let sibling = dir.join(&exe_name);
            if sibling.is_file() {
                return sibling;
            }
        }
    }

    if let Ok(cwd) = std::env::current_dir() {
        let dev_bin = cwd.join("binaries").join(&exe_name);
        if dev_bin.is_file() {
            return dev_bin;
        }
    }

    if let Ok(local_app_data) = std::env::var("LOCALAPPDATA") {
        let base = PathBuf::from(&local_app_data)
            .join("Microsoft")
            .join("WinGet");
        let link = base.join("Links").join(&exe_name);
        if link.is_file() {
            return link;
        }
        let pkgs = base.join("Packages");
        if let Ok(entries) = std::fs::read_dir(pkgs) {
            for entry in entries.flatten() {
                let name = entry.file_name().to_string_lossy().to_lowercase();
                if name.contains("ffmpeg") {
                    if let Some(found) = find_file_recursive(&entry.path(), &exe_name, 3) {
                        return found;
                    }
                }
            }
        }
    }

    PathBuf::from(tool)
}

fn find_file_recursive(dir: &Path, target_name: &str, depth: u8) -> Option<PathBuf> {
    if depth == 0 {
        return None;
    }
    let entries = std::fs::read_dir(dir).ok()?;
    for entry in entries.flatten() {
        let path = entry.path();
        if path.is_file() {
            if let Some(n) = path.file_name().and_then(|s| s.to_str()) {
                if n.eq_ignore_ascii_case(target_name) {
                    return Some(path);
                }
            }
        } else if path.is_dir() {
            if let Some(found) = find_file_recursive(&path, target_name, depth - 1) {
                return Some(found);
            }
        }
    }
    None
}

pub async fn probe_single_video(ffprobe_bin: &Path, video_path: &str) -> Result<VideoMeta, String> {
    let out = new_hidden_command(ffprobe_bin)
        .args([
            "-v",
            "quiet",
            "-print_format",
            "json",
            "-show_format",
            "-show_streams",
            video_path,
        ])
        .output()
        .await
        .map_err(|e| format!("Falha ao executar ffprobe ({}): {e}", ffprobe_bin.display()))?;

    if !out.status.success() {
        return Err(format!("ffprobe não conseguiu ler o arquivo: {video_path}"));
    }

    let root: serde_json::Value = serde_json::from_slice(&out.stdout)
        .map_err(|e| format!("JSON inválido do ffprobe: {e}"))?;

    let streams = root["streams"]
        .as_array()
        .ok_or_else(|| "Nenhuma stream encontrada no vídeo".to_string())?;

    let vstream = streams
        .iter()
        .find(|s| s["codec_type"].as_str() == Some("video"))
        .ok_or_else(|| "Arquivo sem trilha de vídeo".to_string())?;

    let has_audio = streams
        .iter()
        .any(|s| s["codec_type"].as_str() == Some("audio"));

    let width = vstream["width"].as_u64().unwrap_or(1920) as u32;
    let height = vstream["height"].as_u64().unwrap_or(1080) as u32;

    let duration_sec = root["format"]["duration"]
        .as_str()
        .and_then(|s| s.parse::<f64>().ok())
        .or_else(|| {
            vstream["duration"]
                .as_str()
                .and_then(|s| s.parse::<f64>().ok())
        })
        .unwrap_or(0.0);

    let fps = vstream["r_frame_rate"]
        .as_str()
        .and_then(parse_fraction)
        .unwrap_or(60.0);

    let file_name = Path::new(video_path)
        .file_name()
        .and_then(|s| s.to_str())
        .unwrap_or(video_path)
        .to_string();

    Ok(VideoMeta {
        path: video_path.to_string(),
        file_name,
        width,
        height,
        duration_sec,
        fps,
        has_audio,
    })
}

fn parse_fraction(s: &str) -> Option<f64> {
    if let Some((num, den)) = s.split_once('/') {
        let n: f64 = num.parse().ok()?;
        let d: f64 = den.parse().ok()?;
        if d > 0.0 {
            return Some((n / d * 100.0).round() / 100.0);
        }
    }
    s.parse().ok()
}

pub async fn detect_available_encoders(ffmpeg_bin: &Path) -> Vec<String> {
    // 256x256 satisfies NVENC/AMF/QSV hardware minimum frame size requirements
    let probe_one = |enc: &'static str| async move {
        let res = new_hidden_command(ffmpeg_bin)
            .args([
                "-hide_banner",
                "-loglevel",
                "error",
                "-f",
                "lavfi",
                "-i",
                "color=c=black:s=256x256:d=0.1:r=10",
                "-frames:v",
                "1",
                "-c:v",
                enc,
                "-f",
                "null",
                "-",
            ])
            .output()
            .await;
        matches!(res, Ok(o) if o.status.success())
    };

    let (nvenc, amf, qsv) = tokio::join!(
        probe_one("h264_nvenc"),
        probe_one("h264_amf"),
        probe_one("h264_qsv"),
    );

    let mut list = Vec::new();
    if nvenc {
        list.push("h264_nvenc".to_string());
    }
    if amf {
        list.push("h264_amf".to_string());
    }
    if qsv {
        list.push("h264_qsv".to_string());
    }
    list.push("libx264".to_string());
    list
}

pub async fn run_render_job<F>(
    ffmpeg_bin: &Path,
    job: &RenderJob,
    mut on_progress: F,
) -> Result<(PathBuf, String), (String, String)>
where
    F: FnMut(f64, &str),
{
    let output_path = compute_unique_output_path(&job.meta.path, &job.output_dir);
    if let Some(parent) = output_path.parent() {
        let _ = tokio::fs::create_dir_all(parent).await;
    }

    let args = build_ffmpeg_args(&job.meta, &job.layout, &job.encoder, &output_path);
    let audit_cmd = format_command_audit(ffmpeg_bin, &args);
    on_progress(1.0, &audit_cmd);

    let mut child = new_hidden_command(ffmpeg_bin)
        .args(&args)
        .stdout(std::process::Stdio::piped())
        .stderr(std::process::Stdio::piped())
        .spawn()
        .map_err(|e| (format!("Falha ao iniciar ffmpeg: {e}"), audit_cmd.clone()))?;

    let stdout = child.stdout.take().unwrap();
    let stderr = child.stderr.take().unwrap();

    let stderr_task = tokio::spawn(async move {
        let mut buf = String::new();
        let mut reader = BufReader::new(stderr);
        let _ = reader.read_to_string(&mut buf).await;
        buf
    });

    let total_us = (job.meta.duration_sec.max(0.1)) * 1_000_000.0;
    let mut lines = BufReader::new(stdout).lines();

    while let Ok(Some(line)) = lines.next_line().await {
        if let Some(val_str) = line.strip_prefix("out_time_us=") {
            if let Ok(us) = val_str.trim().parse::<f64>() {
                if us >= 0.0 {
                    let pct = ((us / total_us) * 100.0).clamp(1.0, 99.0);
                    on_progress(pct, &audit_cmd);
                }
            }
        }
    }

    let status = child
        .wait()
        .await
        .map_err(|e| (format!("Erro aguardando ffmpeg: {e}"), audit_cmd.clone()))?;

    let stderr_log = stderr_task.await.unwrap_or_default();

    if status.success() {
        Ok((output_path, audit_cmd))
    } else {
        let tail: String = stderr_log
            .lines()
            .rev()
            .take(4)
            .collect::<Vec<_>>()
            .into_iter()
            .rev()
            .collect::<Vec<_>>()
            .join(" | ");
        Err((
            if tail.is_empty() {
                format!("FFmpeg encerrou com código {:?}", status.code())
            } else {
                tail
            },
            audit_cmd,
        ))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn default_layout() -> LayoutConfig {
        LayoutConfig {
            blur_enabled: true,
            blur_strength: 10,
            gameplay: GameplayConfig {
                zoom: 1.8,
                x: 0.5,
                y: 0.58,
            },
            webcam: WebcamConfig {
                enabled: true,
                crop_x: 0.02,
                crop_y: 0.04,
                crop_w: 0.24,
                crop_h: 0.24,
                x: 0.5,
                y: 0.18,
                scale: 0.62,
                border_radius: 0.08,
                lock_aspect: false,
            },
            loudnorm: false,
        }
    }

    #[test]
    fn parity_with_typescript_layout_math() {
        let cfg = default_layout();
        let b1080 = compute_boxes(1920, 1080, &cfg);
        assert_eq!(
            b1080,
            ComputedBoxes {
                gp_w: 1944,
                gp_h: 1094,
                gp_x: -432,
                gp_y: 567,
                crop_x: 38,
                crop_y: 44,
                crop_w: 460,
                crop_h: 260,
                wc_w: 670,
                wc_h: 378,
                wc_x: 205,
                wc_y: 157,
                wc_radius: 30,
            }
        );

        let b720 = compute_boxes(1280, 720, &cfg);
        assert_eq!(b720.gp_w, b1080.gp_w);
        assert_eq!(b720.gp_h, b1080.gp_h);
        assert_eq!(b720.wc_w, b1080.wc_w);
        assert_eq!(b720.wc_x, b1080.wc_x);
    }

    #[test]
    fn filter_complex_uses_downscaled_blur_and_single_frame_mask() {
        let cfg = default_layout();
        let (_, fc) = build_filter_complex(1920, 1080, &cfg);
        assert!(fc.contains("scale=180:320:force_original_aspect_ratio=increase"));
        assert!(fc.contains("boxblur=10:2"));
        assert!(fc.contains("trim=end_frame=1[wc_mask]"));
        assert!(fc.contains("alphamerge[wc]"));
    }
}
