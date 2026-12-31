// Master Key Catalog with explicit BleKeyboard / HID byte codes
import { t } from './language.js';

export const KEY_DEFINITIONS = [
  // Modifiers (Discrete Left and Right codes)
  { id: 'L_ALT', label: 'L-Alt', code: 0x82, category: 'MODIFIER', aliases: ['ALT', 'LALT', 'LEFTALT', 'ALTLEFT'] },
  { id: 'R_ALT', label: 'R-Alt', code: 0x86, category: 'MODIFIER', aliases: ['RALT', 'RIGHTALT', 'ALTRIGHT', 'ALTGRAPH'] },
  { id: 'L_CTRL', label: 'L-Ctrl', code: 0x80, category: 'MODIFIER', aliases: ['CTRL', 'LCTRL', 'LEFTCTRL', 'CONTROLLEFT'] },
  { id: 'R_CTRL', label: 'R-Ctrl', code: 0x84, category: 'MODIFIER', aliases: ['RCTRL', 'RIGHTCTRL', 'CONTROLRIGHT'] },
  { id: 'L_SHIFT', label: 'L-Shift', code: 0x81, category: 'MODIFIER', aliases: ['SHIFT', 'LSHIFT', 'LEFTSHIFT', 'SHIFTLEFT'] },
  { id: 'R_SHIFT', label: 'R-Shift', code: 0x85, category: 'MODIFIER', aliases: ['RSHIFT', 'RIGHTSHIFT', 'SHIFTRIGHT'] },
  { id: 'L_WIN', label: 'L-Win', code: 0x83, category: 'MODIFIER', aliases: ['WIN', 'LWIN', 'GUI', 'METALEFT', 'OSLEFT'] },
  { id: 'R_WIN', label: 'R-Win', code: 0x87, category: 'MODIFIER', aliases: ['RWIN', 'RGUI', 'METARIGHT', 'OSRIGHT'] },

  // Navigation
  { id: 'UP', label: 'Up Arrow', code: 0xDA, category: 'NAVIGATION', aliases: ['ARROWUP'] },
  { id: 'DOWN', label: 'Down Arrow', code: 0xD9, category: 'NAVIGATION', aliases: ['ARROWDOWN'] },
  { id: 'LEFT', label: 'Left Arrow', code: 0xD8, category: 'NAVIGATION', aliases: ['ARROWLEFT'] },
  { id: 'RIGHT', label: 'Right Arrow', code: 0xD7, category: 'NAVIGATION', aliases: ['ARROWRIGHT'] },
  { id: 'PAGEUP', label: 'Page Up', code: 0xD3, category: 'NAVIGATION', aliases: ['PAGE_UP', 'PGUP'] },
  { id: 'PAGEDOWN', label: 'Page Down', code: 0xD6, category: 'NAVIGATION', aliases: ['PAGE_DOWN', 'PGDN'] },
  { id: 'HOME', label: 'Home', code: 0xD2, category: 'NAVIGATION', aliases: [] },
  { id: 'END', label: 'End', code: 0xD5, category: 'NAVIGATION', aliases: [] },

  // Controls & Editing
  { id: 'SPACE', label: 'Space', code: 0x20, category: 'CONTROL', aliases: [' '] },
  { id: 'ENTER', label: 'Enter', code: 0xB0, category: 'CONTROL', aliases: ['RETURN'] },
  { id: 'ESC', label: 'Esc', code: 0xB1, category: 'CONTROL', aliases: ['ESCAPE'] },
  { id: 'TAB', label: 'Tab', code: 0xB3, category: 'CONTROL', aliases: [] },
  { id: 'BACKSPACE', label: 'Backspace', code: 0xB2, category: 'CONTROL', aliases: ['BKSP'] },
  { id: 'DEL', label: 'Delete', code: 0xD4, category: 'CONTROL', aliases: ['DELETE'] },
  { id: 'INSERT', label: 'Insert', code: 0xD1, category: 'CONTROL', aliases: ['INS'] },
  { id: 'CAPSLOCK', label: 'Caps Lock', code: 0xC1, category: 'CONTROL', aliases: ['CAPS_LOCK'] },
  { id: 'PRTSC', label: 'PrtScn', code: 0xCE, category: 'CONTROL', aliases: ['PRINTSCREEN', 'PRINT'] },
  { id: 'SCROLLLOCK', label: 'Scroll Lock', code: 0xCF, category: 'CONTROL', aliases: ['SCROLL_LOCK'] },
  { id: 'PAUSE', label: 'Pause/Break', code: 0xD0, category: 'CONTROL', aliases: ['BREAK'] },
  { id: 'NUMLOCK', label: 'Num Lock', code: 0xDB, category: 'CONTROL', aliases: ['NUM_LOCK'] },
  { id: 'MENU', label: 'Menu', code: 0xED, category: 'CONTROL', aliases: ['CONTEXTMENU', 'APPS'] },

  // Letters (A-Z) - mapped to lowercase ASCII to avoid unintended Left Shift modifier in BleKeyboard
  ...'ABCDEFGHIJKLMNOPQRSTUVWXYZ'.split('').map(char => ({
    id: char,
    label: char,
    code: char.toLowerCase().charCodeAt(0),
    category: 'LETTER',
    aliases: [char.toLowerCase(), `KEY${char}`]
  })),

  // Number Row (0-9)
  ...'0123456789'.split('').map(char => ({
    id: char,
    label: char,
    code: char.charCodeAt(0),
    category: 'NUMBER',
    aliases: [`DIGIT${char}`]
  })),

  // Function Keys (F1-F12)
  ...Array.from({ length: 12 }, (_, i) => ({
    id: `F${i + 1}`,
    label: `F${i + 1}`,
    code: 0xC2 + i,
    category: 'FUNCTION',
    aliases: []
  })),

  // Numpad
  { id: 'NUM_0', label: 'Num 0', code: 0xEA, category: 'NUMPAD', aliases: ['NUMPAD0'] },
  { id: 'NUM_1', label: 'Num 1', code: 0xE1, category: 'NUMPAD', aliases: ['NUMPAD1'] },
  { id: 'NUM_2', label: 'Num 2', code: 0xE2, category: 'NUMPAD', aliases: ['NUMPAD2'] },
  { id: 'NUM_3', label: 'Num 3', code: 0xE3, category: 'NUMPAD', aliases: ['NUMPAD3'] },
  { id: 'NUM_4', label: 'Num 4', code: 0xE4, category: 'NUMPAD', aliases: ['NUMPAD4'] },
  { id: 'NUM_5', label: 'Num 5', code: 0xE5, category: 'NUMPAD', aliases: ['NUMPAD5'] },
  { id: 'NUM_6', label: 'Num 6', code: 0xE6, category: 'NUMPAD', aliases: ['NUMPAD6'] },
  { id: 'NUM_7', label: 'Num 7', code: 0xE7, category: 'NUMPAD', aliases: ['NUMPAD7'] },
  { id: 'NUM_8', label: 'Num 8', code: 0xE8, category: 'NUMPAD', aliases: ['NUMPAD8'] },
  { id: 'NUM_9', label: 'Num 9', code: 0xE9, category: 'NUMPAD', aliases: ['NUMPAD9'] },
  { id: 'NUM_ENTER', label: 'Num Enter', code: 0xE0, category: 'NUMPAD', aliases: ['NUMPADENTER'] },
  { id: 'NUM_PLUS', label: 'Num +', code: 0xDF, category: 'NUMPAD', aliases: ['NUMPADADD'] },
  { id: 'NUM_MINUS', label: 'Num -', code: 0xDE, category: 'NUMPAD', aliases: ['NUMPADSUBTRACT'] },
  { id: 'NUM_ASTERISK', label: 'Num *', code: 0xDD, category: 'NUMPAD', aliases: ['NUMPADMULTIPLY'] },
  { id: 'NUM_SLASH', label: 'Num /', code: 0xDC, category: 'NUMPAD', aliases: ['NUMPADDIVIDE'] },
  { id: 'NUM_DOT', label: 'Num .', code: 0xEB, category: 'NUMPAD', aliases: ['NUMPADDECIMAL'] },

  // Symbols & Punctuation
  { id: '-', label: '-', code: 0x2D, category: 'PUNCTUATION', aliases: ['MINUS'] },
  { id: '=', label: '=', code: 0x3D, category: 'PUNCTUATION', aliases: ['EQUAL'] },
  { id: '[', label: '[', code: 0x5B, category: 'PUNCTUATION', aliases: ['BRACKETLEFT'] },
  { id: ']', label: ']', code: 0x5D, category: 'PUNCTUATION', aliases: ['BRACKETRIGHT'] },
  { id: '\\', label: '\\', code: 0x5C, category: 'PUNCTUATION', aliases: ['BACKSLASH'] },
  { id: ';', label: ';', code: 0x3B, category: 'PUNCTUATION', aliases: ['SEMICOLON'] },
  { id: "'", label: "'", code: 0x27, category: 'PUNCTUATION', aliases: ['QUOTE'] },
  { id: '`', label: '`', code: 0x60, category: 'PUNCTUATION', aliases: ['BACKQUOTE'] },
  { id: ',', label: ',', code: 0x2C, category: 'PUNCTUATION', aliases: ['COMMA'] },
  { id: '.', label: '.', code: 0x2E, category: 'PUNCTUATION', aliases: ['PERIOD'] },
  { id: '/', label: '/', code: 0x2F, category: 'PUNCTUATION', aliases: ['SLASH'] },

  // Mouse buttons can be tapped and held like keys. A key code is one byte, so nothing takes these for a key.
  { id: 'MOUSE_LEFT', label: 'Left mouse', code: 0x101, category: 'MOUSE' },
  { id: 'MOUSE_RIGHT', label: 'Right mouse', code: 0x102, category: 'MOUSE' },
  { id: 'MOUSE_MIDDLE', label: 'Middle mouse', code: 0x104, category: 'MOUSE' }
];

