(function () {
  const AUDIO_EXT = /\.(mp3|m4a|m4b|aac|wav|aif|aiff|flac|ogg|oga|opus|mp4|webm)$/i;
  const MIME = {
    mp3: "audio/mpeg",
    m4a: "audio/mp4",
    m4b: "audio/mp4",
    mp4: "audio/mp4",
    aac: "audio/aac",
    wav: "audio/wav",
    aif: "audio/aiff",
    aiff: "audio/aiff",
    flac: "audio/flac",
    ogg: "audio/ogg",
    oga: "audio/ogg",
    opus: "audio/ogg",
    webm: "audio/webm",
  };

  const audio = document.getElementById("audio");
  const fileInput = document.getElementById("file-input");
  const folderInput = document.getElementById("folder-input");
  const els = {
    art: document.getElementById("art"),
    artFallback: document.getElementById("art-fallback"),
    title: document.getElementById("title"),
    artist: document.getElementById("artist"),
    album: document.getElementById("album"),
    elapsed: document.getElementById("elapsed"),
    remaining: document.getElementById("remaining"),
    seek: document.getElementById("seek"),
    prev: document.getElementById("prev"),
    play: document.getElementById("play"),
    next: document.getElementById("next"),
    shuffle: document.getElementById("shuffle"),
    repeat: document.getElementById("repeat"),
    addSongs: document.getElementById("add-songs"),
    addFolder: document.getElementById("add-folder"),
    clear: document.getElementById("clear"),
    status: document.getElementById("status"),
    storageNote: document.getElementById("storage-note"),
    playlist: document.getElementById("playlist"),
    empty: document.getElementById("empty"),
    count: document.getElementById("count"),
  };

  const state = {
    tracks: [],
    order: [],
    index: 0,
    shuffle: false,
    repeat: "off",
    seeking: false,
    manualSeekAt: 0,
    lastTime: 0,
    armed: false,
    advancing: false,
    artUrl: "",
    trackUrl: "",
    wakeLock: null,
    canPersist: true,
    restored: false,
  };

  audio.loop = true;
  audio.setAttribute("playsinline", "");
  audio.playsInline = true;

  function setStatus(message, warn) {
    els.status.textContent = message || "";
    els.status.classList.toggle("warn", Boolean(warn));
  }

  function storageMessage() {
    if (!state.canPersist) {
      return "This browser could not keep the song files after a reload. You can still play them now. If the list is empty next time, pick the songs again from Files.";
    }
    return "Songs stay on this phone when Safari can keep them. If the playlist is empty after you reopen this page, iOS cleared the saved copies. Tap Add Songs and pick them again. Adding Cabin Deck to the Home Screen helps Safari keep the list.";
  }

  function extOf(name) {
    const match = String(name || "").toLowerCase().match(/\.([a-z0-9]+)$/);
    return match ? match[1] : "";
  }

  function mimeFor(file) {
    if (file.type && file.type !== "application/octet-stream") return file.type;
    return MIME[extOf(file.name)] || "audio/mpeg";
  }

  function isAudioFile(file) {
    if (!file) return false;
    if (AUDIO_EXT.test(file.name || "")) return true;
    return Boolean(file.type && file.type.indexOf("audio/") === 0);
  }

  function formatTime(seconds) {
    if (!isFinite(seconds) || seconds < 0) seconds = 0;
    const total = Math.floor(seconds);
    const m = Math.floor(total / 60);
    const s = String(total % 60).padStart(2, "0");
    return m + ":" + s;
  }

  function currentTrack() {
    const id = state.order[state.index];
    return state.tracks.find((track) => track.id === id) || null;
  }

  function trackById(id) {
    return state.tracks.find((track) => track.id === id) || null;
  }

  function shuffleIds(ids, keepFirst) {
    const rest = ids.filter((id) => id !== keepFirst);
    for (let i = rest.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      const tmp = rest[i];
      rest[i] = rest[j];
      rest[j] = tmp;
    }
    return keepFirst ? [keepFirst].concat(rest) : rest;
  }

  function rebuildOrder(keepId) {
    const ids = state.tracks.map((track) => track.id);
    if (state.shuffle) state.order = shuffleIds(ids, keepId && ids.indexOf(keepId) !== -1 ? keepId : null);
    else state.order = ids.slice();
    const idx = keepId ? state.order.indexOf(keepId) : 0;
    state.index = idx >= 0 ? idx : 0;
  }

  function revokeArt() {
    if (state.artUrl) URL.revokeObjectURL(state.artUrl);
    state.artUrl = "";
  }

  function showArt(track) {
    revokeArt();
    if (track && track.artBlob) {
      state.artUrl = URL.createObjectURL(track.artBlob);
      els.art.src = state.artUrl;
      els.art.classList.remove("hidden");
      els.artFallback.classList.add("hidden");
    } else {
      els.art.removeAttribute("src");
      els.art.classList.add("hidden");
      els.artFallback.classList.remove("hidden");
    }
  }

  function renderNowPlaying() {
    const track = currentTrack();
    if (!track) {
      els.title.textContent = "No song loaded";
      els.artist.textContent = "Add songs from Files";
      els.album.textContent = "";
      showArt(null);
      els.play.textContent = "▶";
      els.play.setAttribute("aria-label", "Play");
      updateTimes(0, 0);
      return;
    }
    els.title.textContent = track.title || track.name;
    els.artist.textContent = track.artist || "Unknown artist";
    els.album.textContent = track.album || "";
    showArt(track);
    const playing = !audio.paused;
    els.play.textContent = playing ? "❚❚" : "▶";
    els.play.setAttribute("aria-label", playing ? "Pause" : "Play");
  }

  function updateTimes(current, duration) {
    els.elapsed.textContent = formatTime(current);
    const left = duration && isFinite(duration) ? Math.max(0, duration - current) : 0;
    els.remaining.textContent = "-" + formatTime(left);
    if (!state.seeking) {
      const ratio = duration && isFinite(duration) && duration > 0 ? current / duration : 0;
      els.seek.value = String(Math.round(ratio * 1000));
    }
    if (navigator.mediaSession && "setPositionState" in navigator.mediaSession && duration && isFinite(duration)) {
      try {
        navigator.mediaSession.setPositionState({
          duration: duration,
          playbackRate: audio.playbackRate || 1,
          position: Math.min(current, duration),
        });
      } catch (err) {
        // Safari may reject position updates before playback starts.
      }
    }
  }

  function renderPlaylist() {
    els.playlist.innerHTML = "";
    const current = currentTrack();
    state.tracks.forEach((track, i) => {
      const item = document.createElement("li");
      item.className = "track" + (current && current.id === track.id ? " current" : "");
      const pick = document.createElement("button");
      pick.type = "button";
      pick.className = "pick";
      pick.innerHTML =
        '<span class="name"></span><span class="meta"></span>';
      pick.querySelector(".name").textContent = (i + 1) + ". " + (track.title || track.name);
      pick.querySelector(".meta").textContent = track.artist || track.name;
      pick.addEventListener("click", () => playTrackId(track.id, true));
      const remove = document.createElement("button");
      remove.type = "button";
      remove.className = "remove";
      remove.setAttribute("aria-label", "Remove " + (track.title || track.name));
      remove.textContent = "×";
      remove.addEventListener("click", () => removeTrack(track.id));
      item.appendChild(pick);
      item.appendChild(remove);
      els.playlist.appendChild(item);
    });
    els.empty.classList.toggle("hidden", state.tracks.length > 0);
    els.count.textContent = state.tracks.length + (state.tracks.length === 1 ? " song" : " songs");
  }

  function renderModes() {
    els.shuffle.setAttribute("aria-pressed", state.shuffle ? "true" : "false");
    els.shuffle.textContent = state.shuffle ? "Shuffle on" : "Shuffle off";
    const labels = { off: "Repeat off", all: "Repeat all", one: "Repeat one" };
    els.repeat.textContent = labels[state.repeat];
    els.repeat.setAttribute("aria-pressed", state.repeat === "off" ? "false" : "true");
  }

  function playerState() {
    const track = currentTrack();
    return {
      currentId: track ? track.id : null,
      position: audio.currentTime || 0,
      shuffle: state.shuffle,
      repeat: state.repeat,
      order: state.order.slice(),
    };
  }

  async function persistLibrary() {
    if (!state.canPersist) return;
    try {
      await TrackDb.saveLibrary(state.tracks, playerState());
      localStorage.setItem("cabin-deck-had-playlist", state.tracks.length ? "1" : "0");
    } catch (err) {
      state.canPersist = false;
      els.storageNote.textContent = storageMessage();
      setStatus("The songs are loaded for this visit, but Safari could not save them for next time.", true);
    }
  }

  async function persistState() {
    if (!state.canPersist) return;
    try {
      await TrackDb.saveState(playerState());
    } catch (err) {
      // A later full save will surface storage problems.
    }
  }

  function setAudioSession() {
    try {
      if (navigator.audioSession) navigator.audioSession.type = "playback";
    } catch (err) {
      // Older Safari has no audio session API.
    }
  }

  async function keepAwake(on) {
    try {
      if (on && navigator.wakeLock && !state.wakeLock) {
        state.wakeLock = await navigator.wakeLock.request("screen");
        state.wakeLock.addEventListener("release", () => {
          state.wakeLock = null;
        });
      } else if (!on && state.wakeLock) {
        await state.wakeLock.release();
        state.wakeLock = null;
      }
    } catch (err) {
      state.wakeLock = null;
    }
  }

  function updateMediaSession() {
    if (!navigator.mediaSession) return;
    const track = currentTrack();
    const artwork = [];
    if (state.artUrl) artwork.push({ src: state.artUrl, sizes: "512x512", type: (track && track.artBlob && track.artBlob.type) || "image/jpeg" });
    artwork.push({ src: new URL("icons/icon-512.png", location.href).href, sizes: "512x512", type: "image/png" });
    try {
      navigator.mediaSession.metadata = new MediaMetadata({
        title: track ? track.title || track.name : "Cabin Deck",
        artist: track ? track.artist || "Unknown artist" : "",
        album: track ? track.album || "" : "",
        artwork: artwork,
      });
      navigator.mediaSession.playbackState = audio.paused ? "paused" : "playing";
    } catch (err) {
      // Metadata is optional.
    }
  }

  function bindMediaSession() {
    if (!navigator.mediaSession || !navigator.mediaSession.setActionHandler) return;
    const set = (name, handler) => {
      try {
        navigator.mediaSession.setActionHandler(name, handler);
      } catch (err) {
        // Some Safari versions reject unsupported actions.
      }
    };
    set("play", () => playCurrent());
    set("pause", () => pauseCurrent());
    set("previoustrack", () => previous());
    set("nexttrack", () => next(false));
    set("seekto", (details) => {
      if (details && typeof details.seekTime === "number") seekTo(details.seekTime);
    });
    // iOS shows ±10s buttons unless previous/next are registered after playback starts.
    set("seekbackward", null);
    set("seekforward", null);
  }

  function markManualSeek() {
    state.manualSeekAt = performance.now();
  }

  function recentManualSeek() {
    return performance.now() - state.manualSeekAt < 900;
  }

  function seekTo(seconds) {
    if (!isFinite(audio.duration)) return;
    markManualSeek();
    audio.currentTime = Math.max(0, Math.min(seconds, audio.duration || 0));
    state.lastTime = audio.currentTime;
    updateTimes(audio.currentTime, audio.duration || 0);
    persistState();
  }

  function loadTrack(track, startAt) {
    state.armed = false;
    state.lastTime = 0;
    if (state.trackUrl) URL.revokeObjectURL(state.trackUrl);
    const blob = track.blob.type ? track.blob : new Blob([track.blob], { type: track.type || "audio/mpeg" });
    state.trackUrl = URL.createObjectURL(blob);
    audio.src = state.trackUrl;
    audio.loop = true;
    if (startAt && startAt > 0) {
      const apply = () => {
        markManualSeek();
        try { audio.currentTime = startAt; } catch (err) {}
        audio.removeEventListener("loadedmetadata", apply);
      };
      audio.addEventListener("loadedmetadata", apply);
    }
    renderNowPlaying();
    renderPlaylist();
    updateMediaSession();
  }

  async function playCurrent() {
    const track = currentTrack();
    if (!track) {
      setStatus("Add songs first.", true);
      return;
    }
    if (!audio.src) loadTrack(track, 0);
    setAudioSession();
    try {
      await audio.play();
      setStatus("");
    } catch (err) {
      setStatus("Tap Play to start. iPhone only begins audio after a tap.", true);
    }
  }

  function pauseCurrent() {
    audio.pause();
  }

  async function playTrackId(id, autoplay) {
    const idx = state.order.indexOf(id);
    if (idx === -1) {
      rebuildOrder(id);
    } else {
      state.index = idx;
    }
    const track = currentTrack();
    if (!track) return;
    audio.pause();
    loadTrack(track, 0);
    if (autoplay) await playCurrent();
    persistState();
  }

  async function next(auto) {
    if (!state.tracks.length) return;
    if (state.repeat === "one" && auto) {
      markManualSeek();
      audio.currentTime = 0;
      await playCurrent();
      return;
    }
    let nextIndex = state.index + 1;
    if (nextIndex >= state.order.length) {
      if (state.repeat === "all" || !auto) nextIndex = 0;
      else {
        audio.pause();
        markManualSeek();
        try { audio.currentTime = 0; } catch (err) {}
        renderNowPlaying();
        setStatus("End of playlist.");
        persistState();
        return;
      }
    }
    state.index = nextIndex;
    const track = currentTrack();
    audio.pause();
    loadTrack(track, 0);
    await playCurrent();
    persistState();
  }

  async function previous() {
    if (!state.tracks.length) return;
    if (audio.currentTime > 3) {
      seekTo(0);
      return;
    }
    let prevIndex = state.index - 1;
    if (prevIndex < 0) prevIndex = state.repeat === "off" ? 0 : state.order.length - 1;
    state.index = prevIndex;
    const track = currentTrack();
    audio.pause();
    loadTrack(track, 0);
    await playCurrent();
    persistState();
  }

  function looksLikeWrap(from, to) {
    const duration = audio.duration;
    if (!state.armed || recentManualSeek() || state.seeking) return false;
    if (!isFinite(duration) || duration <= 0) return false;
    const nearEnd = from >= Math.max(0.4, duration - 0.45);
    return nearEnd && to < 0.45 && from - to > 0.3;
  }

  async function handlePossibleWrap(to) {
    if (state.advancing) return;
    if (!looksLikeWrap(state.lastTime, to)) {
      state.lastTime = to;
      return;
    }
    state.advancing = true;
    state.lastTime = to;
    try {
      await next(true);
    } finally {
      state.advancing = false;
    }
  }

  async function addFiles(fileList, sortByPath) {
    const files = Array.from(fileList || []).filter(isAudioFile);
    if (!files.length) {
      setStatus("No audio files were selected. Pick MP3, M4A, WAV, or other songs.", true);
      return;
    }
    if (sortByPath) {
      files.sort((a, b) => String(a.webkitRelativePath || a.name).localeCompare(String(b.webkitRelativePath || b.name)));
    }
    setStatus("Reading " + files.length + (files.length === 1 ? " song…" : " songs…"));
    const keepId = currentTrack() ? currentTrack().id : null;
    for (let i = 0; i < files.length; i++) {
      const file = files[i];
      const tags = await TrackTags.readTags(file);
      const blob = new Blob([file], { type: mimeFor(file) });
      state.tracks.push({
        id: "t" + Date.now().toString(36) + "-" + i + "-" + Math.random().toString(36).slice(2, 7),
        name: file.name,
        type: blob.type,
        size: file.size,
        lastModified: file.lastModified || Date.now(),
        blob: blob,
        title: tags.title,
        artist: tags.artist,
        album: tags.album,
        artBlob: tags.art,
        duration: 0,
        order: state.tracks.length,
      });
      setStatus("Reading songs " + (i + 1) + " of " + files.length);
    }
    state.tracks.forEach((track, index) => { track.order = index; });
    rebuildOrder(keepId || state.tracks[0].id);
    if (!audio.src) loadTrack(currentTrack(), 0);
    renderPlaylist();
    renderNowPlaying();
    await persistLibrary();
    requestPersistentStorage();
    setStatus(files.length + (files.length === 1 ? " song added." : " songs added."));
  }

  async function removeTrack(id) {
    const wasCurrent = currentTrack() && currentTrack().id === id;
    const wasPlaying = !audio.paused;
    state.tracks = state.tracks.filter((track) => track.id !== id);
    state.tracks.forEach((track, index) => { track.order = index; });
    if (!state.tracks.length) {
      audio.pause();
      audio.removeAttribute("src");
      if (state.trackUrl) URL.revokeObjectURL(state.trackUrl);
      state.trackUrl = "";
      state.order = [];
      state.index = 0;
      renderPlaylist();
      renderNowPlaying();
      await persistLibrary();
      return;
    }
    const keep = wasCurrent ? null : (currentTrack() && currentTrack().id);
    rebuildOrder(keep || state.tracks[0].id);
    if (wasCurrent) {
      loadTrack(currentTrack(), 0);
      if (wasPlaying) await playCurrent();
    } else {
      renderPlaylist();
    }
    await persistLibrary();
  }

  async function clearPlaylist() {
    if (!state.tracks.length) return;
    audio.pause();
    audio.removeAttribute("src");
    if (state.trackUrl) URL.revokeObjectURL(state.trackUrl);
    state.trackUrl = "";
    revokeArt();
    state.tracks = [];
    state.order = [];
    state.index = 0;
    renderPlaylist();
    renderNowPlaying();
    try {
      await TrackDb.clearLibrary();
      localStorage.setItem("cabin-deck-had-playlist", "0");
    } catch (err) {
      state.canPersist = false;
    }
    setStatus("Playlist cleared.");
  }

  async function requestPersistentStorage() {
    try {
      if (navigator.storage && navigator.storage.persist) await navigator.storage.persist();
    } catch (err) {
      // Persistence is a request, not a guarantee.
    }
  }

  async function restoreLibrary() {
    els.storageNote.textContent = storageMessage();
    try {
      const saved = await TrackDb.loadLibrary();
      const usable = (saved.tracks || []).filter((track) => track.blob && track.blob.size > 0);
      if (!usable.length) {
        if (localStorage.getItem("cabin-deck-had-playlist") === "1") {
          setStatus("The saved songs are gone. iOS or Safari cleared them. Pick the files again from Files.", true);
        }
        return;
      }
      state.tracks = usable.map((track, index) => ({
        ...track,
        order: index,
        artBlob: track.artBlob || null,
      }));
      state.shuffle = Boolean(saved.state && saved.state.shuffle);
      state.repeat = (saved.state && saved.state.repeat) || "off";
      const savedOrder = saved.state && Array.isArray(saved.state.order) ? saved.state.order : [];
      const ids = state.tracks.map((track) => track.id);
      state.order = savedOrder.filter((id) => ids.indexOf(id) !== -1);
      ids.forEach((id) => {
        if (state.order.indexOf(id) === -1) state.order.push(id);
      });
      const currentId = saved.state && saved.state.currentId;
      const idx = currentId ? state.order.indexOf(currentId) : 0;
      state.index = idx >= 0 ? idx : 0;
      const position = saved.state && saved.state.position ? saved.state.position : 0;
      loadTrack(currentTrack(), position);
      state.restored = true;
      renderModes();
      setStatus("Playlist restored from this phone.");
    } catch (err) {
      state.canPersist = false;
      els.storageNote.textContent = storageMessage();
      setStatus("This browser cannot reopen saved song files. Pick them again from Files.", true);
    }
  }

  function registerWorker() {
    if (!("serviceWorker" in navigator)) return;
    if (location.protocol !== "https:" && location.hostname !== "localhost" && location.hostname !== "127.0.0.1") return;
    navigator.serviceWorker.register("sw.js").catch(() => {});
  }

  els.art.addEventListener("error", () => {
    els.art.classList.add("hidden");
    els.artFallback.classList.remove("hidden");
  });

  els.addSongs.addEventListener("click", () => fileInput.click());
  els.addFolder.addEventListener("click", () => folderInput.click());
  fileInput.addEventListener("change", async () => {
    await addFiles(fileInput.files, false);
    fileInput.value = "";
  });
  folderInput.addEventListener("change", async () => {
    await addFiles(folderInput.files, true);
    folderInput.value = "";
  });
  els.clear.addEventListener("click", () => clearPlaylist());
  els.play.addEventListener("click", () => {
    if (audio.paused) playCurrent();
    else pauseCurrent();
  });
  els.next.addEventListener("click", () => next(false));
  els.prev.addEventListener("click", () => previous());
  els.shuffle.addEventListener("click", () => {
    state.shuffle = !state.shuffle;
    const keep = currentTrack() ? currentTrack().id : null;
    rebuildOrder(keep);
    renderModes();
    renderPlaylist();
    persistState();
  });
  els.repeat.addEventListener("click", () => {
    state.repeat = state.repeat === "off" ? "all" : state.repeat === "all" ? "one" : "off";
    renderModes();
    persistState();
  });

  els.seek.addEventListener("input", () => {
    state.seeking = true;
    const duration = audio.duration || 0;
    const current = (Number(els.seek.value) / 1000) * duration;
    updateTimes(current, duration);
  });
  els.seek.addEventListener("change", () => {
    const duration = audio.duration || 0;
    seekTo((Number(els.seek.value) / 1000) * duration);
    state.seeking = false;
  });

  audio.addEventListener("play", () => {
    renderNowPlaying();
    updateMediaSession();
    keepAwake(true);
  });
  audio.addEventListener("pause", () => {
    renderNowPlaying();
    updateMediaSession();
    keepAwake(false);
    persistState();
  });
  audio.addEventListener("playing", () => {
    state.armed = true;
    bindMediaSession();
    updateMediaSession();
  });
  audio.addEventListener("loadedmetadata", () => {
    const track = currentTrack();
    if (track && isFinite(audio.duration)) track.duration = audio.duration;
    updateTimes(audio.currentTime || 0, audio.duration || 0);
  });
  audio.addEventListener("timeupdate", () => {
    if (audio.currentTime > 0.25) state.armed = true;
    updateTimes(audio.currentTime || 0, audio.duration || 0);
    handlePossibleWrap(audio.currentTime || 0);
  });
  audio.addEventListener("seeking", () => {
    handlePossibleWrap(audio.currentTime || 0);
  });
  audio.addEventListener("ended", () => {
    // loop is on so this is only a fallback.
    next(true);
  });
  audio.addEventListener("error", () => {
    const track = currentTrack();
    setStatus((track ? track.name : "This file") + " could not be played. Skipping ahead.", true);
    if (state.tracks.length > 1) next(true);
  });

  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") persistState();
    if (document.visibilityState === "visible" && !audio.paused) keepAwake(true);
  });

  document.addEventListener("keydown", (event) => {
    if (event.target && (event.target.tagName === "INPUT" || event.target.tagName === "BUTTON")) return;
    if (event.code === "Space") {
      event.preventDefault();
      if (audio.paused) playCurrent();
      else pauseCurrent();
    } else if (event.code === "ArrowRight") next(false);
    else if (event.code === "ArrowLeft") previous();
  });

  renderModes();
  renderPlaylist();
  renderNowPlaying();
  bindMediaSession();
  restoreLibrary();
  registerWorker();
})();
