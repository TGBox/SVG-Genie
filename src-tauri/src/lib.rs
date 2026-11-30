mod encoding;
mod ico_export;

use encoding::FileEncoding;
use serde::Serialize;

#[derive(Serialize)]
struct LoadedFile {
    path: String,
    text: String,
    encoding: FileEncoding,
}

#[tauri::command]
fn read_svg(path: String) -> Result<LoadedFile, String> {
    let bytes = std::fs::read(&path)
        .map_err(|e| format!("Datei konnte nicht gelesen werden: {e}"))?;
    let (text, encoding) = encoding::decode(&bytes)?;
    Ok(LoadedFile { path, text, encoding })
}

#[tauri::command]
fn write_svg(path: String, text: String, encoding: FileEncoding) -> Result<(), String> {
    let bytes = encoding::encode(&text, encoding)?;
    std::fs::write(&path, bytes).map_err(|e| format!("Datei konnte nicht gespeichert werden: {e}"))
}

/// Renders the SVG and writes it as a multi-size .ico file.
#[tauri::command]
fn export_ico(path: String, svg: String, sizes: Vec<u32>) -> Result<(), String> {
    let bytes = ico_export::svg_to_ico(&svg, &sizes)?;
    std::fs::write(&path, bytes).map_err(|e| format!("Icon konnte nicht gespeichert werden: {e}"))
}

/// Returns the file passed on the command line ("Öffnen mit…"), if any.
#[tauri::command]
fn launch_file() -> Option<String> {
    std::env::args()
        .skip(1)
        .find(|arg| arg.to_ascii_lowercase().ends_with(".svg"))
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .invoke_handler(tauri::generate_handler![read_svg, write_svg, export_ico, launch_file])
        .run(tauri::generate_context!())
        .expect("error while running SVG-Genie");
}
