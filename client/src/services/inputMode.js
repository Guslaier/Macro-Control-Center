// The four ways this app can press keys and move a mouse.
export const INPUT_MODE_KEY = 'macro_control_input_mode'; // main.cjs reads it too
export const ACTIVE_MODE_KEY = 'macro_control_active_mode'; // the one in use right now, for the HUD
export const WINDOW_TARGET_KEY = 'macro_control_window_target';
export const MUMU_PLAYER_KEY = 'macro_control_mumu_player';

export const INPUT_MODES = [
  { id: 'board', name: 'ESP32 board', short: 'Board', help: 'The board types like a real keyboard and mouse. Works in most programs and games.' },
  { id: 'pc', name: 'This PC', short: 'This PC', help: 'No board needed. Windows moves your own mouse and presses the keys. Some games do not accept it.' },
  { id: 'window', name: 'In the background', short: 'Background', help: 'No board needed. A second mouse works inside one window while you use your own for something else. Many programs accept it, most games do not.' },
  { id: 'mumu', name: 'MuMu player', short: 'MuMu', help: 'No board needed. A second mouse taps in the MuMu Android player, even while it is covered or minimized. Your own mouse stays free.' }
];
export const modeInfo = (id) => INPUT_MODES.find((m) => m.id === id) || INPUT_MODES[0];

/** The real mouse and keyboard stay free, and the window does not have to be in front */
export const isHiddenMode = (id) => id === 'window' || id === 'mumu';

/** Programs that are known to ignore what is pressed in the background */
const NEEDS_REAL_INPUT = new Set(['robloxplayerbeta']);
export const ignoresBackground = (process) => NEEDS_REAL_INPUT.has(String(process || '').toLowerCase().replace(/\.exe$/, ''));

export const portOfMode = (id) => `virtual:${id}`;
