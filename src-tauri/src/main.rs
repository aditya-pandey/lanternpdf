#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod fonts;
mod link;
mod opener;
mod save;

use std::{
    collections::HashMap,
    io::ErrorKind,
    path::{Path, PathBuf},
    sync::Mutex,
};

use save::{identity, same_file, save_new, write_whole};
use serde::Serialize;
use tauri::{
    http::{header::CONTENT_SECURITY_POLICY, HeaderValue},
    ipc::{InvokeBody, Request, Response},
    webview::WebviewWindowBuilder,
    AppHandle, DragDropEvent, Emitter, Manager, RunEvent, State, WindowEvent,
};
use tauri_plugin_dialog::DialogExt;

/// Workers do not inherit the page policy, and Tauri only attaches one to HTML.
/// Every script gets this, so a worker cannot reach the network either.
const WORKER_CSP: &str =
    "default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; connect-src 'self'";

#[derive(Clone, Default, Serialize)]
struct Arrived {
    path: String,
    name: String,
    /// Opened from Finder or the Dock, so the person expects to see it.
    opened: bool,
    /// Why it cannot be added, when that is known already.
    refused: Option<&'static str>,
}

/// Files the person handed over. Only these can be read, and none of them can be written, even after a rename.
#[derive(Default)]
struct Files {
    allowed: Mutex<HashMap<PathBuf, Option<(u64, u64)>>>,
    waiting: Mutex<Vec<Arrived>>,
    /// The folder chosen for saving several files at once.
    folder: Mutex<Option<PathBuf>>,
}

/// The scanner takes all of these. On the table itself the page allows only the first three.
const PHOTOS: [&str; 6] = ["jpg", "jpeg", "png", "heic", "heif", "webp"];

fn supported(path: &Path) -> bool {
    path.extension()
        .and_then(|e| e.to_str())
        .map(|e| e.to_ascii_lowercase())
        .map(|e| e == "pdf" || PHOTOS.contains(&e.as_str()))
        .unwrap_or(false)
}

fn accept(files: &Files, paths: Vec<PathBuf>) -> Vec<Arrived> {
    let mut allowed = files.allowed.lock().unwrap();
    paths
        .into_iter()
        .map(|p| {
            let arrived = Arrived {
                path: p.to_string_lossy().into_owned(),
                name: p
                    .file_name()
                    .map(|n| n.to_string_lossy().into_owned())
                    .unwrap_or_default(),
                refused: p.is_dir().then_some("this is a folder. Open it and drop the files inside."),
                ..Default::default()
            };
            // Other kinds of file are only named, so the page can say it cannot open them.
            if arrived.refused.is_none() && supported(&p) {
                let known = identity(&p);
                allowed.insert(p, known);
            }
            arrived
        })
        .collect()
}

/// Files can arrive before the page is listening, so they wait here until it asks.
fn deliver(app: &AppHandle, arrived: Vec<Arrived>) {
    if arrived.is_empty() {
        return;
    }
    app.state::<Files>().waiting.lock().unwrap().extend(arrived);
    let _ = app.emit("files-waiting", ());
}

/// Files dropped into the window. Mail, Photos and browsers also let people drag things that are not files yet.
fn dropped(app: &AppHandle, paths: Vec<PathBuf>) {
    let mut arrived = accept(&app.state::<Files>(), paths);
    if arrived.is_empty() {
        arrived.push(Arrived {
            name: "What you dropped".into(),
            refused: Some("this is not a file yet. Save it first, then drop the saved file."),
            ..Default::default()
        });
    }
    deliver(app, arrived);
}

/// Files opened from outside: "Open with", a file dropped on the Dock icon, or the command line.
fn opened(app: &AppHandle, paths: Vec<PathBuf>) {
    let mut arrived = accept(&app.state::<Files>(), paths);
    if arrived.is_empty() {
        return;
    }
    arrived.iter_mut().for_each(|a| a.opened = true);
    deliver(app, arrived);
    // macOS brings the app to the front, but leaves a window in the Dock where it is.
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.unminimize();
    }
}

#[tauri::command]
fn take_waiting(files: State<'_, Files>) -> Vec<Arrived> {
    std::mem::take(&mut *files.waiting.lock().unwrap())
}

#[tauri::command]
async fn pick_files(app: AppHandle, photos: bool) -> Vec<Arrived> {
    let dialog = app.dialog().file();
    let dialog = if photos {
        dialog.add_filter("Photos", &PHOTOS)
    } else {
        dialog.add_filter("PDFs and images", &["pdf", "jpg", "jpeg", "png"])
    };
    let picked = dialog
        .blocking_pick_files()
        .unwrap_or_default();
    let paths = picked.into_iter().filter_map(|p| p.into_path().ok()).collect();
    accept(&app.state::<Files>(), paths)
}

