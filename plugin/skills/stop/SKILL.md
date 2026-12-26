---
name: stop
description: "Stop sharing. Your chat goes on"
allowed-tools: mcp__plugin_cooksesh_cooksesh__control_room, mcp__cooksesh__control_room
disable-model-invocation: true
---

Call the CookSesh tool `control_room` with action "stop". Show the user its answer as it is, without adding to it, and do nothing else. If it refuses or fails, say why in one sentence.
