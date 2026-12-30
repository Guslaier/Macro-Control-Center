import React, { useEffect, useState } from 'react';
import { RefreshCw } from 'lucide-react';
import { focusGuardService } from '../services/focusGuardService.js';
import { t } from '../services/language.js';

const same = (a, b) => (a || '').toLowerCase() === (b || '').toLowerCase();

/**
 * Chooses a window: the one the macro is for, or whatever `onChoose` does with it.
 * `extra` is a process to offer even if it is not listed.
 */
export function WindowPicker({ id, target, extra, disabled, onChoose, label = t('Window the macro is for') }) {
  const [windows, setWindows] = useState([]);
  const [isScanning, setIsScanning] = useState(false);

  const scan = async () => {
    setIsScanning(true);
    setWindows(await focusGuardService.listRunningWindows());
    setIsScanning(false);
  };
  useEffect(() => { scan(); }, []);

  const choose = (process) => {
    if (onChoose) onChoose(process);
    else if (!process) focusGuardService.clearTarget();
    else focusGuardService.setTarget(process, windows.find((w) => same(w.process, process))?.title || '');
  };
  const isListed = (process) => windows.some((w) => same(w.process, process));

  return (
    <>
      <select id={id} value={target.process || ''} onChange={(e) => choose(e.target.value)} disabled={disabled} aria-label={label}>
        <option value="">{t('Choose a window')}</option>
        {extra && !isListed(extra) && !same(extra, target.process) && <option value={extra}>{extra} {t('(in front now)')}</option>}
        {target.process && !isListed(target.process) && <option value={target.process}>{target.process}</option>}
        {windows.map((w, i) => (
          <option key={`${w.process}-${i}`} value={w.process}>{w.process}{w.title ? `: ${w.title.slice(0, 40)}` : ''}</option>
        ))}
      </select>
      <button type="button" className="btn quiet icon" onClick={scan} disabled={isScanning || disabled} aria-label={t('Update the list of windows')} title={t('Update the list of windows')}>
        <RefreshCw size={13} className={isScanning ? 'spin' : ''} />
      </button>
    </>
  );
}
