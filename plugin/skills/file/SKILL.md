---
name: file
description: "Let your guests download a file"
argument-hint: "<path>"
allowed-tools: mcp__plugin_cooksesh_cooksesh__control_room, mcp__cooksesh__control_room
disable-model-invocation: true
---

Call the CookSesh tool `control_room` with action "file" and as value the full path of this file: "$ARGUMENTS". If it is a description instead of a path, find the file it means first. Show the user its answer as it is, without adding to it, and do nothing else. If it refuses or fails, say why in one sentence. If it warns about passwords, ask the user before trying again.
