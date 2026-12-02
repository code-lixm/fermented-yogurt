//! The Fermented Yogurt shell for Windows and Linux.
//!
//! A shell is thin by design: it shows what a hub has and what it is doing right now. It never holds the meetings
//! and never records anything itself — the hub does that, and the shell only talks to it over the hub API on
//! 127.0.0.1 with the token (the same contract the SwiftUI shell and the Android entry use).

use futures_util::StreamExt;
use serde::{de::DeserializeOwned, Deserialize, Serialize};
use std::io::BufRead;
use std::sync::Mutex;
use std::time::Duration;
use tauri::{AppHandle, Emitter, Manager, State};
use tokio_tungstenite::tungstenite::Message;

/// What the shell remembers about the hub it talks to.
#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HubConfig {
    /// the address of the hub, for instance http://127.0.0.1:8080
    pub url: String,
    /// the token the hub asks for
    pub token: String,
}

/// A meeting as the hub shows it.
#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HubMeeting {
    pub id: String,
    pub title: String,
    pub started_at: u64,
    #[serde(default)]
    pub ended_at: Option<u64>,
    #[serde(default)]
    pub trashed_at: Option<u64>,
}

/// A search hit as the hub shows it.
#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HubSearchHit {
    pub meeting_id: String,
    #[serde(default)]
    pub title: String,
    pub snippet: String,
}

/// The state of the hub, as the live socket sends it.
#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LiveState {
    pub kind: String,
    #[serde(default)]
    pub meeting_id: Option<String>,
    #[serde(default)]
    pub title: Option<String>,
    #[serde(default)]
    pub source: Option<String>,
    #[serde(default)]
    pub can_stop: Option<bool>,
    #[serde(default)]
    pub can_ask: Option<bool>,
}

/// The shell's own state: the hub it knows and the client it talks to it with.
pub struct ShellState {
    config: Mutex<HubConfig>,
    http: reqwest::Client,
}

impl ShellState {
    fn config(&self) -> HubConfig {
        self.config.lock().map(|c| c.clone()).unwrap_or_default()
    }

    fn set_config(&self, config: HubConfig) {
        if let Ok(mut current) = self.config.lock() {
            *current = config;
        }
    }

    async fn get_json<T: DeserializeOwned>(&self, path: &str) -> Result<T, String> {
        let config = self.config();
        let url = format!("{}{}", config.url.trim_end_matches('/'), path);
        let answer = self
            .http
            .get(url)
            .bearer_auth(&config.token)
            .send()
            .await
            .map_err(|e| e.to_string())?;
        if !answer.status().is_success() {
            return Err(format!("the hub answered {}", answer.status()));
        }
        answer.json::<T>().await.map_err(|e| e.to_string())
    }

    async fn post(&self, path: &str) -> Result<(), String> {
        let config = self.config();
        let url = format!("{}{}", config.url.trim_end_matches('/'), path);
        let answer = self
            .http
            .post(url)
            .bearer_auth(&config.token)
            .send()
            .await
            .map_err(|e| e.to_string())?;
        if !answer.status().is_success() {
            return Err(format!("the hub answered {}", answer.status()));
        }
        Ok(())
    }
}

/// The address of the live socket of a hub.
fn live_socket_url(url: &str, token: &str) -> String {
    let mut address = url::Url::parse(url).unwrap_or_else(|_| url::Url::parse("http://127.0.0.1:8080").expect("a fixed address"));
    let scheme = if address.scheme() == "https" { "wss" } else { "ws" };
    let _ = address.set_scheme(scheme);
    address.set_path("/ws");
    address.set_query(Some(&format!(
        "token={}",
        url::form_urlencoded::byte_serialize(token.as_bytes()).collect::<String>()
    )));
    address.to_string()
}

/// Where the core is, when the shell carries it: the bundle of the hub, and the Node runtime that runs it.
fn find_hub_bundle(app: &AppHandle) -> Option<std::path::PathBuf> {
    if let Ok(path) = std::env::var("FERMENTED_YOGURT_HUB_BUNDLE") {
        let path = std::path::PathBuf::from(path);
        if path.is_file() {
            return Some(path);
        }
    }
    let mut candidates: Vec<std::path::PathBuf> = Vec::new();
    if let Ok(dir) = app.path().resource_dir() {
        candidates.push(dir.join("hub.js"));
    }
    if let Ok(exe) = std::env::current_exe() {
        if let Some(folder) = exe.parent() {
            candidates.push(folder.join("hub.js"));
        }
    }
    candidates.into_iter().find(|path| path.is_file())
}

