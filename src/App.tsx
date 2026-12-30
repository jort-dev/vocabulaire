import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import * as api from './api.ts';
import { ApiError, type Data, type Word, type WordFields } from './api.ts';
import {
  CsvDialog, EditDialog, EditListsDialog, LanguageDialog, ListsDialog, LogInDialog, PasswordDialog, ProfileDialog, PromptDialog,
  RestoreDialog, SpeakButton, ViewDialog, VisitDialog,
} from './dialogs.tsx';
import { toCsv } from './files.ts';
import { findLanguage } from './languages.ts';
import { read, write } from './storage.ts';
import { Avatar, Banner, Icon, Menu, move, Problem, useSorting, useToast } from './ui.tsx';
import { EMPTY, useWord, WordInputs } from './WordForm.tsx';

type Dialog = 'lists' | 'language' | 'prompt' | 'visit' | 'csv' | 'restore' | 'profile' | 'password' | 'bulk-lists' | { edit: Word } | null;
type Viewed = Pick<Word, 'word' | 'imageUrl' | 'exampleSentences'>;

const plural = (count: number, one = 'word', more = 'words') => `${count} ${count === 1 ? one : more}`;
const cacheKey = (user: string) => `vocabulaire_data_${user.toLowerCase()}`;

export function App() {
  const [name] = useState(() => new URLSearchParams(location.search).get('user')?.trim() ?? '');
  const [data, setData] = useState<Data | null>(null);
  const [problem, setProblem] = useState('');
  const [missing, setMissing] = useState(false);
  const [session, setSession] = useState({ admin: false, user: false });
  const [askLogIn, setAskLogIn] = useState<((done: boolean) => void) | null>(null);
  const [dialog, setDialog] = useState<Dialog>(null);
  const [viewed, setViewed] = useState<Viewed | null>(null);
  const [search, setSearch] = useState('');
  const [selecting, setSelecting] = useState(false);
  const online = useOnline();
  const { toast, show } = useToast();

  const user = data?.user.id ?? '';
  const loggedIn = session.admin || session.user;
  const latest = useRef({ data, changing: 0 });

  // Older answers can arrive later, so only take newer ones
  const update = useCallback((next: Data) => {
    const current = latest.current.data;
    if (current && current.user.id === next.user.id && next.version < current.version) return;
    latest.current.data = next;
    setData(next);
    write(cacheKey(next.user.id), next);
  }, []);

  const load = useCallback(async () => {
    try {
      const next = await api.getData(name);
      update(next);
      setProblem('');
      setMissing(false);
      if (name && name !== next.user.username) history.replaceState(null, '', `/?user=${encodeURIComponent(next.user.username)}`);
      return next;
    } catch (error) {
      if ((error as ApiError).status === 404) return setMissing(true);
      setProblem((error as Error).message);
      const saved = read<Data | null>(cacheKey(name), null);
      if (saved) setData((current) => current ?? saved);
    }
  }, [name, update]);

  useEffect(() => {
    void load().then((next) => next && api.getSession(next.user.id).then(setSession, () => {}));
  }, [load]);

  // Shows changes made somewhere else
  useEffect(() => {
    const check = async () => {
      const { data: current, changing } = latest.current;
      if (document.hidden || !current || changing) return;
      const version = await api.getVersion(current.user.id).catch(() => current.version);
      if (version > current.version && !latest.current.changing) void load();
    };
    const timer = setInterval(check, 5000);
    window.addEventListener('focus', check);
    return () => {
      clearInterval(timer);
      window.removeEventListener('focus', check);
    };
  }, [load]);

  const logIn = () => (loggedIn ? Promise.resolve(true) : new Promise<boolean>((resolve) => setAskLogIn(() => resolve)));
  const answerLogIn = (done: boolean) => {
    askLogIn?.(done);
    setAskLogIn(null);
  };
  const openAfterLogIn = async (next: Dialog) => {
    if (await logIn()) setDialog(next);
  };

  // Every change goes through here
  const change = async (request: Promise<Data>): Promise<Data> => {
    latest.current.changing++;
    try {
      const next = await request;
      update(next);
      return next;
    } catch (error) {
      if ((error as ApiError).status === 401) {
        setSession({ admin: false, user: false });
        throw new Error('Your login has expired. Log in again.');
      }
      throw error;
    } finally {
      latest.current.changing--;
    }
  };
  const attempt = async (request: () => Promise<unknown>) => {
    try {
      await request();
    } catch (error) {
      show((error as Error).message);
    }
  };

  if (missing) {
    return (
      <main className="missing">
        <Banner />
        <h1>User not found</h1>
        <p>{name ? `The user "${name}" doesn't exist or has been deleted.` : 'There are no users yet. The admin can create one.'}</p>
        <a href={name ? '/' : '/admin'}>{name ? 'Home' : 'Admin'}</a>
      </main>
    );
  }
  if (!data) {
    return (
      <main className="missing">
        <Banner />
        {problem ? <LoadProblem onRetry={load}>{problem}</LoadProblem> : <p className="quiet">Loading...</p>}
      </main>
    );
  }

  const addWord = async (fields: WordFields) => {
    await change(api.addWord(user, fields));
    show(`Added "${fields.word}".`);
  };

  const editWord = async (word: Word, fields: WordFields) => {
    await change(api.editWord(user, word.id, fields));
    show(`Updated "${fields.word}".`, () =>
      attempt(async () => {
        await change(api.editWord(user, word.id, word));
        show(`"${word.word}" is back to how it was.`);
      }),
    );
  };

  const deleteWords = async (words: Word[]) => {
    await change(api.deleteWords(user, words.map((word) => word.id)));
    const what = words.length === 1 ? `"${words[0].word}"` : plural(words.length);
    show(`Deleted ${what}.`, () =>
      attempt(async () => {
        await change(api.importWords(user, { words }, 'undo'));
        show(`Restored ${what}.`);
      }),
    );
  };

  const exportCsv = (words: Word[]) => {
    if (!words.length) return show('No words to export.');
    const date = new Date().toISOString().slice(0, 10);
    api.saveFile(new Blob([toCsv(words.map((word) => word.word))], { type: 'text/csv;charset=utf-8' }), `words-${user}-${date}.csv`);
    show(`Exported ${plural(words.length)}.`);
  };

  const importWords = async (backup: object, mode: 'merge' | 'replace') => {
    const result = (await change(api.importWords(user, backup, mode))) as Data & { added: number };
    show(`Added ${plural(result.added)}.`);
  };

  const query = search.trim().toLowerCase();
  const found = data.words.filter((word) => word.word.toLowerCase().includes(query) || word.translation.toLowerCase().includes(query));
  const language = findLanguage(data.ttsLanguage);
  const close = () => setDialog(null);

  const row = (word: Word) => (
    <WordRow key={word.id} word={word} language={data.ttsLanguage} onEdit={() => openAfterLogIn({ edit: word })} onView={() => setViewed(word)} />
  );

  return (
    <>
      <Banner />
      <div className="bar">
        <div className="line">
          <Menu
            items={[
              { label: 'Refresh', onClick: () => load().then((next) => next && show('Refreshed.')) },
              null,
              { label: 'Edit words', onClick: async () => (await logIn()) && (setSearch(''), setSelecting(true)) },
              { label: 'Edit lists', onClick: () => openAfterLogIn('lists') },
              { label: 'Speech language', hint: language && `${language.flag} ${language.code.slice(0, 2).toUpperCase()}`, onClick: () => openAfterLogIn('language') },
              { label: 'Image prompt', onClick: () => openAfterLogIn('prompt') },
              { label: 'Visit other user', onClick: () => setDialog('visit') },
              null,
              { label: 'Export as CSV', onClick: () => exportCsv(data.words) },
              { label: 'Import CSV', onClick: () => openAfterLogIn('csv') },
              null,
              { label: 'Backup', onClick: async () => (await logIn()) && (show('Preparing the backup...'), await attempt(() => api.download('/export', user))) },
              { label: 'Restore backup', onClick: () => openAfterLogIn('restore') },
            ]}
          />
          <Title count={data.words.length} />
          <button type="button" className="user" onClick={() => setDialog('profile')}>
            {data.user.username}
            <Avatar user={data.user} />
          </button>
        </div>
        {!selecting && <input type="search" aria-label="Search" placeholder="Search" value={search} onChange={(e) => setSearch(e.target.value)} />}
      </div>

      <main>
        {problem && <LoadProblem onRetry={load}>{problem}</LoadProblem>}
        {selecting ? (
          <Selecting
            words={data.words}
            onMove={(from, to) => {
              const words = move(data.words, from, to);
              setData({ ...data, words });
              void attempt(() => change(api.orderWords(user, words.map((word) => word.id))).catch((error) => (setData(data), Promise.reject(error))));
            }}
            onExport={(words) => exportCsv(words.length ? words : data.words)}
            onDelete={(words) => attempt(() => deleteWords(words))}
            onLists={() => setDialog('bulk-lists')}
            onDone={() => setSelecting(false)}
          >
            {(words) =>
              dialog === 'bulk-lists' && (
                <ListsDialog
                  title={`Add ${plural(words.length)} to list`}
                  words={words}
                  lists={data.lists}
                  onCreateList={(list) => change(api.createList(user, list))}
                  onSave={async (add, remove) => {
                    await change(api.changeWordLists(user, { ids: words.map((word) => word.id), add, remove }));
                    show(`Updated the lists of ${plural(words.length)}.`);
                  }}
                  onClose={close}
                />
              )
            }
          </Selecting>
        ) : (
          <>
            <AddWord data={data} logIn={logIn} onView={setViewed} onAdd={addWord} />
            {data.words.length === 0 ? (
              <p className="none">No words yet. Add the first one above.</p>
            ) : (
              <Lists user={user}>
                {(section) => (
                  <>
                    {section('__all__', data.allListName, found.length, found.map(row), query ? 'No words found.' : 'No words yet.')}
                    {data.lists.map((list) => {
                      const words = found.filter((word) => word.lists.includes(list));
                      return section(list, list, words.length, words.map(row), query ? 'No words found.' : 'No words in this list yet. Add them with "Save to list" when you edit a word, or with "Edit words" in the menu.');
                    })}
                  </>
                )}
              </Lists>
            )}
          </>
        )}
      </main>

      {dialog === 'lists' && (
        <EditListsDialog data={data} onClose={close} onSave={(changes) => change(api.saveLists(user, changes)).then(() => show('Lists saved.'))} />
      )}
      {dialog === 'language' && (
        <LanguageDialog
          value={data.ttsLanguage}
          onClose={close}
          onSave={(ttsLanguage) => change(api.saveSettings(user, { ttsLanguage })).then(() => show(`Speech language: ${findLanguage(ttsLanguage)?.name}.`))}
        />
      )}
      {dialog === 'prompt' && (
        <PromptDialog
          title="Image prompt"
          value={data.promptTemplate}
          initial={data.defaultPromptTemplate}
          onClose={close}
          onSave={(promptTemplate) => change(api.saveSettings(user, { promptTemplate })).then(() => show('Prompt saved.'))}
        />
      )}
      {dialog === 'visit' && <VisitDialog onClose={close} />}
      {dialog === 'csv' && <CsvDialog onClose={close} onImport={importWords} />}
      {dialog === 'restore' && <RestoreDialog onClose={close} onRestore={importWords} />}
      {dialog === 'profile' && (
        <ProfileDialog
          user={data.user}
          canEdit={loggedIn}
          admin={session.admin}
          onClose={close}
          onLogIn={logIn}
          onLogOut={async () => {
            await api.logOut(user);
            setSession({ admin: false, user: false });
            setSelecting(false);
            close();
            show('Logged out.');
          }}
          onChangePassword={() => setDialog('password')}
          onSaveAvatar={(image) => change(api.saveAvatar(user, image)).then(() => show(image ? 'Picture saved.' : 'Picture removed.'))}
        />
      )}
      {dialog === 'password' && <PasswordDialog user={user} admin={session.admin} onClose={close} onDone={() => show('Password changed.')} />}
      {dialog !== null && typeof dialog === 'object' && (
        <EditDialog
          data={data}
          word={dialog.edit}
          logIn={logIn}
          onView={setViewed}
          onClose={close}
          onSave={(fields) => editWord(dialog.edit, fields)}
          onDelete={() => deleteWords([dialog.edit])}
          onCreateList={(list) => change(api.createList(user, list))}
        />
      )}
      {viewed && <ViewDialog word={viewed} language={data.ttsLanguage} onClose={() => setViewed(null)} />}
      {askLogIn && (
        <LogInDialog
          user={data.user.username}
          onDone={() => {
            setSession((current) => ({ ...current, user: true }));
            answerLogIn(true);
          }}
          onClose={() => answerLogIn(false)}
        />
      )}
      {toast}
      {!online && <div className="offline">Offline. You see the words from your last visit.</div>}
    </>
  );
}