// Attach formatted hex string
KEY_DEFINITIONS.forEach(def => {
  def.hex = '0x' + def.code.toString(16).toUpperCase().padStart(2, '0');
});

// Fast lookup tables
const LOOKUP_BY_ID = new Map();
const LOOKUP_BY_CODE = new Map();
const LOOKUP_BY_ALIAS = new Map();

KEY_DEFINITIONS.forEach(def => {
  LOOKUP_BY_ID.set(def.id.toUpperCase(), def);
  LOOKUP_BY_CODE.set(def.code, def);
  if (def.aliases) {
    def.aliases.forEach(alias => {
      LOOKUP_BY_ALIAS.set(alias.toUpperCase(), def);
    });
  }
});

/**
 * Resolve any key string, identifier, or numeric code to a standardized KeyDefinition
 */
export function resolveKey(keyOrCode) {
  if (keyOrCode === null || keyOrCode === undefined || keyOrCode === '') {
    return { id: '', label: 'None', code: 0, hex: '0x00', category: 'NONE' };
  }

  // 1. If numeric code
  if (typeof keyOrCode === 'number') {
    if (LOOKUP_BY_CODE.has(keyOrCode)) {
      return LOOKUP_BY_CODE.get(keyOrCode);
    }
    const hex = '0x' + keyOrCode.toString(16).toUpperCase().padStart(2, '0');
    return { id: `CODE_${keyOrCode}`, label: `Key ${hex}`, code: keyOrCode, hex, category: 'RAW' };
  }

  // A single space is a real key, so trimming must not turn it into "no key"
  const str = keyOrCode === ' ' ? 'SPACE' : String(keyOrCode).trim();
  const upper = str.toUpperCase();

  // 2. Exact ID match
  if (LOOKUP_BY_ID.has(upper)) {
    return LOOKUP_BY_ID.get(upper);
  }

  // 3. Alias match
  if (LOOKUP_BY_ALIAS.has(upper)) {
    return LOOKUP_BY_ALIAS.get(upper);
  }

  // 4. Hex format string (e.g. "0x82" or "0X82")
  if (/^0X[0-9A-F]+$/i.test(upper)) {
    const parsed = parseInt(upper, 16);
    return resolveKey(parsed);
  }

  // 5. Single char fallback
  if (str.length === 1) {
    const ascii = str.charCodeAt(0);
    // If capital letter, map to lowercase code
    const effectiveCode = (ascii >= 65 && ascii <= 90) ? (ascii + 32) : ascii;
    if (LOOKUP_BY_CODE.has(effectiveCode)) {
      return LOOKUP_BY_CODE.get(effectiveCode);
    }
    const hex = '0x' + effectiveCode.toString(16).toUpperCase().padStart(2, '0');
    return { id: str.toUpperCase(), label: str, code: effectiveCode, hex, category: 'CUSTOM' };
  }

  return { id: upper, label: upper, code: 0, hex: '0x00', category: 'UNKNOWN' };
}

