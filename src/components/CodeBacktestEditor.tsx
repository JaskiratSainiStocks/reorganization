import { useRef, useState } from 'react';
import { Download, FileUp, Save, Trash2 } from 'lucide-react';

type CodeLanguage = 'python' | 'cpp';

interface CodeDraft {
  id: string;
  name: string;
  code: string;
  updatedAt: number;
}

const STORAGE_KEY = 'quantlab_backtest_code_drafts_v1';

function loadDrafts(language: CodeLanguage): CodeDraft[] {
  try {
    const value = JSON.parse(localStorage.getItem(STORAGE_KEY) || '[]') as CodeDraft[];
    return Array.isArray(value) ? value.filter((draft) => draft.id.startsWith(`${language}:`)) : [];
  } catch {
    return [];
  }
}

export function CodeBacktestEditor({ language }: { language: CodeLanguage }) {
  const isPython = language === 'python';
  const [drafts, setDrafts] = useState<CodeDraft[]>(() => loadDrafts(language));
  const [name, setName] = useState(isPython ? 'Untitled Python strategy' : 'Untitled C++ strategy');
  const [code, setCode] = useState('');
  const [notice, setNotice] = useState('');
  const fileRef = useRef<HTMLInputElement | null>(null);

  const saveDrafts = (next: CodeDraft[]) => {
    setDrafts(next);
    try {
      const others = JSON.parse(localStorage.getItem(STORAGE_KEY) || '[]') as CodeDraft[];
      localStorage.setItem(STORAGE_KEY, JSON.stringify([
        ...others.filter((draft) => !draft.id.startsWith(`${language}:`)),
        ...next,
      ].slice(-60)));
      setNotice('Saved in this browser.');
    } catch {
      setNotice('Could not save in browser storage. Export the file to keep a copy.');
    }
  };

  const saveCurrent = () => {
    if (!code.trim()) {
      setNotice('Add code before saving a draft.');
      return;
    }
    const draft: CodeDraft = {
      id: `${language}:${crypto.randomUUID()}`,
      name: name.trim() || `Untitled ${language} strategy`,
      code,
      updatedAt: Date.now(),
    };
    saveDrafts([draft, ...drafts]);
  };

  const exportCode = () => {
    const extension = isPython ? 'py' : 'cpp';
    const blob = new Blob([code], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = `${name.trim().replace(/[^a-z0-9_-]+/gi, '_') || 'strategy'}.${extension}`;
    anchor.click();
    URL.revokeObjectURL(url);
  };

  const importCode = async (file?: File) => {
    if (!file) return;
    setCode(await file.text());
    setName(file.name.replace(/\.(py|cpp|cc|cxx)$/i, ''));
    setNotice(`Loaded ${file.name}.`);
  };

  return (
    <div className="space-y-4">
      <section className="dc-panel p-4 space-y-3">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">{isPython ? 'Python' : 'C++'} Backtest Workspace</h2>
            <p className="mt-1 max-w-3xl text-[11px] leading-relaxed text-slate-500 dark:text-slate-400">
              Draft, import, export, and organize strategy source. Execution is disabled until a resource-limited sandbox is available.
            </p>
          </div>
          <span className="rounded border border-amber-500/30 bg-amber-500/10 px-2 py-1 text-[10px] font-semibold uppercase tracking-wide text-amber-400">Sandbox required to run</span>
        </div>
        <div className="flex flex-wrap gap-2">
          <input
            value={name}
            onChange={(event) => setName(event.target.value)}
            aria-label="Strategy name"
            className="min-w-[220px] flex-1 rounded border border-[var(--dc-border)] bg-white px-2.5 py-2 text-xs text-slate-900 dark:bg-surface-1 dark:text-slate-100"
          />
          <input
            ref={fileRef}
            type="file"
            accept={isPython ? '.py,text/x-python,text/plain' : '.cpp,.cc,.cxx,text/plain'}
            className="hidden"
            onChange={(event) => { void importCode(event.target.files?.[0]); event.currentTarget.value = ''; }}
          />
          <button type="button" onClick={() => fileRef.current?.click()} className="inline-flex items-center gap-1.5 rounded border border-[var(--dc-border)] dc-subpanel px-2.5 py-2 text-xs text-slate-300 hover:text-sky-300">
            <FileUp className="h-3.5 w-3.5" /> Import
          </button>
          <button type="button" onClick={exportCode} disabled={!code} className="inline-flex items-center gap-1.5 rounded border border-[var(--dc-border)] dc-subpanel px-2.5 py-2 text-xs text-slate-300 hover:text-sky-300 disabled:opacity-40">
            <Download className="h-3.5 w-3.5" /> Export
          </button>
          <button type="button" onClick={saveCurrent} className="inline-flex items-center gap-1.5 rounded bg-sky-600 px-2.5 py-2 text-xs font-semibold text-white hover:bg-sky-500">
            <Save className="h-3.5 w-3.5" /> Save draft
          </button>
        </div>
        <textarea
          value={code}
          onChange={(event) => setCode(event.target.value)}
          spellCheck={false}
          aria-label={`${isPython ? 'Python' : 'C++'} strategy code`}
          placeholder={isPython ? '# Write a Python strategy draft here.\n# Execution will be added after sandboxing.' : '// Write a C++ strategy draft here.\n// Execution will be added after sandboxing.'}
          className="min-h-[360px] w-full resize-y rounded border border-[var(--dc-border)] bg-surface-0 p-3 font-mono text-xs leading-relaxed text-slate-200 outline-none focus:border-sky-500"
        />
        <div className="flex flex-wrap items-center justify-between gap-2 text-[10px] text-slate-500">
          <span>{notice || 'Drafts are stored locally in this browser until exported.'}</span>
          <span>{code.length.toLocaleString()} characters</span>
        </div>
      </section>

      <section className="dc-panel p-4 space-y-2">
        <h3 className="text-xs font-semibold text-slate-300">Saved {isPython ? 'Python' : 'C++'} drafts ({drafts.length})</h3>
        {!drafts.length ? <p className="text-[11px] text-slate-500">No saved drafts yet.</p> : drafts.map((draft) => (
          <div key={draft.id} className="flex flex-wrap items-center justify-between gap-2 rounded border border-[var(--dc-border)] px-2.5 py-2">
            <button type="button" onClick={() => { setName(draft.name); setCode(draft.code); setNotice(`Loaded ${draft.name}.`); }} className="min-w-0 flex-1 text-left text-xs text-sky-300 hover:text-sky-200">
              <span className="block truncate font-medium">{draft.name}</span>
              <span className="text-[10px] text-slate-500">Saved {new Date(draft.updatedAt).toLocaleString()} · {draft.code.length.toLocaleString()} chars</span>
            </button>
            <button type="button" aria-label={`Delete ${draft.name}`} onClick={() => saveDrafts(drafts.filter((item) => item.id !== draft.id))} className="rounded p-1.5 text-slate-500 hover:text-rose-400">
              <Trash2 className="h-3.5 w-3.5" />
            </button>
          </div>
        ))}
      </section>
    </div>
  );
}
