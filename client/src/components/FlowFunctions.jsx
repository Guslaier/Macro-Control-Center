import React from 'react';
import { FunctionSquare, Plus, Trash2 } from 'lucide-react';
import { MAX_FUNCTIONS } from '../services/flowModel.js';
import { FlowList } from './FlowBlock';
import { t } from '../services/language.js';

/** Groups of blocks with a name, for what is done in several places. The block "Function" does one of them. */
export function FlowFunctions({ functions, counts, ctx, isLocked, onAdd, onRename, onRemove }) {
  return (
    <section id="flow-functions" className="panel flow-list" inert={isLocked}>
      <div className="flow-tools">
        <h2>{t('Functions')}</h2>
        {functions.length < MAX_FUNCTIONS && <button id="btn-add-function" type="button" className="btn" onClick={onAdd}><Plus size={14} /> {t('New function')}</button>}
      </div>
      {functions.length === 0 && <p className="small muted values-empty">{t('For blocks that are needed in several places: write them once in a function, and use it with the block "Function".')}</p>}
      {functions.map((fn) => {
        const count = counts.get(fn.id) || 0;
        return (
          <div key={fn.id} className="flow-function" data-function={fn.id}>
            <div className="flow-function-head">
              <FunctionSquare size={14} className="flow-icon" />
              <input type="text" maxLength={40} value={fn.name} onChange={(e) => onRename(fn.id, e.target.value)} aria-label={t('Name of the function')} />
              <span className="small muted">{count === 0 ? t('not used yet') : count === 1 ? t('used once') : t('used {0} times', count)}</span>
              <span className="spacer" />
              <button type="button" className="btn quiet icon" data-action="remove-function" onClick={() => onRemove(fn.id)} title={t('Delete this function')} aria-label={t('Delete this function')}><Trash2 size={13} /></button>
            </div>
            <FlowList blocks={fn.blocks} parentId={fn.id} branch="blocks" ctx={ctx} addLabel={t('Add to this function')} />
          </div>
        );
      })}
    </section>
  );
}