/**
 * Accurately resolve a KeyboardEvent into standardized KeyDefinition
 * Distinguishes AltLeft vs AltRight, ControlLeft vs ControlRight, ShiftLeft vs ShiftRight, etc.
 */
export function resolveKeyFromEvent(e) {
  // Discrete Modifiers
  if (e.code === 'AltLeft') return resolveKey('L_ALT');
  if (e.code === 'AltRight' || e.code === 'AltGraph') return resolveKey('R_ALT');
  if (e.code === 'ControlLeft') return resolveKey('L_CTRL');
  if (e.code === 'ControlRight') return resolveKey('R_CTRL');
  if (e.code === 'ShiftLeft') return resolveKey('L_SHIFT');
  if (e.code === 'ShiftRight') return resolveKey('R_SHIFT');
  if (e.code === 'MetaLeft' || e.code === 'OSLeft') return resolveKey('L_WIN');
  if (e.code === 'MetaRight' || e.code === 'OSRight') return resolveKey('R_WIN');

  // Navigation
  if (e.code === 'ArrowUp') return resolveKey('UP');
  if (e.code === 'ArrowDown') return resolveKey('DOWN');
  if (e.code === 'ArrowLeft') return resolveKey('LEFT');
  if (e.code === 'ArrowRight') return resolveKey('RIGHT');
  if (e.code === 'PageUp') return resolveKey('PAGEUP');
  if (e.code === 'PageDown') return resolveKey('PAGEDOWN');
  if (e.code === 'Home') return resolveKey('HOME');
  if (e.code === 'End') return resolveKey('END');

  // Controls & Editing
  if (e.code === 'Space') return resolveKey('SPACE');
  if (e.code === 'Enter') return resolveKey('ENTER');
  if (e.code === 'NumpadEnter') return resolveKey('NUM_ENTER');
  if (e.code === 'Escape') return resolveKey('ESC');
  if (e.code === 'Tab') return resolveKey('TAB');
  if (e.code === 'Backspace') return resolveKey('BACKSPACE');
  if (e.code === 'Delete') return resolveKey('DEL');
  if (e.code === 'Insert') return resolveKey('INSERT');
  if (e.code === 'CapsLock') return resolveKey('CAPSLOCK');
  if (e.code === 'PrintScreen') return resolveKey('PRTSC');

  // Physical Alphabet (A-Z)
  if (e.code.startsWith('Key')) {
    const letter = e.code.slice(3).toUpperCase();
    return resolveKey(letter);
  }

  // Physical Digits (0-9)
  if (e.code.startsWith('Digit')) {
    const num = e.code.slice(5);
    return resolveKey(num);
  }

  // Numpad
  if (e.code === 'NumpadAdd') return resolveKey('NUM_PLUS');
  if (e.code === 'NumpadSubtract') return resolveKey('NUM_MINUS');
  if (e.code === 'NumpadMultiply') return resolveKey('NUM_ASTERISK');
  if (e.code === 'NumpadDivide') return resolveKey('NUM_SLASH');
  if (e.code === 'NumpadDecimal') return resolveKey('NUM_DOT');
  if (e.code.startsWith('Numpad')) {
    const digit = e.code.slice(6);
    return resolveKey('NUM_' + digit);
  }

  // Function Keys
  if (/^F([1-9]|1[0-2])$/.test(e.code)) {
    return resolveKey(e.code);
  }
  if (['ScrollLock', 'Pause', 'NumLock', 'ContextMenu'].includes(e.code)) {
    return resolveKey(e.code);
  }

  // Physical Punctuation Symbols
  if (e.code === 'Minus') return resolveKey('-');
  if (e.code === 'Equal') return resolveKey('=');
  if (e.code === 'BracketLeft') return resolveKey('[');
  if (e.code === 'BracketRight') return resolveKey(']');
  if (e.code === 'Backslash') return resolveKey('\\');
  if (e.code === 'Semicolon') return resolveKey(';');
  if (e.code === 'Quote') return resolveKey("'");
  if (e.code === 'Backquote') return resolveKey('`');
  if (e.code === 'Comma') return resolveKey(',');
  if (e.code === 'Period') return resolveKey('.');
  if (e.code === 'Slash') return resolveKey('/');

  // Fallback by key
  return resolveKey(e.key);
}

