import { Fragment, useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { flushSync } from 'react-dom';
import { useFocusTrap } from '../hooks/useFocusTrap';
import { onKeyActivate, stopPropagationOnKey } from '../utils/a11y';
import { LAUNCHER_SECTIONS, searchLauncher, type LauncherItem } from '../utils/launcher';

interface LauncherProps {
  isOpen: boolean;
  items: readonly LauncherItem[];
  onClose: () => void;
}

const optionId = (index: number) => `launcher-option-${index}`;

/**
 * One box to get anywhere: switch to a session, start one in a recent folder or
 * run a command. Arrow keys move, Enter runs, Shift+Enter opens a folder's
 * settings first, Escape closes.
 */
export function Launcher({ isOpen, items, onClose }: Readonly<LauncherProps>) {
  const dialogRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const restoreFocusRef = useRef(true);
  const [query, setQuery] = useState('');
  const [selectedIndex, setSelectedIndex] = useState(0);

  useFocusTrap(dialogRef, isOpen, restoreFocusRef);

  const groups = useMemo(() => isOpen ? searchLauncher(query, items) : [], [isOpen, query, items]);
  const options = useMemo(() => groups.flatMap(group => group.items), [groups]);
  const selected = Math.min(selectedIndex, Math.max(0, options.length - 1));

  useEffect(() => {
    if (!isOpen) return;
    restoreFocusRef.current = true;
    setQuery('');
    setSelectedIndex(0);
    inputRef.current?.focus();
  }, [isOpen]);

  useEffect(() => {
    listRef.current?.querySelector<HTMLElement>('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' });
  }, [selected, options]);

  if (!isOpen) return null;

  const search = (text: string) => { setQuery(text); setSelectedIndex(0); };

  const run = (item: LauncherItem, withOptions: boolean) => {
    if (item.narrowTo) {
      search(item.narrowTo);
      inputRef.current?.focus();
      return;
    }
    // A chosen session takes the focus. Giving it back to the old terminal
    // first would also select that one again. Anything else starts from where
    // the user was, so close completely before running it.
    restoreFocusRef.current = item.section !== 'sessions';
    flushSync(onClose);
    (withOptions && item.runWithOptions ? item.runWithOptions : item.run)();
  };

  const handleKeyDown = (event: KeyboardEvent) => {
    const { key } = event;
    if (key === 'ArrowDown' || key === 'ArrowUp') {
      event.preventDefault();
      const step = key === 'ArrowDown' ? 1 : -1;
      if (options.length > 0) setSelectedIndex((selected + step + options.length) % options.length);
    } else if (key === 'Enter') {
      event.preventDefault();
      if (options[selected]) run(options[selected], event.shiftKey);
    } else if (key === 'Escape') {
      event.preventDefault();
      onClose();
    }
  };

  return (
    <div className="dialog-overlay" onClick={onClose} onKeyDown={onKeyActivate(onClose)} role="button" tabIndex={-1}>
      <div ref={dialogRef} className="dialog launcher" role="dialog" aria-modal="true" aria-label="Go to a session, project or command"
        onClick={event => event.stopPropagation()} onKeyDown={stopPropagationOnKey} tabIndex={-1}>
        <div className="launcher-search">
          <input ref={inputRef} type="text" value={query} placeholder="Type a session, project or command"
            role="combobox" aria-expanded="true" aria-label="Search" aria-controls="launcher-list"
            aria-activedescendant={options.length > 0 ? optionId(selected) : undefined}
            autoComplete="off" spellCheck={false}
            onChange={event => search(event.target.value)} onKeyDown={handleKeyDown} />
          <button type="button" className="launcher-close" onClick={onClose}>Esc</button>
        </div>
        <div ref={listRef} id="launcher-list" className="launcher-list" role="listbox" aria-label="Results">
          {groups.map(group => (
            <Fragment key={group.section}>
              <div className="launcher-heading" role="presentation">{LAUNCHER_SECTIONS[group.section]}</div>
              {group.items.map(item => {
                const index = options.indexOf(item);
                return (
                  <div key={item.id} id={optionId(index)} className="launcher-option" role="option" tabIndex={-1}
                    aria-selected={index === selected}
                    title={item.runWithOptions ? 'Shift+Enter or Shift+click to change the settings first' : undefined}
                    onClick={event => run(item, event.shiftKey)}
                    onKeyDown={onKeyActivate(() => run(item, false))}
                    onMouseMove={() => { if (index !== selected) setSelectedIndex(index); }}>
                    {item.dotClass && <span className={`status-dot status-dot--${item.dotClass}`} aria-hidden="true" />}
                    <span className="launcher-name">{item.name}</span>
                    <span className="launcher-detail">{item.detail}</span>
                    <span className="launcher-hint">{item.hint}</span>
                  </div>
                );
              })}
            </Fragment>
          ))}
          {options.length === 0 && <div className="launcher-empty" role="status">Nothing matches.</div>}
        </div>
      </div>
    </div>
  );
}