function useOnline() {
  const [online, setOnline] = useState(navigator.onLine);
  useEffect(() => {
    const check = () => setOnline(navigator.onLine);
    window.addEventListener('online', check);
    window.addEventListener('offline', check);
    return () => {
      window.removeEventListener('online', check);
      window.removeEventListener('offline', check);
    };
  }, []);
  return online;
}

const LoadProblem = ({ children, onRetry }: { children: ReactNode; onRetry: () => void }) => (
  <Problem>
    {children}{' '}
    <button type="button" className="link" onClick={onRetry}>
      Retry
    </button>
  </Problem>
);

// Holding the title opens the admin page
function Title({ count }: { count: number }) {
  const timer = useRef(0);
  const release = () => clearTimeout(timer.current);
  useEffect(() => release, []);
  return (
    <div className="title">
      <h1
        onPointerDown={() => (timer.current = window.setTimeout(() => (location.href = '/admin'), 1000))}
        onPointerUp={release}
        onPointerLeave={release}
        onPointerCancel={release}
        onContextMenu={(e) => e.preventDefault()}
      >
        Vocabulaire
      </h1>
      <span className="quiet">{plural(count)}</span>
    </div>
  );
}

function AddWord({ data, logIn, onView, onAdd }: { data: Data; logIn: () => Promise<boolean>; onView: (word: Viewed) => void; onAdd: (fields: WordFields) => Promise<void> }) {
  const [open, setOpen] = useState(false);
  const [round, setRound] = useState(0); // a new number empties the form
  return (
    <section className={open ? 'card open' : 'card'}>
      <button type="button" className="heading" aria-expanded={open} onClick={async () => (open || (await logIn())) && setOpen(!open)}>
        <h2>Add word</h2>
      </button>
      {open && <AddForm key={round} data={data} logIn={logIn} onView={onView} onAdd={(fields) => onAdd(fields).then(() => setRound(round + 1))} />}
    </section>
  );
}