/// The Node runtime: the one that is in the bundle, or the one of the system.
fn find_node(app: &AppHandle) -> Option<std::path::PathBuf> {
    if let Ok(path) = std::env::var("FERMENTED_YOGURT_NODE") {
        let path = std::path::PathBuf::from(path);
        if path.is_file() {
            return Some(path);
        }
    }
    let name = if cfg!(windows) { "node.exe" } else { "node" };
    let mut candidates: Vec<std::path::PathBuf> = Vec::new();
    if let Ok(dir) = app.path().resource_dir() {
        candidates.push(dir.join(name));
    }
    if let Ok(exe) = std::env::current_exe() {
        if let Some(folder) = exe.parent() {
            candidates.push(folder.join(name));
        }
    }
    if let Some(found) = candidates.into_iter().find(|path| path.is_file()) {
        return Some(found);
    }
    // the one of the system
    let path = std::env::var("PATH").unwrap_or_default();
    std::env::split_paths(&path)
        .map(|folder| folder.join(name))
        .find(|path| path.is_file())
}

/// Starts the core next to the shell and tells it where it is.
///
/// The core is TypeScript, so it needs a Node runtime: the bundle of the shell (`hub.js`) and the runtime that
/// goes with it are looked for next to the program, and the ones of the system are the last try.
fn start_local_hub(app: &AppHandle) -> Option<HubConfig> {
    let bundle = find_hub_bundle(app)?;
    let node = find_node(app)?;
    let data = app
        .path()
        .app_data_dir()
        .ok()?
        .join("hub");
    let _ = std::fs::create_dir_all(&data);

    let mut child = std::process::Command::new(&node)
        .arg(&bundle)
        .env("FERMENTED_YOGURT_DATA", &data)
        .env("FERMENTED_YOGURT_HUB_PORT", "0")
        .stdout(std::process::Stdio::piped())
        .spawn()
        .ok()?;

    // the core says which port it took, and writes its token next to the data
    let port = child.stdout.take().and_then(|out| {
        let reader = std::io::BufReader::new(out);
        let mut port = None;
        for line in reader.lines().map_while(Result::ok) {
            if let Some(rest) = line.strip_prefix("the hub listens on ") {
                port = rest.trim().parse::<u16>().ok();
                break;
            }
        }
        port
    })?;

    let token = std::fs::read_to_string(data.join("hub-token")).ok()?;
    let token = token.trim().to_string();
    if token.is_empty() {
        return None;
    }
    Some(HubConfig {
        url: format!("http://127.0.0.1:{}", port),
        token,
    })
}

/// What the shell knows about the hub.
#[tauri::command]
fn hub_config(state: State<'_, ShellState>) -> HubConfig {
    state.config()
}

/// Points the shell at a hub and remembers it.
#[tauri::command]
fn configure(state: State<'_, ShellState>, app: AppHandle, url: String, token: String) -> HubConfig {
    let config = HubConfig { url, token };
    state.set_config(config.clone());
    if let Ok(dir) = app.path().app_config_dir() {
        let _ = std::fs::create_dir_all(&dir);
        let _ = std::fs::write(dir.join("hub.json"), serde_json::to_string_pretty(&config).unwrap_or_default());
    }
    watch_live(app, config.url.clone(), config.token.clone());
    config
}

/// The state of the hub right now.
#[tauri::command]
async fn hub_state(state: State<'_, ShellState>) -> Result<LiveState, String> {
    state.get_json("/api/v1/state").await
}

/// The meetings the hub has.
#[tauri::command]
async fn hub_meetings(state: State<'_, ShellState>) -> Result<Vec<HubMeeting>, String> {
    #[derive(Deserialize)]
    struct Answer {
        meetings: Vec<HubMeeting>,
    }
    let answer: Answer = state.get_json("/api/v1/meetings").await?;
    Ok(answer.meetings)
}

/// Searches the notes and transcripts of the hub.
#[tauri::command]
async fn hub_search(state: State<'_, ShellState>, query: String) -> Result<Vec<HubSearchHit>, String> {
    #[derive(Deserialize)]
    struct Answer {
        hits: Vec<HubSearchHit>,
    }
    let path = format!("/api/v1/search?q={}", url::form_urlencoded::byte_serialize(query.as_bytes()).collect::<String>());
    let answer: Answer = state.get_json(&path).await?;
    Ok(answer.hits)
}