/** 1 left, 2 right, 4 middle, or 0 for a key */
export const mouseButtonOf = (code) => (LOOKUP_BY_CODE.get(code)?.category === 'MOUSE' ? code & 0xFF : 0);

/** What a key is called on screen */
export function keyName(key) {
  if (key.id === 'MOUSE_LEFT') return t('Left mouse');
  if (key.id === 'MOUSE_RIGHT') return t('Right mouse');
  return key.id === 'MOUSE_MIDDLE' ? t('Middle mouse') : key.label;
}

/**
 * Get all keys grouped by category for UI Key Picker
 */
export function getKeysByCategory() {
  const categories = [
    { key: 'MODIFIER', title: 'Modifiers (Alt/Ctrl/Shift/Win)' },
    { key: 'NAVIGATION', title: 'Navigation (Arrows, PgUp/Dn)' },
    { key: 'CONTROL', title: 'Controls (Enter, Space, Esc, Del)' },
    { key: 'LETTER', title: 'Alphabet (A - Z)' },
    { key: 'NUMBER', title: 'Number Row (0 - 9)' },
    { key: 'FUNCTION', title: 'Function Keys (F1 - F12)' },
    { key: 'NUMPAD', title: 'Numpad Keys' },
    { key: 'PUNCTUATION', title: 'Symbols & Punctuation' },
    { key: 'MOUSE', title: 'Mouse buttons' }
  ];

  return categories.map(cat => ({
    ...cat,
    items: KEY_DEFINITIONS.filter(k => k.category === cat.key)
  }));
}
