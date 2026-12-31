import React, { useState, useEffect } from 'react';
import { X } from 'lucide-react';
import { getKeysByCategory, keyName, resolveKeyFromEvent } from '../services/keyCatalog.js';
import { t } from '../services/language.js';

const GROUP_TITLES = {
  MODIFIER: 'Ctrl, Alt, Shift, Win', NAVIGATION: 'Arrows and paging', CONTROL: 'Editing and control', LETTER: 'Letters',
  MOUSE: 'Mouse buttons', NUMBER: 'Numbers', FUNCTION: 'Function keys', NUMPAD: 'Number pad', PUNCTUATION: 'Symbols'
};
const GROUPS = getKeysByCategory();

const matches = (key, query) => [key.id, key.label, keyName(key), key.hex, ...(key.aliases || [])].some((text) => text.toLowerCase().includes(query));

export function KeyPicker({ isOpen, onClose, onSelectKey, currentKey, withMouse = false }) {
  const [search, setSearch] = useState('');

  useEffect(() => {
    if (!isOpen) return;
    // Take the focus away from the page behind, so the next key press picks a key
    document.activeElement?.blur?.();
    setSearch('');
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen) return undefined;
    const handleKeyDown = (e) => {
      if (e.code === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        onClose();
        return;
      }
      // Any key press picks that key, except while typing in the search box
      if (document.activeElement?.tagName === 'INPUT') return;
      e.preventDefault();
      e.stopPropagation();
      const key = resolveKeyFromEvent(e);
      if (!key.code) return; // a key the board cannot send
      onSelectKey(key.id);
      onClose();
    };
    window.addEventListener('keydown', handleKeyDown, { capture: true });
    return () => window.removeEventListener('keydown', handleKeyDown, { capture: true });
  }, [isOpen, onClose, onSelectKey]);

  if (!isOpen) return null;

  const query = search.trim().toLowerCase();
  const groups = GROUPS
    .filter((g) => withMouse || g.key !== 'MOUSE')
    .map((g) => ({ ...g, items: query ? g.items.filter((key) => matches(key, query)) : g.items }))
    .filter((g) => g.items.length > 0);

  return (
    <div className="modal-backdrop" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="modal-box picker" role="dialog" aria-modal="true" aria-label={t('Choose a key')}>
        <div className="picker-head">
          <h2>{t('Choose a key')}</h2>
          <button id="btn-close-picker" type="button" className="btn quiet icon" onClick={onClose} aria-label={t('Close')}><X size={15} /></button>
        </div>
        <p className="picker-hint">{t('Press it on your keyboard, or click it here.')}</p>
        <div className="picker-search">
          <input id="input-key-search" type="text" placeholder={t('Search, for example enter or num 5')} value={search} onChange={(e) => setSearch(e.target.value)} />
        </div>
        <div className="picker-keys">
          {groups.length === 0 && <p>{t('No key matches "')}{search}".</p>}
          {groups.map((group) => (
            <section key={group.key}>
              <h3>{t(GROUP_TITLES[group.key] || group.title)}</h3>
              <div className="picker-group">
                {group.items.map((key) => (
                  <button key={key.id} type="button" className="cap" aria-pressed={currentKey === key.id} data-key={key.id} title={key.category === 'MOUSE' ? undefined : `${key.label} (${key.hex})`} onClick={() => { onSelectKey(key.id); onClose(); }}>
                    {keyName(key)}
                  </button>
                ))}
              </div>
            </section>
          ))}
        </div>
      </div>
    </div>
  );
}
