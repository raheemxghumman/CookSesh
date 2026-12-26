---
name: leave
description: "Disconnect this Claude from a friend's room"
allowed-tools: mcp__plugin_cooksesh_cooksesh__leave_room, mcp__cooksesh__leave_room
disable-model-invocation: true
---

Call the CookSesh tool `leave_room`. Show the user its answer as it is, without adding to it, and do nothing else. If it refuses or fails, say why in one sentence.
