import { useCallback, useEffect, useState } from 'react';
import * as api from './api.ts';
import { ApiError, type AdminData, type AdminUser } from './api.ts';
import { PromptDialog, RestoreDialog } from './dialogs.tsx';
import { Avatar, Banner, Modal, Password, Problem, useToast } from './ui.tsx';

type Dialog = 'new' | 'password' | 'prompt' | 'restore' | { edit: AdminUser } | { remove: AdminUser } | null;

export function Admin() {
  const [loggedIn, setLoggedIn] = useState(api.adminToken() !== null);
  const [data, setData] = useState<AdminData | null>(null);
  const [problem, setProblem] = useState('');
  const [dialog, setDialog] = useState<Dialog>(null);
  const { toast, show } = useToast();

  const load = useCallback(async () => {
    try {
      setData(await api.getAdminData());
      setProblem('');
    } catch (error) {
      if ((error as ApiError).status === 401) {
        api.setAdminToken();
        setLoggedIn(false);
      } else setProblem((error as Error).message);
    }
  }, []);
  useEffect(() => {
    document.title = 'Admin - Vocabulaire';
    if (loggedIn) void load();
  }, [loggedIn, load]);

  if (!loggedIn) return <LogIn onDone={() => setLoggedIn(true)} />;

  const close = () => setDialog(null);
  const done = async (work: Promise<unknown>, message: string) => {
    await work;
    await load();
    show(message);
  };
  const attempt = (work: Promise<unknown>) => work.catch((error: Error) => show(error.message));

  return (
    <>
      <Banner />
      <main>
        <div className="line">
          <h1>Admin</h1>
          <span className="space" />
          <a href="/">Home</a>
          <button
            type="button"
            className="link"
            onClick={async () => {
              await api.logOut();
              setLoggedIn(false);
              setData(null);
            }}
          >
            Log out
          </button>
        </div>
        {problem && <Problem>{problem}</Problem>}
        {!data ? (
          <p className="quiet">{problem ? '' : 'Loading...'}</p>
        ) : (
          <>
            <section className="card open">
              <div className="heading">
                <h2>Users</h2>
                <button type="button" className="button" onClick={() => setDialog('new')}>
                  Create user
                </button>
              </div>
              {data.users.length === 0 && <p className="none">No users yet.</p>}
              <ul>
                {data.users.map((user) => (
                  <li key={user.id} className="account">
                    <Avatar user={user} />
                    <a href={`/?user=${encodeURIComponent(user.username)}`}>{user.username}</a>
                    <span className="quiet">
                      {user.wordCount} {user.wordCount === 1 ? 'word' : 'words'}
                      {user.isPrimary && ', primary'}
                      {!user.hasPassword && ', no password'}
                    </span>
                    <span className="space" />
                    {!user.isPrimary && (
                      <button type="button" className="link small" onClick={() => attempt(done(api.makePrimary(user.id), `${user.username} is now the primary user.`))}>
                        Make primary
                      </button>
                    )}
                    <button type="button" className="link small" onClick={() => setDialog({ edit: user })}>
                      Edit
                    </button>
                    {!user.isPrimary && (
                      <button type="button" className="link small red" onClick={() => setDialog({ remove: user })}>
                        Delete
                      </button>
                    )}
                  </li>
                ))}
              </ul>
            </section>
            <section className="card options">
              <button type="button" onClick={() => attempt(api.download('/admin/backup'))}>
                Backup everything
              </button>
              <button type="button" onClick={() => setDialog('restore')}>
                Restore backup
              </button>
              <button type="button" onClick={() => setDialog('prompt')}>
                Default image prompt
              </button>
              <button type="button" onClick={() => setDialog('password')}>
                Change admin password
              </button>
            </section>
          </>
        )}
      </main>

      {dialog === 'new' && (
        <UserDialog title="Create user" submit="Create" onClose={close} onSave={(name, password) => done(api.createUser(name, password), `User "${name}" created.`)} />
      )}
      {dialog === 'password' && <AdminPassword onClose={close} onSave={(password) => done(api.changeAdminPassword(password), 'Admin password changed.')} />}
      {dialog === 'prompt' && data && (
        <PromptDialog
          title="Default image prompt"
          value={data.promptTemplate}
          initial={data.builtInPromptTemplate}
          onClose={close}
          onSave={(prompt) => done(api.saveDefaultPrompt(prompt), 'Prompt saved.')}
        />
      )}
      {dialog === 'restore' && (
        <RestoreDialog full onClose={close} onRestore={async (backup, mode) => {
          const message = await api.restoreAll(backup, mode);
          await load();
          show(message);
        }} />
      )}
      {dialog && typeof dialog === 'object' && 'edit' in dialog && (
        <UserDialog
          title={`Edit ${dialog.edit.username}`}
          submit="Save"
          user={dialog.edit}
          onClose={close}
          onSave={(name, password) => done(api.editUser(dialog.edit.id, name, password), `User "${name}" saved.`)}
        />
      )}
      {dialog && typeof dialog === 'object' && 'remove' in dialog && (
        <Modal
          title="Delete user"
          submit="Delete"
          danger
          onClose={close}
          onSubmit={() => done(api.deleteUser(dialog.remove.id), `User "${dialog.remove.username}" deleted.`)}
        >
          <p>
            Delete <b>{dialog.remove.username}</b> and all {dialog.remove.wordCount} of their words? This can't be undone.
          </p>
        </Modal>
      )}
      {toast}
    </>
  );
}

function LogIn({ onDone }: { onDone: () => void }) {
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  return (
    <>
      <Banner />
      <main className="login">
        <h1>Admin</h1>
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            setBusy(true);
            setError('');
            try {
              await api.adminLogIn(password);
              onDone();
            } catch (problem) {
              setError((problem as Error).message);
              setBusy(false);
            }
          }}
        >
          {error && <Problem>{error}</Problem>}
          <Password label="Password" current value={password} onChange={setPassword} />
          <div className="line">
            <a href="/">Home</a>
            <span className="space" />
            <button className="button" disabled={busy || !password.trim()}>
              Log in
            </button>
          </div>
        </form>
      </main>
    </>
  );
}

interface UserProps {
  title: string;
  submit: string;
  user?: AdminUser;
  onSave: (name: string, password: string) => Promise<unknown>;
  onClose: () => void;
}

function UserDialog({ title, submit, user, onSave, onClose }: UserProps) {
  const [name, setName] = useState(user?.username ?? '');
  const [password, setPassword] = useState('');
  return (
    <Modal
      title={title}
      submit={submit}
      ready={name.trim() !== '' && (user !== undefined || password.trim() !== '')}
      dirty={name !== (user?.username ?? '') || password !== ''}
      onClose={onClose}
      onSubmit={() => onSave(name.trim(), password)}
    >
      <label>
        Username
        <input value={name} maxLength={60} autoCapitalize="none" autoComplete="off" onChange={(e) => setName(e.target.value)} />
      </label>
      <Password label={user ? 'New password (empty: keep the old one)' : 'Password'} value={password} onChange={setPassword} />
    </Modal>
  );
}

function AdminPassword({ onSave, onClose }: { onSave: (password: string) => Promise<unknown>; onClose: () => void }) {
  const [password, setPassword] = useState('');
  return (
    <Modal title="Change admin password" ready={password.trim() !== ''} dirty={password !== ''} onClose={onClose} onSubmit={() => onSave(password)}>
      <Password label="New password" value={password} onChange={setPassword} />
    </Modal>
  );
}
