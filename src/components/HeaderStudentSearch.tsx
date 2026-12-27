import { useEffect, useMemo, useRef, useState } from 'react';
import { Search } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { useLanguage } from '@/contexts/LanguageContext';

interface Student {
  id: string;
  full_name?: string | null;
  email?: string | null;
}

const MAX_RESULTS = 8;
// "jose" also finds "José".
const normalize = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

/**
 * Compact student search for the coach dashboard header, desktop (lg+) only.
 * Filters the list the dashboard already loaded, so each coach only finds
 * their own students. Arrows + Enter open a student, Esc closes.
 */
export function HeaderStudentSearch({ students }: { students: Student[] }) {
  const { t } = useLanguage();
  const navigate = useNavigate();
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState(false);
  const [index, setIndex] = useState(0);
  const rootRef = useRef<HTMLDivElement>(null);

  const term = normalize(query.trim());
  const results = useMemo(() => {
    if (!term) return [];
    return students
      .filter((s) => normalize(`${s.full_name || ''} ${s.email || ''}`).includes(term))
      .sort((a, b) => (a.full_name || a.email || '').localeCompare(b.full_name || b.email || ''))
      .slice(0, MAX_RESULTS);
  }, [students, term]);

  useEffect(() => {
    const onDown = (e: PointerEvent) => {
      if (!rootRef.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('pointerdown', onDown);
    return () => document.removeEventListener('pointerdown', onDown);
  }, []);

  const go = (s: Student) => {
    setOpen(false);
    setQuery('');
    navigate(`/admin/student/${s.id}`);
  };

  const showList = open && !!term;

  return (
    <div ref={rootRef} className="relative hidden lg:block w-72">
      <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 pointer-events-none" style={{ color: '#E8D5B0', opacity: 0.7 }} />
      <input
        type="text"
        role="combobox"
        aria-label={t('admin.quickSearchStudents')}
        aria-expanded={showList}
        aria-controls="header-student-results"
        aria-activedescendant={showList && results[index] ? `header-student-${results[index].id}` : undefined}
        autoComplete="off"
        placeholder={t('admin.quickSearchStudents')}
        value={query}
        onFocus={() => setOpen(true)}
        onChange={(e) => { setQuery(e.target.value); setIndex(0); setOpen(true); }}
        onKeyDown={(e) => {
          if (e.key === 'Escape') setOpen(false);
          else if (e.key === 'ArrowDown') { e.preventDefault(); setIndex((i) => Math.min(i + 1, results.length - 1)); }
          else if (e.key === 'ArrowUp') { e.preventDefault(); setIndex((i) => Math.max(i - 1, 0)); }
          else if (e.key === 'Enter' && showList && results[index]) go(results[index]);
          else if (e.key === 'Tab') setOpen(false);
        }}
        className="w-full h-9 pl-9 pr-3 rounded-full outline-none focus:ring-1 focus:ring-[#7CC598] placeholder:text-[#F5F0E8]/60"
        style={{ background: 'rgba(255,255,255,0.10)', border: '1px solid rgba(255,255,255,0.18)', color: '#F5F0E8', fontSize: 13 }}
      />
      {showList && (
        <div
          id="header-student-results"
          role="listbox"
          className="absolute left-0 top-full mt-2 w-80 p-1.5 rounded-2xl"
          style={{ background: '#0d1f18', border: '1px solid rgba(255,255,255,0.15)', boxShadow: '0 18px 50px rgba(0,0,0,0.6)' }}
        >
          {results.length === 0 ? (
            <p className="px-3 py-3 text-sm" style={{ color: '#E8D5B0' }}>{t('admin.noStudentsFound')}</p>
          ) : results.map((s, i) => (
            <button
              key={s.id}
              id={`header-student-${s.id}`}
              type="button"
              role="option"
              aria-selected={i === index}
              tabIndex={-1}
              onMouseEnter={() => setIndex(i)}
              onClick={() => go(s)}
              className="w-full px-3 py-2 rounded-xl text-left"
              style={{ background: i === index ? 'rgba(255,255,255,0.10)' : 'transparent' }}
            >
              <span className="block truncate text-sm font-medium" style={{ color: '#F5F0E8' }}>{s.full_name || s.email || t('admin.noNameSet')}</span>
              {s.full_name && s.email && <span className="block truncate text-xs" style={{ color: '#F5F0E8', opacity: 0.65 }}>{s.email}</span>}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
