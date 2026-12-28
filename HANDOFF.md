# STUDIO handoff (the app was called Shoot)

Current build: **v90**. Repository: [dinutn/shoot](https://github.com/dinutn/shoot). `main` holds v71, the version before the redesign. The redesign is on the branch `studio-redesign`. Increment `APP_VERSION` in [src/lib/take/version.ts](src/lib/take/version.ts) on every product change.

Shoot photographs a saved person inside a reference scene. The persona supplies the face and the body. The main reference supplies the place, clothes, pose, expression, camera, framing, and lens, unless a switch replaces exactly one of those.

## Working on the redesign branch

More than one tool works on `studio-redesign`, one at a time.

- Pull the latest `studio-redesign` before changing anything, and push when done. Never force push.
- Do not merge into `main` until the owner asks.
- Keep the look: black, white and grey, Inter, and the shared pieces in `src/components/take/parts.tsx`, `shell.tsx` and `icons.tsx`. Do not bring back the cream background or the serif headings.
- The prompts and the calls to xAI in `functions.ts` were not changed by the redesign.

The tabs are Desk, Models, Shoot, Edit, Post and Gallery. Shoot, Edit and Post are three steps of one shoot: `/posts/$postId?step=shoot|edit|post`. `/shoot`, `/edit` and `/post` open the shoot last worked on. Keep the three steps in one mounted route, because a running shoot lives in that component. In the code a model is still a `Persona` and a shoot is still a `Post`, so photos saved by v71 keep working.

The layout is responsive: one column on a phone, and two columns from the `lg` width up. The tab bar moves to the header from `md`.

Shoot lists the saved shoots (`savedAt`) under New shoot: [src/components/take/saved-shoots.tsx](src/components/take/saved-shoots.tsx).

A frame with `keep: false` stays out of the post, the share and the download. Removing a picture waits five seconds for Undo (`useUndo`).

Next stages, not built yet: sending the saved voice’s sound with a clip; studio light setups; product in photo shoots; face match for clips; Instagram connection; Google Drive.

## Face match

The face score is measured, never estimated from how many photos there are. Do not bring an estimate back.

- [src/lib/take/face-match.ts](src/lib/take/face-match.ts) runs two small models in the browser with `onnxruntime-web` (an npm package, already in `package.json`): YuNet finds faces and SFace turns each into 128 numbers. The files are in `public/face/` with their licences (MIT and Apache 2.0). About 25 MB is downloaded the first time a face is checked. Nothing is uploaded, no credits are used, and face numbers are kept in memory only.
- [src/lib/take/likeness.ts](src/lib/take/likeness.ts) holds the scale and the rules. 50% is SFace's published line between two people; 80% is where nearly all real pairs of one person land (300 labelled pairs). Change `SCALE` only with measurements to back it.
- Before a shoot, `faceWarning` checks the face photos and the middle score of the model's last five photos. If something is wrong it asks before anything is sent to Grok.
- After each photo, `measureFrame` stores `match` on the frame. If the first photos of a run are below the line, the run stops and asks before the rest are made.
- If the checker can't load, shooting carries on without a score.
- The line (75, 80 or 85) is set on a model's Face page and applies to all models.

The app is meant to be sold later. Both face models allow commercial use. Do not swap in InsightFace models: theirs are for non-commercial use unless licensed.

## Adding photos

- A link with several photos opens a sheet to pick from ([src/components/take/photo-picker.tsx](src/components/take/photo-picker.tsx)), for references and for a model's photos. Nothing is added until it is picked. The link field empties once the link is read.
- Any face or body photo is accepted. The views (front, side and so on) are optional, folded away under "Get the closest likeness" ([src/components/take/view-slots.tsx](src/components/take/view-slots.tsx)). Never make them required.
- `photo.view` is what a photo shows and `viewBy` is who said so. The app sorts new photos by the face (`guessViews`), and Check photos corrects body views. A view the person chose is never changed.
- Check photos works out the body from casual photos too. Sizes no photo shows clearly are listed in `form.estimated` and shown as estimates.

## Export and import

Files stay on the device and belong to one login, so [src/lib/take/transfer.ts](src/lib/take/transfer.ts) moves models, shoots and videos between logins and devices as one `.studio` file. The screens are in [src/components/take/transfer.tsx](src/components/take/transfer.tsx), opened from Account, Models, Shoots, a model and a shoot.

- Stored files are found by key name: any key ending in `blobId`, `thumbId` or `bodyFigureId`. Name a new one that way and it travels by itself.
- A shoot always takes its models with it. Photos still being made are left out.
- Import never changes what is already there. Something this login already has comes in only if ticked, as a copy.
- The file is not encrypted, and holds no sign-in, key or credits.

## Sign-in and daily limits

### What the owner wants

The app opens without asking for a login. A bar at the top offers Sign in. A visitor can look around every screen, and any button that makes or changes something asks them to sign in, with X or with their Grok account. **One sign-in does both jobs: it says who the person is, and what they make is charged to their own Grok credits, never the owner's.**

The owner asked for these screens here and will have Grok build the sign-in behind them. The two sign-in buttons are his explicit request, so they stay, even though `AGENTS.md` advises against a "Sign in with Grok" button.

### Done

- The bar and the prompt: [src/components/take/visitor.tsx](src/components/take/visitor.tsx). Every control asks for sign-in unless it is marked `data-explore` (or `explore` on `Choice`). Mark a new control only if it just shows something.
- The sign-in sheet and Account: [src/components/take/account.tsx](src/components/take/account.tsx).
- A sample model and shoot for visitors, drawn in the browser and kept apart from real work: [src/lib/take/sample.ts](src/lib/take/sample.ts).
- X sign-in through the prewired auth. It says who someone is. It does **not** bring their credits.

### Left for Grok

1. **Connect the buttons** in `startSignIn` in [src/lib/take/sign-in.ts](src/lib/take/sign-in.ts). `grok` only shows "isn't connected yet". `x` must bring the credits too.
2. **Charge the signed-in person.** Every xAI call still uses the owner's `XAI_API_KEY`, in three places in [src/lib/take/functions.ts](src/lib/take/functions.ts): `xai`, `xaiGet` and `speakVoice`. Use the credential of `context.userId` instead, held on the server only. Never fall back to the owner's key when someone has no credits; return a plain message.
3. **Only when 2 is true for all three places:** set `OWN_CREDITS` to `true` in `sign-in.ts`, which changes the wording and hides the daily counts, and let everyone with a credential through `charge`.

If a published app can't charge visitors' own credits, tell the owner so and leave `OWN_CREDITS` at `false`.

### How it works now

- In the workspace, set `VITE_AUTH_ENABLED` to `"true"` in `.grok/app-env.json`. That file is not in git.
- The app now needs a database: `migrations/0001_auth.sql` (accounts) and `migrations/0002_daily_usage.sql` (counts). They apply on build when `DATABASE_URL` is set. Without it, sign-ins and counts reset whenever the server restarts.
- Every server function uses `authMiddleware`. Anything new that calls xAI must call `charge(context.userId, kind)` first ([src/lib/take/usage.server.ts](src/lib/take/usage.server.ts)) and `refund` when nothing came back.
- **Only the owner's accounts may spend the app's own key.** `charge` in [src/lib/take/usage.server.ts](src/lib/take/usage.server.ts) refuses everyone else with a plain message, and only the owner sees the credit balance. The owner's accounts are in the `app_owner` table: every account that had signed in before v85, or the first one on a new database, plus any verified email in `OWNER_EMAILS`. Never let anyone else fall back to the owner's key.
- When a person's own Grok credential can be used, let them through in `charge` and use that credential in `xai`, `xaiGet` and `speakVoice`.
- There is no per-day cap. Failed requests are still given back.
- Available credits show in the account and under Shoot when `XAI_MANAGEMENT_KEY` is set. The ordinary `XAI_API_KEY` cannot read the balance. The team id is read from that key, or from `XAI_TEAM_ID`.
- A reference opened full screen can be cropped. Drag the box or a corner, then use the crop. The shoot keeps that cut, not the original frame.
- Each account has its own files in the browser ([src/lib/take/space.ts](src/lib/take/space.ts)). The first account to sign in on a browser keeps the work saved before sign-in existed; other accounts start empty. Name any new browser storage with `spaceName(...)`.
- Files are matched by the account's email, so Google and X count as two accounts.
- The files are still only in that browser: they do not follow an account to another device, and they are separated, not encrypted.

## Where things live

| Path | Role |
|---|---|
| [src/routes/index.tsx](src/routes/index.tsx) | Desk. Start a shoot, recent activity. |
| [src/routes/people/$personaId.tsx](src/routes/people/$personaId.tsx) | A model. The overview, then `?item=face|body|defaults|voice|measurements`. |
| [src/routes/posts/$postId.tsx](src/routes/posts/$postId.tsx) | One shoot, in three steps: Shoot, Edit, Post. |
| [src/routes/video.tsx](src/routes/video.tsx) | Shoot, for clips: start and end, or models. `?shots=true` opens the shot editor. |
| [src/routes/clips.tsx](src/routes/clips.tsx) | Edit, for clips: watch, change, share, versions. A new clip opens here. |
| [src/lib/take/shots.ts](src/lib/take/shots.ts) | Shot list: timing, reading Excel, CSV or pasted rows, and the script sent to the model. |
| [src/lib/take/clip-draft.ts](src/lib/take/clip-draft.ts) | Everything typed on the video page, saved as you type. |
| [src/lib/take/clip-watch.ts](src/lib/take/clip-watch.ts) | Finishes clips from any screen. Mounted once in the shell. |
| [src/routes/gallery.tsx](src/routes/gallery.tsx) | Photos, videos and stacks: search, filters, favourites, select, save, delete with Undo, create post. |
| [src/routes/compose.tsx](src/routes/compose.tsx) | Post, for up to 10 Gallery photos or one clip. A shoot's own Post step is in `posts/$postId`. |
| [src/lib/take/library.ts](src/lib/take/library.ts) | What Gallery items can be found by, favourites, and captions of Gallery posts. |
| [src/lib/take/photo-tags.ts](src/lib/take/photo-tags.ts) | Reads what is in a photo, once, when it is made. One small model call each. Older photos are read only when asked. |
| [src/lib/take/functions.ts](src/lib/take/functions.ts) | Server functions. Reading, still generation, video start. |
| [src/lib/take/usage.server.ts](src/lib/take/usage.server.ts) | Daily limits per person. |
| [src/components/take/account.tsx](src/components/take/account.tsx) | Sign-in screen, Account sheet, "left today" line. |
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

- Still generation accepts **5** images. Every face photo of a person goes on one sheet, and every body photo on another (`viewSheet` in `images.ts`), so no angle is dropped. Order: reference, one face sheet each, one body sheet each, then costume and override pictures. A larger copy of the main face and persona defaults fill leftover slots. Two people plus two costume pictures can still crowd out a body sheet.
- A clip takes up to **7** reference images here. Order: face sheets, environment, costumes, body sheets, then persona defaults. If the model refuses, it is tried with the first 4, then with none. The start frame is the first person’s cropped main face.
- Override pictures on a post are capped at **2**, including costume pictures (`MAX_OVERRIDE_IMAGES`).
- Adding a costume or override picture turns that switch on.
- Clips on the video page are capped at 12. Gallery is the archive.

## What a shoot sends

`runTake` in the post route builds one payload per selected reference frame.

- Uncovered main reference, so expression and the face box can be read. The server covers the face before `editPhotograph`.
- One sheet with every face photo. The photos count equally. "Main" is only the profile picture, the first tile, and the start frame of a clip.
- A model photo can be cropped, from its large view or in Edit. A cropped photo has `cropped: true` and is sent whole. Uncropped face photos still lose 12% at each side and the bottom 38% first, so any new code that sends a face must respect the flag.
- One sheet with every body photo, with its views named in order. Sizes are head-width ratios: upper arm, chest, waist, hip, glute, thighs. They are measured on Read, from every photo, and stored on `analysis.body.form`.
- Enabled costume note and picture, person covered.
- Enabled override notes and pictures, person covered.
- Enabled persona defaults (hairstyle, jewellery, marks, makeup, and anything named). Text always goes in the prompt. Pictures only if a slot remains.

- More from this scene takes the clothes, place, and light only from the selected photograph. It also sends the face and body sheets, for identity only, because a new angle shows sides the selected photograph does not.

Look switches (realistic, amateur, bio, photo) and the light switch are prompt text. They must not change who the person is, and they must not silently cancel an override.

Share opens the system share sheet. It does not publish. Gallery delete removes the picture and, for a still, the frame inside its shoot. It asks first, and Undo works for six seconds.

## Persona read

Read sends compressed face and body photographs. It stores a written analysis the persona page no longer shows, plus the six body sizes. It then draws a front-and-side silhouette into `bodyFigureId`. The image model rejects a sixth input, so the diagram uses at most five body photographs.

The persona page has no prose fields for face, hair, brief, or identity. Do not put those back unless the product decision changes.

## Video

- **Start and end** animates between two finished photographs. Motion describes the movement.
- A pasted video link, an Instagram reel, or an uploaded clip of about 8 seconds is a reference. The new clip follows that video.
- **Models** (Act in the code) uses one or two selected models.
- **Shot list**: each shot has a character, seconds, action, dialogue, tone, camera and a product switch. The clip is as long as its shots add up to, up to 15 seconds, unless a length is chosen. Shots past the end are left out of the script.
- Making a clip opens it in Edit. Clips never render on the Shoot page. The Edit and Shoot tabs return to clips or photos, whichever was used last.
- Grok changes clips of up to 8.7 seconds only, so longer ones offer the shots instead.
- Scene and Shot list also apply to Start and end. Act environment and costume use the same override cards as a post.

## Version and checks

```sh
npm run typecheck
npm run build
```

Dev server is `npm run dev` on port 8080. Do not commit `.env`.

## Open product gaps

Recorded from the v70 audit, minus what v72 fixed. Not built.

- A shoot summary should show which variables are still the reference and which are overridden, including whether the costume picture actually fit.
- Four look switches can contradict a costume or a makeup default.
- Match scores and body sizes are shown without a short legend.
- The longest prompt the video model accepts is not known. The app sends up to 4,000 characters, and tries once more with 1,200 if the model says it is too long.
- A saved voice reaches a clip by name only. Its sound is not sent.