#[tauri::command]
async fn read_file(path: String, files: State<'_, Files>) -> Result<Response, String> {
    let path = PathBuf::from(path);
    if !files.allowed.lock().unwrap().contains_key(&path) {
        return Err("This file was not opened by you.".into());
    }
    std::fs::read(&path).map(Response::new).map_err(|e| match e.kind() {
        ErrorKind::NotFound => "it is no longer where it was.".into(),
        ErrorKind::PermissionDenied => "this computer does not let Lantern PDF read it.".into(),
        _ => e.to_string(),
    })
}

/// The font of this computer that a PDF calls `name`, for letters that the file lacks. Empty when it is not here.
#[tauri::command]
async fn find_font(name: String) -> Response {
    Response::new(fonts::find(&name).unwrap_or_default())
}

/// Splits a save into its name and bytes. Folder parts in the name are ignored.
fn named_bytes<'a>(request: &'a Request<'_>) -> Result<(String, &'a [u8]), String> {
    let InvokeBody::Raw(bytes) = request.body() else {
        return Err("Expected the file as raw bytes.".into());
    };
    let name = request
        .headers()
        .get("x-file-name")
        .and_then(|v| v.to_str().ok())
        .map(percent_decode)
        .and_then(|n| Path::new(&n).file_name().map(|n| n.to_string_lossy().into_owned()))
        .unwrap_or_else(|| "Untitled.pdf".into());
    Ok((name, bytes))
}

#[tauri::command]
async fn pick_folder(app: AppHandle) -> Option<String> {
    let folder = app.dialog().file().blocking_pick_folder()?.into_path().ok()?;
    let name = folder.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default();
    *app.state::<Files>().folder.lock().unwrap() = Some(folder);
    Some(name)
}

/// Never replaces a file that is already there. A second "Report 1.pdf" becomes "Report 1 (2).pdf".
#[tauri::command]
async fn save_in_folder(files: State<'_, Files>, request: Request<'_>) -> Result<(), String> {
    let (name, bytes) = named_bytes(&request)?;
    let folder = files.folder.lock().unwrap().clone().ok_or("No folder was chosen.")?;
    save_new(&folder, &name, bytes)
}

/// The body is the finished PDF. The person picks the place, so the page never names a path.
#[tauri::command]
async fn save_file(app: AppHandle, request: Request<'_>) -> Result<Option<String>, String> {
    let (name, bytes) = named_bytes(&request)?;
    let Some(target) = app
        .dialog()
        .file()
        .set_file_name(name)
        .add_filter("PDF", &["pdf"])
        .blocking_save_file()
    else {
        return Ok(None);
    };
    let target = target.into_path().map_err(|e| e.to_string())?;
    let opened = app.state::<Files>().allowed.lock().unwrap().clone();
    let place = identity(&target);
    if opened.iter().any(|(source, known)| same_file(source, &target) || (known.is_some() && *known == place)) {
        return Err("That is a file you opened here, and originals are never changed. Choose another name.".into());
    }
    write_whole(&target, bytes)?;
    Ok(Some(
        target.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default(),
    ))
}

#[tauri::command]
async fn open_link(url: String) -> Result<(), String> {
    link::open(&url)
}

/// The page has laid its sheets ready. The print window of the system shows them.
#[tauri::command]
async fn print_pages(window: tauri::WebviewWindow) -> Result<(), String> {
    window.print().map_err(|e| e.to_string())
}

/// Whether PDFs on this computer open here.
#[tauri::command]
async fn is_opener() -> bool {
    opener::is_ours()
}

#[tauri::command]
async fn make_opener() -> Result<Option<&'static str>, String> {
    opener::make_ours()
}

fn percent_decode(input: &str) -> String {
    let raw = input.as_bytes();
    let mut out = Vec::with_capacity(raw.len());
    let mut i = 0;
    while i < raw.len() {
        let hex = (raw[i] == b'%')
            .then(|| input.get(i + 1..i + 3))
            .flatten()
            .and_then(|h| u8::from_str_radix(h, 16).ok());
        match hex {
            Some(byte) => {
                out.push(byte);
                i += 3;
            }
            None => {
                out.push(raw[i]);
                i += 1;
            }
        }
    }
    String::from_utf8_lossy(&out).into_owned()
}

/// Packaged-app checks. Inputs and the output folder come from the environment.
#[cfg(feature = "selftest")]
mod selftest {
    use super::*;

    /// A page that fails to start says so instead of going silent.
    pub const REPORT_ERRORS: &str = r#"
        const tell = (e) => window.__TAURI_INTERNALS__.invoke('selftest_done', { report: JSON.stringify([
            { check: 'start', ok: false, note: String(e.reason?.stack ?? e.reason ?? e.error?.stack ?? e.message ?? e.target?.src ?? e.violatedDirective) }]) });
        addEventListener('error', tell, true);
        addEventListener('unhandledrejection', tell);
        const note = (text) => window.__TAURI_INTERNALS__.invoke('selftest_note', { text: `${Math.round(performance.now())} ms ${text} ${document.visibilityState}` });
        note('start');
        addEventListener('visibilitychange', () => note('changed to'), true);
        window.selftestNote = note;
    "#;

