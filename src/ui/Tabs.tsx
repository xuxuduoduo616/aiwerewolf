import React, { useId, useRef } from 'react';
import { cx, rovingIndex } from './focus';
import './ui.css';

export interface TabItem {
  id: string;
  label: React.ReactNode;
}

export interface TabsProps {
  /** Accessible name for the tab list. */
  label: string;
  items: readonly TabItem[];
  value: string;
  onChange: (id: string) => void;
  /** Renders the selected tab's panel. Leave out to render panels yourself. */
  renderPanel?: (id: string) => React.ReactNode;
  className?: string;
}

/** Tabs with a brush underline. ←/→ move and select, Home/End jump, one tab stop. */
export const Tabs: React.FC<TabsProps> = ({ label, items, value, onChange, renderPanel, className }) => {
  const base = `ui-tabs-${useId().replace(/:/g, '')}`;
  const tabRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const selected = Math.max(0, items.findIndex(item => item.id === value));
  const tabId = (id: string) => `${base}-tab-${id}`;
  const panelId = (id: string) => `${base}-panel-${id}`;

  const onKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    const next = rovingIndex(event.key, selected, items.length, 'horizontal');
    if (next === null) return;
    event.preventDefault();
    tabRefs.current[next]?.focus();
    if (next !== selected) onChange(items[next].id);
  };

  return (
    <div className={cx('ui-tabs', className)}>
      <div role="tablist" aria-label={label} className="ui-tabs__list" onKeyDown={onKeyDown}>
        {items.map((item, index) => {
          const isSelected = index === selected;
          return (
            <button
              key={item.id}
              ref={element => { tabRefs.current[index] = element; }}
              type="button"
              role="tab"
              id={tabId(item.id)}
              aria-selected={isSelected}
              aria-controls={renderPanel ? panelId(item.id) : undefined}
              tabIndex={isSelected ? 0 : -1}
              className="ui-tabs__tab"
              onClick={() => { if (!isSelected) onChange(item.id); }}
            >
              <span className="ui-brush">{item.label}</span>
            </button>
          );
        })}
      </div>
      {renderPanel && items[selected] && (
        <div
          role="tabpanel"
          id={panelId(items[selected].id)}
          aria-labelledby={tabId(items[selected].id)}
          tabIndex={0}
          className="ui-tabs__panel"
        >
          {renderPanel(items[selected].id)}
        </div>
      )}
    </div>
  );
};
