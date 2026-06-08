const { app, BrowserWindow, ipcMain, shell, Tray, Menu } = require("electron");
const path = require("path");
const http = require("http");
const crypto = require("crypto");
const fs = require("fs");
const { exec } = require("child_process");

const CLIENT_ID = "ed7f89c89dcc476c906d1672c8a15616";
const REDIRECT_URI = "http://127.0.0.1:8888/callback";

const DEBUG_ALWAYS_SHOW = false;

const OVERLAY_WIDTH = 410;
const OVERLAY_HEIGHT = 145;
const OVERLAY_QUEUE_HEIGHT = 430;

const LEAGUE_PROCESS_NAME = "League of Legends";
const LEAGUE_SHOW_DELAY_MS = 8000;
const LEAGUE_CHECK_INTERVAL_MS = 2000;

const QUEUE_LIMIT = 10;
const QUEUE_SKIP_DELAY_MS = 70;
const RESTORE_VOLUME_DELAY_MS = 120;

const SCOPES = [
  "user-read-playback-state",
  "user-modify-playback-state",
  "user-read-currently-playing"
];

let mainWindow;

let codeVerifier = null;
let accessToken = null;
let refreshToken = null;
let tokenExpiresAt = 0;

let leagueWatcherInterval = null;
let leagueDetectedAt = null;
let currentOverlayExpanded = false;
let overlayMode = "auto";

let tray = null;
let isQuitting = false;

function getTokenFilePath() {
  return path.join(app.getPath("userData"), "spotify-tokens.json");
}

function saveTokens() {
  const filePath = getTokenFilePath();

  const data = {
    accessToken,
    refreshToken,
    tokenExpiresAt
  };

  fs.writeFileSync(filePath, JSON.stringify(data, null, 2), "utf-8");
}

function loadTokens() {
  try {
    const filePath = getTokenFilePath();

    if (!fs.existsSync(filePath)) {
      return;
    }

    const data = JSON.parse(fs.readFileSync(filePath, "utf-8"));

    accessToken = data.accessToken || null;
    refreshToken = data.refreshToken || null;
    tokenExpiresAt = data.tokenExpiresAt || 0;
  } catch (error) {
    console.error("Impossible de charger les tokens :", error);
  }
}

function base64UrlEncode(buffer) {
  return buffer
    .toString("base64")
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=/g, "");
}

function generateCodeVerifier() {
  return base64UrlEncode(crypto.randomBytes(64));
}

function generateCodeChallenge(verifier) {
  const hash = crypto.createHash("sha256").update(verifier).digest();
  return base64UrlEncode(hash);
}

