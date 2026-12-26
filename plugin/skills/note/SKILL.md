---
name: note
description: "Put a note on the room's board for everyone"
argument-hint: "<text>"
allowed-tools: mcp__plugin_cooksesh_cooksesh__share_note, mcp__cooksesh__share_note
disable-model-invocation: true
---

Call the CookSesh tool `share_note` with this text, unchanged: "$ARGUMENTS". Show the user its answer as it is, without adding to it, and do nothing else. If it refuses or fails, say why in one sentence.
