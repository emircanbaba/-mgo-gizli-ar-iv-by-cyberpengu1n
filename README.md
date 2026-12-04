# ŞMGO — Gizli İfşa Arşivi · v2.0

A private photo archive with guest/admin access, real server-side image uploads, and a
last-24-hours visitor panel.

## What changed in v2.0

- **Modern UI** — new typography, glass surfaces, animations, responsive gallery,
  keyboard lightbox, search, toasts, and an admin drawer.
- **No more base64** — photos are uploaded as normal files (`multipart/form-data`) and
  stored in `data/uploads/`. The gallery references them by URL, so pages stay small.
  The old embedded base64 data is not loaded or migrated.
- **Random guest password** — generated server-side and rotated every 30 minutes. The
  current one is displayed on the login screen (by design, guest access is open).
- **Fixed admin password** — kept out of the frontend entirely, read from the
  `ADMIN_PASSWORD` environment variable. If unset it falls back to the old v1 password.
- **Visitor panel** — records page views and login events with time, IP, and device.
  The admin sees the last 24 hours: page views, unique visitors, guest/admin logins,
  and a recent-events table.
- **Changelog on first visit** — a one-time modal (per browser, via `localStorage`),
  also available from the “Yenilikler” buttons.
- **All uploads visible to every guest** — admin-only powers are upload and delete.

## Requirements

- Python 3.10+ (tested with 3.15)
- Flask 3.1+
- Gunicorn only for production/Render

## Run locally

```bash
python -m venv .venv
.venv\Scripts\activate        # Windows
# source .venv/bin/activate   # macOS/Linux
pip install -r requirements.txt
python app.py
```

Open <http://localhost:5000>.

Optional environment variables:

| Variable | Default | Purpose |
|---|---|---|
| `ADMIN_PASSWORD` | `2044` (v1 value) | Admin login password. Change it in production. |
| `SECRET_KEY` | generated in `data/.secret_key` | Signs session cookies. |
| `DATA_DIR` | `./data` | JSON metadata + uploads. |
| `UPLOAD_DIR` | `$DATA_DIR/uploads` | Uploaded image files. |
| `TRUST_PROXY` | off | Set to `1` when behind Render/Cloudflare so real IPs are logged. |
| `PORT` | `5000` | Local dev port. |

## Passwords

- The **guest password** is random (8 characters), rotates every 30 minutes, and is shown
  on the login screen. Guests keep their session for 12 hours even after rotation.
- The **admin password** is never sent to the browser. Log in with the value of
  `ADMIN_PASSWORD`. The default preserves the old admin password, but it is strongly
  recommended to set a new one for a public deployment.

## Deploy to Render

`render.yaml` is included. It expects a **Starter** instance because a persistent disk is
required for uploads and visitor data:

1. Push this folder to a Git repository.
2. In Render: **New → Blueprint**, select the repo.
3. Set `ADMIN_PASSWORD` when prompted (and keep `DATA_DIR=/var/data`).
4. Deploy.

The start command uses **one worker** with threads on purpose: metadata is stored in
small JSON files, and one process avoids concurrent write races. This is plenty for a
photo archive.

**Free plan note:** free web services cannot attach a disk. Without a disk, `data/` is
ephemeral — uploads and visitor logs disappear on restart/redeploy. Either use a Starter
instance with the disk, or mount external storage and point `UPLOAD_DIR`/`DATA_DIR` at it.
If you deploy on a VPS instead, just keep the `data/` directory on a persistent volume.

## Where things live

```
app.py                  Flask app, auth, upload API, visitor analytics
templates/index.html    Single-page UI
static/css/styles.css   v2.0 design system
static/js/app.js        Gallery, uploads, admin panel, lightbox, changelog
data/photos.json        Photo metadata (created at runtime)
data/visits.json        Visitor events, pruned after 7 days (created at runtime)
data/uploads/           Uploaded images (created at runtime)
```

## API summary

| Method | Route | Access |
|---|---|---|
| `GET` | `/api/session` | public |
| `GET` | `/api/guest-password` | public (shown on login screen) |
| `POST` | `/api/login` | public |
| `POST` | `/api/logout` | authenticated |
| `GET` | `/api/photos` | guest/admin |
| `POST` | `/api/photos` | admin |
| `DELETE` | `/api/photos/<id>` | admin |
| `GET` | `/api/admin/visitors` | admin |

## Notes

- Supported formats: JPG, PNG, WebP, GIF, AVIF. Max 15 MB per file, 12 files per upload.
- Uploaded filenames are random UUIDs; the original name is only used as a display name.
- Login attempts are throttled per IP (8 failures / 5 minutes).
- Visitor rows are kept for 7 days but the admin panel only reports the last 24 hours.
- The old `index (1).html` download with embedded base64 photos is not part of v2.0.
  Nothing in this app reads it; it can be deleted once you no longer need it as a backup.
