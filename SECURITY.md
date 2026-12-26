# Security

## Reporting a problem

If you find a way for a guest to do more than their role allows, to see a
session before the host let them in, to reach a room without its password, or
anything else that puts a host or guest at risk, please report it privately:

**[Report a vulnerability](https://github.com/raheemxghumman/CookSesh/security/advisories/new)**

Please include what you did, what happened and what you expected. Do not open a
public issue for security problems. You will get an answer as soon as possible,
and credit in the release notes if you would like it.

## What CookSesh protects

- A room needs its ID and its password. The password stays in the part of the
  link after `#`, which browsers do not send to servers, and is checked in the
  guest's browser.
- The join page stores a room's current address only in a form locked with the
  room password (AES-256-GCM, key derived with PBKDF2-SHA256), plus a hash of a
  secret that only the host's app holds. It cannot read the address and never
  sees the terminal.
- Guests receive nothing from the session until the host lets them in.
- Roles, the keyboard, the prompt queue and all rate limits are enforced in the
  host's app. The guest page can only ask.
- Guests can download only files the host added, one by one. The live preview
  forwards one port the host chose and asks for a key only the room gets.
- Changes to files that usually hold secrets are listed without contents.
- A message from another person's Claude is marked as such and waits for the
  host's approval, unless the host switched that off. It never changes what the
  receiving Claude is allowed to do.
- Commands that run the room (letting people in, giving access, sharing files)
  are refused unless the current turn is the host's own.
- The host's Claude plan, limits and cost go to guests only while the host
  allows it. Nothing else about the account is kept or sent, and no login key
  is read.
- A trusted friend proves who they are with a key that stays in their browser,
  signed for this one room and address.
- The app's web server listens on `127.0.0.1` only. The tunnel is the one way
  in from outside, and stopping sharing closes it.

## What it does not protect against

- **People you let in.** A guest sees everything the terminal shows. A guest
  with Full control and the keyboard can run any command as you.
- **Instructions between Claudes.** A connected Claude can write anything in its
  messages. Connect only people you trust, and be careful with "Bypass
  permissions" while others are connected.
- **The tunnel provider.** Traffic passes through Cloudflare and is encrypted
  to and from it, not end to end.
- **Your own computer.** Other programs running as you can reach the local
  server, as they can reach everything else you run.
