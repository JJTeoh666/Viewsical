import { useEffect, useId, useState } from 'react';
import type { KeyboardEvent, RefObject } from 'react';
import { History, Search, X } from 'lucide-react';
import { api } from './api';
import type { SearchSuggestion } from './api';
import { IconButton } from './ui';

const linkStart = /^(?:www\.|\/\/|(?:(?:m|music)\.)?youtube\.com(?:[/:?#]|$)|youtu\.be(?:[/:?#]|$))/i;
const popupLimit = 10;
const recentLimit = 12;

function isSearchText(query: string) {
  return !!query && !query.includes('://') && !linkStart.test(query) && Array.from(query).length <= 100;
}

interface Props {
  inputRef: RefObject<HTMLInputElement | null>;
  value: string;
  onChange: (value: string) => void;
  enabled: boolean;
  generation: number;
  onSearch: (query: string) => void;
  onPopupChange: (visible: boolean) => void;
}

export function SearchBox({ inputRef, value, onChange, enabled, generation, onSearch, onPopupChange }: Props) {
  const [open, setOpen] = useState(false);
  const [composing, setComposing] = useState(false);
  const [activeQuery, setActiveQuery] = useState<string>();
  const [recent, setRecent] = useState<{ generation: number; queries: string[] }>();
  const [result, setResult] = useState<{ query: string; rows: SearchSuggestion[] }>();
  const listId = useId();
  const query = value.trim();
  const isText = isSearchText(query);
  const canSuggest = enabled && open && !composing;
  const recentMatches = canSuggest && (!query || isText) && recent?.generation === generation
    ? recent.queries.filter(item => item.toLowerCase().startsWith(query.toLowerCase())).slice(0, query ? 4 : popupLimit)
    : [];
  const seen = new Set(recentMatches.map(item => item.toLowerCase()));
  const onlineMatches = canSuggest && isText && result?.query === query
    ? result.rows.filter(item => !seen.has(item.query.toLowerCase())).slice(0, popupLimit - recentMatches.length)
    : [];
  const rows = [
    ...recentMatches.map(query => ({ query, title: null, subtitle: null, thumbnail: null, recent: true })),
    ...onlineMatches.map(item => ({ ...item, recent: false })),
  ];
  const activeIndex = rows.findIndex(row => row.query === activeQuery);
  const expanded = rows.length > 0;
  const optionId = (index: number) => `${listId}-${index}`;

  useEffect(() => {
    if (!canSuggest || !isText) return;
    let obsolete = false;
    const timer = setTimeout(() => {
      void api.searchSuggestions(query).then(rows => {
        if (!obsolete) setResult({ query, rows });
      }).catch(() => {});
    }, 190);
    return () => {
      obsolete = true;
      clearTimeout(timer);
    };
  }, [canSuggest, isText, query]);

  useEffect(() => {
    onPopupChange(expanded);
  }, [expanded, onPopupChange]);

  useEffect(() => {
    if (!open) return;
    const close = () => { setOpen(false); setActiveQuery(undefined); };
    window.addEventListener('blur', close);
    return () => window.removeEventListener('blur', close);
  }, [open]);

  function close() {
    setOpen(false);
    setActiveQuery(undefined);
  }

  function edit(next: string) {
    onChange(next);
    setActiveQuery(undefined);
    setOpen(true);
  }

  function submit(next: string) {
    if (!next) { inputRef.current?.focus(); return; }
    if (enabled && isSearchText(next)) {
      setRecent(previous => {
        const queries = previous?.generation === generation ? previous.queries : [];
        return { generation, queries: [next, ...queries.filter(item => item.toLowerCase() !== next.toLowerCase())].slice(0, recentLimit) };
      });
    }
    onChange(next);
    close();
    onSearch(next);
  }

  function onKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.nativeEvent.isComposing || composing) return;
    if (event.key === 'Escape' && open) {
      event.preventDefault();
      event.stopPropagation();
      close();
    } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      const step = event.key === 'ArrowDown' ? 1 : -1;
      if (!open && canReopen()) {
        setOpen(true);
        event.preventDefault();
      } else if (expanded) {
        event.preventDefault();
        const next = activeIndex < 0
          ? (step > 0 ? 0 : rows.length - 1)
          : (activeIndex + step + rows.length) % rows.length;
        setActiveQuery(rows[next].query);
        document.getElementById(optionId(next))?.scrollIntoView({ block: 'nearest' });
      }
    } else if (event.key === 'Enter' && activeIndex >= 0) {
      event.preventDefault();
      submit(rows[activeIndex].query);
    } else if (event.key === 'Home' || event.key === 'End' || event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
      setActiveQuery(undefined);
    }
  }

  function canReopen() {
    return enabled && (isText || (!query && recent?.generation === generation));
  }

  return <div className="header-center">
    <form className="search-form" role="search" onSubmit={event => { event.preventDefault(); if (!composing) submit(query); }}>
      <div className="search-input-wrap">
        <label className="sr-only" htmlFor="search">Search YouTube or paste a video link</label>
        <input ref={inputRef} id="search" value={value} onChange={event => edit(event.target.value)}
          onFocus={() => setOpen(true)} onClick={() => setOpen(true)} onBlur={close} onKeyDown={onKeyDown}
          onCompositionStart={() => { setComposing(true); setActiveQuery(undefined); }}
          onCompositionEnd={event => { setComposing(false); edit(event.currentTarget.value); }}
          role="combobox" aria-autocomplete="list" aria-expanded={expanded}
          aria-controls={expanded ? listId : undefined} aria-activedescendant={activeIndex >= 0 ? optionId(activeIndex) : undefined}
          placeholder="Search or paste a YouTube link" autoComplete="off" spellCheck={false} />
        {value && <IconButton label="Clear search" className="clear-search" onClick={() => { edit(''); inputRef.current?.focus(); }}><X size={19} /></IconButton>}
        {expanded && <ul id={listId} className="search-suggestions" role="listbox" tabIndex={-1} aria-label="Search suggestions">
          {rows.map((row, index) => {
            const Icon = row.recent ? History : Search;
            return <li key={row.query} id={optionId(index)} className="search-suggestion" role="option" aria-selected={activeIndex === index}
              onMouseDown={event => event.preventDefault()} onClick={() => submit(row.query)}>
              <Icon size={18} aria-hidden="true" />
              <span className="search-suggestion-label">
                <span>{row.title ?? row.query}</span>
                {row.subtitle && <small>{row.subtitle}</small>}
              </span>
              {row.thumbnail && <img src={row.thumbnail} alt="" referrerPolicy="no-referrer" onError={event => { event.currentTarget.hidden = true; }} />}
            </li>;
          })}
        </ul>}
      </div>
      <button type="submit" className="search-submit" aria-label="Search" title="Search"><Search size={22} aria-hidden="true" /></button>
    </form>
  </div>;
}
