# Rishi and Rashika's Wedding Invitation

This is a React/Vite app that hosts the wedding invitation and its local assets.

The React shell is split into small components under `src/components/`. The invitation
presentation is kept under `public/wedding-kedarnath.vercel.app`, with its HTML,
CSS, JavaScript, images, and audio separated into dedicated files.

The invitation JavaScript is grouped by responsibility:

- `invitation-data.js` contains invitation content and responsive layout data.
- `invitation-layout.js` adjusts layout dimensions and removes closed sections.
- `invitation-engine.js` contains rendering, components, interactions, and effects.

## Run locally

```sh
npm install
npm run dev
```

Open the local URL printed by Vite. To create a production build, run `npm run build`.

The original downloaded files in the parent folder are not modified.
