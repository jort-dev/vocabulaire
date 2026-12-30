import { useEffect, useState } from 'react';
import { changePassword, type Data, type ListChanges, logIn, type User, type Word, type WordFields } from './api.ts';
import { parseCsv, readPicture } from './files.ts';
import { DEFAULT_LANGUAGE, findLanguage, LANGUAGES } from './languages.ts';
import { speak, stopSpeaking } from './speech.ts';
import { read, write } from './storage.ts';
import { Avatar, DropBox, FileInput, Icon, Modal, move, Password, Problem, useSorting } from './ui.tsx';
import { useWord, WordInputs } from './WordForm.tsx';

interface Closable {
  onClose: () => void;
}

export function LogInDialog({ user, onDone, onClose }: Closable & { user: string; onDone: () => void }) {
  const [password, setPassword] = useState('');
  return (
    <Modal title={`Log in as ${user}`} submit="Log in" ready={password.trim() !== ''} onClose={onClose} onSubmit={() => logIn(user, password).then(onDone)}>
      <Password label="Password" current value={password} onChange={setPassword} />
    </Modal>
  );
}

export function PasswordDialog({ user, admin, onDone, onClose }: Closable & { user: string; admin: boolean; onDone: () => void }) {
  const [current, setCurrent] = useState('');
  const [password, setPassword] = useState('');
  return (
    <Modal
      title="Change password"
      dirty={current + password !== ''}
      ready={password.trim() !== '' && (admin || current.trim() !== '')}
      onClose={onClose}
      onSubmit={() => changePassword(user, password, current).then(onDone)}
    >
      {!admin && <Password label="Current password" current value={current} onChange={setCurrent} />}
      <Password label="New password" value={password} onChange={setPassword} />
    </Modal>
  );
}

interface EditProps extends Closable {
  data: Data;
  word: Word;
  logIn: () => Promise<boolean>;
  onView: (word: Pick<Word, 'word' | 'imageUrl' | 'exampleSentences'>) => void;
  onSave: (fields: WordFields) => Promise<unknown>;
  onDelete: () => Promise<unknown>;
  onCreateList: (name: string) => Promise<unknown>;
}

export function EditDialog({ data, word, logIn, onView, onSave, onDelete, onCreateList, onClose }: EditProps) {
  const form = useWord(word);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [choosing, setChoosing] = useState(false);
  const { lists } = form.fields;

  const now = async (work: () => Promise<unknown>) => {
    setBusy(true);
    setError('');
    try {
      await work();
      onClose();
    } catch (problem) {
      setError((problem as Error).message);
      setBusy(false);
    }
  };
  // Saved right away, because there's an undo. A picture that wasn't saved yet just disappears.
  const removePicture = () =>
    word.imageUrl && form.fields.imageUrl === word.imageUrl
      ? void now(() => onSave({ ...form.result, word: form.result.word || word.word, imageUrl: '' }))
      : form.set({ imageUrl: word.imageUrl });

  return (
    <>
      <Modal
        title="Edit word"
        dirty={form.dirty || busy}
        ready={!busy}
        onClose={onClose}
        onSubmit={async () => form.dirty && (await onSave(form.result))}
        left={
          <button type="button" className="link red" disabled={busy} onClick={() => now(onDelete)}>
            Delete word
          </button>
        }
      >
        {error && <Problem>{error}</Problem>}
        <WordInputs user={data.user.id} word={form} template={data.promptTemplate} logIn={logIn} onView={onView} onBusy={setBusy} onRemovePicture={removePicture}>
          <div className="chips">
            {lists.map((name) => (
              <span key={name}>
                {name}
                <button type="button" aria-label={`Remove from ${name}`} onClick={() => form.set({ lists: lists.filter((other) => other !== name) })}>
                  <Icon name="close" />
                </button>
              </span>
            ))}
            <button type="button" className="link small" onClick={() => setChoosing(true)}>
              Save to list
            </button>
          </div>
        </WordInputs>
      </Modal>
      {choosing && (
        <ListsDialog
          title="Save to list"
          words={[{ lists }]}
          lists={data.lists}
          onCreateList={onCreateList}
          onClose={() => setChoosing(false)}
          onSave={async (add, remove) => form.set({ lists: [...lists.filter((name) => !remove.includes(name)), ...add] })}
        />
      )}
    </>
  );
}

interface ListsProps extends Closable {
  title: string;
  words: Pick<Word, 'lists'>[];
  lists: string[];
  onCreateList: (name: string) => Promise<unknown>;
  onSave: (add: string[], remove: string[]) => Promise<unknown>;
}