function AddForm({ data, logIn, onView, onAdd }: Parameters<typeof AddWord>[0]) {
  const word = useWord(EMPTY);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  return (
    <form
      className="content"
      onSubmit={async (e) => {
        e.preventDefault();
        if (busy || !word.result.word || !(await logIn())) return;
        setBusy(true);
        setError('');
        try {
          await onAdd(word.result);
        } catch (problem) {
          setError((problem as Error).message);
          setBusy(false);
        }
      }}
    >
      {error && <Problem>{error}</Problem>}
      <WordInputs user={data.user.id} word={word} template={data.promptTemplate} logIn={logIn} onView={onView} onBusy={setBusy} />
      <button className="button" disabled={busy}>
        Add
      </button>
    </form>
  );
}

type Section = (id: string, title: string, count: number, rows: ReactNode[], empty: string) => ReactNode;

function Lists({ user, children }: { user: string; children: (section: Section) => ReactNode }) {
  const key = `vocabulaire_lists_collapsed_${user}`;
  const [closed, setClosed] = useState(() => read<Record<string, boolean>>(key, {}));
  const toggle = (id: string) => {
    const next = { ...closed, [id]: !closed[id] };
    setClosed(next);
    write(key, next);
  };
  return children((id, title, count, rows, empty) => (
    <section key={id} className={closed[id] ? 'card' : 'card open'}>
      <button type="button" className="heading" aria-expanded={!closed[id]} onClick={() => toggle(id)}>
        <h2>{title}</h2>
        <span className="quiet">{count}</span>
      </button>
      {!closed[id] && (rows.length ? <ul>{rows}</ul> : <p className="none">{empty}</p>)}
    </section>
  ));
}