function wait(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function createOverlay() {
  mainWindow = new BrowserWindow({
    width: OVERLAY_WIDTH,
    height: OVERLAY_HEIGHT,
    x: 100,
    y: 100,
    frame: false,
    transparent: true,
    resizable: false,
    alwaysOnTop: true,
    skipTaskbar: true,
    backgroundColor: "#00000000",
    webPreferences: {
      nodeIntegration: true,
      contextIsolation: false
    }
  });

  mainWindow.setAlwaysOnTop(true, "screen-saver");
  mainWindow.loadFile(path.join(__dirname, "index.html"));

  mainWindow.on("close", (event) => {
  if (!isQuitting) {
    event.preventDefault();
    mainWindow.hide();
  }
});

  if (!DEBUG_ALWAYS_SHOW) {
    mainWindow.hide();
  }
}

async function startSpotifyLogin() {
  codeVerifier = generateCodeVerifier();
  const codeChallenge = generateCodeChallenge(codeVerifier);

  const params = new URLSearchParams({
    client_id: CLIENT_ID,
    response_type: "code",
    redirect_uri: REDIRECT_URI,
    scope: SCOPES.join(" "),
    code_challenge_method: "S256",
    code_challenge: codeChallenge
  });

  const authUrl = `https://accounts.spotify.com/authorize?${params.toString()}`;

  const server = http.createServer(async (req, res) => {
    const reqUrl = new URL(req.url, REDIRECT_URI);
    const code = reqUrl.searchParams.get("code");
    const error = reqUrl.searchParams.get("error");

    if (error) {
      res.writeHead(400, { "Content-Type": "text/html; charset=utf-8" });
      res.end("<h1>Erreur Spotify</h1><p>Tu peux fermer cette page.</p>");
      server.close();
      return;
    }

    if (!code) {
      res.writeHead(400, { "Content-Type": "text/html; charset=utf-8" });
      res.end("<h1>Code manquant</h1><p>Tu peux fermer cette page.</p>");
      server.close();
      return;
    }

    try {
      await exchangeCodeForToken(code);

      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      res.end(`
        <h1>Connexion réussie ✅</h1>
        <p>Tu peux fermer cette page et retourner sur l'overlay.</p>
      `);

      server.close();

      if (mainWindow) {
        mainWindow.webContents.send("spotify-login-success");
      }
    } catch (err) {
      console.error(err);

      res.writeHead(500, { "Content-Type": "text/html; charset=utf-8" });
      res.end("<h1>Erreur pendant la connexion Spotify</h1>");
      server.close();
    }
  });

  server.listen(8888, "127.0.0.1", () => {
    shell.openExternal(authUrl);
  });
}

async function exchangeCodeForToken(code) {
  const body = new URLSearchParams({
    client_id: CLIENT_ID,
    grant_type: "authorization_code",
    code,
    redirect_uri: REDIRECT_URI,
    code_verifier: codeVerifier
  });

  const response = await fetch("https://accounts.spotify.com/api/token", {
    method: "POST",
    headers: {
      "Content-Type": "application/x-www-form-urlencoded"
    },
    body
  });

  const data = await response.json();

  if (!response.ok) {
    throw new Error(JSON.stringify(data));
  }

  accessToken = data.access_token;
  refreshToken = data.refresh_token;
  tokenExpiresAt = Date.now() + data.expires_in * 1000;

  saveTokens();
}

async function refreshAccessTokenIfNeeded() {
  if (!refreshToken) {
    throw new Error("Non connecté à Spotify.");
  }

  if (accessToken && Date.now() < tokenExpiresAt - 60000) {
    return;
  }

  const body = new URLSearchParams({
    client_id: CLIENT_ID,
    grant_type: "refresh_token",
    refresh_token: refreshToken
  });

  const response = await fetch("https://accounts.spotify.com/api/token", {
    method: "POST",
    headers: {
      "Content-Type": "application/x-www-form-urlencoded"
    },
    body
  });

  const data = await response.json();

  if (!response.ok) {
    throw new Error(JSON.stringify(data));
  }

  accessToken = data.access_token;

  if (data.refresh_token) {
    refreshToken = data.refresh_token;
  }

  tokenExpiresAt = Date.now() + data.expires_in * 1000;

  saveTokens();
}

async function spotifyRequest(endpoint, options = {}) {
  await refreshAccessTokenIfNeeded();

  const response = await fetch(`https://api.spotify.com/v1${endpoint}`, {
    ...options,
    headers: {
      Authorization: `Bearer ${accessToken}`,
      "Content-Type": "application/json",
      ...(options.headers || {})
    }
  });

  if (response.status === 204) {
    return null;
  }

  const text = await response.text();

  if (!text) {
    return null;
  }

  const contentType = response.headers.get("content-type") || "";

  let data = null;

  if (contentType.includes("application/json")) {
    try {
      data = JSON.parse(text);
    } catch {
      data = null;
    }
  } else {
    data = text;
  }

  if (!response.ok) {
    throw new Error(typeof data === "string" ? data : JSON.stringify(data));
  }

  return data;
}

function isLeagueGameWindowOpen() {
  return new Promise((resolve) => {
    const command = `powershell -NoProfile -ExecutionPolicy Bypass -Command "$p = Get-Process | Where-Object { $_.ProcessName -eq '${LEAGUE_PROCESS_NAME}' -and $_.MainWindowHandle -ne 0 }; if ($p) { 'true' } else { 'false' }"`;

    exec(command, { windowsHide: true }, (error, stdout) => {
      if (error) {
        resolve(false);
        return;
      }

      resolve(stdout.toLowerCase().includes("true"));
    });
  });
}

function hideOverlayBecauseLeagueClosed() {
  if (!mainWindow) return;

  leagueDetectedAt = null;
  currentOverlayExpanded = false;

  mainWindow.setSize(OVERLAY_WIDTH, OVERLAY_HEIGHT);

  if (mainWindow.isVisible()) {
    mainWindow.hide();
    console.log("League fermé : overlay caché");
  }
}

function getOverlayHeight() {
  return currentOverlayExpanded ? OVERLAY_QUEUE_HEIGHT : OVERLAY_HEIGHT;
}

function showOverlay() {
  if (!mainWindow) return;

  mainWindow.setSize(OVERLAY_WIDTH, getOverlayHeight());
  mainWindow.show();
  mainWindow.setAlwaysOnTop(true, "screen-saver");
}

function hideOverlay() {
  if (!mainWindow) return;

  mainWindow.setSize(OVERLAY_WIDTH, OVERLAY_HEIGHT);
  mainWindow.hide();
}

async function checkLeagueState() {
  if (!mainWindow) return;

  if (overlayMode === "show") {
    showOverlay();
    return;
  }

  if (overlayMode === "hide") {
    hideOverlay();
    return;
  }

  if (DEBUG_ALWAYS_SHOW) {
    showOverlay();
    return;
  }

  const isLeagueOpen = await isLeagueGameWindowOpen();

  if (!isLeagueOpen) {
    leagueDetectedAt = null;
    currentOverlayExpanded = false;
    hideOverlay();
    return;
  }

  if (!leagueDetectedAt) {
    leagueDetectedAt = Date.now();
    console.log("Fenêtre League détectée, attente avant affichage overlay...");
    return;
  }

  const elapsed = Date.now() - leagueDetectedAt;

  if (elapsed < LEAGUE_SHOW_DELAY_MS) {
    return;
  }

  if (!mainWindow.isVisible()) {
    showOverlay();
    console.log("League prêt : overlay affiché");
  }
}

function startLeagueWatcher() {
  if (leagueWatcherInterval) return;

  checkLeagueState();

  leagueWatcherInterval = setInterval(() => {
    checkLeagueState().catch(() => {});
  }, LEAGUE_CHECK_INTERVAL_MS);
}

function createTray() {
  const iconPath = path.join(__dirname, "..", "assets", "icon.ico");

  tray = new Tray(iconPath);
  tray.setToolTip("Spotify LoL Overlay");

  const setMode = (mode) => {
    overlayMode = mode;

    if (mode === "show") {
      showOverlay();
    }

    if (mode === "hide") {
      hideOverlay();
    }

    if (mode === "auto") {
      leagueDetectedAt = null;
      checkLeagueState().catch(() => {});
    }

    updateTrayMenu();
  };

  function updateTrayMenu() {
    const contextMenu = Menu.buildFromTemplate([
      {
        label: "Afficher",
        type: "radio",
        checked: overlayMode === "show",
        click: () => setMode("show")
      },
      {
        label: "Cacher",
        type: "radio",
        checked: overlayMode === "hide",
        click: () => setMode("hide")
      },
      {
        label: "Automatique",
        type: "radio",
        checked: overlayMode === "auto",
        click: () => setMode("auto")
      }
    ]);

    tray.setContextMenu(contextMenu);
  }

  updateTrayMenu();

  tray.on("click", () => {
    if (overlayMode === "show") {
      setMode("hide");
    } else {
      setMode("show");
    }
  });
}

function setupAutoStart() {
  if (!app.isPackaged) {
    return;
  }

  app.setLoginItemSettings({
    openAtLogin: true,
    openAsHidden: true
  });
}

ipcMain.handle("spotify-login", async () => {
  await startSpotifyLogin();
  return true;
});

ipcMain.handle("spotify-is-logged-in", async () => {
  return Boolean(refreshToken);
});

ipcMain.handle("spotify-profile", async () => {
  return {
    connected: false,
    name: null,
    image: null
  };
});

ipcMain.handle("spotify-current", async () => {
  if (!refreshToken) {
    return {
      loggedIn: false,
      playing: false,
      title: "Spotify non connecté",
      artist: "Clique sur Login",
      image: null,
      progressMs: 0,
      durationMs: 0,
      volumePercent: 50
    };
  }

  try {
    const player = await spotifyRequest("/me/player");

    if (!player || !player.item) {
      return {
        loggedIn: true,
        playing: false,
        title: "Aucune musique",
        artist: "Lance Spotify puis mets une musique",
        image: null,
        progressMs: 0,
        durationMs: 0,
        volumePercent: player?.device?.volume_percent ?? 50
      };
    }

    const track = player.item;

    return {
      loggedIn: true,
      playing: player.is_playing,
      title: track.name || "Titre inconnu",
      artist: track.artists?.map((artist) => artist.name).join(", ") || "Artiste inconnu",
      image: track.album?.images?.[0]?.url || null,
      progressMs: player.progress_ms || 0,
      durationMs: track.duration_ms || 0,
      volumePercent: player.device?.volume_percent ?? 50
    };
  } catch {
    return {
      loggedIn: true,
      playing: false,
      title: "Spotify indisponible",
      artist: "Ouvre Spotify et lance une musique",
      image: null,
      progressMs: 0,
      durationMs: 0,
      volumePercent: 50
    };
  }
});

ipcMain.handle("spotify-play-pause", async () => {
  const player = await spotifyRequest("/me/player");

  if (!player) {
    throw new Error("Aucun lecteur Spotify actif.");
  }

  if (player.is_playing) {
    await spotifyRequest("/me/player/pause", {
      method: "PUT"
    });
  } else {
    await spotifyRequest("/me/player/play", {
      method: "PUT"
    });
  }

  return true;
});

ipcMain.handle("spotify-next", async () => {
  await spotifyRequest("/me/player/next", {
    method: "POST"
  });

  return true;
});

ipcMain.handle("spotify-previous", async () => {
  await spotifyRequest("/me/player/previous", {
    method: "POST"
  });

  return true;
});

ipcMain.handle("spotify-set-volume", async (event, volume) => {
  const safeVolume = Math.max(0, Math.min(100, Number(volume)));

  await spotifyRequest(`/me/player/volume?volume_percent=${safeVolume}`, {
    method: "PUT"
  });

  return safeVolume;
});

ipcMain.handle("spotify-queue", async () => {
  const queue = await spotifyRequest("/me/player/queue");

  if (!queue || !queue.queue) {
    return [];
  }

  return queue.queue.slice(0, QUEUE_LIMIT).map((item) => ({
    title: item.name,
    artist: item.artists?.map((artist) => artist.name).join(", ") || "Artiste inconnu",
    image: item.album?.images?.[2]?.url || null,
    uri: item.uri || null
  }));
});

ipcMain.handle("spotify-skip-count", async (event, count) => {
  const safeCount = Math.max(1, Math.min(QUEUE_LIMIT, Number(count)));

  let previousVolume = 50;

  try {
    const player = await spotifyRequest("/me/player");
    previousVolume = player?.device?.volume_percent ?? 50;
  } catch {
    previousVolume = 50;
  }

  try {
    await spotifyRequest("/me/player/volume?volume_percent=0", {
      method: "PUT"
    });

    await wait(80);

    for (let i = 0; i < safeCount; i++) {
      await spotifyRequest("/me/player/next", {
        method: "POST"
      });

      await wait(QUEUE_SKIP_DELAY_MS);
    }

    await wait(RESTORE_VOLUME_DELAY_MS);

    await spotifyRequest(`/me/player/volume?volume_percent=${previousVolume}`, {
      method: "PUT"
    });

    return true;
  } catch (error) {
    try {
      await spotifyRequest(`/me/player/volume?volume_percent=${previousVolume}`, {
        method: "PUT"
      });
    } catch {}

    throw error;
  }
});

ipcMain.handle("set-queue-visible", async (event, visible) => {
  if (!mainWindow) return;

  currentOverlayExpanded = Boolean(visible);

  if (mainWindow.isVisible()) {
    mainWindow.setSize(OVERLAY_WIDTH, getOverlayHeight());
  }
});

app.whenReady().then(() => {
  setupAutoStart();
  loadTokens();
  createOverlay();
  createTray();
  startLeagueWatcher();
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") {
    app.quit();
  }
});