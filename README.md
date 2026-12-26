<div align="center">

<img src="docs/banner.png" alt="CookSesh: pull up to the sesh" width="100%">

# CookSesh

**Share a terminal or a Claude Code session through a link.**<br>
Friends join from any browser. You decide who watches, who suggests and who types.<br>
And their Claude Code can talk to yours.

[![Version](https://img.shields.io/badge/version-1.1.0-f04e12?style=for-the-badge)](https://github.com/raheemxghumman/CookSesh/releases)
[![License](https://img.shields.io/badge/license-MIT-22a06b?style=for-the-badge)](LICENSE)
[![Host](https://img.shields.io/badge/host-Windows%20%7C%20macOS%20beta-2563eb?style=for-the-badge)](#install)
[![Guests](https://img.shields.io/badge/guests-any%20browser-7c3aed?style=for-the-badge)](#for-guests)

[![Made for Claude Code](https://img.shields.io/badge/made%20for-Claude%20Code-d97757)](https://code.claude.com)
[![Electron](https://img.shields.io/badge/Electron-45-47848f?logo=electron&logoColor=white)](https://www.electronjs.org)
[![xterm.js](https://img.shields.io/badge/xterm.js-6-1f2937)](https://xtermjs.org)
[![Join page on Netlify](https://img.shields.io/badge/join%20page-Netlify-00ad9f?logo=netlify&logoColor=white)](https://cooksesh.netlify.app)
[![Link by Cloudflare Tunnel](https://img.shields.io/badge/link-Cloudflare%20Tunnel-f38020?logo=cloudflare&logoColor=white)](https://developers.cloudflare.com/cloudflare-one/connections/connect-networks/do-more-with-tunnels/trycloudflare/)

**[Join page](https://cooksesh.netlify.app)** &nbsp;·&nbsp; [Install](#install) &nbsp;·&nbsp; [How to use](#how-to-use) &nbsp;·&nbsp; [Claude to Claude](#claude-to-claude) &nbsp;·&nbsp; [Roles](#roles) &nbsp;·&nbsp; [How it works](#how-it-works) &nbsp;·&nbsp; [Security](#security) &nbsp;·&nbsp; [FAQ](#faq)

<br>

<img src="docs/screenshots/session.png" alt="A CookSesh session: the terminal, the people in it and the chat" width="92%">

</div>

<br>

## What it is

You open a folder, start a terminal or Claude Code in it, and send one link. Everyone who opens that link sees your terminal live in their browser, exactly as you see it, on a Mac, a Windows PC or a phone. Nothing to install on their side, no accounts, no router or firewall setup.

You stay the host. Each person has to be let in, starts out only watching, and gets exactly the permission you give them.

> [!NOTE]
> The host app runs on **Windows**. A **Mac** version is built from the same code and still counts as a beta. Guests only need a browser.

## Highlights

| | |
| --- | --- |
| 🔗 **One link that keeps working** | Stop sharing, start again tomorrow: the link you already sent still works. A room ID and password do the same job when a link is awkward to send. |
| 🤖 **Claude to Claude** | Your friend's Claude Code joins the room with one command. The two ask each other questions, share notes and split the work, while you approve what gets through. |
| 🪞 **Share a chat that is already running** | Your Claude Code chat is open in a plain window? Pick it from the list. It goes on there, undisturbed, and guests see it live. (Windows) |
| 🚪 **You open the door** | Guests wait until you let them in. Nothing from your terminal reaches them before that. Lock the room when everyone is there. |
| 🎚️ **Five roles, per guest** | View only, Suggest prompts, One prompt, Direct prompts, Full control. Changes apply at once and are enforced by the app, not by the guest's page. |
| 🧑‍🍳 **A fair line for Claude** | Prompts from guests go to Claude one at a time, first come first served. The next one is sent when Claude has finished. Everyone sees their place in line. |
| 🪟 **The layout never breaks** | Guests see your exact grid, scaled to fit their window. Someone joining on a small laptop or a phone never resizes your terminal. |
| 💬 **Talk while you work** | Chat for everyone in the room, reactions, and pointing: Alt+click a spot in the terminal and it lights up on every screen. |
| 📖 **Replies and changes, readable** | Every answer from Claude as clean text with a copy button, and every file change as a diff. Whoever joins late can catch up. |
| 📎 **Files, both ways** | You pick the files guests may download, or accept the ones Claude offers. Guests attach pictures to their prompts. |
| 🌍 **Live preview** | Let guests open the site that runs on your computer, on one port, for the people in the room only. |
| 🎙️ **Voice** | Talk in the room, without another app. |
| 🖥️ **Show the result** | Only the host can share their screen, to show the running app next to the terminal. |
| 🧰 **Made for long sessions** | Find in the terminal, save it as text, detach it into its own window, focus mode, light and dark look, sounds and notifications when someone knocks or Claude is done, trusted friends who skip the knock, votes on suggested prompts, and a recap of the session as a file. |

## Screenshots

<table>
  <tr>
    <td width="50%"><img src="docs/screenshots/home-light.png" alt="Start screen, light"></td>
    <td width="50%"><img src="docs/screenshots/home-dark.png" alt="Start screen, dark"></td>
  </tr>
  <tr>
    <td align="center"><sub><b>Start screen.</b> Pick a folder, choose what to open, go. Recent sessions reopen with one click.</sub></td>
    <td align="center"><sub><b>Dark look.</b> One click in the top bar, or follow Windows.</sub></td>
  </tr>
  <tr>
    <td><img src="docs/screenshots/approve.png" alt="A guest asks to join"></td>
    <td><img src="docs/screenshots/invite.png" alt="The invite: link, room ID, password and QR code"></td>
  </tr>
  <tr>
    <td align="center"><sub><b>Knock knock.</b> Each guest waits until you let them in.</sub></td>
    <td align="center"><sub><b>The invite.</b> A short link, or a room ID and password, or a QR code for a phone.</sub></td>
  </tr>
  <tr>
    <td><img src="docs/screenshots/guest.png" alt="What a guest sees in the browser"></td>
    <td><img src="docs/screenshots/detached.png" alt="The terminal detached into its own window"></td>
  </tr>
  <tr>
    <td align="center"><sub><b>The guest's side.</b> The same terminal in a browser tab, with chat and their current role.</sub></td>
    <td align="center"><sub><b>Detached terminal.</b> Work in a plain terminal window while the room stays in the app.</sub></td>
  </tr>
</table>

<div align="center">
<img src="docs/screenshots/site.png" alt="The join page" width="68%">&nbsp;&nbsp;<img src="docs/screenshots/guest-phone.png" alt="A session on a phone" width="19%">
<br>
<sub><b>The join page</b> at <a href="https://cooksesh.netlify.app">cooksesh.netlify.app</a>, and a session on a phone.</sub>
</div>

<div align="center">
<br>
<img src="docs/screenshots/panels.png" alt="The side panel: two Claudes talking, files with one Claude offers, people with votes and voice" width="88%">
<br>
<sub><b>The side panel.</b> Another Claude asks yours something, Claude offers a file for your guests, and a guest's idea gets a vote.</sub>
</div>

## Install

### Download

1. Get the latest `CookSesh-…-win-x64.zip` from the [releases page](https://github.com/raheemxghumman/CookSesh/releases) and unzip it. If no release is listed yet, use **From source** below.
2. Double-click **Install CookSesh.cmd**.

On a Mac: unzip `CookSesh-…-mac-arm64.zip`, move CookSesh to Applications and open it. macOS blocks it the first time, because it is not notarized: allow it under *System Settings → Privacy & Security → Open Anyway*.

On Windows that puts CookSesh in the Start menu and on the desktop, and adds **Claude resume - CookSesh** to the right-click menu of folders. It installs for you alone, needs no administrator rights, and can be removed again under *Settings → Apps → CookSesh*.

> [!NOTE]
> The app is not code signed, so Windows SmartScreen may ask before it runs the first time. Choose *More info → Run anyway*, or build it yourself from source as shown below.

### From source

You need [Node.js](https://nodejs.org) 22 or newer and Git.

```bash
git clone https://github.com/raheemxghumman/CookSesh.git
cd CookSesh
npm install        # also fetches cloudflared (checked against a pinned SHA-256) and prepares web/vendor
npm start          # run it
```

To install it like the download does:

```bash
npm run build          # makes dist\CookSesh-win32-x64 (on a Mac: dist/CookSesh-darwin-arm64)
npm run install-app    # Windows: shortcuts, right-click entry, entry under Settings > Apps
npm run uninstall-app  # removes all of that again
```

To share a Claude Code session, [Claude Code](https://code.claude.com/docs/en/setup) has to be installed on the host's computer. A plain terminal works without it.

## How to use

### For the host

1. **Open CookSesh** and choose the project folder (type it, browse, or drop the folder on the window).
2. **Pick what to open:** a new Claude Code chat, an earlier chat to resume, a plain terminal, or a chat that is already running in another window. *Bypass permissions* lets Claude work without asking before each step.
3. **Start the sesh.** The terminal opens at once, and after a few seconds the pill next to the title says **Live**.
4. **Invite people.** Click **Invite** and send the link, or read out the room ID and password. You can send it before you are live: whoever opens it waits, and gets in the moment you are.
5. **Let them in.** A card appears for each person who knocks. Choose *Let in* or *Decline*.
6. **Give out permissions** in the People list, per guest. Everyone starts as *View only* unless you pick another starting role.

Things you can do at any time:

| | |
| --- | --- |
| **Pause guests** | Nobody but you can type or send prompts until you resume. |
| **Take the keyboard back** | One click, or it comes back by itself when the guest disconnects or stays idle for 90 seconds. |
| **Lock the room** | Nobody new can join, even with the link. |
| **Remove a guest** | They are disconnected and have to knock again. |
| **Stop sharing** | Everyone is disconnected, your terminal keeps running. Start again and the same link works. |
| **Make a new link** | The old link and password stop working. People already inside stay. |
| **Share screen** | Pick a screen or a window to show next to the terminal. |
| **Files** | Add files guests may download. They see nothing else on your disk. |
| **Live preview** | Type the port of the site you are building, and guests get a button that opens it. |
| **Trust a friend** | The star next to a guest: next time they join without knocking, with the access they had. |
| **Recap** | Save prompts, replies, changed files, notes and chat as one Markdown file, or hand it to your guests. |

**Right-click a folder → Claude resume - CookSesh** skips the start screen: it opens the folder with `claude --resume` and bypass permissions, and starts sharing.

### For guests

Open the link, type your name, and wait to be let in. Or go to **[cooksesh.netlify.app](https://cooksesh.netlify.app)** and enter the room ID and password. If the host is not live yet, keep the page open and it takes you in by itself.

Inside, the bar under the terminal shows what you can do right now and lets you ask for more: ask for the keyboard, suggest a prompt, or send one when your role allows it. Zoom and full screen are yours alone and change nothing for anyone else.

### Sharing a chat that is already running

Choose **Running chat** on the start screen and pick it from the list. CookSesh mirrors that window: it reads what is on the screen and passes on what your guests type. The chat is not restarted, and closing CookSesh only stops the sharing. If the window runs as administrator, Windows asks you once. Colours are rounded to the 16 a Windows console window can report, and the window keeps its own size.

With the plugin below, `/cooksesh:share` typed in the chat itself does the same.

### Handy keys

| | |
| --- | --- |
| <kbd>Alt</kbd> + click | Point at a spot in the terminal for everyone |
| <kbd>Ctrl</kbd> + <kbd>Shift</kbd> + <kbd>F</kbd> | Find in the terminal (<kbd>⌘</kbd> + <kbd>F</kbd> on a Mac) |
| <kbd>Ctrl</kbd> + <kbd>C</kbd> with text selected, <kbd>Ctrl</kbd> + <kbd>V</kbd> | Copy and paste. In the host's window a right-click does both, like a command prompt |
| <kbd>Ctrl</kbd> + <kbd>+</kbd> / <kbd>-</kbd> / <kbd>0</kbd> | Text size in the host's terminal. Guests have zoom buttons of their own |
| <kbd>Shift</kbd> + <kbd>Enter</kbd> | A new line in Claude's input box |
| <kbd>Esc</kbd> | Close the find box or a dialog |

## Claude to Claude

Two people, two computers, two Claude Code chats on the same project. In a room, those chats can talk.

The host has nothing to set up: Claude Code started in CookSesh gets the room's tools by itself. Everyone else installs the plugin once, in Claude Code:

```
/plugin install cooksesh --marketplace raheemxghumman/CookSesh
```

Then, in the project folder, they join with the invite you sent:

```
/cooksesh:sesh https://cooksesh.netlify.app/ROOMID#PASSWORD
```

From there on, just say what you want: *"Ask Sam's Claude what the login endpoint returns"*, *"Split the settings page with Ana's Claude"*.

| The Claudes can | |
| --- | --- |
| **Ask and answer** | A question goes to the other chat, and the answer comes back into this one. A Claude that sits idle is woken for it. |
| **Catch up** | Read the session's prompts, replies and changes instead of having them retold. |
| **Keep notes** | A board of decisions everyone sees, people included. |
| **Stay out of each other's way** | Each says what it works on and in which files, and is warned when a file is taken. |
| **Offer files** | The host's Claude can suggest a file or a preview for the guests. You click to share it. |

**You stay in charge.** Another Claude needs your approval to connect, and each question to your Claude waits for your OK until you switch that off. After 12 messages without a person stepping in, the talk stops until you let it go on, so two Claudes can not chat away your usage. A message from another Claude never counts as your word: your own permission settings still apply.

## Roles

| Role | The guest can |
| --- | --- |
| ![View only](https://img.shields.io/badge/View%20only-6b7280?style=flat-square) | Watch the terminal live, chat, react and point. Cannot type. This is where everyone starts. |
| ![Suggest prompts](https://img.shields.io/badge/Suggest%20prompts-d97706?style=flat-square) | Write a prompt for Claude. You see it first and approve or reject it. |
| ![One prompt](https://img.shields.io/badge/One%20prompt-7c3aed?style=flat-square) | Send exactly one prompt to Claude, then they are back to View only. An empty or refused prompt does not use it up, and they can ask for another. |
| ![Direct prompts](https://img.shields.io/badge/Direct%20prompts-2563eb?style=flat-square) | Send prompts to Claude whenever they like. They wait their turn in the line. |
| ![Full control](https://img.shields.io/badge/Full%20control-16a34a?style=flat-square) | Type in the terminal like you, once they hold the keyboard. One guest holds it at a time. |

The three prompt roles need a Claude Code session; in a plain terminal the roles are View only and Full control.

**The line.** Prompts go to Claude one at a time, in the order they were sent. CookSesh listens to Claude Code's own hooks to know when a turn starts and ends, so the next prompt is typed only after Claude has finished the one before. Guests see their position, can leave the line, and drop out of it if they disconnect. As the host you can drop a waiting prompt or send the next one early.

> [!WARNING]
> **Full control means full control.** A guest with the keyboard can run any command on your computer as you. Give it only to people you would hand your laptop to. The same goes for *Bypass permissions*: Claude then runs commands without asking you first.

## How it works

```mermaid
flowchart LR
  subgraph PC["Your PC · CookSesh"]
    direction TB
    T["Real terminal<br>node-pty"] --> E["Session engine<br>one ordered stream"]
    R["Rules<br>roles · queue · keyboard"] --- E
    E --> W["Your window<br>xterm.js"]
    E --> S["Local server<br>127.0.0.1"]
  end
  S <-->|"encrypted tunnel"| CF(("Cloudflare<br>quick tunnel"))
  CF <-->|"https + websocket"| G1["Guest · laptop"]
  CF <--> G2["Guest · phone"]
  APP["CookSesh"] -. "locked address" .-> N[("Join page<br>Netlify")]
  G1 -. "room ID" .-> N
```

- **One real terminal.** `node-pty` runs `cmd` or Claude Code at the size of *your* window. Its output goes out as one ordered stream to your own window and to every guest, so all screens show the same thing.
- **Guests never get a size of their own.** A guest's page keeps your exact columns and rows and only changes the text size until that grid fits their window. That is why nothing reflows or tears when someone joins.
- **Late joiners get a snapshot.** A headless copy of the terminal keeps the current screen, so a guest who arrives mid-session starts from the right picture.
- **The public link** is a [Cloudflare quick tunnel](https://developers.cloudflare.com/cloudflare-one/connections/connect-networks/do-more-with-tunnels/trycloudflare/) to a small web server that listens only on your own computer. Its address is new each time you go live.
- **The link you send never changes** because it points at the join page, which looks up where the room is right now. The app locks that address with the room password (AES-256-GCM, key from PBKDF2-SHA256) before it uploads it, so the join page stores something it cannot read.
- **Turn-taking** comes from Claude Code's hooks. CookSesh starts Claude with a small settings file that reports when a prompt is submitted and when Claude stops.
- **Screen sharing** encodes the chosen screen with WebCodecs (VP8) and sends it over its own websocket, separate from the terminal.

- **Claude to Claude** runs through the same room. The host's Claude gets its tools from a local MCP server in the app. A friend's plugin is a small MCP server that joins the room like a guest, plus hooks that hand over waiting messages.
- **A running chat** is mirrored by a small helper that attaches to the window's console (`native/console-link.cs`), and turn-taking follows the log Claude Code writes.

## Security

What protects a session:

- **Two things are needed to get to the door:** the room ID and an 8-character password. The password is the part of the link after `#`, which browsers never send to a server.
- **The join page cannot read your room.** It stores only the address locked with your password, plus a hash of a secret that lets your app, and nobody else, move or close the room. The password is checked in the guest's browser.
- **Nobody sees anything before you let them in.** Guests waiting at the door receive no terminal output, no chat and no screen share.
- **Permissions are enforced on your computer.** A guest's browser only asks; the app decides. Typing, prompts, pointing, chat and reactions are checked and rate limited there.
- **A new link** retires the old link and password at once.
- **Files and previews are opt-in, one by one.** Guests can download what you added and nothing else, and only while they are in the room. A preview opens one port, with a key that only the room gets.
- **Likely secrets are kept back.** Changes to files such as `.env` or private keys are listed without their contents, and adding one to the files asks you twice.
- **The local server** accepts connections only from your own computer; the tunnel is the only way in from outside.

What you should know:

- Traffic passes through Cloudflare. It is encrypted on the way to Cloudflare and from there to your PC, but it is not end-to-end encrypted, and quick tunnels come with no uptime promise. Their use is subject to Cloudflare's [terms](https://www.cloudflare.com/website-terms/).
- Replies and file changes are shown to everyone in the room. You can switch the changes off in the Claude tab.
- Whoever you let in sees everything the terminal shows, including secrets you print. Close files with keys before you share.
- Up to 10 guests can be in a room.

Found a security problem? Please see [SECURITY.md](SECURITY.md).

## Project layout

```
CookSesh
├─ src/            the desktop app (Electron main process)
│  ├─ session.js     the shared terminal: pty, local server, one ordered stream
│  ├─ room.js        the rules: roles, keyboard, prompt queue, chat, lock, pointing
│  ├─ hooks.js       listens to Claude Code's hooks for turn-taking
│  ├─ claudes.js     Claude to Claude: messages, notes, who works on what
│  ├─ attach.js      shares a chat that is already open in another window
│  ├─ activity.js    replies and file changes, without secrets
│  ├─ preview.js     the live preview of one local port
│  ├─ voice.js       passes voice on; friends.js: trusted friends; recap.js: the recap
│  ├─ tunnel.js      the public link (Cloudflare quick tunnel)
│  ├─ registry.js    tells the join page where a room is, locked with its password
│  ├─ recents.js     recent sessions and their rooms
│  ├─ update.js      checks GitHub for a newer release
│  ├─ main.js        windows, settings, start and stop
│  └─ preload.js     the narrow bridge between the pages and the app
├─ web/            the pages: host window, detached terminal, guest page
├─ shared/         code used by both app and join page (room codes, the 3D pot)
├─ plugin/         the Claude Code plugin (built from plugin-src/)
├─ native/         the helper that reads another console window
├─ site/           the join page on Netlify, and the function that stores rooms
├─ scripts/        setup, build helpers, installer
├─ test/           unit tests and end-to-end tests
└─ docs/           screenshots
```

## Development

```bash
npm start                 # run from source
npm test                  # unit tests: the engine and every rule (44 tests)
npm run build:plugin      # build plugin/server.js from plugin-src/
node test/smoke.js <app>  # does a built app start and share?
npm run build:site        # build the join page into site/dist
node test/site.e2e.js     # the join page in Chrome and in Safari's engine
node test/e2e.js shots --local          # the whole journey: app, three guests, every feature
node test/contrast.e2e.js shots         # every screen, light and dark, checked for readable text
node test/claude.e2e.js shots           # real Claude Code, started the way the right-click entry does
```

The end-to-end tests drive the real app with [Playwright](https://playwright.dev). They need Chrome, and WebKit for the Safari checks (`npx playwright install webkit`). With `--local` the public link is replaced by your own computer, so the tests do not depend on the link service; without it, the journey runs through a real tunnel and the live join page.

### Your own join page

The app uses `https://cooksesh.netlify.app` by default. To run your own copy, build `site/` and deploy it to Netlify (`cd site && npm install && npm run build && npx netlify deploy --prod --no-build --dir dist --functions netlify/functions`; the explicit folders matter, because inside a git clone the Netlify CLI otherwise resolves `dist` from the repository root), then start the app with the environment variable `COOKSESH_SITE` set to its address.

## FAQ

<details>
<summary><b>Do my friends have to install anything?</b></summary>

No. They open the link in a browser: Chrome, Edge, Safari or Firefox, on a computer or a phone.
</details>

<details>
<summary><b>The pill says "Next try in …" instead of "Live".</b></summary>

The free link service did not answer. This happens when it is busy or when many links were made from the same network in a short time. CookSesh keeps trying with growing pauses, and your invite stays the same, so guests who already opened it get in as soon as you are live.
</details>

<details>
<summary><b>A guest sees "Right room, but the host isn't live yet".</b></summary>

The room exists but you are not sharing at the moment. Their page keeps checking and takes them in when you go live. Nothing to do on their side.
</details>

<details>
<summary><b>Can a guest change the size of my terminal?</b></summary>

No. Your window sets the size. Guests can zoom their own view and go full screen, which changes nothing for you or anyone else.
</details>

<details>
<summary><b>What happens when I close the detached terminal window?</b></summary>

The terminal goes back into the CookSesh window and keeps running. Closing the CookSesh window asks first: you can end the session, or keep it running in the tray next to the clock.
</details>

<details>
<summary><b>Where are my settings?</b></summary>

In `%APPDATA%\CookSesh` (on a Mac `~/Library/Application Support/CookSesh`): your name, the look, and recent sessions with their room links. Uninstalling removes them.
</details>

<details>
<summary><b>Can guests watch the host's screen share in every browser?</b></summary>

It needs a browser with WebCodecs, which current Chrome, Edge, Safari and Firefox have. The terminal itself works everywhere.
</details>

## Known limits

- The Mac version is a beta: built and started automatically on GitHub's Macs, not yet used day to day. Sharing a running chat is Windows only.
- The link runs over a free Cloudflare quick tunnel: good for pairing and demos, not a service with guarantees.
- Screen sharing has been tested in Chrome and Edge; watching it in Safari on a real Mac has not been verified yet.
- The app is not code signed or notarized.

## Built with

[Electron](https://www.electronjs.org) · [node-pty](https://github.com/microsoft/node-pty) · [xterm.js](https://xtermjs.org) · [ws](https://github.com/websockets/ws) · [three.js](https://threejs.org) · [cloudflared](https://github.com/cloudflare/cloudflared) · [Netlify Functions and Blobs](https://www.netlify.com) · [Lucide](https://lucide.dev) · [Inter](https://rsms.me/inter/), [Cascadia Mono](https://github.com/microsoft/cascadia-code) and [Bagel Fat One](https://fonts.google.com/specimen/Bagel+Fat+One)

Full list with licenses: [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md).

## License

[MIT](LICENSE)

CookSesh is an independent project and is not affiliated with Anthropic, Cloudflare or Netlify.
