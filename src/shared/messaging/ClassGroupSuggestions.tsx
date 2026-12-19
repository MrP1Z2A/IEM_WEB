import React, { useCallback, useEffect, useState } from 'react';
import {
  ClassGroupCreator,
  ClassGroupSuggestion,
  createOrSyncClassGroup,
  loadClassGroupSuggestions,
} from './classGroups';

type Props = {
  schoolId: string;
  creator: ClassGroupCreator;
  /** Only show classes this teacher teaches. */
  teacherId?: string;
  /** 'admin' = full card listing every class; 'lms' = compact sidebar suggestions. */
  variant?: 'admin' | 'lms';
  /** Called after a group was created or updated (e.g. to reload the group list). */
  onChanged?: (groupId: string) => void;
};

const pluralize = (n: number, word: string) =>
  `${n} ${n === 1 ? word : word === 'person' ? 'people' : `${word}s`}`;

const ClassGroupSuggestions: React.FC<Props> = ({ schoolId, creator, teacherId, variant = 'admin', onChanged }) => {
  const [suggestions, setSuggestions] = useState<ClassGroupSuggestion[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [confirmingClassId, setConfirmingClassId] = useState<string | null>(null);
  const [busyClassId, setBusyClassId] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [isCollapsed, setIsCollapsed] = useState(variant === 'lms');

  const load = useCallback(async () => {
    if (!schoolId) return;
    setIsLoading(true);
    setError(null);
    try {
      setSuggestions(await loadClassGroupSuggestions(schoolId, { teacherId }));
    } catch (err: any) {
      setError(err?.message || 'Could not load classes.');
    } finally {
      setIsLoading(false);
    }
  }, [schoolId, teacherId]);

  useEffect(() => { void load(); }, [load]);

  const handleConfirm = async (suggestion: ClassGroupSuggestion) => {
    setBusyClassId(suggestion.classId);
    setError(null);
    try {
      const result = await createOrSyncClassGroup(schoolId, suggestion, creator);
      setNotice(result.created
        ? `"${suggestion.groupName}" created with ${pluralize(result.added, 'member')}.`
        : `Added ${pluralize(result.added, 'new member')} to "${suggestion.groupName}".`);
      setConfirmingClassId(null);
      onChanged?.(result.groupId);
      await load();
    } catch (err: any) {
      setError(err?.message || 'Could not create the group chat.');
    } finally {
      setBusyClassId(null);
    }
  };

  const isLms = variant === 'lms';
  const actionable = suggestions.filter((s) => !s.existingGroupId || s.missingMembers.length > 0);
  const visible = isLms ? actionable : suggestions;

  // In the teacher sidebar, stay out of the way when there is nothing to suggest.
  if (isLms && !isLoading && !error && !notice && visible.length === 0) return null;

  const styles = isLms
    ? {
        card: 'rounded-2xl bg-[#f6f1e8] border border-[#d7c8b2]',
        title: 'text-xs font-black uppercase tracking-widest text-[#4ea59d]',
        sub: 'text-[10px] text-slate-500',
        item: 'rounded-xl bg-[#efe7da] border border-[#e2d6c2] p-3',
        name: 'text-xs font-black text-slate-900',
        primary: 'bg-[#4ea59d] hover:bg-[#3f8f88] text-white',
        secondary: 'bg-[#ebe4d6] text-slate-600 hover:bg-[#e2d6c2]',
      }
    : {
        card: 'rounded-[24px] bg-white dark:bg-slate-900 border border-slate-100 dark:border-slate-800 shadow-sm',
        title: 'text-sm font-black uppercase tracking-widest text-slate-800 dark:text-white',
        sub: 'text-xs text-slate-400',
        item: 'rounded-2xl bg-slate-50 dark:bg-slate-800/60 border border-slate-100 dark:border-slate-800 p-4',
        name: 'text-sm font-black text-slate-800 dark:text-white',
        primary: 'bg-brand-500 hover:bg-brand-600 text-white',
        secondary: 'bg-slate-100 dark:bg-slate-800 text-slate-500 hover:bg-slate-200 dark:hover:bg-slate-700',
      };

  return (
    <div className={`${styles.card} ${isLms ? 'p-3' : 'p-5'}`}>
      <button
        type="button"
        onClick={() => setIsCollapsed((v) => !v)}
        className="w-full flex items-center justify-between gap-3 text-left"
        aria-expanded={!isCollapsed}
      >
        <div className="flex items-center gap-3 min-w-0">
          <div className={`shrink-0 rounded-lg flex items-center justify-center ${isLms ? 'w-7 h-7 bg-[#4ea59d]/15' : 'w-10 h-10 rounded-xl bg-brand-500/10'}`}>
            <i className={`fa-solid fa-wand-magic-sparkles ${isLms ? 'text-sm text-[#4ea59d]' : 'text-brand-500'}`}></i>
          </div>
          <div className="min-w-0">
            <p className={styles.title}>{isLms ? 'Suggested class chats' : 'Class group chats'}</p>
            {!isLms && <p className={styles.sub}>One click creates a chat with a class's teachers, students and parents.</p>}
          </div>
          {actionable.length > 0 && (
            <span className="shrink-0 rounded-full bg-amber-500/15 px-2 py-0.5 text-[10px] font-black text-amber-600">{actionable.length}</span>
          )}
        </div>
        <i className={`fa-solid fa-chevron-right text-xs text-slate-400 transition-transform ${isCollapsed ? '' : 'rotate-90'}`}></i>
      </button>

      {!isCollapsed && (
        <div className={`${isLms ? 'mt-3 space-y-2' : 'mt-4 grid gap-3 sm:grid-cols-2 xl:grid-cols-3'}`}>
          {notice && (
            <div className={`${isLms ? '' : 'sm:col-span-2 xl:col-span-3'} rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs font-semibold text-emerald-700 dark:border-emerald-500/30 dark:bg-emerald-500/10 dark:text-emerald-300 flex justify-between gap-2`}>
              <span>{notice}</span>
              <button type="button" aria-label="Dismiss" onClick={() => setNotice(null)}><i className="fa-solid fa-xmark"></i></button>
            </div>
          )}
          {error && (
            <div className={`${isLms ? '' : 'sm:col-span-2 xl:col-span-3'} rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-semibold text-rose-700 dark:border-rose-500/30 dark:bg-rose-500/10 dark:text-rose-300`}>
              {error}
            </div>
          )}
          {isLoading ? (
            <p className={styles.sub}>Loading classes…</p>
          ) : visible.length === 0 ? (
            <p className={styles.sub}>No classes with assigned teachers or students yet.</p>
          ) : (
            visible.map((s) => {
              const total = s.teachers.length + s.students.length + s.parents.length;
              const isUpToDate = Boolean(s.existingGroupId) && s.missingMembers.length === 0;
              const isConfirming = confirmingClassId === s.classId;
              const isBusy = busyClassId === s.classId;
              return (
                <div key={s.classId} className={styles.item}>
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className={`${styles.name} truncate`}>{s.className}</p>
                      <p className={`${styles.sub} mt-0.5`}>
                        {pluralize(s.teachers.length, 'teacher')} · {pluralize(s.students.length, 'student')} · {pluralize(s.parents.length, 'parent')}
                      </p>
                    </div>
                    {isUpToDate && (
                      <span className="shrink-0 rounded-full bg-emerald-500/10 px-2 py-0.5 text-[9px] font-black uppercase tracking-widest text-emerald-600">
                        <i className="fa-solid fa-check mr-1"></i>Chat ready
                      </span>
                    )}
                  </div>

                  {!isUpToDate && (
                    isConfirming ? (
                      <div className="mt-3 space-y-2">
                        <p className={styles.sub}>
                          {s.existingGroupId
                            ? `Add ${pluralize(s.missingMembers.length, 'person')} who joined this class to "${s.groupName}"?`
                            : `Create "${s.groupName}" for ${pluralize(total, 'person')}? Parents will see it in their app.`}
                        </p>
                        <div className="flex gap-2">
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => void handleConfirm(s)}
                            className={`flex-1 rounded-xl px-3 py-2 text-[10px] font-black uppercase tracking-widest transition-all disabled:opacity-60 ${styles.primary}`}
                          >
                            {isBusy ? 'Working…' : s.existingGroupId ? 'Add them' : 'Create chat'}
                          </button>
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => setConfirmingClassId(null)}
                            className={`rounded-xl px-3 py-2 text-[10px] font-black uppercase tracking-widest transition-all ${styles.secondary}`}
                          >
                            Cancel
                          </button>
                        </div>
                      </div>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setConfirmingClassId(s.classId)}
                        className={`mt-3 w-full rounded-xl px-3 py-2 text-[10px] font-black uppercase tracking-widest transition-all ${styles.primary}`}
                      >
                        <i className={`fa-solid ${s.existingGroupId ? 'fa-user-plus' : 'fa-comments'} mr-1.5`}></i>
                        {s.existingGroupId ? `Add ${s.missingMembers.length} new` : 'Create group chat'}
                      </button>
                    )
                  )}
                </div>
              );
            })
          )}
        </div>
      )}
    </div>
  );
};

export default ClassGroupSuggestions;
