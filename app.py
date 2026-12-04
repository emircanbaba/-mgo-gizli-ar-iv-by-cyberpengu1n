"""ŞMGO — Gizli İfşa Arşivi, v2.0.

Flask backend:
  * session based guest/admin login
  * rotating guest password, shown on the login screen
  * real file uploads (no base64), served from /uploads
  * lightweight visitor log, last 24 hours view for the admin
"""

from __future__ import annotations

import copy
import hmac
import json
import os
import re
import secrets
import threading
import time
from datetime import datetime, timedelta, timezone
from pathlib import Path

from flask import (
    Flask,
    jsonify,
    render_template,
    request,
    send_from_directory,
    session,
    url_for,
)
from werkzeug.exceptions import RequestEntityTooLarge
from werkzeug.middleware.proxy_fix import ProxyFix

# --------------------------------------------------------------------------- #
# Config                                                                      #
# --------------------------------------------------------------------------- #

BASE_DIR = Path(__file__).resolve().parent
DATA_DIR = Path(os.environ.get("DATA_DIR", BASE_DIR / "data")).resolve()
UPLOAD_DIR = Path(os.environ.get("UPLOAD_DIR", DATA_DIR / "uploads")).resolve()
DATA_DIR.mkdir(parents=True, exist_ok=True)
UPLOAD_DIR.mkdir(parents=True, exist_ok=True)

APP_VERSION = "2.0.0"
SESSION_HOURS = 12
GUEST_PASSWORD_TTL = 30 * 60  # seconds
MAX_UPLOAD_BYTES = 15 * 1024 * 1024
MAX_FILES_PER_UPLOAD = 12
VISIT_WINDOW_HOURS = 24
VISIT_RETENTION_DAYS = 7
MAX_VISIT_ROWS = 5000
LOGIN_FAILURE_LIMIT = 8
LOGIN_FAILURE_WINDOW = 5 * 60  # seconds

GUEST_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"


def _load_secret_key() -> str:
    env_key = os.environ.get("SECRET_KEY")
    if env_key:
        return env_key
    key_file = DATA_DIR / ".secret_key"
    try:
        if key_file.exists():
            value = key_file.read_text(encoding="utf-8").strip()
            if value:
                return value
        value = secrets.token_hex(32)
        key_file.write_text(value, encoding="utf-8")
        return value
    except OSError:
        return secrets.token_hex(32)


ADMIN_PASSWORD = os.environ.get("ADMIN_PASSWORD", "2044")

app = Flask(__name__)
app.config.update(
    SECRET_KEY=_load_secret_key(),
    SESSION_COOKIE_HTTPONLY=True,
    SESSION_COOKIE_SAMESITE="Lax",
    SESSION_COOKIE_SECURE=bool(
        os.environ.get("RENDER") or os.environ.get("FORCE_HTTPS")
    ),
    PERMANENT_SESSION_LIFETIME=timedelta(hours=SESSION_HOURS),
    MAX_CONTENT_LENGTH=(MAX_FILES_PER_UPLOAD * MAX_UPLOAD_BYTES) + (2 * 1024 * 1024),
)

# Render/Cloudflare terminates TLS in front of us. Only trust proxy headers when
# we are actually deployed behind one, otherwise a client could spoof its IP.
if os.environ.get("RENDER") or os.environ.get("TRUST_PROXY") == "1":
    app.wsgi_app = ProxyFix(app.wsgi_app, x_for=1, x_proto=1)

# --------------------------------------------------------------------------- #
# Tiny JSON store                                                             #
# --------------------------------------------------------------------------- #


class JsonStore:
    """Thread-safe JSON document with atomic writes and an in-memory cache."""

    def __init__(self, path: Path, default):
        self.path = path
        self.default = default
        self._lock = threading.RLock()
        self._cache = None

    def _load(self):
        try:
            data = json.loads(self.path.read_text(encoding="utf-8"))
            if isinstance(data, type(self.default)):
                return data
        except (OSError, ValueError):
            pass
        return copy.deepcopy(self.default)

    def _ensure(self):
        if self._cache is None:
            self._cache = self._load()
        return self._cache

    def read(self):
        with self._lock:
            return copy.deepcopy(self._ensure())

    def write(self, data):
        with self._lock:
            if not isinstance(data, type(self.default)):
                raise TypeError("store type mismatch")
            self._cache = copy.deepcopy(data)
            tmp = self.path.with_name(self.path.name + ".tmp")
            tmp.write_text(
                json.dumps(data, ensure_ascii=False, indent=2), encoding="utf-8"
            )
            os.replace(tmp, self.path)

    def mutate(self, fn):
        with self._lock:
            data = copy.deepcopy(self._ensure())
            result = fn(data)
            self.write(data)
            return result


