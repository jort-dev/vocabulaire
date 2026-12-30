import { useState, type ReactNode } from 'react';
import { generateImage, type Word, type WordFields } from './api.ts';
import { droppedPicture, readPicture } from './files.ts';
import { DropBox, FileInput, Icon, Problem } from './ui.tsx';

export const EMPTY: WordFields = { word: '', translation: '', exampleSentences: [], imageUrl: '', lists: [] };

// What the form has in it. Sentences always have one empty field.
export function useWord(start: WordFields) {
  const [fields, setFields] = useState(() => ({ ...start, exampleSentences: start.exampleSentences.length ? start.exampleSentences : [''] }));
  const clean = (value: WordFields): WordFields => ({
    word: value.word.trim(),
    translation: value.translation.trim(),
    exampleSentences: value.exampleSentences.map((sentence) => sentence.trim()).filter(Boolean),
    imageUrl: value.imageUrl,
    lists: value.lists,
  });
  const result = clean(fields);
  return {
    fields,
    set: (changes: Partial<WordFields>) => setFields((current) => ({ ...current, ...changes })),
    result,
    dirty: JSON.stringify(result) !== JSON.stringify(clean(start)),
  };
}

interface Props {
  user: string;
  word: ReturnType<typeof useWord>;
  template: string;
  logIn: () => Promise<boolean>;
  onView: (word: Pick<Word, 'word' | 'imageUrl' | 'exampleSentences'>) => void;
  onBusy: (busy: boolean) => void;
  onRemovePicture?: () => void;
  children?: ReactNode;
}

export function WordInputs({ user, word: { fields, set, result }, template, logIn, onView, onBusy, onRemovePicture, children }: Props) {
  const [more, setMore] = useState(false);
  const [context, setContext] = useState('');
  const [copied, setCopied] = useState(false);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');

  const prompt = [
    template.replaceAll('{word}', () => result.word).replaceAll('{translation}', () => result.translation),
    context.trim(),
  ].filter(Boolean).join(' ');

  const choose = async (label: string, work: () => Promise<string>) => {
    if (busy || !(await logIn())) return;
    setBusy(label);
    onBusy(true);
    setError('');
    try {
      set({ imageUrl: await work() });
    } catch (problem) {
      setError((problem as Error).message);
    }
    setBusy('');
    onBusy(false);
  };
  // A drop has to be read right away: after the login window the browser has thrown it away
  const drop = (data: DataTransfer | File) => {
    const picture = data instanceof File ? readPicture(data) : droppedPicture(data);
    picture.catch(() => {});
    void choose('picture', () => picture);
  };
  const generate = () => {
    if (!result.word) return setError('Enter a word first.');
    void choose('generate', () => generateImage(user, prompt));
  };

  const setSentence = (index: number, value: string) =>
    set({ exampleSentences: fields.exampleSentences.map((old, i) => (i === index ? value : old)) });

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(prompt);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      setError("The browser doesn't allow copying.");
    }
  };

  return (
    <>
      {error && <Problem>{error}</Problem>}
      <input aria-label="Word" placeholder="Word" required value={fields.word} onChange={(e) => set({ word: e.target.value })} />
      <input aria-label="Translation" placeholder="Translation" value={fields.translation} onChange={(e) => set({ translation: e.target.value })} />
      {fields.exampleSentences.map((sentence, index, all) => (
        <div className="line" key={index}>
          <input
            aria-label={`Example sentence ${index + 1}`}
            placeholder={all.length > 1 ? `Example sentence ${index + 1}` : 'Example sentence'}
            value={sentence}
            onChange={(e) => setSentence(index, e.target.value)}
          />
          {all.length > 1 && (
            <button
              type="button"
              className="round"
              aria-label="Remove this sentence"
              onClick={() => set({ exampleSentences: all.filter((_, i) => i !== index) })}
            >
              <Icon name="close" />
            </button>
          )}
        </div>
      ))}
      <button type="button" className="link small" onClick={() => set({ exampleSentences: [...fields.exampleSentences, ''] })}>
        Add another sentence
      </button>
      {children}

      {fields.imageUrl ? (
        <div className="picture" onDragOver={(e) => e.preventDefault()} onDrop={(e) => (e.preventDefault(), drop(e.dataTransfer))}>
          <button type="button" aria-label="View the picture" onClick={() => onView(result)}>
            <img src={fields.imageUrl} alt="" referrerPolicy="no-referrer" onError={() => setError("The picture can't be loaded.")} />
          </button>
          <label className="link small">
            <FileInput accept="image/*" onFile={drop} />
            Change
          </label>
          <button type="button" className="link small red" onClick={() => (onRemovePicture ? onRemovePicture() : set({ imageUrl: '' }))}>
            Remove
          </button>
        </div>
      ) : (
        <DropBox accept="image/*" onDrop={drop}>
          {busy === 'picture' ? 'One moment...' : 'Add a picture'}
        </DropBox>
      )}

      <div className="line">
        <button type="button" className="button light" disabled={busy !== ''} onClick={generate}>
          {busy === 'generate' ? 'Generating...' : 'Generate a picture'}
        </button>
        <button type="button" className="link small" aria-expanded={more} onClick={() => setMore(!more)}>
          {more ? 'Fewer options' : 'More options'}
        </button>
      </div>
      {more && (
        <div className="line">
          <input aria-label="Extra prompt context" placeholder="Extra prompt context" value={context} onChange={(e) => setContext(e.target.value)} />
          <button type="button" className="link small" onClick={copy}>
            {copied ? 'Copied!' : 'Copy prompt'}
          </button>
        </div>
      )}
    </>
  );
}