    /// Stays in front, because macOS does not draw a covered window. LP_THROTTLE=1 leaves macOS free to pause a hidden one.
    pub fn prepare<'a, R: tauri::Runtime, M: tauri::Manager<R>>(window: WebviewWindowBuilder<'a, R, M>) -> WebviewWindowBuilder<'a, R, M> {
        let on = |name: &str| std::env::var(name).is_ok_and(|v| v == "1");
        let window = window.initialization_script(REPORT_ERRORS).always_on_top(true);
        if on("LP_THROTTLE") {
            window.background_throttling(tauri::utils::config::BackgroundThrottlingPolicy::Suspend)
        } else {
            window
        }
    }

    /// Hides the window when LP_HIDDEN=1, as if the person had switched away.
    #[tauri::command]
    pub fn selftest_hide(window: tauri::WebviewWindow) -> bool {
        std::env::var("LP_HIDDEN").is_ok_and(|v| v == "1") && window.hide().is_ok()
    }

    #[tauri::command]
    pub fn selftest_note(text: String) {
        eprintln!("{text}");
    }

    #[tauri::command]
    pub fn selftest_inputs(files: State<'_, Files>) -> Vec<Arrived> {
        let list = std::env::var("LP_INPUTS").unwrap_or_default();
        accept(&files, list.split('|').filter(|s| !s.is_empty()).map(PathBuf::from).collect())
    }

    #[tauri::command]
    pub fn selftest_probe_url() -> String {
        std::env::var("LP_PROBE").unwrap_or_default()
    }

    #[tauri::command]
    pub fn selftest_write(request: Request<'_>) -> Result<(), String> {
        let InvokeBody::Raw(bytes) = request.body() else { return Err("raw bytes".into()) };
        let name = request.headers().get("x-file-name").and_then(|v| v.to_str().ok()).unwrap_or("out");
        let dir = PathBuf::from(std::env::var("LP_OUT").map_err(|e| e.to_string())?);
        let name = Path::new(name).file_name().ok_or("name")?;
        write_whole(&dir.join(name), bytes)
    }

    #[tauri::command]
    pub fn selftest_done(app: AppHandle, report: String) {
        println!("{report}");
        app.exit(0);
    }
}

fn main() {
    let builder = tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .manage(Files::default());

    #[cfg(not(feature = "selftest"))]
    let builder = builder.invoke_handler(tauri::generate_handler![
        take_waiting,
        pick_files,
        read_file,
        find_font,
        pick_folder,
        save_in_folder,
        save_file,
        open_link,
        is_opener,
        make_opener,
        print_pages
    ]);
    #[cfg(feature = "selftest")]
    let builder = builder.invoke_handler(tauri::generate_handler![
        take_waiting,
        pick_files,
        read_file,
        find_font,
        pick_folder,
        save_in_folder,
        save_file,
        open_link,
        is_opener,
        make_opener,
        print_pages,
        selftest::selftest_inputs,
        selftest::selftest_probe_url,
        selftest::selftest_write,
        selftest::selftest_done,
        selftest::selftest_note,
        selftest::selftest_hide
    ]);

    builder
        .setup(|app| {
            let config = app.config().app.windows[0].clone();
            let window = WebviewWindowBuilder::from_config(app.handle(), &config)?;
            #[cfg(feature = "selftest")]
            let window = selftest::prepare(window);
            let window = window
                .on_web_resource_request(|request, response| {
                    if request.uri().path().ends_with(".js") {
                        response
                            .headers_mut()
                            .insert(CONTENT_SECURITY_POLICY, HeaderValue::from_static(WORKER_CSP));
                    }
                })
                .build()?;
            // The title bar would take a dropped file and lose it. Without this it goes back to where it came from.
            #[cfg(target_os = "macos")]
            unsafe {
                let native = window.ns_window()? as *mut objc2::runtime::AnyObject;
                let _: () = objc2::msg_send![native, unregisterDraggedTypes];
            }
            #[cfg(not(target_os = "macos"))]
            opened(app.handle(), std::env::args_os().skip(1).map(PathBuf::from).filter(|p| p.exists()).collect());
            Ok(())
        })
        .on_window_event(|window, event| {
            if let WindowEvent::DragDrop(drag) = event {
                let app = window.app_handle();
                match drag {
                    DragDropEvent::Enter { paths, .. } => {
                        let _ = app.emit("files-over", !paths.is_empty());
                    }
                    DragDropEvent::Leave => {
                        let _ = app.emit("files-over", false);
                    }
                    DragDropEvent::Drop { paths, .. } => {
                        let _ = app.emit("files-over", false);
                        dropped(app, paths.clone());
                    }
                    _ => {}
                }
            }
        })
        .build(tauri::generate_context!())
        .expect("could not start Lantern PDF")
        .run(|_app, _event| {
            #[cfg(any(target_os = "macos", target_os = "ios", target_os = "android"))]
            if let RunEvent::Opened { urls } = _event {
                opened(_app, urls.into_iter().filter_map(|u| u.to_file_path().ok()).collect());
            }
        });
}
