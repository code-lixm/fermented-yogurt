# Run your own storage site

Fermented Yogurt can sync through a storage site you run yourself. The site is only storage: it holds the
files Fermented Yogurt writes and hands them back. It never runs Fermented Yogurt code, and it never decides which
device wins a conflict.

Two kinds of site work:

| Site | What you need | Notes |
|---|---|---|
| **WebDAV** | A WebDAV server | Nextcloud, ownCloud, Nutstore, or any WebDAV server. A URL, a user name and a password. |
| **S3** | An S3 bucket | AWS S3, Cloudflare R2, Backblaze B2, MinIO. An endpoint, a region, a bucket, an access key and a secret. |

The device that connects needs the site's address and its credentials. Every device that connects
with the same credentials sees the same meetings.

## Nextcloud, in Docker

Nextcloud is a WebDAV site. This is enough to try it on a home server:

```yaml
# docker-compose.yml
services:
  nextcloud:
    image: nextcloud:29
    restart: unless-stopped
    ports:
      - "8081:80"
    volumes:
      - nextcloud-data:/var/www/html/data
      - nextcloud-config:/var/www/html/config

volumes:
  nextcloud-data:
  nextcloud-config:
```

```sh
docker compose up -d
```

Open <http://localhost:8081>, make the first account, and that account is the site's user name and
password. The WebDAV address of that account is:

```
http://localhost:8081/remote.php/dav/files/<user name>
```

Use the address without the trailing slash. Fermented Yogurt writes under `fermented-yogurt/` inside that folder.

## MinIO, in Docker

MinIO speaks S3. This gives a bucket to point at:

```yaml
# docker-compose.yml
services:
  minio:
    image: minio/minio:latest
    restart: unless-stopped
    command: server /data --console-address ":9001"
    ports:
      - "9000:9000"   # the API
      - "9001:9001"   # the console
    environment:
      MINIO_ROOT_USER: fermented-yogurt
      MINIO_ROOT_PASSWORD: change-this-password
    volumes:
      minio-data:/data

volumes:
  minio-data:
```

```sh
docker compose up -d
```

Open <http://localhost:9001>, sign in with the user name and password above, and make a bucket. The
endpoint Fermented Yogurt needs is `http://localhost:9000`, the region is `us-east-1`, and the path style is
on (MinIO does not use `bucket.host` names).

## What the site holds

```
fermented-yogurt/
  meta.json
  logs/<deviceId>/000001.json
  meetings/<meetingId>/meeting.json
  meetings/<meetingId>/notes.md
  meetings/<meetingId>/audio-desktop-me.wav
```

`docs/protocol.md` has the whole format.

## Notes

- The site address is what the user types. For a site on the internet, put it behind TLS. Fermented Yogurt
  refuses a plain `http://` address that is not on the local network.
- Credentials are kept in the system keychain (the computer) and the iPhone keychain. They are
  never written into the site.
- With `crypto.mode: "content"` in `meta.json`, the notes, the transcript and the audio are
  encrypted with a key derived from the site password. The site can still see meeting titles and
  times. Changing the password makes the old files unreadable.
- Deleting the site deletes the meetings that were only on the site. A device that synced keeps its
  own copy.
