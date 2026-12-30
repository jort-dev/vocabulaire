export const DEFAULT_LANGUAGE = 'nl-NL';

export interface Language {
  code: string;
  name: string;
  nativeName: string;
  flag: string;
  sample: string;
}

export const LANGUAGES: Language[] = [
  { code: 'nl-NL', name: 'Dutch', nativeName: 'Nederlands', flag: '🇳🇱', sample: 'Hallo, goedendag!' },
  { code: 'fr-FR', name: 'French', nativeName: 'Français', flag: '🇫🇷', sample: 'Bonjour, comment allez-vous ?' },
  { code: 'en-US', name: 'English (US)', nativeName: 'English (US)', flag: '🇺🇸', sample: 'Hello, how are you?' },
  { code: 'en-GB', name: 'English (UK)', nativeName: 'English (UK)', flag: '🇬🇧', sample: 'Good day to you!' },
  { code: 'de-DE', name: 'German', nativeName: 'Deutsch', flag: '🇩🇪', sample: 'Guten Tag, wie geht es dir?' },
  { code: 'es-ES', name: 'Spanish', nativeName: 'Español', flag: '🇪🇸', sample: '¡Hola! ¿Cómo estás?' },
  { code: 'it-IT', name: 'Italian', nativeName: 'Italiano', flag: '🇮🇹', sample: 'Ciao, buongiorno!' },
  { code: 'pt-PT', name: 'Portuguese', nativeName: 'Português', flag: '🇵🇹', sample: 'Olá, tudo bem?' },
  { code: 'sv-SE', name: 'Swedish', nativeName: 'Svenska', flag: '🇸🇪', sample: 'Hej, hur mår du?' },
  { code: 'da-DK', name: 'Danish', nativeName: 'Dansk', flag: '🇩🇰', sample: 'Hej, hvordan går det?' },
  { code: 'no-NO', name: 'Norwegian', nativeName: 'Norsk', flag: '🇳🇴', sample: 'Hei, hvordan har du det?' },
  { code: 'pl-PL', name: 'Polish', nativeName: 'Polski', flag: '🇵🇱', sample: 'Cześć, jak się masz?' },
  { code: 'ru-RU', name: 'Russian', nativeName: 'Русский', flag: '🇷🇺', sample: 'Здравствуйте!' },
  { code: 'ja-JP', name: 'Japanese', nativeName: '日本語', flag: '🇯🇵', sample: 'こんにちは！' },
  { code: 'zh-CN', name: 'Chinese (Mandarin)', nativeName: '中文', flag: '🇨🇳', sample: '你好！' },
  { code: 'ar-SA', name: 'Arabic', nativeName: 'العربية', flag: '🇸🇦', sample: 'مرحباً، كيف حالك؟' },
];

export const findLanguage = (code: string) =>
  LANGUAGES.find((language) => language.code === code) ?? LANGUAGES.find((language) => language.code.slice(0, 2) === code.slice(0, 2));
