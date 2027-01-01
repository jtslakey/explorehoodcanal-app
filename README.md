# Explore Hood Canal app (app.explorehoodcanal.com)

Installable web app that works offline. No login. Content comes from explorehoodcanal.com.

## Files
- index.html: the whole app. Edit the SETTINGS block at the top of the script to change sections, tiles, towns and featured stories.
- switches.html: the on/off page (home screen tiles and top stories, plus restaurants, shops and lodging). Needs a passcode, which is checked by Google, not here.
- home_in_lodging_v2.gs: copy of the "Home" file in the EHC Lodging Apps Script project, which saves and serves what that page publishes.
- sw.js: offline support. Bump VERSION at the top whenever index.html changes.
- manifest.webmanifest + icon-*.png: home-screen name and icon (placeholder icon until the real logo is dropped in).
- build_data.py: pulls every listing collection plus the Events sheet into data.json.
- .github/workflows/refresh-data.yml: every 3 hours (and on any change) rebuilds data.json and publishes the site.

## Hosting (free): GitHub Pages
1. Create a public repo (e.g. explorehoodcanal-app) and upload these files.
2. Settings > Pages > Source: GitHub Actions. Custom domain: app.explorehoodcanal.com. Tick Enforce HTTPS.
3. Squarespace > Domains > explorehoodcanal.com > DNS: add CNAME  app  ->  <github-username>.github.io
4. Actions tab > Build and publish app > Run workflow.

## Squarespace preview
squarespace-codeblock.html can be pasted into a Code Block on a hidden page
(e.g. /app-preview). It runs the same app reading the site's collections directly.
Offline mode only works on the app.explorehoodcanal.com version.
