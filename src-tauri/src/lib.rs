pub mod ffmpeg;

use ffmpeg::{
    build_ffmpeg_args, compute_unique_output_path, detect_available_encoders, format_command_audit,
    probe_single_video, resolve_binary, run_render_job, LayoutConfig, RenderJob, VideoMeta,
};
use serde::Serialize;
use std::path::PathBuf;
use tauri::{AppHandle, Emitter, Manager, State};
use tokio::sync::mpsc;

pub struct EngineState {
    pub ffmpeg_path: PathBuf,
    pub ffprobe_path: PathBuf,
    pub queue_tx: mpsc::UnboundedSender<RenderJob>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SystemInfo {
    pub encoders: Vec<String>,
    pub preferred_encoder: String,
    pub ffmpeg_path: String,
    pub ffprobe_path: String,
    pub default_output_dir: String,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct RenderProgressPayload {
    id: String,
    status: &'static str,
    progress: f64,
    #[serde(skip_serializing_if = "Option::is_none")]
    output_path: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    command: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    error_msg: Option<String>,
}

#[tauri::command]
async fn init_system(state: State<'_, EngineState>) -> Result<SystemInfo, String> {
    let encoders = detect_available_encoders(&state.ffmpeg_path).await;
    let preferred = encoders
        .first()
        .cloned()
        .unwrap_or_else(|| "libx264".to_string());

    let default_output_dir = std::env::var("USERPROFILE")
        .map(|p| PathBuf::from(p).join("Videos").join("OpenVerticalClip"))
        .ok()
        .map(|p| p.to_string_lossy().into_owned())
        .unwrap_or_default();

    Ok(SystemInfo {
        encoders,
        preferred_encoder: preferred,
        ffmpeg_path: state.ffmpeg_path.to_string_lossy().into_owned(),
        ffprobe_path: state.ffprobe_path.to_string_lossy().into_owned(),
        default_output_dir,
    })
}

#[tauri::command]
async fn probe_videos(
    paths: Vec<String>,
    state: State<'_, EngineState>,
) -> Result<Vec<VideoMeta>, String> {
    let mut results = Vec::with_capacity(paths.len());
    for p in paths {
        let meta = probe_single_video(&state.ffprobe_path, &p).await?;
        results.push(meta);
    }
    Ok(results)
}

#[tauri::command]
fn preview_ffmpeg_command(
    meta: VideoMeta,
    layout: LayoutConfig,
    encoder: String,
    output_dir: String,
    state: State<'_, EngineState>,
) -> String {
    let out_path = compute_unique_output_path(&meta.path, &output_dir);
    let args = build_ffmpeg_args(&meta, &layout, &encoder, &out_path);
    format_command_audit(&state.ffmpeg_path, &args)
}

#[tauri::command]
fn enqueue_render(job: RenderJob, state: State<'_, EngineState>) -> Result<(), String> {
    state
        .queue_tx
        .send(job)
        .map_err(|_| "Worker de renderização indisponível".to_string())
}

#[tauri::command]
async fn write_text_file(path: String, contents: String) -> Result<(), String> {
    tokio::fs::write(&path, contents)
        .await
        .map_err(|e| format!("Erro ao salvar arquivo: {e}"))
}

#[tauri::command]
async fn read_text_file(path: String) -> Result<String, String> {
    tokio::fs::read_to_string(&path)
        .await
        .map_err(|e| format!("Erro ao ler arquivo: {e}"))
}

fn spawn_sequential_worker(
    app: AppHandle,
    ffmpeg_bin: PathBuf,
    mut rx: mpsc::UnboundedReceiver<RenderJob>,
) {
    // ponytail: 1 concurrent job avoids consumer NVENC session limit (3-8) and keeps 60fps UI smooth
    tauri::async_runtime::spawn(async move {
        while let Some(job) = rx.recv().await {
            let id = job.id.clone();
            let res = run_render_job(&ffmpeg_bin, &job, |pct, cmd| {
                let _ = app.emit(
                    "render-progress",
                    RenderProgressPayload {
                        id: id.clone(),
                        status: "rendering",
                        progress: pct,
                        output_path: None,
                        command: Some(cmd.to_string()),
                        error_msg: None,
                    },
                );
            })
            .await;

            match res {
                Ok((out_path, cmd)) => {
                    let _ = app.emit(
                        "render-progress",
                        RenderProgressPayload {
                            id,
                            status: "done",
                            progress: 100.0,
                            output_path: Some(out_path.to_string_lossy().into_owned()),
                            command: Some(cmd),
                            error_msg: None,
                        },
                    );
                }
                Err((err, cmd)) => {
                    let _ = app.emit(
                        "render-progress",
                        RenderProgressPayload {
                            id,
                            status: "error",
                            progress: 0.0,
                            output_path: None,
                            command: Some(cmd),
                            error_msg: Some(err),
                        },
                    );
                }
            }
        }
    });
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .setup(|app| {
            let ffmpeg_path = resolve_binary("ffmpeg");
            let ffprobe_path = resolve_binary("ffprobe");
            let (tx, rx) = mpsc::unbounded_channel::<RenderJob>();

            spawn_sequential_worker(app.handle().clone(), ffmpeg_path.clone(), rx);

            app.manage(EngineState {
                ffmpeg_path,
                ffprobe_path,
                queue_tx: tx,
            });
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            init_system,
            probe_videos,
            preview_ffmpeg_command,
            enqueue_render,
            write_text_file,
            read_text_file
        ])
        .run(tauri::generate_context!())
        .expect("Erro ao iniciar aplicação Tauri");
}