photo_store = JsonStore(DATA_DIR / "photos.json", [])
visit_store = JsonStore(DATA_DIR / "visits.json", [])

# --------------------------------------------------------------------------- #
# Helpers                                                                     #
# --------------------------------------------------------------------------- #


def utcnow() -> datetime:
    return datetime.now(timezone.utc)


def to_iso(value: datetime) -> str:
    return value.astimezone(timezone.utc).isoformat(timespec="seconds").replace(
        "+00:00", "Z"
    )


def from_iso(value: str) -> datetime:
    try:
        return datetime.fromisoformat(str(value).replace("Z", "+00:00"))
    except (TypeError, ValueError):
        return datetime.min.replace(tzinfo=timezone.utc)


def client_ip() -> str:
    cloudflare = request.headers.get("CF-Connecting-IP")
    if cloudflare:
        return cloudflare.strip()[:64]
    forwarded = request.headers.get("X-Forwarded-For", "")
    if forwarded and os.environ.get("RENDER"):
        return forwarded.split(",")[0].strip()[:64]
    return (request.remote_addr or "unknown")[:64]


def clean_text(value: str, limit: int = 80, fallback: str = "") -> str:
    value = "".join(ch for ch in str(value or "") if ch.isprintable())
    value = re.sub(r"\s+", " ", value).strip()
    value = value[:limit]
    return value or fallback


def require_role(role: str):
    return session.get("role") == role


def log_event(event: str, role: str | None = None) -> None:
    entry = {
        "time": to_iso(utcnow()),
        "ip": client_ip(),
        "agent": clean_text(request.user_agent.string, 300),
        "referrer": clean_text(request.referrer or "", 300),
        "event": event,
        "role": role,
        "path": clean_text(request.path, 120),
    }
    cutoff = utcnow() - timedelta(days=VISIT_RETENTION_DAYS)

    def apply(rows):
        rows.append(entry)
        rows[:] = [r for r in rows if from_iso(r.get("time", "")) >= cutoff]
        if len(rows) > MAX_VISIT_ROWS:
            del rows[: len(rows) - MAX_VISIT_ROWS]

    try:
        visit_store.mutate(apply)
    except OSError:
        # Analytics must never take the site down.
        pass


# --------------------------------------------------------------------------- #
# Guest password                                                              #
# --------------------------------------------------------------------------- #

_guest_lock = threading.Lock()
_guest_password = ""
_guest_created_at = 0.0


def current_guest_password() -> tuple[str, int]:
    """Return the active guest password and seconds left before rotation."""
    global _guest_password, _guest_created_at
    with _guest_lock:
        now = time.time()
        if not _guest_password or now - _guest_created_at >= GUEST_PASSWORD_TTL:
            _guest_password = "".join(
                secrets.choice(GUEST_ALPHABET) for _ in range(8)
            )
            _guest_created_at = now
        remaining = int(GUEST_PASSWORD_TTL - (now - _guest_created_at))
        return _guest_password, max(0, remaining)


# --------------------------------------------------------------------------- #
# Login throttling                                                            #
# --------------------------------------------------------------------------- #

_failure_lock = threading.Lock()
_failures: dict[str, list[float]] = {}


def failure_count(ip: str) -> int:
    now = time.time()
    with _failure_lock:
        hits = [t for t in _failures.get(ip, []) if now - t < LOGIN_FAILURE_WINDOW]
        if hits:
            _failures[ip] = hits
        else:
            _failures.pop(ip, None)
        return len(hits)


def note_failure(ip: str) -> None:
    with _failure_lock:
        _failures.setdefault(ip, []).append(time.time())


def clear_failures(ip: str) -> None:
    with _failure_lock:
        _failures.pop(ip, None)


# --------------------------------------------------------------------------- #
# Image validation                                                            #
# --------------------------------------------------------------------------- #


def detect_image(head: bytes) -> tuple[str, str] | None:
    if head.startswith(b"\xff\xd8\xff"):
        return "jpg", "image/jpeg"
    if head.startswith(b"\x89PNG\r\n\x1a\n"):
        return "png", "image/png"
    if head[:6] in (b"GIF87a", b"GIF89a"):
        return "gif", "image/gif"
    if len(head) >= 12 and head[:4] == b"RIFF" and head[8:12] == b"WEBP":
        return "webp", "image/webp"
    if len(head) >= 12 and head[4:8] == b"ftyp" and head[8:12] in (b"avif", b"avis"):
        return "avif", "image/avif"
    return None


