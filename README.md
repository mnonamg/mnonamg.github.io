# M.nonamg — Independent Creative Digital Studio

M.nonamg is a static portfolio website for an independent creative digital studio. It presents the studio, selected digital projects, and an interactive browser game called **Gesture Arena: Buru Orb**.

## Features

- Responsive studio landing page.
- Project showcase with project descriptions and preview links.
- Gesture Arena game with camera-based hand/face tracking and a mouse-based play option.
- Browser-based audio effects and local best-score storage.
- Google Fonts and MediaPipe Tasks Vision loaded from external CDNs.

## Project structure

```text
web/
├── index.html       # Main page and page content
├── game.css         # Styles for the game section
├── game.js          # Gesture Arena game logic
└── assets/          # Images and other static assets
```

## Run locally

Because the project uses JavaScript modules and browser camera APIs, run it through a local web server instead of opening `index.html` directly with `file://`.

### Option 1: Python

Open a terminal in the project folder and run:

```bash
python -m http.server 8000
```

Then open:

```text
http://localhost:8000
```

### Option 2: Visual Studio Code

1. Open the `web` folder in Visual Studio Code.
2. Install and enable the **Live Server** extension.
3. Right-click `index.html` and choose **Open with Live Server**.

Camera access requires browser permission and a secure context. `localhost` is generally treated as a secure context. If camera access is denied, check the browser's site permissions and make sure no other application is using the camera. The mouse-based game mode can be used without camera access.

## Deployment

This is a static website and can be hosted on services such as GitHub Pages, Netlify, or Vercel.

1. Upload the complete `web` folder to your hosting provider.
2. Keep the `assets` folder and its relative paths intact.
3. Confirm that every asset referenced by `index.html` exists in the deployed project.
4. Open the deployed URL and test the navigation, project previews, game controls, and camera permission flow.

## Requirements and external services

- A modern browser with JavaScript enabled.
- Internet access for Google Fonts and the MediaPipe library/model files loaded from their CDNs.
- Camera permission for camera-based gesture controls.
- No package installation or build step is currently required for the static site.

## Notes

- The project is currently a plain HTML, CSS, and JavaScript website; it does not include a Node.js backend.
- Browser storage is used for the local game best score.
- A deployment checker may report camera permission errors when its automated browser session does not grant camera access. Verify camera mode manually in a real browser.
- Missing files referenced by the page are not automatically caused by running locally. Add the missing asset or remove/update the reference before deployment.
