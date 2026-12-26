# Third-party notices

CookSesh is MIT licensed (see [LICENSE](LICENSE)). It is built on the work below.
Each project keeps its own license; the full texts ship inside each package in
`node_modules`, and Electron's are in the app folder (`LICENSE`, `LICENSES.chromium.html`).

## Inside the app

| Project | Used for | License |
| --- | --- | --- |
| [Electron](https://github.com/electron/electron) (with Chromium and Node.js) | the desktop window | MIT, and the licenses in `LICENSES.chromium.html` |
| [node-pty](https://github.com/microsoft/node-pty) | running the real terminal | MIT |
| [xterm.js](https://github.com/xtermjs/xterm.js) and its webgl, unicode11, serialize and search add-ons | drawing the terminal, for host and guests | MIT |
| [ws](https://github.com/websockets/ws) | the live connection to guests; also inside `plugin/server.js` | MIT |
| [qrcode](https://github.com/soldair/node-qrcode) | the QR code on the invite | MIT |
| [three.js](https://github.com/mrdoob/three.js) | the 3D pot | MIT |
| [Lucide](https://github.com/lucide-icons/lucide) | icons | ISC |
| [Inter](https://github.com/rsms/inter) | interface text | SIL Open Font License 1.1 |
| [Cascadia Mono](https://github.com/microsoft/cascadia-code) | terminal text | SIL Open Font License 1.1 |
| [Bagel Fat One](https://fonts.google.com/specimen/Bagel+Fat+One) | headlines | SIL Open Font License 1.1 |

## Downloaded by `npm run setup`

| Project | Used for | License |
| --- | --- | --- |
| [cloudflared](https://github.com/cloudflare/cloudflared) | the public link (a Cloudflare quick tunnel) | Apache License 2.0 |

`cloudflared` is not part of this repository. Setup downloads the official
release from Cloudflare's GitHub page, checks it against a pinned SHA-256
fingerprint, and saves its license next to it as `bin/cloudflared.LICENSE.txt`.
Using a quick tunnel is subject to Cloudflare's
[Online Services Terms of Use](https://www.cloudflare.com/website-terms/).

## Join page (`site/`)

| Project | Used for | License |
| --- | --- | --- |
| [three.js](https://github.com/mrdoob/three.js) | the 3D scene | MIT |
| [@netlify/blobs](https://github.com/netlify/primitives) | remembering where a room is | MIT |

## Only for building and testing

[esbuild](https://github.com/evanw/esbuild) (MIT), [@electron/packager](https://github.com/electron/packager) (BSD-2-Clause),
[Playwright](https://github.com/microsoft/playwright) (Apache-2.0), [opentype.js](https://github.com/opentypejs/opentype.js) (MIT),
[wawoff2](https://github.com/fontello/wawoff2) (MIT), [Fontsource](https://github.com/fontsource/font-files) font packages.

CookSesh is an independent project. It is not affiliated with or endorsed by
Anthropic, Cloudflare or Netlify. "Claude" and "Claude Code" are trademarks of Anthropic.
