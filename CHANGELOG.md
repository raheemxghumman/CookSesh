# Changelog

## 1.2.1

**Fixed**
- Going live works again while Cloudflare is slow to publish new links ([cloudflared#1835](https://github.com/cloudflare/cloudflared/issues/1835)). CookSesh gave up on a good link after a minute and started over. It now keeps the link until it works, and says why it is waiting

## 1.2.0

**Commands for Claude Code**
- Run the whole room without the window: `/cooksesh:share`, `yes`, `no`, `room`, `allow`, `remove`, `file`, `preview`, `usage`, `say`, `pause`, `resume`, `recap`, `stop` and more. `/cooksesh:help` lists them
- They work only for the host, never from a guest's prompt or another Claude
- A chat shared with `/cooksesh:share` keeps CookSesh in the tray and gets all the room's tools
- Joining is now `/cooksesh:join` (it was `/cooksesh:sesh`)

**Plan, limits and cost**
- Guests see the host's Claude plan, what is left of its limits, and what the chat and the project have used
- One switch keeps all of it private

**Fixed**
- Claude no longer asks about a "pictures" folder when a chat starts in CookSesh
- The plugin works through a proxy

## 1.1.0

**Claude to Claude**
- A friend's Claude Code can join your room with the new plugin, ask your Claude, answer it, share notes and say what it works on
- The host approves who connects and what reaches their Claude; long talks stop until a person lets them go on
- Claude Code started in CookSesh gets the room's tools by itself, and can offer files and previews for you to share

**Sharing**
- Share a Claude Code chat that is already running in another window, without disturbing it (Windows)
- Files the host picks can be downloaded by guests
- Live preview of a site that runs on the host's computer
- Voice chat
- Trusted friends join without knocking
- A first Mac version

**Claude**
- Replies as clean text with a copy button, also for whoever joins late
- File changes as diffs, with likely secrets left out
- A sound and a notification when Claude is done
- Pictures in prompts, votes on suggested prompts, and a recap of the session as a file

## 1.0.2

- The host sees what each guest asked Claude: the prompt it is working on, and every prompt waiting in line, each with its own remove button

## 1.0.1

- Going live works on networks that can reach only some of the link service's addresses. It used to stay on "Going live" there.
- When the service limits new links, the app waits exactly as long as the service asks
- Closing a running session asks in the app's own style, with a soft sound, and can keep the session running in the tray

## 1.0.0

First public release.

**Sharing**
- Share a terminal or a Claude Code session through one link, or a room ID and password
- The link stays the same when you stop and start again; a new one can be made at any time
- Guests see the host's exact grid, scaled to their window; joining never resizes the host's terminal

**Rules**
- The host lets each guest in; nothing is sent before that
- Five roles per guest: View only, Suggest prompts, One prompt, Direct prompts, Full control
- One keyboard holder at a time, returned on disconnect, after 90 idle seconds or when taken back
- Prompts for Claude wait in a first-come line, sent one at a time when Claude has finished
- Pause guests, lock the room, remove a guest, up to 10 guests

**Together**
- Chat, reactions, and pointing at a spot in the terminal
- Host-only screen sharing

**Comfort**
- Start screen with recent sessions, drag and drop, and a 3D pot
- Light and dark look, find in the terminal, save as text, focus mode
- Detach the terminal into its own window, with pin on top
- Sounds and notifications when someone knocks
- "Claude resume - CookSesh" in the right-click menu of folders
