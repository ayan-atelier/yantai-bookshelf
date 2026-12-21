/* Lightweight zero-dependency i18n engine for Bookshelf (yantai-bookshelf). */
import { ZH_DICT } from './locales/zh.js';
import { EN_DICT } from './locales/en.js';

export const BOOKSHELF_LANGS = Object.freeze(['zh', 'en']);
export const BOOKSHELF_DICTS = Object.freeze({
    zh: ZH_DICT,
    en: EN_DICT,
});

let activeBookshelfLang = 'zh';

export function normalizeLanguagePref(raw) {
    const s = String(raw ?? '').trim().toLowerCase();
    if (s === 'zh' || s === 'zh-cn' || s === 'zh-tw' || s === 'zh-hk') return 'zh';
    if (s === 'en' || s === 'en-us' || s === 'en-gb') return 'en';
    return 'auto';
}

export function readUrlLangOverride() {
    try {
        const search = globalThis.location?.search;
        if (!search) return '';
        const params = new URLSearchParams(search);
        const val = String(params.get('jdb_lang') || '').trim().toLowerCase();
        if (val === 'en' || val === 'zh') return val;
    } catch {
        // ignore
    }
    return '';
}

export function detectHostLocale() {
    try {
        const stLang = globalThis.localStorage?.getItem?.('language');
        if (stLang && String(stLang).trim()) {
            return String(stLang).trim().toLowerCase();
        }
    } catch {
        // ignore
    }
    try {
        const navLang = globalThis.navigator?.language || globalThis.navigator?.userLanguage;
        if (navLang && String(navLang).trim()) {
            return String(navLang).trim().toLowerCase();
        }
    } catch {
        // ignore
    }
    return 'en';
}

export function resolveLanguage(pref = 'auto', { hostLocale, ignoreUrlOverride = false } = {}) {
    if (!ignoreUrlOverride) {
        const urlLang = readUrlLangOverride();
        if (urlLang === 'zh' || urlLang === 'en') return urlLang;
    }
    const normalized = normalizeLanguagePref(pref);
    if (normalized === 'zh' || normalized === 'en') return normalized;
    const locale = String(hostLocale !== undefined ? hostLocale : detectHostLocale()).trim().toLowerCase();
    return /^(zh|yue|wuu)(?:$|[-_])/i.test(locale) ? 'zh' : 'en';
}

export function syncActiveLang(pref = 'auto', options = {}) {
    activeBookshelfLang = resolveLanguage(pref, options);
    try {
        if (typeof document !== 'undefined' && document.documentElement) {
            document.documentElement.dataset.jdLang = activeBookshelfLang;
        }
    } catch {
        // ignore
    }
    return activeBookshelfLang;
}

export function getActiveLang() {
    return activeBookshelfLang;
}

export function isEn(langOverride) {
    return (langOverride || activeBookshelfLang) === 'en';
}

export function interpolate(template, params = {}) {
    return String(template ?? '').replace(/\{([a-zA-Z0-9_]+)(?:\|([^|{}]*)\|([^{}]*))?\}/g, (_match, key, singular, plural) => {
        const val = params?.[key];
        if (singular !== undefined && plural !== undefined) {
            return Number(val) === 1 ? singular : plural;
        }
        return val !== undefined && val !== null ? String(val) : '';
    });
}

export function t(key, params = {}, langOverride) {
    const lang = langOverride === 'zh' || langOverride === 'en' ? langOverride : activeBookshelfLang;
    const dict = BOOKSHELF_DICTS[lang] || BOOKSHELF_DICTS.en;
    const raw = Object.hasOwn(dict, key)
        ? dict[key]
        : (Object.hasOwn(BOOKSHELF_DICTS.en, key) ? BOOKSHELF_DICTS.en[key] : (Object.hasOwn(BOOKSHELF_DICTS.zh, key) ? BOOKSHELF_DICTS.zh[key] : key));
    return interpolate(raw, params);
}
