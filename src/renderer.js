const { ipcRenderer } = require("electron");

const title = document.getElementById("title");
const artist = document.getElementById("artist");
const cover = document.getElementById("cover");
const progressBar = document.getElementById("progress-bar");

const loginButton = document.getElementById("login");
const previousButton = document.getElementById("previous");
const playButton = document.getElementById("play");
const nextButton = document.getElementById("next");
const queueButton = document.getElementById("queue");

const volumeSlider = document.getElementById("volume-slider");

const queuePanel = document.getElementById("queue-panel");
const queueList = document.getElementById("queue-list");

const ICONS = {
  previous: `
    <svg viewBox="0 0 24 24" width="16" height="16">
      <path d="M11 18V6L3 12L11 18Z" fill="currentColor"/>
      <path d="M21 18V6L13 12L21 18Z" fill="currentColor"/>
    </svg>
  `,

  play: `
    <svg viewBox="0 0 24 24" width="16" height="16">
      <path d="M8 5V19L19 12L8 5Z" fill="currentColor"/>
    </svg>
  `,

  pause: `
    <svg viewBox="0 0 24 24" width="16" height="16">
      <path d="M7 5H10V19H7V5Z" fill="currentColor"/>
      <path d="M14 5H17V19H14V5Z" fill="currentColor"/>
    </svg>
  `,

  next: `
    <svg viewBox="0 0 24 24" width="16" height="16">
      <path d="M13 6V18L21 12L13 6Z" fill="currentColor"/>
      <path d="M3 6V18L11 12L3 6Z" fill="currentColor"/>
    </svg>
  `,

  queue: `
    <svg viewBox="0 0 24 24" width="17" height="17">
      <path d="M4 7H20V9H4V7Z" fill="currentColor"/>
      <path d="M4 11H20V13H4V11Z" fill="currentColor"/>
      <path d="M4 15H14V17H4V15Z" fill="currentColor"/>
    </svg>
  `
};

let queueVisible = false;
let currentPlaying = false;
let isSkipping = false;
let isTogglingPlay = false;
let isQueueSkipping = false;
let volumeTimeout = null;

function setupIcons() {
  previousButton.innerHTML = ICONS.previous;
  playButton.innerHTML = ICONS.play;
  nextButton.innerHTML = ICONS.next;
  queueButton.innerHTML = ICONS.queue;
}

async function updateLoginState() {
  const loggedIn = await ipcRenderer.invoke("spotify-is-logged-in");

  if (loggedIn) {
    loginButton.classList.add("hidden");
  } else {
    loginButton.textContent = "Login";
    loginButton.classList.remove("hidden");
  }
}

async function updateCurrentTrack() {
  try {
    const track = await ipcRenderer.invoke("spotify-current");

    title.textContent = track.title;
    artist.textContent = track.artist;

    currentPlaying = Boolean(track.playing);
    playButton.innerHTML = currentPlaying ? ICONS.pause : ICONS.play;

    if (!isQueueSkipping && typeof track.volumePercent === "number") {
      volumeSlider.value = track.volumePercent;
    }

    if (track.image) {
      cover.innerHTML = `<img src="${track.image}" alt="cover" />`;
    } else {
      cover.innerHTML = "🎵";
    }

    if (track.durationMs > 0) {
      const percent = Math.min(100, (track.progressMs / track.durationMs) * 100);
      progressBar.style.width = `${percent}%`;
    } else {
      progressBar.style.width = "0%";
    }
  } catch {
    title.textContent = "Spotify non connecté";
    artist.textContent = "Clique sur Login";
    cover.innerHTML = "🎵";
    progressBar.style.width = "0%";

    currentPlaying = false;
    playButton.innerHTML = ICONS.play;
  }
}

async function refreshAll() {
  await updateLoginState();
  await updateCurrentTrack();
}

function closeQueuePanel() {
  queueVisible = false;
  queuePanel.classList.add("hidden");
  return ipcRenderer.invoke("set-queue-visible", false);
}

function openQueuePanel() {
  queueVisible = true;
  queuePanel.classList.remove("hidden");
  return ipcRenderer.invoke("set-queue-visible", true);
}