def public_photo(photo: dict) -> dict:
    return {
        "id": photo["id"],
        "name": photo["name"],
        "url": url_for("uploaded_file", filename=photo["file"]),
        "ext": photo["ext"],
        "size": photo.get("size", 0),
        "uploadedAt": photo.get("uploadedAt", ""),
    }


# --------------------------------------------------------------------------- #
# Pages & auth                                                                #
# --------------------------------------------------------------------------- #


@app.get("/")
def index():
    log_event("visit")
    return render_template("index.html", version=APP_VERSION)


@app.get("/api/session")
def api_session():
    role = session.get("role")
    return jsonify(
        {
            "authenticated": role in ("guest", "admin"),
            "role": role,
            "version": APP_VERSION,
        }
    )


@app.get("/api/guest-password")
def api_guest_password():
    password, remaining = current_guest_password()
    return jsonify(
        {
            "password": password,
            "rotatesIn": remaining,
            "ttl": GUEST_PASSWORD_TTL,
        }
    )


@app.post("/api/login")
def api_login():
    ip = client_ip()
    if failure_count(ip) >= LOGIN_FAILURE_LIMIT:
        return (
            jsonify(
                {
                    "error": "Çok fazla hatalı deneme. Birkaç dakika sonra tekrar deneyin."
                }
            ),
            429,
        )

    payload = request.get_json(silent=True) or {}
    password = str(payload.get("password", "")).strip()
    if not password:
        return jsonify({"error": "Şifre gerekli."}), 400

    guest_password, _ = current_guest_password()

    if ADMIN_PASSWORD and hmac.compare_digest(password, ADMIN_PASSWORD):
        role = "admin"
    elif hmac.compare_digest(password, guest_password):
        role = "guest"
    else:
        note_failure(ip)
        log_event("login_failed")
        return jsonify({"error": "Hatalı şifre. Tekrar deneyin."}), 401

    clear_failures(ip)
    session.permanent = True
    session["role"] = role
    session["login_at"] = to_iso(utcnow())
    log_event("login", role)
    return jsonify({"role": role, "version": APP_VERSION})


@app.post("/api/logout")
def api_logout():
    session.clear()
    return jsonify({"ok": True})


# --------------------------------------------------------------------------- #
# Photos                                                                      #
# --------------------------------------------------------------------------- #


@app.get("/api/photos")
def api_photos():
    if not session.get("role"):
        return jsonify({"error": "Oturum gerekli."}), 401
    photos = photo_store.read()
    photos.sort(key=lambda p: p.get("uploadedAt", ""), reverse=True)
    return jsonify({"photos": [public_photo(p) for p in photos]})


@app.post("/api/photos")
def api_upload_photos():
    if not require_role("admin"):
        return jsonify({"error": "Bu işlem için yönetici yetkisi gerekli."}), 401

    files = [f for f in request.files.getlist("files") if f and f.filename]
    if not files:
        return jsonify({"error": "Yüklenecek dosya bulunamadı."}), 400
    if len(files) > MAX_FILES_PER_UPLOAD:
        return (
            jsonify(
                {
                    "error": f"Tek seferde en fazla {MAX_FILES_PER_UPLOAD} fotoğraf yükleyebilirsiniz."
                }
            ),
            400,
        )

    shared_name = clean_text(request.form.get("name", ""), 80)
    created: list[dict] = []
    errors: list[str] = []

    for index, file in enumerate(files):
        original = clean_text(file.filename, 160, fallback="fotoğraf")
        try:
            file.stream.seek(0)
            head = file.stream.read(32)
            file.stream.seek(0, os.SEEK_END)
            size = file.stream.tell()
            file.stream.seek(0)
        except OSError:
            errors.append(f"{original}: dosya okunamadı.")
            continue

        if size <= 0:
            errors.append(f"{original}: dosya boş.")
            continue
        if size > MAX_UPLOAD_BYTES:
            errors.append(
                f"{original}: dosya çok büyük (en fazla {MAX_UPLOAD_BYTES // (1024 * 1024)} MB)."
            )
            continue

        detected = detect_image(head)
        if not detected:
            errors.append(f"{original}: desteklenmeyen görsel formatı.")
            continue

        ext, _mime = detected
        photo_id = secrets.token_hex(16)
        stored_name = f"{photo_id}.{ext}"

        try:
            file.save(UPLOAD_DIR / stored_name)
        except OSError:
            errors.append(f"{original}: dosya kaydedilemedi.")
            continue

        if shared_name and len(files) > 1:
            display_name = f"{shared_name} ({index + 1})"
        elif shared_name:
            display_name = shared_name
        else:
            display_name = clean_text(
                Path(original).stem, 80, fallback="Fotoğraf"
            )

        created.append(
            {
                "id": photo_id,
                "name": display_name,
                "file": stored_name,
                "ext": ext,
                "size": size,
                "uploadedAt": to_iso(utcnow()),
            }
        )

    if not created:
        return jsonify(
            {"error": "Hiçbir fotoğraf yüklenemedi.", "errors": errors}
        ), 400

    photo_store.mutate(lambda rows: rows.extend(created))

    return jsonify(
        {
            "photos": [public_photo(p) for p in created],
            "errors": errors,
        }
    )


