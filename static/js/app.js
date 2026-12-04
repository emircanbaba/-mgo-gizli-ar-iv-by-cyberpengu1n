(() => {
  "use strict";

  const $ = (selector, root = document) => root.querySelector(selector);
  const $$ = (selector, root = document) => Array.from(root.querySelectorAll(selector));

  const CHANGELOG_KEY = "smgo_changelog_v2_seen";
  const MAX_FILES = 12;
  const MAX_FILE_BYTES = 15 * 1024 * 1024;

  const state = {
    role: null,
    photos: [],
    visible: [],
    search: "",
    guestPassword: "",
    guestExpiresAt: 0,
    lightboxIndex: 0,
    files: [],
    uploading: false,
    adminOpen: false,
    visitorTimer: null,
    confirmResolve: null,
  };

  const els = {
    auth: $("#auth"),
    app: $("#app"),
    loginForm: $("#login-form"),
    password: $("#password"),
    loginBtn: $("#login-btn"),
    loginError: $("#login-error"),
    togglePassword: $("#toggle-password"),
    eyeOpen: $("#eye-open"),
    eyeClosed: $("#eye-closed"),
    guestPassword: $("#guest-password"),
    guestTimer: $("#guest-timer"),
    copyGuest: $("#copy-guest"),
    roleBadge: $("#role-badge"),
    logoutBtn: $("#logout-btn"),
    adminToggle: $("#admin-toggle"),
    search: $("#search"),
    gallery: $("#gallery"),
    galleryLoading: $("#gallery-loading"),
    empty: $("#empty"),
    emptyTitle: $("#empty-title"),
    emptyText: $("#empty-text"),
    emptyUpload: $("#empty-upload"),
    photoCount: $("#photo-count"),
    lastUpdate: $("#last-update"),
    galleryCount: $("#gallery-count"),
    admin: $("#admin"),
    tabs: $$(".tab"),
    tabUpload: $("#tab-upload"),
    tabVisitors: $("#tab-visitors"),
    refreshVisitors: $("#refresh-visitors"),
    visitorRows: $("#visitor-rows"),
    visitorStatus: $("#visitor-status"),
    statViews: $("#stat-views"),
    statUnique: $("#stat-unique"),
    statGuest: $("#stat-guest"),
    statAdmin: $("#stat-admin"),
    uploadForm: $("#upload-form"),
    dropzone: $("#dropzone"),
    fileInput: $("#file-input"),
    fileList: $("#file-list"),
    uploadName: $("#upload-name"),
    progress: $("#upload-progress"),
    progressBar: $("#progress-bar"),
    uploadStatus: $("#upload-status"),
    uploadBtn: $("#upload-btn"),
    changelog: $("#changelog"),
    confirm: $("#confirm"),
    confirmTitle: $("#confirm-title"),
    confirmText: $("#confirm-text"),
    confirmYes: $("#confirm-yes"),
    lightbox: $("#lightbox"),
    lightboxImg: $("#lightbox-img"),
    lightboxName: $("#lightbox-name"),
    lightboxMeta: $("#lightbox-meta"),
    lightboxCounter: $("#lightbox-counter"),
    lightboxDownload: $("#lightbox-download"),
    lightboxDelete: $("#lightbox-delete"),
    lightboxPrev: $("#lightbox-prev"),
    lightboxNext: $("#lightbox-next"),
    toasts: $("#toasts"),
  };

  /* ------------------------------------------------------------------ */
  /* Helpers                                                            */
  /* ------------------------------------------------------------------ */

  function escapeHtml(value) {
    return String(value ?? "").replace(/[&<>"']/g, (char) => {
      switch (char) {
        case "&": return "&amp;";
        case "<": return "&lt;";
        case ">": return "&gt;";
        case '"': return "&quot;";
        case "'": return "&#39;";
        default: return char;
      }
    });
  }

  async function api(path, { method = "GET", headers = {}, body } = {}) {
    const response = await fetch(path, {
      method,
      credentials: "same-origin",
      headers,
      body,
    });

    let data = {};
    try {
      data = await response.json();
    } catch {
      data = {};
    }

    if (!response.ok) {
      const error = new Error(data.error || `İstek başarısız (${response.status}).`);
      error.status = response.status;
      throw error;
    }
    return data;
  }

  function setButtonLoading(button, loading) {
    if (!button) return;
    button.classList.toggle("is-loading", loading);
    button.disabled = loading;
  }

  function showToast(message, type = "info") {
    const icon = type === "success" ? "#i-check" : type === "error" ? "#i-alert" : "#i-sparkles";
    const toast = document.createElement("div");
    toast.className = `toast ${type}`;
    toast.innerHTML = `<svg class="icon"><use href="${icon}"/></svg><span>${escapeHtml(message)}</span>`;
    els.toasts.appendChild(toast);
    window.setTimeout(() => {
      toast.classList.add("is-leaving");
      window.setTimeout(() => toast.remove(), 260);
    }, 3800);
  }

  function formatNumber(value) {
    return new Intl.NumberFormat("tr-TR").format(Number(value) || 0);
  }

  function formatBytes(bytes) {
    const size = Number(bytes) || 0;
    if (size < 1024) return `${size} B`;
    if (size < 1024 * 1024) return `${(size / 1024).toFixed(1)} KB`;
    return `${(size / (1024 * 1024)).toFixed(1)} MB`;
  }

  function parseDate(value) {
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? null : date;
  }

  function formatUploadDate(value) {
    const date = parseDate(value);
    if (!date) return "—";
    const now = new Date();
    const options = { day: "2-digit", month: "short" };
    if (date.getFullYear() !== now.getFullYear()) options.year = "numeric";
    return new Intl.DateTimeFormat("tr-TR", options).format(date);
  }

  function formatFullDate(value) {
    const date = parseDate(value);
    if (!date) return "—";
    return new Intl.DateTimeFormat("tr-TR", {
      day: "numeric",
      month: "long",
      year: "numeric",
    }).format(date);
  }

  function formatTime(value) {
    const date = parseDate(value);
    if (!date) return "—";
    return new Intl.DateTimeFormat("tr-TR", {
      hour: "2-digit",
      minute: "2-digit",
    }).format(date);
  }

  function formatEventTime(value) {
    const date = parseDate(value);
    if (!date) return "—";
    const now = new Date();
    const sameDay = date.toDateString() === now.toDateString();
    if (sameDay) return formatTime(date);
    return `${new Intl.DateTimeFormat("tr-TR", { day: "2-digit", month: "short" }).format(date)} ${formatTime(date)}`;
  }

  function downloadName(photo) {
    const safe = String(photo.name || "fotograf")
      .replace(/[\\/:*?"<>|]+/g, "-")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, 70) || "fotograf";
    return `${safe}.${photo.ext || "jpg"}`;
  }

  function describeAgent(userAgent) {
    const ua = String(userAgent || "");
    const os = /Windows NT 10|Windows NT 11/.test(ua)
      ? "Windows"
      : /iPhone|iPad|iPod/.test(ua)
        ? "iOS"
        : /Android/.test(ua)
          ? "Android"
          : /Mac OS X/.test(ua)
            ? "macOS"
            : /Linux/.test(ua)
              ? "Linux"
              : "Bilinmeyen";
    const browser = /Edg\//.test(ua)
      ? "Edge"
      : /OPR\//.test(ua)
        ? "Opera"
        : /Chrome\//.test(ua)
          ? "Chrome"
          : /Firefox\//.test(ua)
            ? "Firefox"
            : /Safari\//.test(ua)
              ? "Safari"
              : "Tarayıcı";
    return `${browser} · ${os}`;
  }

  function describeEvent(entry) {
    if (entry.event === "login") {
      return entry.role === "admin"
        ? { label: "Yönetici girişi", className: "ev-admin" }
        : { label: "Misafir girişi", className: "ev-guest" };
    }
    if (entry.event === "login_failed") {
      return { label: "Başarısız giriş", className: "ev-failed" };
    }
    return { label: "Ziyaret", className: "ev-visit" };
  }

  function refreshScrollLock() {
    const overlaysOpen =
      !els.admin.hidden ||
      !els.lightbox.hidden ||
      !els.changelog.hidden ||
      !els.confirm.hidden;
    document.body.classList.toggle("no-scroll", overlaysOpen);
  }

  /* ------------------------------------------------------------------ */
  /* Auth state                                                         */
  /* ------------------------------------------------------------------ */

  function setAdminUi() {
    const isAdmin = state.role === "admin";
    els.roleBadge.textContent = isAdmin ? "Yönetici" : "Misafir";
    els.roleBadge.classList.toggle("admin", isAdmin);
    $$(".admin-only").forEach((element) => {
      element.hidden = !isAdmin;
    });
  }

  function showAuth() {
    els.auth.hidden = false;
    els.app.hidden = true;
    closeAdmin();
    closeLightbox();
    closeChangelog();
    resolveConfirm(false);
    setAdminUi();
    window.setTimeout(() => els.password.focus(), 80);
  }

  function forceAuth(message) {
    state.role = null;
    state.photos = [];
    state.visible = [];
    els.search.value = "";
    state.search = "";
    showAuth();
    if (message) showToast(message, "info");
  }

  function enterApp(role) {
    state.role = role === "admin" ? "admin" : "guest";
    els.auth.hidden = true;
    els.app.hidden = false;
    setAdminUi();
    loadPhotos();
  }

  async function checkSession() {
    try {
      const data = await api("/api/session");
      if (data.authenticated) enterApp(data.role);
      else showAuth();
    } catch {
      showAuth();
    }
  }

  function showLoginError(message) {
    els.loginError.textContent = message || "";
    if (message) {
      const card = $(".auth-card");
      card.animate(
        [
          { transform: "translateX(0)" },
          { transform: "translateX(-6px)" },
          { transform: "translateX(6px)" },
          { transform: "translateX(0)" },
        ],
        { duration: 260, easing: "ease-out" }
      );
    }
  }

  async function handleLogin(event) {
    event.preventDefault();
    const password = els.password.value.trim();

    if (!password) {
      showLoginError("Devam etmek için şifrenizi girin.");
      els.password.focus();
      return;
    }

    showLoginError("");
    setButtonLoading(els.loginBtn, true);

    try {
      const data = await api("/api/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ password }),
      });
      els.password.value = "";
      enterApp(data.role);
      showToast(
        data.role === "admin" ? "Yönetici olarak giriş yapıldı." : "Misafir olarak giriş yapıldı.",
        "success"
      );
    } catch (error) {
      showLoginError(error.message);
      els.password.select();
    } finally {
      setButtonLoading(els.loginBtn, false);
    }
  }

  async function handleLogout() {
    try {
      await api("/api/logout", { method: "POST" });
    } catch {
      /* session is local too, keep going */
    }
    state.role = null;
    state.photos = [];
    state.visible = [];
    state.search = "";
    els.search.value = "";
    els.password.value = "";
    els.app.hidden = true;
    els.auth.hidden = false;
    closeAdmin();
    closeLightbox();
    closeChangelog();
    resolveConfirm(false);
    setAdminUi();
    refreshGuestPassword(false);
    showToast("Çıkış yapıldı.", "info");
  }

  /* ------------------------------------------------------------------ */
  /* Guest password                                                     */
  /* ------------------------------------------------------------------ */

  function updateGuestCountdown() {
    if (!state.guestExpiresAt) {
      els.guestTimer.textContent = "yenileniyor…";
      return;
    }
    const left = Math.max(0, state.guestExpiresAt - Date.now());
    if (left <= 0) {
      els.guestTimer.textContent = "yenileniyor…";
      return;
    }
    const minutes = Math.floor(left / 60000);
    const seconds = Math.floor((left % 60000) / 1000);
    els.guestTimer.textContent = `yenileniyor · ${minutes}:${String(seconds).padStart(2, "0")}`;
  }

  async function refreshGuestPassword(flash = false) {
    try {
      const data = await api("/api/guest-password");
      const previous = els.guestPassword.textContent;
      state.guestPassword = String(data.password || "");
      state.guestExpiresAt = Date.now() + (Number(data.rotatesIn) || 0) * 1000;
      els.guestPassword.textContent = state.guestPassword || "--------";
      updateGuestCountdown();

      if (flash && previous !== state.guestPassword) {
        els.guestPassword.classList.remove("flash");
        void els.guestPassword.offsetWidth;
        els.guestPassword.classList.add("flash");
        window.setTimeout(() => els.guestPassword.classList.remove("flash"), 1400);
      }
    } catch {
      els.guestTimer.textContent = "şifre alınamadı";
    }
  }

  async function copyGuestPassword() {
    const value = state.guestPassword;
    if (!value) return;
    try {
      if (navigator.clipboard && window.isSecureContext) {
        await navigator.clipboard.writeText(value);
      } else {
        const area = document.createElement("textarea");
        area.value = value;
        area.style.position = "fixed";
        area.style.opacity = "0";
        document.body.appendChild(area);
        area.select();
        document.execCommand("copy");
        area.remove();
      }
      showToast("Misafir şifresi kopyalandı.", "success");
    } catch {
      showToast("Kopyalanamadı. Şifreyi elle seçebilirsiniz.", "error");
    }
  }

  /* ------------------------------------------------------------------ */
  /* Gallery                                                            */
  /* ------------------------------------------------------------------ */

  async function loadPhotos() {
    els.galleryLoading.hidden = false;
    els.gallery.hidden = true;
    els.empty.hidden = true;

    try {
      const data = await api("/api/photos");
      state.photos = Array.isArray(data.photos) ? data.photos : [];
      applyFilter();
    } catch (error) {
      if (error.status === 401) {
        forceAuth("Oturumunuz sona erdi. Tekrar giriş yapın.");
        return;
      }
      state.photos = [];
      applyFilter();
      showToast(error.message, "error");
    } finally {
      els.galleryLoading.hidden = true;
    }
  }

  function applyFilter() {
    const query = state.search.trim().toLocaleLowerCase("tr");
    state.visible = query
      ? state.photos.filter((photo) =>
          String(photo.name || "").toLocaleLowerCase("tr").includes(query)
        )
      : [...state.photos];
    renderGallery();
  }

  function renderGallery() {
    const query = state.search.trim();

    els.photoCount.textContent = formatNumber(state.photos.length);
    els.galleryCount.textContent = query
      ? `${formatNumber(state.visible.length)} / ${formatNumber(state.photos.length)} sonuç`
      : `${formatNumber(state.photos.length)} fotoğraf`;

    const latest = state.photos[0];
    els.lastUpdate.textContent = latest ? formatUploadDate(latest.uploadedAt) : "—";

    if (state.visible.length === 0) {
      els.gallery.hidden = true;
      els.gallery.innerHTML = "";
      els.empty.hidden = false;

      if (state.photos.length === 0) {
        els.emptyTitle.textContent = "Arşiv henüz boş";
        els.emptyText.textContent =
          "İlk fotoğraf yüklendiğinde burada görünecek. Yüklenen her görsel tüm misafirlere açık olur.";
        els.emptyUpload.hidden = state.role !== "admin";
      } else {
        els.emptyTitle.textContent = "Eşleşen fotoğraf yok";
        els.emptyText.textContent = "Aramanı değiştir veya arşivin tamamına dön.";
        els.emptyUpload.hidden = true;
      }
      return;
    }

    els.empty.hidden = true;
    els.gallery.hidden = false;

    els.gallery.innerHTML = state.visible
      .map((photo, index) => {
        const adminTools =
          state.role === "admin"
            ? `<button type="button" class="glass-btn danger" data-delete="${escapeHtml(photo.id)}" aria-label="Fotoğrafı sil" title="Sil">
                 <svg class="icon"><use href="#i-trash"/></svg>
               </button>`
            : "";

        return `
          <article class="photo-card" data-id="${escapeHtml(photo.id)}" tabindex="0" role="button" aria-label="${escapeHtml(photo.name)} fotoğrafını aç" style="--i:${Math.min(index, 12)}">
            <img src="${escapeHtml(photo.url)}" alt="${escapeHtml(photo.name)}" loading="lazy" decoding="async">
            <div class="photo-shade"></div>
            <div class="photo-meta">
              <span class="photo-name">${escapeHtml(photo.name)}</span>
              <span class="photo-date">${escapeHtml(formatUploadDate(photo.uploadedAt))}</span>
            </div>
            <div class="photo-tools">
              <button type="button" class="glass-btn" data-download="${escapeHtml(photo.id)}" aria-label="Fotoğrafı indir" title="İndir">
                <svg class="icon"><use href="#i-download"/></svg>
              </button>
              ${adminTools}
            </div>
          </article>
        `;
      })
      .join("");
  }

  function findPhoto(id) {
    return state.photos.find((photo) => photo.id === id);
  }

  function downloadPhoto(id) {
    const photo = findPhoto(id);
    if (!photo) return;
    const anchor = document.createElement("a");
    anchor.href = photo.url;
    anchor.download = downloadName(photo);
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    showToast("İndirme başlatıldı.", "success");
  }

  function handleGalleryClick(event) {
    const card = event.target.closest(".photo-card");
    if (!card) return;

    const downloadButton = event.target.closest("[data-download]");
    if (downloadButton) {
      event.stopPropagation();
      downloadPhoto(downloadButton.dataset.download);
      return;
    }

    const deleteButton = event.target.closest("[data-delete]");
    if (deleteButton) {
      event.stopPropagation();
      requestDelete(deleteButton.dataset.delete);
      return;
    }

    const index = state.visible.findIndex((photo) => photo.id === card.dataset.id);
    if (index >= 0) openLightbox(index);
  }

  function handleGalleryKeydown(event) {
    if (event.key !== "Enter" && event.key !== " ") return;
    const card = event.target.closest(".photo-card");
    if (!card || event.target !== card) return;
    event.preventDefault();
    const index = state.visible.findIndex((photo) => photo.id === card.dataset.id);
    if (index >= 0) openLightbox(index);
  }

  function handleGalleryError(event) {
    if (event.target.tagName !== "IMG") return;
    const card = event.target.closest(".photo-card");
    if (card) card.classList.add("is-broken");
  }

  /* ------------------------------------------------------------------ */
  /* Admin drawer                                                       */
  /* ------------------------------------------------------------------ */

  function openAdmin(tab = "upload") {
    if (state.role !== "admin") return;
    state.adminOpen = true;
    els.admin.hidden = false;
    switchTab(tab);
    refreshScrollLock();
  }

  function closeAdmin() {
    if (els.admin.hidden) return;
    state.adminOpen = false;
    els.admin.hidden = true;
    window.clearTimeout(state.visitorTimer);
    state.visitorTimer = null;
    refreshScrollLock();
  }

  function switchTab(name) {
    els.tabs.forEach((tab) => {
      const active = tab.dataset.tab === name;
      tab.classList.toggle("is-active", active);
      tab.setAttribute("aria-selected", String(active));
    });
    els.tabUpload.hidden = name !== "upload";
    els.tabVisitors.hidden = name !== "visitors";
    window.clearTimeout(state.visitorTimer);
    state.visitorTimer = null;
    if (name === "visitors") loadVisitors();
  }

  function renderVisitorRows(entries) {
    if (!entries.length) {
      els.visitorRows.innerHTML =
        '<tr><td colspan="4" class="table-empty">Son 24 saatte ziyaret kaydı yok.</td></tr>';
      return;
    }

    els.visitorRows.innerHTML = entries
      .map((entry) => {
        const event = describeEvent(entry);
        return `
          <tr>
            <td class="cell-time">${escapeHtml(formatEventTime(entry.time))}</td>
            <td class="cell-ip">${escapeHtml(entry.ip || "—")}</td>
            <td class="cell-device">${escapeHtml(describeAgent(entry.agent))}</td>
            <td><span class="event-badge ${event.className}">${event.label}</span></td>
          </tr>
        `;
      })
      .join("");
  }

  async function loadVisitors() {
    if (state.role !== "admin") return;
    window.clearTimeout(state.visitorTimer);
    state.visitorTimer = null;

    els.visitorStatus.textContent = "Yükleniyor…";

    try {
      const data = await api("/api/admin/visitors");
      els.statViews.textContent = formatNumber(data.pageViews);
      els.statUnique.textContent = formatNumber(data.uniqueVisitors);
      els.statGuest.textContent = formatNumber(data.guestLogins);
      els.statAdmin.textContent = formatNumber(data.adminLogins);
      renderVisitorRows(Array.isArray(data.entries) ? data.entries : []);
      els.visitorStatus.textContent = `Son güncelleme ${formatTime(data.generatedAt)} · 30 saniyede bir yenilenir.`;
    } catch (error) {
      if (error.status === 401) {
        forceAuth("Oturumunuz sona erdi. Tekrar giriş yapın.");
        return;
      }
      els.visitorStatus.textContent = error.message;
      els.visitorRows.innerHTML =
        '<tr><td colspan="4" class="table-empty">Ziyaretçi verisi alınamadı.</td></tr>';
    } finally {
      if (state.adminOpen && !els.tabVisitors.hidden) {
        state.visitorTimer = window.setTimeout(loadVisitors, 30000);
      }
    }
  }

  /* ------------------------------------------------------------------ */
  /* Upload                                                             */
  /* ------------------------------------------------------------------ */

  function setUploadStatus(message, type = "") {
    els.uploadStatus.textContent = message || "";
    els.uploadStatus.className = `form-note${type ? ` is-${type}` : ""}`;
  }

  function addFiles(fileList) {
    const incoming = Array.from(fileList || []).filter((file) => {
      if (!file) return false;
      if (file.type && file.type.startsWith("image/")) return true;
      return /\.(jpe?g|png|webp|gif|avif)$/i.test(file.name || "");
    });

    if (!incoming.length) {
      showToast("Yalnızca görsel dosyaları eklenebilir.", "error");
      return;
    }

    const room = MAX_FILES - state.files.length;
    if (room <= 0) {
      showToast(`Tek seferde en fazla ${MAX_FILES} fotoğraf ekleyebilirsiniz.`, "error");
      return;
    }

    if (incoming.length > room) {
      showToast(`Yalnızca ilk ${room} dosya eklendi.`, "info");
    }

    incoming.slice(0, room).forEach((file) => {
      if (file.size > MAX_FILE_BYTES) {
        showToast(`${file.name} 15 MB sınırını aşıyor ve atlandı.`, "error");
        return;
      }
      state.files.push({ file, url: URL.createObjectURL(file) });
    });

    renderFileList();
  }

  function renderFileList() {
    els.fileList.innerHTML = state.files
      .map(
        (item, index) => `
          <div class="file-row">
            <img class="file-thumb" src="${escapeHtml(item.url)}" alt="">
            <div class="file-info">
              <strong>${escapeHtml(item.file.name)}</strong>
              <span>${escapeHtml(formatBytes(item.file.size))}</span>
            </div>
            <button type="button" class="file-remove" data-remove-file="${index}" aria-label="Dosyayı kaldır">
              <svg class="icon"><use href="#i-close"/></svg>
            </button>
          </div>
        `
      )
      .join("");
  }

  function removeFile(index) {
    const item = state.files[index];
    if (!item) return;
    URL.revokeObjectURL(item.url);
    state.files.splice(index, 1);
    renderFileList();
  }

  function resetFiles() {
    state.files.forEach((item) => URL.revokeObjectURL(item.url));
    state.files = [];
    els.fileInput.value = "";
    renderFileList();
  }

  function handleUploadSubmit(event) {
    event.preventDefault();

    if (state.uploading) return;

    if (!state.files.length) {
      setUploadStatus("Önce en az bir fotoğraf seçin.", "error");
      els.dropzone.focus();
      return;
    }

    state.uploading = true;
    setButtonLoading(els.uploadBtn, true);
    setUploadStatus("Yükleniyor…");
    els.progress.hidden = false;
    els.progressBar.style.width = "0%";

    const formData = new FormData();
    state.files.forEach((item) => formData.append("files", item.file, item.file.name));
    const sharedName = els.uploadName.value.trim();
    if (sharedName) formData.append("name", sharedName);

    const xhr = new XMLHttpRequest();
    xhr.open("POST", "/api/photos");
    xhr.withCredentials = true;

    xhr.upload.addEventListener("progress", (progressEvent) => {
      if (!progressEvent.lengthComputable) return;
      const percent = Math.round((progressEvent.loaded / progressEvent.total) * 100);
      els.progressBar.style.width = `${percent}%`;
    });

    xhr.addEventListener("load", () => {
      let data = {};
      try {
        data = JSON.parse(xhr.responseText || "{}");
      } catch {
        data = {};
      }

      if (xhr.status >= 200 && xhr.status < 300) {
        const count = Array.isArray(data.photos) ? data.photos.length : 0;
        setUploadStatus(
          `${count} fotoğraf yüklendi. Arşivde tüm misafirlere görünür.`,
          "success"
        );
        showToast(`${count} fotoğraf arşive eklendi.`, "success");
        if (Array.isArray(data.errors) && data.errors.length) {
          showToast(`${data.errors.length} dosya atlandı: ${data.errors[0]}`, "error");
        }
        resetFiles();
        els.uploadName.value = "";
        loadPhotos();
      } else if (xhr.status === 401) {
        setUploadStatus("Oturumunuz sona erdi.", "error");
        forceAuth("Oturumunuz sona erdi. Tekrar giriş yapın.");
      } else {
        const message = data.error || `Yükleme başarısız (${xhr.status}).`;
        setUploadStatus(message, "error");
        showToast(message, "error");
      }
    });

    xhr.addEventListener("error", () => {
      setUploadStatus("Ağ hatası. Bağlantınızı kontrol edip tekrar deneyin.", "error");
    });

    xhr.addEventListener("loadend", () => {
      state.uploading = false;
      setButtonLoading(els.uploadBtn, false);
      window.setTimeout(() => {
        els.progress.hidden = true;
        els.progressBar.style.width = "0%";
      }, 700);
    });

    xhr.send(formData);
  }

  /* ------------------------------------------------------------------ */
  /* Confirm dialog                                                     */
  /* ------------------------------------------------------------------ */

  function openConfirm(message, title = "Fotoğraf silinsin mi?") {
    if (state.confirmResolve) {
      state.confirmResolve(false);
      state.confirmResolve = null;
    }
    els.confirmTitle.textContent = title;
    els.confirmText.textContent = message;
    els.confirm.hidden = false;
    refreshScrollLock();
    els.confirmYes.focus();
    return new Promise((resolve) => {
      state.confirmResolve = resolve;
    });
  }

  function resolveConfirm(value) {
    if (!state.confirmResolve) {
      if (!els.confirm.hidden) {
        els.confirm.hidden = true;
        refreshScrollLock();
      }
      return;
    }
    const resolve = state.confirmResolve;
    state.confirmResolve = null;
    els.confirm.hidden = true;
    refreshScrollLock();
    resolve(value);
  }

  async function requestDelete(id) {
    const photo = findPhoto(id);
    if (!photo) return;

    const confirmed = await openConfirm(
      `"${photo.name}" sunucudan kalıcı olarak silinecek. Bu işlem geri alınamaz.`
    );
    if (!confirmed) return;

    try {
      await api(`/api/photos/${encodeURIComponent(id)}`, { method: "DELETE" });
      const lightboxWasOpen = !els.lightbox.hidden;
      state.photos = state.photos.filter((item) => item.id !== id);
      applyFilter();

      if (lightboxWasOpen) {
        if (state.visible.length === 0) {
          closeLightbox();
        } else {
          state.lightboxIndex = Math.min(state.lightboxIndex, state.visible.length - 1);
          renderLightbox();
        }
      }

      showToast("Fotoğraf silindi.", "success");
    } catch (error) {
      if (error.status === 401) {
        forceAuth("Oturumunuz sona erdi. Tekrar giriş yapın.");
        return;
      }
      showToast(error.message, "error");
    }
  }

  /* ------------------------------------------------------------------ */
  /* Lightbox                                                           */
  /* ------------------------------------------------------------------ */

  function openLightbox(index) {
    if (!state.visible.length) return;
    state.lightboxIndex = (index + state.visible.length) % state.visible.length;
    els.lightbox.hidden = false;
    refreshScrollLock();
    renderLightbox();
  }

  function renderLightbox() {
    const photo = state.visible[state.lightboxIndex];
    if (!photo) {
      closeLightbox();
      return;
    }

    els.lightboxImg.src = photo.url;
    els.lightboxImg.alt = photo.name;
    els.lightboxName.textContent = photo.name;
    els.lightboxMeta.textContent = `${formatFullDate(photo.uploadedAt)} · ${formatBytes(photo.size)} · ${String(photo.ext || "").toUpperCase()}`;
    els.lightboxCounter.textContent = `${state.lightboxIndex + 1} / ${state.visible.length}`;
    els.lightboxDownload.href = photo.url;
    els.lightboxDownload.setAttribute("download", downloadName(photo));
    els.lightboxDelete.hidden = state.role !== "admin";
    els.lightboxDelete.dataset.id = photo.id;

    [state.lightboxIndex - 1, state.lightboxIndex + 1].forEach((offset) => {
      const nextIndex = (offset + state.visible.length) % state.visible.length;
      const neighbour = state.visible[nextIndex];
      if (neighbour) {
        const preload = new Image();
        preload.src = neighbour.url;
      }
    });
  }

  function navigateLightbox(delta) {
    if (els.lightbox.hidden || state.visible.length < 2) return;
    state.lightboxIndex =
      (state.lightboxIndex + delta + state.visible.length) % state.visible.length;
    renderLightbox();
  }

  function closeLightbox() {
    if (els.lightbox.hidden) return;
    els.lightbox.hidden = true;
    els.lightboxImg.removeAttribute("src");
    refreshScrollLock();
  }

  /* ------------------------------------------------------------------ */
  /* Changelog                                                          */
  /* ------------------------------------------------------------------ */

  function markChangelogSeen() {
    try {
      localStorage.setItem(CHANGELOG_KEY, "1");
    } catch {
      /* private mode: show next time, harmless */
    }
  }

  function openChangelog() {
    els.changelog.hidden = false;
    markChangelogSeen();
    refreshScrollLock();
  }

  function closeChangelog() {
    if (els.changelog.hidden) return;
    els.changelog.hidden = true;
    refreshScrollLock();
  }

  function maybeShowChangelog() {
    let seen = false;
    try {
      seen = localStorage.getItem(CHANGELOG_KEY) === "1";
    } catch {
      seen = false;
    }
    if (seen) return;
    window.setTimeout(() => {
      if (els.changelog.hidden && els.confirm.hidden) openChangelog();
    }, 1200);
  }

  /* ------------------------------------------------------------------ */
  /* Event wiring                                                       */
  /* ------------------------------------------------------------------ */

  function bindEvents() {
    els.loginForm.addEventListener("submit", handleLogin);
    els.logoutBtn.addEventListener("click", handleLogout);
    els.togglePassword.addEventListener("click", () => {
      const show = els.password.type === "password";
      els.password.type = show ? "text" : "password";
      els.eyeOpen.hidden = show;
      els.eyeClosed.hidden = !show;
      els.password.focus();
    });
    els.copyGuest.addEventListener("click", copyGuestPassword);
    els.adminToggle.addEventListener("click", () => openAdmin("upload"));
    els.emptyUpload.addEventListener("click", () => openAdmin("upload"));

    els.search.addEventListener("input", () => {
      state.search = els.search.value;
      applyFilter();
    });

    els.gallery.addEventListener("click", handleGalleryClick);
    els.gallery.addEventListener("keydown", handleGalleryKeydown);
    els.gallery.addEventListener("error", handleGalleryError, true);

    $$("[data-close-admin]").forEach((element) =>
      element.addEventListener("click", closeAdmin)
    );
    els.tabs.forEach((tab) =>
      tab.addEventListener("click", () => switchTab(tab.dataset.tab))
    );
    els.refreshVisitors.addEventListener("click", loadVisitors);

    els.dropzone.addEventListener("click", () => els.fileInput.click());
    els.dropzone.addEventListener("keydown", (event) => {
      if (event.key === "Enter" || event.key === " ") {
        event.preventDefault();
        els.fileInput.click();
      }
    });
    els.fileInput.addEventListener("change", () => {
      addFiles(els.fileInput.files);
      els.fileInput.value = "";
    });

    let dragDepth = 0;
    els.dropzone.addEventListener("dragenter", (event) => {
      event.preventDefault();
      dragDepth += 1;
      els.dropzone.classList.add("is-dragover");
    });
    els.dropzone.addEventListener("dragover", (event) => {
      event.preventDefault();
    });
    els.dropzone.addEventListener("dragleave", () => {
      dragDepth = Math.max(0, dragDepth - 1);
      if (!dragDepth) els.dropzone.classList.remove("is-dragover");
    });
    els.dropzone.addEventListener("drop", (event) => {
      event.preventDefault();
      dragDepth = 0;
      els.dropzone.classList.remove("is-dragover");
      addFiles(event.dataTransfer.files);
    });

    els.fileList.addEventListener("click", (event) => {
      const button = event.target.closest("[data-remove-file]");
      if (button) removeFile(Number(button.dataset.removeFile));
    });

    els.uploadForm.addEventListener("submit", handleUploadSubmit);

    $$("[data-open-changelog]").forEach((button) =>
      button.addEventListener("click", openChangelog)
    );
    $$("[data-close-changelog]").forEach((element) =>
      element.addEventListener("click", closeChangelog)
    );

    $$("[data-confirm-cancel]").forEach((element) =>
      element.addEventListener("click", () => resolveConfirm(false))
    );
    els.confirmYes.addEventListener("click", () => resolveConfirm(true));

    $$("[data-close-lightbox]").forEach((element) =>
      element.addEventListener("click", closeLightbox)
    );
    els.lightboxPrev.addEventListener("click", (event) => {
      event.stopPropagation();
      navigateLightbox(-1);
    });
    els.lightboxNext.addEventListener("click", (event) => {
      event.stopPropagation();
      navigateLightbox(1);
    });
    els.lightboxDelete.addEventListener("click", () => {
      if (els.lightboxDelete.dataset.id) requestDelete(els.lightboxDelete.dataset.id);
    });

    let touchStartX = null;
    els.lightbox.addEventListener(
      "touchstart",
      (event) => {
        if (event.touches.length === 1) touchStartX = event.touches[0].clientX;
      },
      { passive: true }
    );
    els.lightbox.addEventListener(
      "touchend",
      (event) => {
        if (touchStartX === null) return;
        const delta = event.changedTouches[0].clientX - touchStartX;
        touchStartX = null;
        if (Math.abs(delta) > 55) navigateLightbox(delta < 0 ? 1 : -1);
      },
      { passive: true }
    );

    document.addEventListener("keydown", (event) => {
      if (event.key === "Escape") {
        if (!els.confirm.hidden) {
          resolveConfirm(false);
          return;
        }
        if (!els.changelog.hidden) {
          closeChangelog();
          return;
        }
        if (!els.admin.hidden) {
          closeAdmin();
          return;
        }
        if (!els.lightbox.hidden) {
          closeLightbox();
          return;
        }
      }

      if (!els.lightbox.hidden) {
        if (event.key === "ArrowLeft") {
          event.preventDefault();
          navigateLightbox(-1);
        } else if (event.key === "ArrowRight") {
          event.preventDefault();
          navigateLightbox(1);
        }
      }
    });

    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState === "visible" && !state.guestPassword) {
        refreshGuestPassword(false);
      }
    });
  }

  function init() {
    bindEvents();
    setAdminUi();
    refreshGuestPassword(false);
    maybeShowChangelog();
    checkSession();
    window.setInterval(() => refreshGuestPassword(true), 30000);
    window.setInterval(updateGuestCountdown, 1000);
  }

  init();
})();
