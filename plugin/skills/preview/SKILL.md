---
name: preview
description: "Let your guests open the site that runs on your computer"
argument-hint: "<port, or off>"
allowed-tools: mcp__plugin_cooksesh_cooksesh__control_room, mcp__cooksesh__control_room
disable-model-invocation: true
---

Call the CookSesh tool `control_room` with action "preview" and value "$ARGUMENTS". If nothing is given, use the port of the dev server you started in this chat, or ask. Show the user its answer as it is, without adding to it, and do nothing else. If it refuses or fails, say why in one sentence.