function WordRow({ word, language, onEdit, onView }: { word: Word; language: string; onEdit: () => void; onView: () => void }) {
  const [broken, setBroken] = useState('');
  const picture = word.imageUrl !== '' && word.imageUrl !== broken;
  const canView = picture || word.exampleSentences.length > 0;
  const text = (
    <>
      {picture && <img src={word.imageUrl} alt="" loading="lazy" referrerPolicy="no-referrer" onError={() => setBroken(word.imageUrl)} />}
      <span>
        <b>{word.word}</b>
        {word.translation && <span>{word.translation}</span>}
        {word.exampleSentences.length > 0 && (
          <span className="quiet">
            "{word.exampleSentences[0]}"{word.exampleSentences.length > 1 && ` (+${word.exampleSentences.length - 1} more)`}
          </span>
        )}
      </span>
    </>
  );
  return (
    <li>
      {canView ? (
        <div className="text" role="button" tabIndex={0} onClick={() => !getSelection()?.toString() && onView()} onKeyDown={(e) => e.key === 'Enter' && onView()}>
          {text}
        </div>
      ) : (
        <div className="text">{text}</div>
      )}
      <button type="button" className="round" aria-label={`Edit ${word.word}`} onClick={onEdit}>
        <Icon name="pencil" />
      </button>
      <SpeakButton text={word.word} language={language} />
    </li>
  );
}

