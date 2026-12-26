---
name: invite
description: "Show the invite: link, room ID and password"
allowed-tools: mcp__plugin_cooksesh_cooksesh__control_room, mcp__cooksesh__control_room
disable-model-invocation: true
---

Call the CookSesh tool `control_room` with action "invite". Show the user its answer as it is, without adding to it, and do nothing else. If it refuses or fails, say why in one sentence.
