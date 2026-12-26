'use strict';
const { contextBridge, ipcRenderer, webUtils } = require('electron');

const invoke = (channel) => (...a) => ipcRenderer.invoke(channel, ...a);
const send = (channel) => (...a) => ipcRenderer.send(channel, ...a);
const on = (channel) => (fn) => { ipcRenderer.on(channel, (_e, data) => fn(data)); };

contextBridge.exposeInMainWorld('app', {
  init: invoke('init'), pickFolder: invoke('pick-folder'), check: invoke('check'), start: invoke('start'), newSession: invoke('new-session'), paste: invoke('paste'),
  newLink: invoke('new-link'), attach: invoke('attach'), screens: invoke('screens'), chooseScreen: invoke('choose-screen'),
  saveTranscript: invoke('save-transcript'), saveRecap: invoke('save-recap'), running: invoke('running'), feed: invoke('feed'), picture: invoke('picture'), mic: invoke('mic'),
  made: invoke('made'), shareFiles: invoke('share-files'), secretOnes: invoke('is-secret'), ports: invoke('ports'), preview: send('preview'), voicePiece: send('voice-piece'),
  mac: process.platform === 'darwin', windows: process.platform === 'win32',
  droppedPath: (file) => { try { return webUtils.getPathForFile(file); } catch { return ''; } },
  // A folder dragged in from Explorer: the page only gets the path back.
  droppedFolder: (file) => { try { return ipcRenderer.invoke('folder-of', webUtils.getPathForFile(file)); } catch { return Promise.resolve(null); } },
  detach: send('detach'), dock: send('dock'), pin: send('pin'), bar: send('bar'), newWindow: send('new-window'), leave: send('leave'), forget: send('forget'), input: send('input'), ack: send('ack'), resize: send('resize'), room: send('room'),
  save: send('save'), share: send('share'), copy: send('copy'), openLink: send('open-link'), showFile: send('show-file'), screenFrame: send('screen-frame'),
  onTerm: on('term'), onState: on('state'), onExited: on('exited'), onClosing: on('closing'), onDetached: on('detached'), onChat: on('chat'), onNote: on('note'),
  onReact: on('react'), onPing: on('ping'), onUpdate: on('update'), onTheme: on('theme'), onScreenKey: on('screen-key'), onScreenOff: on('screen-off'),
  onFeed: on('feed'), onDone: on('done'), onVoice: on('voice'),
});