@app.delete("/api/photos/<photo_id>")
def api_delete_photo(photo_id: str):
    if not require_role("admin"):
        return jsonify({"error": "Bu işlem için yönetici yetkisi gerekli."}), 401

    photos = photo_store.read()
    target = next((p for p in photos if p.get("id") == photo_id), None)
    if target is None:
        return jsonify({"error": "Fotoğraf bulunamadı."}), 404

    photo_store.write([p for p in photos if p.get("id") != photo_id])

    try:
        (UPLOAD_DIR / target["file"]).unlink()
    except FileNotFoundError:
        pass
    except OSError:
        return (
            jsonify(
                {
                    "error": "Kayıt silindi ama dosya diskten kaldırılamadı.",
                }
            ),
            500,
        )

    return jsonify({"ok": True})


@app.get("/uploads/<path:filename>")
def uploaded_file(filename: str):
    response = send_from_directory(
        UPLOAD_DIR, filename, conditional=True, max_age=31536000
    )
    response.headers["Cache-Control"] = "public, max-age=31536000, immutable"
    return response


# --------------------------------------------------------------------------- #
# Admin analytics                                                             #
# --------------------------------------------------------------------------- #


@app.get("/api/admin/visitors")
def api_admin_visitors():
    if not require_role("admin"):
        return jsonify({"error": "Bu işlem için yönetici yetkisi gerekli."}), 401

    cutoff = utcnow() - timedelta(hours=VISIT_WINDOW_HOURS)
    rows = [
        row
        for row in visit_store.read()
        if from_iso(row.get("time", "")) >= cutoff
    ]
    rows.sort(key=lambda r: r.get("time", ""), reverse=True)

    page_views = sum(1 for r in rows if r.get("event") == "visit")
    unique_visitors = len(
        {r.get("ip") for r in rows if r.get("event") == "visit"}
    )
    guest_logins = sum(
        1
        for r in rows
        if r.get("event") == "login" and r.get("role") == "guest"
    )
    admin_logins = sum(
        1
        for r in rows
        if r.get("event") == "login" and r.get("role") == "admin"
    )

    return jsonify(
        {
            "windowHours": VISIT_WINDOW_HOURS,
            "pageViews": page_views,
            "uniqueVisitors": unique_visitors,
            "guestLogins": guest_logins,
            "adminLogins": admin_logins,
            "entries": rows[:150],
            "generatedAt": to_iso(utcnow()),
            "version": APP_VERSION,
        }
    )


# --------------------------------------------------------------------------- #
# Response hardening                                                          #
# --------------------------------------------------------------------------- #


@app.errorhandler(RequestEntityTooLarge)
def too_large(_error):
    return (
        jsonify({"error": "Yükleme boyutu çok yüksek."}),
        413,
    )


@app.after_request
def security_headers(response):
    response.headers.setdefault("X-Content-Type-Options", "nosniff")
    response.headers.setdefault("X-Frame-Options", "SAMEORIGIN")
    response.headers.setdefault("Referrer-Policy", "strict-origin-when-cross-origin")
    response.headers.setdefault(
        "Content-Security-Policy",
        "default-src 'self'; "
        "img-src 'self' data: blob:; "
        "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; "
        "font-src https://fonts.gstatic.com; "
        "script-src 'self'; "
        "connect-src 'self'; "
        "object-src 'none'; "
        "base-uri 'self'; "
        "frame-ancestors 'self'",
    )
    if request.path == "/" or request.path.startswith("/api/"):
        response.headers["Cache-Control"] = "no-store"
    return response


if __name__ == "__main__":
    app.run(
        host="0.0.0.0",
        port=int(os.environ.get("PORT", "5000")),
        debug=os.environ.get("FLASK_DEBUG") == "1",
    )
