# RevealNotes

Turn handwritten notes from XNotes into step-by-step lessons, and teach them one step at a time.

**Live:** https://ranjankchoubey.github.io/revealnotes/ (works offline once opened, and installs as an app)

- **Open notes** exported from XNotes (`.xcanvas`, `.xnote`). Steps are suggested from the order you wrote in; start from
  scratch instead if you prefer. The notes file itself is never changed.
- **Make steps**: tap or loop round ink, then *Make step*. Reorder, merge and move ink between steps.
- **Present** on a tablet: tap for the next step, the stylus points with a laser or writes with a pen. A keyboard or
  presentation clicker works too.
- **Export** a teaching page (one `.html` file that presents the lesson anywhere, offline, with nothing installed)
  and notes for students (`.pdf`, everything at once).

Lessons stay in the browser that made them. *Export lesson file* (`.revealnotes`) backs one up or moves it to
another device.

## Develop

Needs Node 22 or newer.

```sh
npm install
npm run dev      # http://localhost:5173
npm run check    # types, lint, tests and the production build
```

`src/` is split into layers, each allowed to use only the ones before it (enforced by `src/architecture.test.ts`):
`core` → `ink` → `format` → `lesson` → `scene` → `render`, with `storage` and `share` beside them, and `app` (the
React UI: library, studio, presenter, exported-page player) on top.

## Deploy

Every push to `main` runs `.github/workflows/deploy.yml`: `npm run check`, then `dist/` goes to GitHub Pages.

## The first version

`archive/v1/` is RevealNotes 1, kept as it was for reference; it is no longer built or deployed. To bring a
RevealNotes 1 lesson across, open its `.reveal.json` together with its notes file (select both at once).