interface SelectingProps {
  words: Word[];
  onMove: (from: number, to: number) => void;
  onExport: (words: Word[]) => void;
  onDelete: (words: Word[]) => Promise<unknown>;
  onLists: () => void;
  onDone: () => void;
  children: (selected: Word[]) => ReactNode;
}

function Selecting({ words, onMove, onExport, onDelete, onLists, onDone, children }: SelectingProps) {
  const [ids, setIds] = useState<Set<string>>(new Set());
  const [deleting, setDeleting] = useState(false);
  const sorting = useSorting(onMove);
  const selected = words.filter((word) => ids.has(word.id));
  const all = selected.length === words.length && words.length > 0;
  const count = selected.length ? ` (${selected.length})` : '';
  const toggle = (id: string) =>
    setIds((current) => {
      const next = new Set(current);
      if (!next.delete(id)) next.add(id);
      return next;
    });
  return (
    <>
      <div className="tools">
        <button type="button" className="link" onClick={() => setIds(new Set(all ? [] : words.map((word) => word.id)))}>
          {all ? 'None' : 'All'}
        </button>
        <button type="button" className="link" onClick={() => onExport(selected)}>
          Export{count}
        </button>
        <button type="button" className="link" disabled={!selected.length} onClick={onLists}>
          Add to list{count}
        </button>
        <button
          type="button"
          className="link red"
          disabled={!selected.length || deleting}
          onClick={async () => {
            setDeleting(true);
            await onDelete(selected);
            setDeleting(false);
          }}
        >
          Delete{count}
        </button>
        <button type="button" className="button" onClick={onDone}>
          Done
        </button>
      </div>
      <section className="card">
        <ul data-rows="">
          {words.map((word, index) => (
            <li key={word.id} {...sorting.row(index)}>
              <button {...sorting.handle(index, words.length)}>
                <Icon name="grip" />
              </button>
              <button type="button" role="checkbox" aria-checked={ids.has(word.id)} className="text" onClick={() => toggle(word.id)}>
                <span className="tick">
                  <Icon name="check" />
                </span>
                {word.imageUrl && <img src={word.imageUrl} alt="" loading="lazy" referrerPolicy="no-referrer" onError={(e) => (e.currentTarget.hidden = true)} />}
                <span>
                  <b>{word.word}</b>
                  {word.translation && <span>{word.translation}</span>}
                </span>
              </button>
            </li>
          ))}
        </ul>
      </section>
      {children(selected)}
    </>
  );
}
