# The hub

The hub is Fermented Yogurt without a window and without a microphone: a small Node program that keeps the
meetings in a folder, serves that folder over WebDAV, and answers questions about the meetings over an HTTP
API. It is the "one container is the endpoint" shape of the plan.

Two ports:

| Port | What it serves |
|---|---|
| 8080 | the hub API: the meetings, the search, the questions |
| 8081 | the folder over WebDAV: the app writes to it like any other site |

## Running it

```sh
docker compose -f docker/hub/compose.yaml up -d
```

or without compose:

```sh
docker build -f docker/hub/Dockerfile -t fermented-yogurt-hub .
docker run -p 8080:8080 -p 8081:8081 -v fermented-yogurt-data:/data fermented-yogurt-hub
```

The folder is the volume `fermented-yogurt-data`; nothing is lost when the container is replaced.

## Using it from the app

Add it in **Settings → Endpoints → Add endpoint**:

| Field | Value |
|---|---|
| Kind | WebDAV |
| Address | `http://<the address of the container>:8081/dav` |
| User name | what `FERMENTED_YOGURT_WEBDAV_USER` says (empty when the server is open) |
| Password | what `FERMENTED_YOGURT_WEBDAV_PASSWORD` says |

Then **Test connection**, **Use this endpoint** and **Sync now**. The desktop writes its change log and its
meeting files there; the iPhone points at the same address.

The address has to be one the device can reach: `localhost` means the phone's own localhost, not the computer's.

## The API

Every request carries the token: `Authorization: Bearer <token>`. The token is made on the first start and
written to the volume as `hub-token`; set `FERMENTED_YOGURT_HUB_TOKEN` to choose your own.

```sh
TOKEN=$(docker compose -f docker/hub/compose.yaml exec -T hub cat /data/hub-token)

curl -H "Authorization: Bearer $TOKEN" http://localhost:8080/api/v1/meetings
curl -H "Authorization: Bearer $TOKEN" "http://localhost:8080/api/v1/search?q=budget"
curl -H "Authorization: Bearer $TOKEN" -H 'content-type: application/json' \
     -d '{"question":"what did we decide about the budget?"}' http://localhost:8080/api/v1/ask
```

`GET /ws` is the live channel: it sends the state of the hub and then every change. The hub itself never
records, so the state is always "idle" — the recording happens on the device.

## Asking questions

Without a model server the hub answers nothing: it has the meetings, not a model. Point it at one:

```
FERMENTED_YOGURT_MODEL_BASE_URL=https://api.example.com/v1
FERMENTED_YOGURT_MODEL_API_KEY=the-key
FERMENTED_YOGURT_MODEL_NAME=the-model
```

The questions are then answered from the notes and the transcripts of the meetings in the site. Only the text
that the search found is sent, never the audio.

## What it cannot do

- It has no microphone, so it never records and never transcribes.
- It has no local model, so the notes are written on the device that recorded the meeting.
- It is not a copy of the database: it reads the change logs the devices wrote. The devices keep the truth.