/// Asks the hub a question.
#[tauri::command]
async fn hub_ask(state: State<'_, ShellState>, question: String) -> Result<String, String> {
    #[derive(Deserialize)]
    struct Answer {
        text: String,
    }
    let config = state.config();
    let url = format!("{}/api/v1/ask", config.url.trim_end_matches('/'));
    let answer = state
        .http
        .post(url)
        .bearer_auth(&config.token)
        .json(&serde_json::json!({ "question": question }))
        .send()
        .await
        .map_err(|e| e.to_string())?;
    if !answer.status().is_success() {
        return Err(format!("the hub answered {}", answer.status()));
    }
    let answer: Answer = answer.json().await.map_err(|e| e.to_string())?;
    Ok(answer.text)
}

/// Starts a recording on the hub.
#[tauri::command]
async fn hub_start(state: State<'_, ShellState>) -> Result<(), String> {
    state.post("/api/v1/record/start").await
}

/// Stops the recording that is running.
#[tauri::command]
async fn hub_stop(state: State<'_, ShellState>) -> Result<(), String> {
    state.post("/api/v1/record/stop").await
}

/// Listens to the live socket of the hub and tells the window about every change.
fn watch_live(app: AppHandle, url: String, token: String) {
    tauri::async_runtime::spawn(async move {
        let socket_url = live_socket_url(&url, &token);
        loop {
            match tokio_tungstenite::connect_async(&socket_url).await {
                Ok((mut socket, _)) => {
                    let _ = app.emit("live-connected", ());
                    while let Some(Ok(message)) = socket.next().await {
                        match message {
                            Message::Text(text) => {
                                let _ = app.emit("live", text);
                            }
                            Message::Close(_) => break,
                            _ => {}
                        }
                    }
                }
                Err(e) => {
                    let _ = app.emit("live-error", e.to_string());
                }
            }
            tokio::time::sleep(Duration::from_secs(3)).await;
        }
    });
}

/// The window of the shell.
#[tauri::command]
fn show_window(app: AppHandle) {
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.show();
        let _ = window.set_focus();
    }
}

/// Starts the shell.
pub fn run() {
    tauri::Builder::default()
        .manage(ShellState {
            config: Mutex::new(HubConfig::default()),
            http: reqwest::Client::new(),
        })
        .invoke_handler(tauri::generate_handler![
            hub_config,
            configure,
            hub_state,
            hub_meetings,
            hub_search,
            hub_ask,
            hub_start,
            hub_stop,
            show_window
        ])
        .setup(|app| {
            // the hub the shell was pointed at last time
            let mut config: Option<HubConfig> = None;
            if let Ok(dir) = app.path().app_config_dir() {
                let file = dir.join("hub.json");
                if let Ok(text) = std::fs::read_to_string(&file) {
                    if let Ok(known) = serde_json::from_str::<HubConfig>(&text) {
                        if !known.url.is_empty() {
                            config = Some(known);
                        }
                    }
                }
            }
            // no hub yet: the core that is in the bundle becomes one, next to the shell
            if config.is_none() {
                config = start_local_hub(app.handle());
            }
            if let Some(config) = config {
                let state = app.state::<ShellState>();
                state.set_config(config.clone());
                if let Ok(dir) = app.path().app_config_dir() {
                    let _ = std::fs::create_dir_all(&dir);
                    let _ = std::fs::write(
                        dir.join("hub.json"),
                        serde_json::to_string_pretty(&config).unwrap_or_default(),
                    );
                }
                watch_live(app.handle().clone(), config.url, config.token);
            }
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("the shell did not start");
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_live_socket_of_a_hub_is_on_the_same_address() {
        assert_eq!(
            live_socket_url("http://127.0.0.1:8080", "abc"),
            "ws://127.0.0.1:8080/ws?token=abc"
        );
        assert_eq!(
            live_socket_url("https://hub.example.com", "a b"),
            "wss://hub.example.com/ws?token=a+b"
        );
    }

    #[test]
    fn a_broken_address_still_gives_a_socket() {
        // the shell must not fall over when the address is not an address
        assert!(live_socket_url("not an address", "abc").starts_with("ws://127.0.0.1:8080/ws?"));
    }
}
