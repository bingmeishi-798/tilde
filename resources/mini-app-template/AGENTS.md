# Rules for coding agents

This repository is a Tilde app. Tilde runs it inside the Tilde desktop and web apps,
in a sandboxed frame with no network and no URL of its own.

## Tech stack

Use this stack unless the user asks for another:

- Node and npm. Keep `package-lock.json` in the repository.
- Vite, TypeScript (strict) and React.
- shadcn/ui for every control, card, dialog and form. Add a component with
  `npx shadcn@latest add <name>`. It goes to `src/components/ui/`. Compose
  screens from these components before you write your own.
- Tailwind CSS for layout and spacing. Do not write a second stylesheet.
- lucide-react for icons.

Do not add a UI library, CSS framework, state library or router beside these.
Add another npm package only when the app needs it, and only if it works
without network at run time.

## Look

`DESIGN.md` is the design guide. Read it before you build a screen, and
check its last section before each deploy. In short:

- The app uses Tilde's design system and only its tokens. `src/index.css`
  maps Tilde's tokens (`--tilde-*` variables that Tilde sets on `<html>`) to
  the shadcn/ui and Tailwind theme, for light and dark. Do not write a value
  outside the theme: no hex, `rgb()` or named colors, no arbitrary values
  (`text-[15px]`, `p-[13px]`), no fonts, no `dark:` color classes.
- Build the app as a mature app is built: a phone app that the same code lays
  out as an iPad app and a web app. Use `src/components/`: `AppShell`,
  `useNavigation` and `useSizeClass` (navigation.tsx) for sections and screen
  stacks, `Screen` (screen.tsx) for every screen, `SplitView` (split-view.tsx)
  for a list and its detail, `Sheet` (sheet.tsx) for a task over a screen,
  `List`, `ListItem` and `ListSection` (list.tsx), `EmptyState`, `ErrorState`
  and `LoadingList` (state.tsx), `useToast` (toast.tsx), then shadcn/ui.
- Set text by role (`text-body`, `text-headline`, `text-large-title`...),
  never by size. A role is iOS's size on a touch screen and Tilde's desktop
  size with a mouse.
- The app runs from 320px wide and inside a 360px tall chat card. The phone
  layout is the default; the components switch to the iPad and web layouts.
- Use another look only when the user asks for one: in the request, with a
  screenshot or with a style file (design tokens, a stylesheet, a brand guide).
  Then put that look's values in place of the Tilde tokens it changes, in
  `src/index.css` and nowhere else. The components keep using the theme classes.
  Keep light and dark, and keep the Tilde tokens for everything the look does not
  set.

## Build, test, deploy

1. Install: `npm install`.
2. Build: `npm run build`. It type-checks, builds the frontend to one file,
   `dist/index.html`, and builds the backend (if `tilde-app.json` has one) to
   `dist-worker/index.js`.
3. Test: `npm test` runs the unit tests with the mock (`src/tilde/mock.ts`).
   Also check the app in a headless browser: run `npm run dev` and open
   the printed URL. Outside Tilde, `src/main.tsx` installs the mock, so every
   `tilde.*` call works with in-memory data.
4. Deploy: call the station tool `app_deploy` with short `notes` on what
   changed. It commits and pushes your work, then sends the build to Tilde.
   Fix every error it returns and call it again. The user sees the new
   version in the chat. Report its app ID and Version to the Router.
   The Router can publish with `internal.apps.publish` after this Task is ready for review.
5. Backend errors: call the station tool `app_logs`.

Run `npm run build` before each `app_deploy`. Never edit `dist/` or
`dist-worker/` by hand.

## Frontend rules

- Use only `tilde` from `src/tilde/sdk.ts` for effects. The app has no network:
  `fetch`, `XMLHttpRequest`, `WebSocket`, remote images, fonts and scripts fail.
  Put every asset into the bundle (imports of images and fonts become data URLs).
- Keep data only in `tilde.storage`. List each store you use in
  `tilde-app.json` `storage`. Keys use letters, digits and `. _ / -` (at most
  256). Use `put(key, value, { ifVersion })` to avoid lost updates.
  - `tilde.storage.device`: this device only. 32 KiB per value, 1 MiB in all.
  - `tilde.storage.user`: the current viewer, on all devices. 10 MiB per viewer.
  - `tilde.storage.app`: shared by all viewers. 1 MiB per value, 100 MiB in all.
- Do not use `localStorage`, `sessionStorage`, IndexedDB, cookies, Service
  Workers, `window.open`, a form that submits to a URL (handle `onSubmit` and
  call `preventDefault()`), `alert` or `confirm`. They do not work in the
  sandbox.
- Do not use the URL or `history` for navigation. Use `useNavigation()` from
  `src/components/navigation.tsx` (stacks in memory).
- Keep the build to one module script. Do not add code splitting or dynamic
  `import()` of app code. To load a large file on demand, keep it in `public/`
  and use `tilde.asset("file.js")`.
- Capabilities (`tilde-app.json` `capabilities`) the app may ask for:
  `identity.basic` (`tilde.viewer()`), `ai.chat` (all `tilde.ai.*` calls),
  `web.search` (`tilde.web.search(query)`), `chat.draft`
  (`tilde.chat.draft`), `tasks.create` (`tilde.tasks.propose`), `files.pick`,
  `drive.app_folder` (`tilde.drive.*`), `calendar.read` (Mac only),
  `notifications` (`tilde.notify`), `clipboard.write`, `links.open` (`tilde.open`).
  Ask only for what the app needs. The viewer grants them; a call can fail.
- `tilde.ai.decide({ state, questions })` uses the shared `ai.chat` grant and the viewer Workspace's credits.
  Send only the state the model needs, with 1 to 8 typed questions and at most 12 KiB of JSON.
  Use `choice`, `noul` or `score` questions as described in README.md. No app backend is needed.
- Web search returns at most five `{title, url, text}` results for a query of 1 to 2,000 characters.
  Tilde sends the query to Exa after the viewer grants access. Guests must sign up. No app backend is needed.
- Every SDK call can reject with `TildeError` (`code`: `unsupported`,
  `not_granted`, `denied`, `signup_required`, `app_paused`, `rate_limited`,
  `invalid`, `not_found`, `conflict`, `quota_exceeded`, `failed`,
  `unavailable`). Show the user a short message; do not crash. Check
  `tilde.supports(op)` before you show a feature that needs a capability.
- Follow the Tilde theme: `<html>` has `data-theme` (`light` or `dark`) and
  `color-scheme`. The theme colors change with it, so the app needs no `dark:`
  classes for them. Use `tilde.onTheme` only for code that must react to a
  change.

## Backend (optional)

- `worker/index.ts` is a Cloudflare Worker module. To use it, add to `tilde-app.json`:
  `"backend": {"entry": "worker/index.ts", "egress": ["api.example.com"], "secrets": ["API_KEY"]}`.
- The frontend calls it with `tilde.backend.fetch("/path", init)`. Requests
  arrive at `https://app.invalid/<path>` with the header `x-tilde-viewer`.
- `fetch` from the backend reaches only https hosts in `egress` (at most 20).
- Store data in `env.STORAGE` (see the comments in `worker/index.ts`).
- Secrets are `env.<NAME>`. The Router or app owner sets their values through Tilde. Never
  put secret values in the repository.
- Limits: 50 ms CPU and 50 subrequests per request; 1 MiB request body.

## Do not change

- `src/tilde/` (Tilde updates these files).
- The single-file build in `vite.config.ts`.
- The `--tilde-*` mapping in `src/index.css`, unless the user asked for their
  own look (see Look).