function renderQueue(queue) {
  queueList.innerHTML = queue
    .map((item, index) => {
      return `
        <div class="queue-item" data-index="${index}">
          ${
            item.image
              ? `<img src="${item.image}" alt="cover" />`
              : `<div class="queue-placeholder">♪</div>`
          }
          <div class="queue-info">
            <div class="queue-track">${index + 1}. ${item.title}</div>
            <div class="queue-artist">${item.artist}</div>
          </div>
        </div>
      `;
    })
    .join("");

  document.querySelectorAll(".queue-item").forEach((itemElement) => {
    itemElement.addEventListener("click", async () => {
      const clickedIndex = Number(itemElement.dataset.index);

      if (Number.isNaN(clickedIndex)) return;

      const skipCount = clickedIndex + 1;

      try {
        artist.textContent = `Avance vers le titre ${skipCount}...`;
        isQueueSkipping = true;

        await closeQueuePanel();
        await ipcRenderer.invoke("spotify-skip-count", skipCount);

        isQueueSkipping = false;

        setTimeout(() => {
          updateCurrentTrack().catch(() => {});
        }, 800);
      } catch {
        isQueueSkipping = false;
        artist.textContent = "Impossible d'avancer dans la queue";
      }
    });
  });
}

loginButton.addEventListener("click", async () => {
  title.textContent = "Connexion...";
  artist.textContent = "Une page Spotify va s'ouvrir";

  await ipcRenderer.invoke("spotify-login");
});

previousButton.addEventListener("click", async () => {
  if (isSkipping) return;

  isSkipping = true;
  previousButton.classList.add("button-active");

  try {
    await ipcRenderer.invoke("spotify-previous");

    setTimeout(() => {
      updateCurrentTrack().catch(() => {});
      previousButton.classList.remove("button-active");
      isSkipping = false;
    }, 400);
  } catch {
    previousButton.classList.remove("button-active");
    isSkipping = false;
    artist.textContent = "Erreur previous";
  }
});

playButton.addEventListener("click", async () => {
  if (isTogglingPlay) return;

  isTogglingPlay = true;
  playButton.disabled = true;

  const previousState = currentPlaying;

  currentPlaying = !currentPlaying;
  playButton.innerHTML = currentPlaying ? ICONS.pause : ICONS.play;

  try {
    await ipcRenderer.invoke("spotify-play-pause");

    setTimeout(async () => {
      await updateCurrentTrack().catch(() => {});
      playButton.disabled = false;
      isTogglingPlay = false;
    }, 450);
  } catch {
    currentPlaying = previousState;
    playButton.innerHTML = currentPlaying ? ICONS.pause : ICONS.play;
    artist.textContent = "Aucun lecteur Spotify actif";

    playButton.disabled = false;
    isTogglingPlay = false;
  }
});

nextButton.addEventListener("click", async () => {
  if (isSkipping) return;

  isSkipping = true;
  nextButton.classList.add("button-active");

  try {
    await ipcRenderer.invoke("spotify-next");

    setTimeout(() => {
      updateCurrentTrack().catch(() => {});
      nextButton.classList.remove("button-active");
      isSkipping = false;
    }, 400);
  } catch {
    nextButton.classList.remove("button-active");
    isSkipping = false;
    artist.textContent = "Erreur next";
  }
});

volumeSlider.addEventListener("input", () => {
  const volume = Number(volumeSlider.value);

  clearTimeout(volumeTimeout);

  volumeTimeout = setTimeout(async () => {
    try {
      await ipcRenderer.invoke("spotify-set-volume", volume);
    } catch {
      artist.textContent = "Erreur volume";
    }
  }, 150);
});

queueButton.addEventListener("click", async () => {
  if (queueVisible) {
    await closeQueuePanel();
    return;
  }

  await openQueuePanel();
  queueList.innerHTML = `<div class="queue-empty">Chargement...</div>`;

  try {
    const queue = await ipcRenderer.invoke("spotify-queue");

    if (!queue.length) {
      queueList.innerHTML = `<div class="queue-empty">Queue vide</div>`;
      return;
    }

    renderQueue(queue);
  } catch {
    queueList.innerHTML = `<div class="queue-empty">Impossible de charger la queue</div>`;
  }
});

ipcRenderer.on("spotify-login-success", async () => {
  title.textContent = "Spotify connecté";
  artist.textContent = "Chargement de la musique...";
  await refreshAll();
});

setupIcons();
refreshAll();

setInterval(updateCurrentTrack, 2000);