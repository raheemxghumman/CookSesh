'use strict';
module.exports = {
  // The join page. It only knows where a room is right now, encrypted with the
  // room's password; it never sees the password or the terminal.
  SITE: process.env.COOKSESH_SITE || 'https://cooksesh.netlify.app',
  // Where new versions are published.
  REPO: 'raheemxghumman/CookSesh',
  // Windows groups the app's windows, shortcuts and notifications under this.
  APP_ID: 'com.cooksesh.app',
  CLAUDE_HELP: 'https://code.claude.com/docs/en/setup',
};