// For more words at once, a list can also be "some": those stay as they are until it's clicked
export function ListsDialog({ title, words, lists, onCreateList, onSave, onClose }: ListsProps) {
  const [start] = useState(() => (name: string) => {
    const count = words.filter((word) => word.lists.includes(name)).length;
    return count === 0 ? 'false' : count === words.length ? 'true' : 'mixed';
  });
  const [changes, setChanges] = useState<Record<string, 'true' | 'false'>>({});
  const [name, setName] = useState('');
  const [error, setError] = useState('');
  const state = (list: string) => changes[list] ?? start(list);
  const changed = Object.keys(changes).filter((list) => changes[list] !== start(list));

  const create = async () => {
    try {
      const list = name.trim();
      setError('');
      if (!list) return;
      await onCreateList(list);
      const existing = lists.find((other) => other.toLowerCase() === list.toLowerCase());
      setChanges({ ...changes, [existing ?? list]: 'true' });
      setName('');
    } catch (problem) {
      setError((problem as Error).message);
    }
  };

  return (
    <Modal
      title={title}
      dirty={changed.length > 0 || name !== ''}
      onClose={onClose}
      onSubmit={async () =>
        changed.length > 0 &&
        (await onSave(changed.filter((list) => changes[list] === 'true'), changed.filter((list) => changes[list] === 'false')))
      }
    >
      {error && <Problem>{error}</Problem>}
      {lists.length === 0 && <p className="quiet">No lists yet. Create the first one here.</p>}
      <div className="options">
        {lists.map((list) => (
          <button
            key={list}
            type="button"
            role="checkbox"
            aria-checked={state(list)}
            onClick={() => setChanges({ ...changes, [list]: state(list) === 'true' ? 'false' : 'true' })}
          >
            <span className="tick">
              <Icon name="check" />
            </span>
            {list}
          </button>
        ))}
      </div>
      <div className="line">
        <input
          aria-label="New list"
          placeholder="New list"
          maxLength={60}
          value={name}
          onChange={(e) => setName(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && (e.preventDefault(), void create())}
        />
        <button type="button" className="button light" disabled={!name.trim()} onClick={create}>
          Create
        </button>
      </div>
    </Modal>
  );
}

export function EditListsDialog({ data, onSave, onClose }: Closable & { data: Data; onSave: (changes: ListChanges) => Promise<unknown> }) {
  const [start] = useState(() => data.lists.map((name, id) => ({ id, old: name, name })));
  const [main, setMain] = useState(data.allListName);
  const [items, setItems] = useState(start);
  const [added, setAdded] = useState('');
  const [deleting, setDeleting] = useState<number | null>(null);
  const [error, setError] = useState('');
  const sorting = useSorting((from, to) => setItems((current) => move(current, from, to)));
  const dirty = main.trim() !== data.allListName || JSON.stringify(items) !== JSON.stringify(start);

  const problemWith = (names: string[]) => {
    const seen = new Set([main.trim().toLowerCase(), 'all']);
    for (const name of names.map((value) => value.trim())) {
      if (!name) return 'A list needs a name.';
      if (seen.has(name.toLowerCase())) return `The name "${name}" is already used.`;
      seen.add(name.toLowerCase());
    }
    return main.trim() ? '' : 'The main list needs a name.';
  };

  const add = () => {
    const problem = problemWith([...items.map((item) => item.name), added]);
    setError(problem);
    if (problem) return;
    setItems([...items, { id: Date.now(), old: '', name: added.trim() }]);
    setAdded('');
  };

  const save = async () => {
    const problem = problemWith(items.map((item) => item.name));
    if (problem) throw new Error(problem);
    if (!dirty) return;
    await onSave({
      lists: items.map((item) => item.name.trim()),
      allListName: main.trim(),
      renamed: Object.fromEntries(items.filter((item) => item.old && item.old !== item.name.trim()).map((item) => [item.old, item.name.trim()])),
      removed: data.lists.filter((name) => !items.some((item) => item.old === name)),
    });
  };

  return (
    <Modal title="Edit lists" dirty={dirty || added !== ''} onClose={onClose} onSubmit={save}>
      {error && <Problem>{error}</Problem>}
      <label>
        Main list
        <input value={main} maxLength={60} onChange={(e) => setMain(e.target.value)} />
      </label>
      <h3>My lists</h3>
      <div data-rows="">
        {items.length === 0 && <p className="quiet">No lists yet.</p>}
        {items.map((item, index) => (
          <div key={item.id} {...sorting.row(index)}>
            {deleting === item.id ? (
              <div className="line">
                <span className="fill">
                  Delete "{item.name}"? The words stay in {main}.
                </span>
                <button type="button" className="link small" onClick={() => setDeleting(null)}>
                  Cancel
                </button>
                <button type="button" className="link small red" onClick={() => setItems(items.filter((other) => other !== item))}>
                  Delete
                </button>
              </div>
            ) : (
              <div className="line">
                <button {...sorting.handle(index, items.length)}>
                  <Icon name="grip" />
                </button>
                <input
                  aria-label={`Name of ${item.old || item.name}`}
                  value={item.name}
                  maxLength={60}
                  onChange={(e) => setItems(items.map((other) => (other === item ? { ...item, name: e.target.value } : other)))}
                />
                <button type="button" className="round" aria-label={`Delete ${item.name}`} onClick={() => setDeleting(item.id)}>
                  <Icon name="trash" />
                </button>
              </div>
            )}
          </div>
        ))}
      </div>
      <div className="line">
        <input
          aria-label="New list"
          placeholder="New list"
          maxLength={60}
          value={added}
          onChange={(e) => setAdded(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && (e.preventDefault(), add())}
        />
        <button type="button" className="button light" disabled={!added.trim()} onClick={add}>
          Add
        </button>
      </div>
    </Modal>
  );
}

export function PromptDialog({ title, value, initial, onSave, onClose }: Closable & { title: string; value: string; initial: string; onSave: (prompt: string) => Promise<unknown> }) {
  const [prompt, setPrompt] = useState(value);
  const dirty = prompt.trim() !== value;
  const save = async () => {
    if (!dirty) return;
    if (!prompt.includes('{word}')) throw new Error('The prompt needs {word} somewhere, for the word itself.');
    await onSave(prompt.trim());
  };
  return (
    <Modal
      title={title}
      dirty={dirty}
      onClose={onClose}
      onSubmit={save}
      left={
        <button type="button" className="link" onClick={() => setPrompt(initial)}>
          Reset
        </button>
      }
    >
      <textarea aria-label="Prompt" rows={5} value={prompt} onChange={(e) => setPrompt(e.target.value)} />
      <p className="quiet">
        <code>{'{word}'}</code> and <code>{'{translation}'}</code> are replaced by the word and its translation.
      </p>
    </Modal>
  );
}

export function LanguageDialog({ value, onSave, onClose }: Closable & { value: string; onSave: (language: string) => Promise<unknown> }) {
  const [code, setCode] = useState(findLanguage(value)?.code ?? value);
  const [search, setSearch] = useState('');
  const [testing, setTesting] = useState('');
  useEffect(() => stopSpeaking, []);
  const query = search.trim().toLowerCase();
  const found = LANGUAGES.filter((language) => `${language.name} ${language.nativeName} ${language.code}`.toLowerCase().includes(query));
  const test = async (language: (typeof LANGUAGES)[number]) => {
    setTesting(language.code);
    await speak(language.sample, language.code);
    setTesting((current) => (current === language.code ? '' : current));
  };
  return (
    <Modal
      title="Speech language"
      dirty={code !== (findLanguage(value)?.code ?? value)}
      onClose={onClose}
      onSubmit={async () => code !== value && (await onSave(code))}
      left={
        <button type="button" className="link" onClick={() => setCode(DEFAULT_LANGUAGE)}>
          Reset
        </button>
      }
    >
      <input
        type="search"
        aria-label="Search languages"
        placeholder="Search languages"
        value={search}
        onChange={(e) => setSearch(e.target.value)}
        onKeyDown={(e) => e.key === 'Enter' && e.preventDefault()}
      />
      <div className="options tall" role="radiogroup">
        {found.length === 0 && <p className="quiet">No languages found.</p>}
        {found.map((language) => (
          <div className="line" key={language.code}>
            <button type="button" role="radio" aria-checked={code === language.code} onClick={() => setCode(language.code)}>
              <span className="tick">
                <Icon name="check" />
              </span>
              <span>
                {language.flag} {language.name} <span className="quiet">{language.nativeName}</span>
              </span>
            </button>
            <button type="button" className={testing === language.code ? 'round busy' : 'round'} aria-label={`Test ${language.name}`} onClick={() => test(language)}>
              <Icon name="speaker" />
            </button>
          </div>
        ))}
      </div>
    </Modal>
  );
}

type Mode = 'merge' | 'replace';

function ModeChoice({ mode, onChange, everything }: { mode: Mode; onChange: (mode: Mode) => void; everything: string }) {
  return (
    <div className="options" role="radiogroup">
      {(['merge', 'replace'] as const).map((value) => (
        <button key={value} type="button" role="radio" aria-checked={mode === value} onClick={() => onChange(value)}>
          <span className="tick">
            <Icon name="check" />
          </span>
          {value === 'merge' ? 'Only add words that are not there yet' : everything}
        </button>
      ))}
    </div>
  );
}

export function CsvDialog({ onImport, onClose }: Closable & { onImport: (backup: { words: { word: string }[] }, mode: Mode) => Promise<unknown> }) {
  const [file, setFile] = useState<{ name: string; words: string[] } | null>(null);
  const [mode, setMode] = useState<Mode>('merge');
  const [error, setError] = useState('');
  const choose = async (data: DataTransfer | File) => {
    const chosen = data instanceof File ? data : data.files[0];
    if (!chosen) return;
    const words = parseCsv(await chosen.text());
    setError(words.length ? '' : 'No words found in this file.');
    setFile(words.length ? { name: chosen.name, words } : null);
  };
  return (
    <Modal
      title="Import CSV"
      submit="Import"
      dirty={file !== null}
      ready={file !== null}
      onClose={onClose}
      onSubmit={() => onImport({ words: file!.words.map((word) => ({ word })) }, mode)}
    >
      {error && <Problem>{error}</Problem>}
      <DropBox accept=".csv,text/csv,text/plain" onDrop={choose}>
        {file ? `${file.name}: ${file.words.length} words` : 'Choose or drop a CSV file'}
      </DropBox>
      <ModeChoice mode={mode} onChange={setMode} everything="Replace all words" />
    </Modal>
  );
}

export function RestoreDialog({ full = false, onRestore, onClose }: Closable & { full?: boolean; onRestore: (backup: object, mode: Mode) => Promise<unknown> }) {
  const [file, setFile] = useState<{ name: string; backup: { words: Partial<Word>[]; users?: unknown[] } } | null>(null);
  const [mode, setMode] = useState<Mode>('merge');
  const [error, setError] = useState('');
  const choose = async (data: DataTransfer | File) => {
    const chosen = data instanceof File ? data : data.files[0];
    if (!chosen) return;
    setFile(null);
    try {
      const content = JSON.parse(await chosen.text());
      const backup = Array.isArray(content) ? { words: content } : content;
      if (!Array.isArray(backup?.words) || !backup.words.some((word: Partial<Word>) => word?.word)) throw new Error();
      setFile({ name: chosen.name, backup });
      setError('');
    } catch {
      setError('This is not a backup with words.');
    }
  };
  const words = file?.backup.words;
  return (
    <Modal
      title="Restore backup"
      submit="Restore"
      dirty={file !== null}
      ready={file !== null}
      onClose={onClose}
      onSubmit={() => onRestore(file!.backup, mode)}
    >
      {error && <Problem>{error}</Problem>}
      <DropBox accept=".json,application/json" onDrop={choose}>
        {file ? file.name : 'Choose or drop a backup'}
      </DropBox>
      {words && (
        <p className="quiet">
          {words.length} words, {words.filter((word) => word?.imageUrl).length} with a picture
          {file!.backup.users && `, ${file!.backup.users.length} users`}
        </p>
      )}
      <ModeChoice mode={mode} onChange={setMode} everything={full ? 'Replace all words of all users' : 'Replace all words'} />
    </Modal>
  );
}

const RECENT = 'vocabulaire_recent_searches';

export function VisitDialog({ onClose }: Closable) {
  const [name, setName] = useState('');
  const recent = read<string[]>(RECENT, []);
  const visit = (user: string) => {
    write(RECENT, [user, ...recent.filter((other) => other.toLowerCase() !== user.toLowerCase())].slice(0, 3));
    location.href = `/?user=${encodeURIComponent(user)}`;
    return new Promise(() => {}); // until the page is gone
  };
  return (
    <Modal title="Visit other user" submit="Visit" ready={name.trim() !== ''} dirty={name.trim() !== ''} onClose={onClose} onSubmit={() => visit(name.trim())}>
      <input aria-label="Username" placeholder="Username" autoCapitalize="none" value={name} onChange={(e) => setName(e.target.value)} />
      {recent.length > 0 && (
        <p className="line quiet">
          Recent:
          {recent.map((user) => (
            <button key={user} type="button" className="link" onClick={() => setName(user)}>
              {user}
            </button>
          ))}
        </p>
      )}
    </Modal>
  );
}

interface ProfileProps extends Closable {
  user: User;
  canEdit: boolean;
  admin: boolean;
  onLogIn?: () => void;
  onLogOut: () => void;
  onChangePassword?: () => void;
  onSaveAvatar: (image: string | null) => Promise<unknown>;
}

export function ProfileDialog({ user, canEdit, admin, onLogIn, onLogOut, onChangePassword, onSaveAvatar, onClose }: ProfileProps) {
  const [preview, setPreview] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [shared, setShared] = useState(false);

  const attempt = async (work: () => Promise<unknown>) => {
    setBusy(true);
    setError('');
    try {
      await work();
    } catch (problem) {
      setError((problem as Error).message);
    }
    setBusy(false);
  };
  const choose = (data: DataTransfer | File) =>
    attempt(async () => {
      const file = data instanceof File ? data : data.files[0];
      if (canEdit && file) setPreview(await readPicture(file, 640));
    });
  const share = async () => {
    const url = `${location.origin}/?user=${encodeURIComponent(user.username)}`;
    if (navigator.share) {
      const result = await navigator.share({ title: `${user.username} - Vocabulaire`, url }).catch((problem) => problem);
      if (!(result instanceof Error) || result.name === 'AbortError') return;
    }
    await attempt(() => navigator.clipboard.writeText(url).then(() => setShared(true)));
    setTimeout(() => setShared(false), 2000);
  };

  return (
    <Modal title={admin ? `${user.username} (admin)` : user.username} dirty={preview !== null} onClose={onClose}>
      {error && <Problem>{error}</Problem>}
      <div className="profile" onDragOver={(e) => e.preventDefault()} onDrop={(e) => (e.preventDefault(), void choose(e.dataTransfer))}>
        <Avatar user={{ ...user, avatarUrl: preview ?? user.avatarUrl }} />
        {preview ? (
          <div className="line">
            <button type="button" className="button" disabled={busy} onClick={() => attempt(() => onSaveAvatar(preview).then(() => setPreview(null)))}>
              Save
            </button>
            <button type="button" className="link" disabled={busy} onClick={() => setPreview(null)}>
              Cancel
            </button>
          </div>
        ) : (
          canEdit && (
            <div className="line">
              <label className="link">
                <FileInput accept="image/*" onFile={choose} />
                {user.avatarUrl ? 'Change picture' : 'Add a picture'}
              </label>
              {user.avatarUrl && (
                <button type="button" className="link red" disabled={busy} onClick={() => attempt(() => onSaveAvatar(null))}>
                  Remove
                </button>
              )}
            </div>
          )
        )}
      </div>
      <div className="options">
        {canEdit && onChangePassword && (
          <button type="button" onClick={onChangePassword}>
            Change password
          </button>
        )}
        {!canEdit && onLogIn && (
          <button type="button" onClick={onLogIn}>
            Log in
          </button>
        )}
        <button type="button" onClick={share}>
          {shared ? 'Link copied!' : 'Share profile'}
        </button>
        {canEdit && (
          <button type="button" onClick={onLogOut}>
            Log out
          </button>
        )}
      </div>
    </Modal>
  );
}

export function ViewDialog({ word, language, onClose }: Closable & { word: Pick<Word, 'word' | 'imageUrl' | 'exampleSentences'>; language: string }) {
  return (
    <Modal title={word.word || 'Picture'} onClose={onClose}>
      {word.imageUrl && <img className="large" src={word.imageUrl} alt={word.word} referrerPolicy="no-referrer" />}
      {[word.word, ...word.exampleSentences].filter(Boolean).map((text, index) => (
        <div className="line" key={index}>
          <SpeakButton text={text} language={language} />
          {index === 0 && text === word.word ? <b>{text}</b> : <span>"{text}"</span>}
        </div>
      ))}
    </Modal>
  );
}

export function SpeakButton({ text, language }: { text: string; language: string }) {
  const [busy, setBusy] = useState(false);
  return (
    <button
      type="button"
      className={busy ? 'round busy' : 'round'}
      aria-label={`Pronounce ${text}`}
      disabled={busy}
      onClick={async () => {
        setBusy(true);
        await speak(text, language);
        setBusy(false);
      }}
    >
      <Icon name="speaker" />
    </button>
  );
}
