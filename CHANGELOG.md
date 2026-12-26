# Changelog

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
