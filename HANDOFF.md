# Shoot handoff

Current build: **v71**. Repository: [dinutn/shoot](https://github.com/dinutn/shoot), branch `main`. Increment `APP_VERSION` in [src/lib/take/version.ts](src/lib/take/version.ts) on every product change.

Shoot photographs a saved person inside a reference scene. The persona supplies the face and the body. The main reference supplies the place, clothes, pose, expression, camera, framing, and lens, unless a switch replaces exactly one of those.

## Where things live

| Path | Role |
|---|---|
| [src/routes/index.tsx](src/routes/index.tsx) | Desk. Recent people and posts. |
| [src/routes/people/$personaId.tsx](src/routes/people/$personaId.tsx) | Face, body, defaults, voice, read, body diagram. |
| [src/routes/posts/$postId.tsx](src/routes/posts/$postId.tsx) | Reference frames, people, look, light, overrides, shoot, stack, caption. |
| [src/routes/video.tsx](src/routes/video.tsx) | Start/end clip, or Act with people, place, costume, description, and a pasted table. |
| [src/routes/gallery.tsx](src/routes/gallery.tsx) | Pictures and clips on this phone. Share, download, delete. |
| [src/lib/take/functions.ts](src/lib/take/functions.ts) | Server functions. Reading, still generation, video start. |
| [src/lib/take/types.ts](src/lib/take/types.ts) | Domain types, body sizes, defaults, override helpers. |
| [src/lib/take/store.ts](src/lib/take/store.ts) | Zustand store over IndexedDB. |
| [src/lib/take/db.ts](src/lib/take/db.ts) | IndexedDB. Personas, posts, and image blobs stay on the phone. |

People, posts, and pictures are not on the server. A deployed URL opens an empty desk until that browser has data.

## Generation rules

These are product rules, not suggestions. The still prompt in `renderTake` repeats them.

1. Persona photographs supply the face and the body only. Not the pose, place, or clothes.
2. The main reference face is never used. Read the uncovered reference first, then cover the face before the image model sees it.
3. Do not paste a face onto the reference. Rebuild the photograph.
4. Body shape comes from the persona body views: front, back, side, upper, lower.
5. An override picture supplies only its variable. A costume picture is clothing. An environment picture is the place. Cover the person in those pictures before sending them.

Expression is read from the uncovered main reference: mouth, teeth, gaze, and brows. Persona face photographs must not contribute their own expression. An expression override replaces that.

When a costume, place, or pose override is on, it replaces only that variable. The closing “ordinary photograph” line must not put the main-reference clothes or place back.

## Hard limits

- Still generation accepts **5** images. Order them so the required ones fit: reference, one face each, one body each, then costume and override pictures. Extra body views, extra face angles, and persona defaults fill only leftover slots. Two people plus two costume pictures can crowd out a body view. The prompt still carries the body sizes.
- Video Act accepts **4** reference images. Order: second person’s cropped face, environment, costumes, then one body if a slot remains. The start frame is the first person’s cropped face.
- Override pictures on a post are capped at **2**, including costume pictures (`MAX_OVERRIDE_IMAGES`).
- Adding a costume or override picture turns that switch on.
- Clips on the video page are capped at 12. Gallery is the archive.

## What a shoot sends

`runTake` in the post route builds one payload per selected reference frame.

- Uncovered main reference, so expression and the face box can be read. The server covers the face before `editPhotograph`.
- One persona face, plus more angles only if slots remain.
- Body views ranked against the camera and framing. Sizes are head-width ratios: upper arm, chest, waist, hip, glute, thighs. They are measured on Read and stored on `analysis.body.form`.
- Enabled costume note and picture, person covered.
- Enabled override notes and pictures, person covered.
- Enabled persona defaults (hairstyle, jewellery, marks, makeup, and anything named). Text always goes in the prompt. Pictures only if a slot remains.

Look switches (realistic, amateur, bio, photo) and the light switch are prompt text. They must not change who the person is, and they must not silently cancel an override.

“Post to Instagram” opens the system share sheet. It does not publish. Gallery delete removes the picture and, for a still, the frame inside the post. There is no confirm and no undo.

## Persona read

Read sends compressed face and body photographs. It stores a written analysis the persona page no longer shows, plus the six body sizes. It then draws a front-and-side silhouette into `bodyFigureId`. The image model rejects a sixth input, so the diagram uses at most five body photographs.

The persona page has no prose fields for face, hair, brief, or identity. Do not put those back unless the product decision changes. Desk still shows `analysis.presentation` on recent people. That line is stale relative to the persona page.

## Video

- **Start and end** animates between two finished photographs. Motion describes the movement.
- **Act** uses selected personas. Description is free text. Table is a pasted sheet of character, action, dialogue, and camera. Tab- or pipe-separated rows with those headers are turned into sentences. A bad paste is sent as raw text.
- Description and Table currently also apply to Start and end. Act environment and costume use the same override cards as a post.

## Version and checks

```sh
npm run typecheck
npm run build
```

Dev server is `npm run dev` on port 8080. Do not commit `.env`.

## Open product gaps

Recorded from the v70 audit. Not built.

- The post screen is one long form. A shoot summary should show which variables are still the reference and which are overridden, including whether the costume picture actually fit.
- Share buttons should say Share, not Post to Instagram.
- Gallery delete should confirm, and should say that the post frame goes too.
- Four look switches can contradict a costume or a makeup default.
- Match scores and body sizes are shown without a short legend.
- Video does not preview the parsed table.
- Desk does not link to Video or Gallery.
