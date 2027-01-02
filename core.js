/* Presentation helpers and native chat entrypoints. No generation requests. */
import { t, getActiveLang } from './i18n.js';
// Legacy storage namespace kept for upgrades from the original 静读 build.
// The user-facing product name is 砚台; changing this key would reset shelves.
export const MODULE = 'jingdu_bookshelf';
export const DEFAULT_CROP = Object.freeze({ x: 50, y: 25 });
export const DEFAULT_APPEARANCE = Object.freeze({
    desktopCols: 0, // 0 = 自动(3~4列) | 3 | 4 | 5 | 6
    mobileCols: 2, // 2(默认) | 3(小图紧凑)
    coverRatio: '3:4', // '3:4' | '1:1'
    cardRadius: 5, // 0 | 5 | 10 | 16
    toolStyle: 'pill', // 'pill'(半透圆底) | 'bare'(极简无底) | 'mini'(小巧无底)
    showPin: true,
    showFavorite: true,
    showCrop: false,
    showGallery: false,
    showSaveCount: true,
    showTags: true,
    showBottomBar: true,
    directOpenLatest: false,
    floatNewImports: false,
});
const DESKTOP_COLS_ALLOWED = new Set([0, 3, 4, 5, 6]);
const MOBILE_COLS_ALLOWED = new Set([2, 3]);
const COVER_RATIOS_ALLOWED = new Set(['3:4', '1:1']);
const CARD_RADIUS_ALLOWED = new Set([0, 5, 10, 16]);
const TOOL_STYLES_ALLOWED = new Set(['pill', 'bare', 'mini']);
export function normalizeAppearance(raw = {}) {
    const src = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
    const dCols = Number(src.desktopCols);
    const mCols = Number(src.mobileCols);
    const rad = Number(src.cardRadius);
    const pickBool = (val, fallback) => (typeof val === 'boolean' ? val : fallback);
    return {
        desktopCols: DESKTOP_COLS_ALLOWED.has(dCols) ? dCols : DEFAULT_APPEARANCE.desktopCols,
        mobileCols: MOBILE_COLS_ALLOWED.has(mCols) ? mCols : DEFAULT_APPEARANCE.mobileCols,
        coverRatio: COVER_RATIOS_ALLOWED.has(src.coverRatio) ? src.coverRatio : DEFAULT_APPEARANCE.coverRatio,
        cardRadius: CARD_RADIUS_ALLOWED.has(rad) ? rad : DEFAULT_APPEARANCE.cardRadius,
        toolStyle: TOOL_STYLES_ALLOWED.has(src.toolStyle) ? src.toolStyle : DEFAULT_APPEARANCE.toolStyle,
        showPin: pickBool(src.showPin, DEFAULT_APPEARANCE.showPin),
        showFavorite: pickBool(src.showFavorite, DEFAULT_APPEARANCE.showFavorite),
        showCrop: pickBool(src.showCrop, DEFAULT_APPEARANCE.showCrop),
        showGallery: pickBool(src.showGallery, DEFAULT_APPEARANCE.showGallery),
        showSaveCount: pickBool(src.showSaveCount, DEFAULT_APPEARANCE.showSaveCount),
        showTags: pickBool(src.showTags, DEFAULT_APPEARANCE.showTags),
        showBottomBar: pickBool(src.showBottomBar, DEFAULT_APPEARANCE.showBottomBar),
        directOpenLatest: pickBool(src.directOpenLatest, DEFAULT_APPEARANCE.directOpenLatest),
        floatNewImports: pickBool(src.floatNewImports, DEFAULT_APPEARANCE.floatNewImports),
    };
}
export const TAG_SCOPE_PREFIX = 'tag:';
export const NO_TAGS = '__yantai_no_tags__';
export const tagScope = tag => `${TAG_SCOPE_PREFIX}${encodeURIComponent(String(tag))}`;
export const isTagScope = scope => typeof scope === 'string' && scope.startsWith(TAG_SCOPE_PREFIX);
export const tagFromScope = scope => {
    if (!isTagScope(scope)) return '';
    try { return decodeURIComponent(scope.slice(TAG_SCOPE_PREFIX.length)); } catch { return ''; }
};
export const fileStem = name => String(name ?? '').replace(/\.jsonl$/i, '');
export const avatarStem = name => String(name ?? '').trim().replace(/\.[^/.]+$/, '');
export const entityKey = (kind, id) => `${kind}:${id}`;
export const aliasKey = (key, name) => JSON.stringify([key, fileStem(name)]);
export const bounded = (value, fallback = 50) => Number.isFinite(Number(value)) ? Math.max(0, Math.min(100, Number(value))) : fallback;
export const SORT_OPTION_IDS = Object.freeze(['recent', 'chatSize', 'chatSizeAsc', 'added', 'addedOldest', 'count', 'name']);
export const SORT_OPTIONS = Object.freeze([
    ['recent', '最近游玩'], ['chatSize', '聊天最多'], ['chatSizeAsc', '聊天最少'],
    ['added', '最近添加'], ['addedOldest', '最早添加'],
    ['count', '存档最多'], ['name', '名称排序'],
]);
export const getSortLabel = id => t(`sort.${id}`);
export const getSortOptions = () => SORT_OPTION_IDS.map(id => [id, getSortLabel(id)]);
export const normalizeSort = value => SORT_OPTION_IDS.includes(value) ? value : 'recent';
const nameCollators = Object.freeze({
    zh: new Intl.Collator('zh-CN', { numeric: true, sensitivity: 'base' }),
    en: new Intl.Collator('en', { numeric: true, sensitivity: 'base' }),
});
const compareCardNames = (a, b) => (nameCollators[getActiveLang()] || nameCollators.en).compare(a, b);

// Cache only successful reads; share concurrent requests, and never let an old
// request repopulate the cache after a chat/character change or manual refresh.
export function createArchiveCache({ ttl = 300000, now = () => Date.now() } = {}) {
    const values = new Map(), pending = new Map();
    let revision = 0;
    return {
        peek(key) {
            const item = values.get(key);
            return item && now() - item.time < ttl ? item.value : undefined;
        },
        load(key, read, { fresh = false } = {}) {
            const cached = this.peek(key);
            if (!fresh && cached !== undefined) return Promise.resolve(cached);
            if (pending.has(key)) return pending.get(key);
            const started = revision;
            const result = Promise.resolve().then(read).then(value => {
                if (revision === started) values.set(key, { value, time: now() });
                return value;
            }).finally(() => { if (pending.get(key) === result) pending.delete(key); });
            pending.set(key, result);
            return result;
        },
        set(key, value) { values.set(key, { value, time: now() }); pending.delete(key); },
        delete(key) { values.delete(key); pending.delete(key); },
        clear() { revision++; values.clear(); pending.clear(); },
    };
}

export function timestamp(value) {
    if (typeof value === 'number') {
        if (!Number.isFinite(value) || value <= 0) return 0;
        return value < 1e11 ? Math.round(value * 1000) : Math.round(value);
    }
    if (!value) return 0;
    const raw = String(value).trim();
    if (/^\d{13}$/.test(raw)) return Number(raw);
    if (/^\d{10}$/.test(raw)) return Number(raw) * 1000;
    const direct = Date.parse(raw);
    if (Number.isFinite(direct)) return direct;
    const m = raw.match(/(\d{4})-(\d{2})-(\d{2})[@ T](\d{2})[h:](\d{2})(?:[m:](\d{2}))?/);
    return m ? new Date(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +(m[6] || 0)).getTime() : 0;
}

// A short display-only excerpt. Never render chat HTML or run character regexes.
export function chatPreview(value, limit = 360) {
    if (typeof value !== 'string' || !value.trim()) return '';
    if (/^\[The (?:chat|message) is empty\]$/.test(value.trim())) return '';
    let text = value.slice(0, 250000);
    const entities = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
    text = text.replace(/&(#x[\da-f]+|#\d+|amp|lt|gt|quot|apos|nbsp);/gi, (match, code) => {
        if (code[0] !== '#') return entities[code.toLowerCase()] || match;
        const n = code[1].toLowerCase() === 'x' ? parseInt(code.slice(2), 16) : Number(code.slice(1));
        return n > 0 && n <= 0x10ffff && !(n >= 0xd800 && n <= 0xdfff) ? String.fromCodePoint(n) : ' ';
    });
    text = text
        .replace(/<(?:think|thinking|analysis|reasoning)\b[^>]*>[\s\S]*?<\/(?:think|thinking|analysis|reasoning)\s*>/gi, ' ')
        .replace(/<(?:think|thinking|analysis|reasoning)\b[^>]*>[\s\S]*$/gi, ' ')
        .replace(/<(script|style|tableEdit)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, ' ')
        .replace(/<!--[^]*?-->/g, ' ')
        .replace(/<(?:script|style|tableEdit)\b[^>]*>[^]*$/gi, ' ')
        .replace(/<[^>]*>/g, ' ')
        .replace(/!\[[^\]]*\]\([^\n)]*\)/g, ' ')
        .replace(/\[([^\]]+)\]\([^\n)]*\)/g, '$1')
        .replace(/```[^\n]*\n|```/g, ' ')
        .replace(/(^|\n)\s{0,3}(?:#{1,6}\s+|>\s*)/g, '$1')
        .replace(/[*_`~]/g, '')
        .replace(/\s+/g, ' ').trim();
    const chars = Array.from(text);
    return chars.length > limit ? chars.slice(0, limit).join('') + '…' : text;
}

export function normalizeRows(data) {
    if (!Array.isArray(data) && (!data || typeof data !== 'object' || data.error)) throw new Error(t('err.readListFailed'));
    const values = Array.isArray(data) ? data : Object.values(data);
    const seen = new Map();
    for (const row of values) {
        if (!row || typeof row !== 'object' || typeof row.file_name !== 'string' || !row.file_name.trim()) continue;
        const name = fileStem(row.file_name);
        const messages = row.chat_items ?? row.message_count;
        const message = typeof row.mes === 'string' ? row.mes : row.preview_message;
        if (!seen.has(name)) seen.set(name, {
            name, date: timestamp(row.last_mes),
            messages: Number.isFinite(Number(messages)) && messages != null ? Number(messages) : null,
            preview: typeof message === 'string' ? chatPreview(message) : null,
            size: typeof row.file_size === 'string' ? row.file_size : '',
        });
    }
    return [...seen.values()];
}

// Keep every filename from the authoritative lightweight listing, even when
// SillyTavern cannot read the preview/metadata of one of the older files.
export function mergeDetails(files, details) {
    const byName = new Map(details.map(row => [row.name, row]));
    return files.map(row => ({ ...row, ...(byName.get(row.name) || {}) }))
        .sort((a, b) => (b.date || timestamp(b.name)) - (a.date || timestamp(a.name)) || b.name.localeCompare(a.name));
}

export function displayChatName(entity, row, aliases) {
    const alias = aliases[aliasKey(entity.key, row.name)];
    if (typeof alias === 'string' && alias.trim()) return alias;
    const branch = row.name.match(/\bBranch\s*#?\s*(\d+)/i);
    if (branch) return t('chatName.branch', { num: branch[1] });
    let name = row.name;
    if (name.startsWith(entity.name + ' - ')) name = name.slice(entity.name.length + 3);
    const dated = name.match(/^(\d{4}-\d{2}-\d{2})@(\d{2})h(\d{2})m/);
    if (dated) return `${dated[1]} · ${dated[2]}:${dated[3]}${/imported/i.test(name) ? t('chatName.importedSuffix') : ''}`;
    return name || t('chatName.untitled');
}

export function entitiesFromContext(ctx, assistantAvatar) {
    const tags = new Map((ctx.tags || []).map(tag => [String(tag.id), tag.name]));
    const cards = (ctx.characters || []).filter(c => c && typeof c.avatar === 'string').map(c => {
        const mapped = (ctx.tagMap?.[c.avatar] || []).map(id => tags.get(String(id))).filter(Boolean);
        return {
            key: entityKey('char', c.avatar), kind: 'char', id: c.avatar,
            name: String(c.name || c.data?.name || fileStem(c.avatar)),
            // Only use tags managed in the host tag library (ctx.tags / ctx.tagMap),
            // ignoring arbitrary author-embedded card metadata tags.
            tags: [...new Set(mapped.map(tag => String(tag).trim()).filter(Boolean))],
            last: timestamp(c.date_last_chat),
            added: timestamp(c.date_added) || timestamp(c.create_date) || timestamp(c.data?.create_date),
            chatSize: Math.max(0, Number(c.chat_size) || 0),
            nativeFavorite: c.fav === true || c.fav === 'true' || c.data?.extensions?.fav === true,
            assistant: c.avatar === assistantAvatar,
        };
    });
    for (const g of ctx.groups || []) cards.push({
        key: entityKey('group', g.id), kind: 'group', id: String(g.id), name: String(g.name || t('entity.groupFallback')),
        tags: [t('entity.groupTag')], last: timestamp(g.date_last_chat), nativeFavorite: !!g.fav,
        added: timestamp(g.date_added) || timestamp(g.id),
        chatSize: Math.max(0, Number(g.chat_size) || 0),
        assistant: false, avatar: g.avatar_url,
    });
    if (!cards.some(card => card.assistant)) cards.push({
        key: 'assistant:default', kind: 'assistant', id: assistantAvatar,
        name: t('entity.assistantName'), tags: [t('entity.assistantTag')], last: 0, nativeFavorite: false, assistant: true,
    });
    return cards;
}

export function isFavorite(entity, settings) {
    return typeof settings.favorites?.[entity.key] === 'boolean' ? settings.favorites[entity.key] : entity.nativeFavorite;
}

export function isPinned(entity, settings) {
    return !entity.assistant && Array.isArray(settings.pinned) && settings.pinned.includes(entity.key);
}

export function filterEntities(entities, query, filter, settings, counts = new Map()) {
    const q = query.trim().toLocaleLowerCase();
    const pins = new Map((Array.isArray(settings.pinned) ? settings.pinned : []).map((key, i) => [key, i]));
    const sort = normalizeSort(settings.sort);
    return entities.filter(entity => {
        if (q && ![entity.name, ...entity.tags].join(' ').toLocaleLowerCase().includes(q)) return false;
        if (entity.assistant) return filter !== 'favorites' || isFavorite(entity, settings);
        if (filter === 'favorites') return isFavorite(entity, settings);
        if (filter === 'recent') return entity.last > 0;
        return true;
    }).sort((a, b) => {
        const assistantOrder = Number(!!a.assistant) - Number(!!b.assistant);
        if (assistantOrder) return assistantOrder;
        const aPinned = !a.assistant && pins.has(a.key);
        const bPinned = !b.assistant && pins.has(b.key);
        if (aPinned !== bPinned) return Number(bPinned) - Number(aPinned);
        if (aPinned && bPinned) return pins.get(a.key) - pins.get(b.key);
        if (sort === 'name') return compareCardNames(a.name, b.name) || a.key.localeCompare(b.key);
        if (sort === 'chatSize' || sort === 'chatSizeAsc') {
            const aSize = Math.max(0, Number(a.chatSize) || 0);
            const bSize = Math.max(0, Number(b.chatSize) || 0);
            if (aSize !== bSize) return sort === 'chatSize' ? bSize - aSize : aSize - bSize;
        }
        if (sort === 'added' || sort === 'addedOldest') {
            const aTime = a.added || 0, bTime = b.added || 0;
            if (!!aTime !== !!bTime) return aTime ? -1 : 1;
            if (aTime !== bTime) return sort === 'added' ? bTime - aTime : aTime - bTime;
        }
        if (sort === 'count') {
            const aCount = counts.get(a.key), bCount = counts.get(b.key);
            const aKnown = Number.isFinite(aCount), bKnown = Number.isFinite(bCount);
            if (aKnown !== bKnown) return aKnown ? -1 : 1;
            if (aKnown && aCount !== bCount) return bCount - aCount;
        }
        const floatNew = Boolean(settings.appearance?.floatNewImports);
        const aRecent = a.last > 0 ? a.last : (floatNew ? (a.added || 0) : 0);
        const bRecent = b.last > 0 ? b.last : (floatNew ? (b.added || 0) : 0);
        return bRecent - aRecent || compareCardNames(a.name, b.name) || a.key.localeCompare(b.key);
    });
}

export function selectedEntityMatches(context, entity) {
    if (entity.kind === 'group') return context.groupId != null && String(context.groupId) === String(entity.id);
    return context.groupId == null && context.characterId != null && context.characters?.[context.characterId]?.avatar === entity.id;
}

/**
 * Self-healing busy lock for bookshelf actions.
 * Prevents a hung host promise (e.g. a third-party CHAT_CHANGED / CHARACTER_MESSAGE_RENDERED
 * listener stalling selectCharacterById after the chat is already open) from leaving every
 * bookshelf card permanently dimmed & disabled after closing the chat.
 */
export function createBusyLockController({
    onChange = () => {},
    isHostSaving = () => false,
    isInChat = () => false,
    openStaleMs = 15000,
    openSavingRecheckMs = 3000,
    openMaxMs = 60000,
    openInChatGraceMs = 4000,
    now = () => Date.now(),
    setTimer = (fn, ms) => setTimeout(fn, ms),
    clearTimer = id => clearTimeout(id),
} = {}) {
    let active = false;
    let kind = '';
    let token = 0;
    let startedAt = 0;
    let watchdog = null;

    const clearWatchdog = () => {
        if (watchdog != null) {
            clearTimer(watchdog);
            watchdog = null;
        }
    };

    const emitChange = nextActive => {
        try { onChange(Boolean(nextActive), nextActive ? kind : ''); } catch { /* ignore */ }
    };

    const releaseInternal = () => {
        clearWatchdog();
        const wasActive = active;
        active = false;
        kind = '';
        startedAt = 0;
        if (wasActive) emitChange(false);
    };

    const scheduleOpenWatchdog = (expectedToken, delayMs) => {
        clearWatchdog();
        if (!Number.isFinite(delayMs) || delayMs <= 0) return;
        watchdog = setTimer(() => {
            watchdog = null;
            if (!active || token !== expectedToken || kind !== 'open') return;
            const elapsed = now() - startedAt;
            if (isHostSaving?.() && elapsed < openMaxMs) {
                scheduleOpenWatchdog(expectedToken, Math.min(openSavingRecheckMs, Math.max(50, openMaxMs - elapsed)));
                return;
            }
            releaseInternal();
        }, delayMs);
    };

    return {
        isBusy() { return active; },
        getKind() { return kind; },
        begin(nextKind = 'open') {
            clearWatchdog();
            token += 1;
            active = true;
            kind = String(nextKind || 'open');
            startedAt = now();
            emitChange(true);
            if (kind === 'open') {
                scheduleOpenWatchdog(token, openStaleMs);
            }
            return token;
        },
        end(expectedToken = null) {
            if (expectedToken !== null && expectedToken !== undefined && expectedToken !== token) {
                return false;
            }
            releaseInternal();
            return true;
        },
        clearStaleOpen({ force = false } = {}) {
            if (!active || kind !== 'open') return false;
            if (force) {
                releaseInternal();
                return true;
            }
            if (isInChat?.() && !isHostSaving?.() && now() - startedAt >= openInChatGraceMs) {
                releaseInternal();
                return true;
            }
            return false;
        },
        reset() {
            token += 1;
            releaseInternal();
        },
    };
}

const CHAT_SAVE_IDLE_TIMEOUT_MS = 15000;
const CHAT_SAVE_POLL_MS = 50;
const CHAT_SWITCH_RETRY_DELAYS_MS = Object.freeze([400, 800, 1200]);

function isConditionTimeoutError(error) {
    return /timed out waiting for condition/i.test(String(error?.message || error || ''));
}

async function waitForChatSaveIdle(api, timeoutMs = CHAT_SAVE_IDLE_TIMEOUT_MS, pollMs = CHAT_SAVE_POLL_MS) {
    if (!api?.isChatSaving) return true;
    const deadline = Date.now() + Math.max(0, Number(timeoutMs) || 0);
    while (api?.isChatSaving) {
        if (Date.now() >= deadline) return false;
        await new Promise(resolve => setTimeout(resolve, pollMs));
    }
    return true;
}

async function runChatOpenWithSaveRetry(openFn, api, { timeoutMs = CHAT_SAVE_IDLE_TIMEOUT_MS, pollMs = CHAT_SAVE_POLL_MS, retryDelays = CHAT_SWITCH_RETRY_DELAYS_MS } = {}) {
    if (!(await waitForChatSaveIdle(api, timeoutMs, pollMs))) {
        throw new Error(t('err.saveWaitTimeout'));
    }
    let lastError;
    for (let attempt = 0; attempt <= retryDelays.length; attempt++) {
        try {
            await openFn();
            return;
        } catch (error) {
            lastError = error;
            const retryable = isConditionTimeoutError(error) || Boolean(api?.isChatSaving);
            if (!retryable || attempt >= retryDelays.length) break;
            const sawBusy = Boolean(api?.isChatSaving);
            if (sawBusy) {
                if (!(await waitForChatSaveIdle(api, timeoutMs, pollMs))) {
                    throw new Error(t('err.saveWaitTimeout'));
                }
            } else {
                // Host (e.g. TauriTavern) may hold an internal save lock not mirrored on api.isChatSaving.
                const delayMs = Number(retryDelays[attempt]) || 0;
                if (delayMs > 0) await new Promise(resolve => setTimeout(resolve, delayMs));
            }
        }
    }
    if (isConditionTimeoutError(lastError)) {
        throw new Error(t('err.largeSaveBusy'));
    }
    throw lastError;
}

async function persistCharacterChatPointer(context, entity, targetName, api, { timeoutMs = CHAT_SAVE_IDLE_TIMEOUT_MS, pollMs = CHAT_SAVE_POLL_MS } = {}) {
    const doc = globalThis.document;
    if (!doc || typeof api?.createOrEditCharacter !== 'function') return;
    const form = doc.getElementById?.('form_create');
    const avatarPole = doc.getElementById?.('avatar_url_pole');
    const chatPole = doc.getElementById?.('selected_chat_pole');
    if (!form || !avatarPole || !chatPole) return;
    if (form.getAttribute?.('actiontype') !== 'editcharacter' || avatarPole.value !== entity.id) return;
    chatPole.value = targetName;
    if (!(await waitForChatSaveIdle(api, timeoutMs, pollMs))) return;
    if (!selectedEntityMatches(context(), entity) || fileStem(context().getCurrentChatId()) !== targetName) return;
    if (form.getAttribute?.('actiontype') !== 'editcharacter' || avatarPole.value !== entity.id) return;
    chatPole.value = targetName;
    try {
        const evt = typeof CustomEvent === 'function' ? new CustomEvent('newChat') : { type: 'newChat' };
        await api.createOrEditCharacter(evt);
    } catch (error) {
        console.warn('[Bookshelf] Failed to persist default chat pointer (target chat was opened)', error);
    }
}

// Native selection must succeed before a filename may be opened. The native
// selectors can silently return while another chat is saving/generating.
export async function switchNativeChat({
    context, entity, filename = null, api, groups, openAssistant,
    saveWaitMs = CHAT_SAVE_IDLE_TIMEOUT_MS, savePollMs = CHAT_SAVE_POLL_MS, retryDelays = CHAT_SWITCH_RETRY_DELAYS_MS,
}) {
    if (api.is_send_press || groups.is_group_generating) throw new Error(t('err.generatingSwitch'));
    if (api.isChatSaving && !(await waitForChatSaveIdle(api, saveWaitMs, savePollMs))) {
        throw new Error(t('err.savingSwitch'));
    }
    const targetName = filename ? fileStem(filename) : null;
    if (entity.kind === 'assistant') {
        await openAssistant();
        if (context().characterId == null && context().groupId == null) throw new Error(t('err.assistantFailed'));
    } else if (entity.kind === 'group') {
        const findGroup = () => (context().groups || []).find(g => String(g.id) === String(entity.id));
        const group = findGroup();
        if (!group) throw new Error(t('err.groupGone'));
        if (!selectedEntityMatches(context(), entity)) await groups.openGroupById(group.id);
        if (!selectedEntityMatches(context(), entity)) throw new Error(t('err.busySwitch'));
        const activeGroup = findGroup();
        const exactChat = targetName ? activeGroup?.chats?.find(name => fileStem(name) === targetName) : null;
        if (targetName && !exactChat) throw new Error(t('err.groupChatGone'));
        if (targetName && fileStem(activeGroup.chat_id) !== targetName) {
            await runChatOpenWithSaveRetry(() => context().openGroupChat(group.id, exactChat), api, { timeoutMs: saveWaitMs, pollMs: savePollMs, retryDelays });
        }
        api.setActiveGroup?.(group.id); context().saveSettingsDebounced?.();
    } else {
        const findIndex = () => (context().characters || []).findIndex(c => c.avatar === entity.id);
        const index = findIndex();
        if (index < 0) throw new Error(t('err.charGone'));
        if (typeof context().selectCharacterById !== 'function' || typeof context().openCharacterChat !== 'function') throw new Error(t('err.noNativeChatApi'));

        if (selectedEntityMatches(context(), entity)) {
            if (targetName && fileStem(context().getCurrentChatId()) !== targetName) {
                await runChatOpenWithSaveRetry(() => context().openCharacterChat(targetName), api, { timeoutMs: saveWaitMs, pollMs: savePollMs, retryDelays });
            }
        } else {
            let pretargeted = false;
            let prevChat;
            let pretargetedChar = null;
            if (targetName) {
                const initialChar = context().characters?.[index] || null;
                const alreadyPointsToTarget = Boolean(
                    initialChar && initialChar.chat && fileStem(initialChar.chat) === targetName,
                );
                // 若角色卡已是完整态（shallow === false）或 char.chat 本就指向目标存档，跳过多余的 unshallowCharacter 网络请求，直接进聊天
                const needsUnshallow = Boolean(
                    !alreadyPointsToTarget &&
                    (!initialChar || initialChar.shallow !== false) &&
                    typeof api.unshallowCharacter === 'function',
                );
                if (needsUnshallow) {
                    try { await api.unshallowCharacter(index); } catch {}
                }
                const freshIndex = findIndex();
                const charObj = freshIndex >= 0 ? context().characters?.[freshIndex] : null;
                if (charObj && fileStem(charObj.chat) !== targetName) {
                    prevChat = charObj.chat;
                    pretargetedChar = charObj;
                    charObj.chat = targetName;
                    pretargeted = true;
                }
            }
            const selectIndex = findIndex();
            if (selectIndex < 0) {
                if (pretargeted && pretargetedChar) pretargetedChar.chat = prevChat;
                throw new Error(t('err.charGone'));
            }
            try {
                const selectOpts = targetName ? { switchMenu: false, chatFile: targetName } : { switchMenu: false };
                await context().selectCharacterById(selectIndex, selectOpts);
            } catch (error) {
                if (pretargeted && pretargetedChar && !selectedEntityMatches(context(), entity)) {
                    pretargetedChar.chat = prevChat;
                }
                throw error;
            }
            if (!selectedEntityMatches(context(), entity)) {
                if (pretargeted && pretargetedChar) pretargetedChar.chat = prevChat;
                throw new Error(t('err.busySwitch'));
            }
            if (targetName) {
                if (fileStem(context().getCurrentChatId()) !== targetName) {
                    await runChatOpenWithSaveRetry(() => context().openCharacterChat(targetName), api, { timeoutMs: saveWaitMs, pollMs: savePollMs, retryDelays });
                } else if (pretargeted) {
                    await persistCharacterChatPointer(context, entity, targetName, api, { timeoutMs: saveWaitMs, pollMs: savePollMs });
                }
            }
        }
        api.setActiveCharacter?.(entity.id); context().saveSettingsDebounced?.();
    }
    if (targetName) {
        const actual = fileStem(entity.kind === 'group' ? (context().groups || []).find(g => String(g.id) === String(entity.id))?.chat_id : context().getCurrentChatId());
        if (!selectedEntityMatches(context(), entity) || actual !== targetName) throw new Error(t('err.switchFailed'));
    }
}

function readActiveChatStem(context, entity) {
    const c = context();
    if (entity.kind === 'group') {
        const group = (c.groups || []).find(g => String(g.id) === String(entity.id));
        return fileStem(group?.chat_id);
    }
    return fileStem(typeof c.getCurrentChatId === 'function' ? c.getCurrentChatId() : c.chatId);
}

// Save through the host before creating; never delete or reuse an existing file.
export async function createNativeChat(options) {
    const {
        context, entity, api, groups,
        saveWaitMs = CHAT_SAVE_IDLE_TIMEOUT_MS,
        savePollMs = CHAT_SAVE_POLL_MS,
        retryDelays = CHAT_SWITCH_RETRY_DELAYS_MS,
    } = options;
    const assertNotGenerating = () => {
        if (api.is_send_press || groups.is_group_generating) throw new Error(t('err.generatingNew'));
    };
    const resolveDoNewChat = () => {
        const c = context();
        if (typeof c?.doNewChat === 'function') return () => c.doNewChat({ deleteCurrentChat: false });
        if (typeof api?.doNewChat === 'function') return () => api.doNewChat({ deleteCurrentChat: false });
        return null;
    };
    assertNotGenerating();
    if (api.isChatSaving && !(await waitForChatSaveIdle(api, saveWaitMs, savePollMs))) {
        throw new Error(t('err.savingNew'));
    }
    if (!resolveDoNewChat()) throw new Error(t('err.noNewChatApi'));
    if (context().chat?.length && (context().characterId != null || context().groupId != null)) {
        await context().saveChat?.();
    }
    await switchNativeChat({ ...options, filename: null });
    const before = readActiveChatStem(context, entity);
    assertNotGenerating();
    if (api.isChatSaving && !(await waitForChatSaveIdle(api, saveWaitMs, savePollMs))) {
        throw new Error(t('err.savingNew'));
    }
    if (!selectedEntityMatches(context(), entity)) throw new Error(t('err.charChanged'));

    let lastError = null;
    for (let attempt = 0; attempt <= retryDelays.length; attempt++) {
        assertNotGenerating();
        if (!selectedEntityMatches(context(), entity)) throw new Error(t('err.charChanged'));
        const doNew = resolveDoNewChat();
        if (!doNew) throw new Error(t('err.noNewChatApi'));
        try {
            await doNew();
            const after = readActiveChatStem(context, entity);
            if (selectedEntityMatches(context(), entity) && after && (!before || after !== before)) {
                return;
            }
            // Host (e.g. TauriTavern) may silently return while an internal save lock or chat switch settles.
            lastError = new Error(t('err.newChatNotCreated'));
        } catch (error) {
            lastError = error;
            const retryable = isConditionTimeoutError(error) || Boolean(api?.isChatSaving);
            if (!retryable || attempt >= retryDelays.length) break;
        }
        if (attempt >= retryDelays.length) break;
        if (api?.isChatSaving) {
            if (!(await waitForChatSaveIdle(api, saveWaitMs, savePollMs))) {
                throw new Error(t('err.saveWaitTimeout'));
            }
        } else {
            const delayMs = Number(retryDelays[attempt]) || 0;
            if (delayMs > 0) await new Promise(resolve => setTimeout(resolve, delayMs));
        }
    }
    if (isConditionTimeoutError(lastError)) {
        throw new Error(t('err.largeSaveNewBusy'));
    }
    throw lastError || new Error(t('err.newChatNotCreated'));
}

// Native deletion also updates the last-opened chat pointer and notifies other
// extensions. Some host versions return normally on HTTP errors, so require
// both the native success event and a fresh server listing before reporting success.
export async function deleteNativeChat({ context, entity, filename, api, groups, listFiles, isCurrent = () => true, isEnabled = () => true }) {
    const assertIdle = () => {
        if (api.is_send_press || groups.is_group_generating || api.isChatSaving) throw new Error(t('err.busyDelete'));
    };
    const requireCurrent = () => {
        if (!isEnabled() || !isCurrent()) throw new Error(t('err.listChangedDelete'));
    };
    const isGroup = entity.kind === 'group';
    const remove = isGroup ? groups.deleteGroupChatByName : api.deleteCharacterChatByName;
    const c = context(), types = c.eventTypes || c.event_types;
    const type = isGroup ? types?.GROUP_CHAT_DELETED : types?.CHAT_DELETED;
    if (!['char', 'group'].includes(entity.kind) || typeof remove !== 'function' || !type) throw new Error(t('err.noDeleteApi'));
    assertIdle(); requireCurrent();
    if (!(await listFiles(entity)).some(row => row.name === filename)) throw new Error(t('err.chatGone'));
    assertIdle(); requireCurrent();
    const active = selectedEntityMatches(context(), entity) && fileStem(context().getCurrentChatId()) === filename;
    if (active) {
        if (typeof api.closeCurrentChat !== 'function') throw new Error(t('err.closeBeforeDelete'));
        const closed = await api.closeCurrentChat();
        if (closed === false || context().characterId != null || context().groupId != null) throw new Error(t('err.couldNotClose'));
    }
    assertIdle();
    if (!isEnabled() || (!active && !isCurrent())) throw new Error(t('err.deleteCancelled'));
    const group = isGroup ? context().groups?.find(g => String(g.id) === String(entity.id)) : null;
    const characterId = isGroup ? -1 : context().characters?.findIndex(c => c.avatar === entity.id);
    if (isGroup ? !group : characterId == null || characterId < 0) throw new Error(t('err.entityGone'));
    let confirmed = false, failure;
    const onDeleted = name => { if (fileStem(name) === filename) confirmed = true; };
    c.eventSource.on(type, onDeleted);
    try { await remove(isGroup ? group.id : String(characterId), filename); }
    catch (error) { failure = error; }
    finally { c.eventSource.removeListener ? c.eventSource.removeListener(type, onDeleted) : c.eventSource.off(type, onDeleted); }
    // For groups, listFiles also restores host metadata from the server after
    // a failed delete that optimistically removed a name from the local array.
    let remaining;
    try { remaining = await listFiles(entity); }
    catch { throw new Error(t('err.deleteUnverified')); }
    if (remaining.some(row => row.name === filename)) throw new Error(t('err.deleteStillExists'));
    if (!confirmed || failure) throw new Error(t('err.deletePartial'));
    return { files: remaining, closedCurrent: active };
}

export function extractCharacterPrimaryWorld(charObj) {
    return String(charObj?.data?.extensions?.world || charObj?.extensions?.world || '').trim();
}

export function classifyExclusiveWorldBooks({
    targetAvatars = [],
    characters = [],
    extraWorldByAvatar = null,
    charLore = [],
    globalSelected = [],
    knownNames = [],
} = {}) {
    const deletingAvatars = new Set();
    const deletingStems = new Set();
    for (const raw of Array.isArray(targetAvatars) ? targetAvatars : []) {
        const clean = String(raw || '').trim();
        if (!clean) continue;
        deletingAvatars.add(clean);
        const stem = avatarStem(clean);
        if (stem) deletingStems.add(stem);
    }
    if (!deletingAvatars.size) {
        return { exclusiveBooks: [], sharedBooks: [], missingCandidates: [] };
    }

    const list = Array.isArray(characters) ? characters : [];
    const loreList = Array.isArray(charLore) ? charLore : [];
    const candidateBooks = [];
    const seenCandidates = new Set();
    const pushCandidate = raw => {
        const clean = String(raw || '').trim();
        if (!clean || seenCandidates.has(clean)) return;
        seenCandidates.add(clean);
        candidateBooks.push(clean);
    };

    for (const ch of list) {
        if (!ch) continue;
        const av = String(ch.avatar || '').trim();
        if (!av || !deletingAvatars.has(av)) continue;
        pushCandidate(extractCharacterPrimaryWorld(ch));
    }
    if (extraWorldByAvatar && typeof extraWorldByAvatar.get === 'function') {
        for (const av of deletingAvatars) {
            pushCandidate(extraWorldByAvatar.get(av));
        }
    } else if (extraWorldByAvatar && typeof extraWorldByAvatar === 'object') {
        for (const av of deletingAvatars) {
            pushCandidate(extraWorldByAvatar[av]);
        }
    }
    for (const entry of loreList) {
        if (!entry || typeof entry.name !== 'string') continue;
        const entryName = entry.name.trim();
        if (!entryName) continue;
        if (!deletingAvatars.has(entryName) && !deletingStems.has(entryName)) continue;
        for (const book of Array.isArray(entry.extraBooks) ? entry.extraBooks : []) {
            pushCandidate(book);
        }
    }

    if (!candidateBooks.length) {
        return { exclusiveBooks: [], sharedBooks: [], missingCandidates: [] };
    }

    const knownSet = new Set();
    for (const name of Array.isArray(knownNames) ? knownNames : []) {
        const clean = String(name || '').trim();
        if (clean) knownSet.add(clean);
    }

    const survivingPrimary = new Set();
    for (const ch of list) {
        if (!ch) continue;
        const av = String(ch.avatar || '').trim();
        if (deletingAvatars.has(av)) continue;
        const w = extractCharacterPrimaryWorld(ch);
        if (w) survivingPrimary.add(w);
    }

    const survivingExtra = new Set();
    for (const entry of loreList) {
        if (!entry || typeof entry.name !== 'string') continue;
        const entryName = entry.name.trim();
        if (!entryName || deletingAvatars.has(entryName) || deletingStems.has(entryName)) continue;
        for (const book of Array.isArray(entry.extraBooks) ? entry.extraBooks : []) {
            const clean = String(book || '').trim();
            if (clean) survivingExtra.add(clean);
        }
    }

    const globalSet = new Set();
    for (const book of Array.isArray(globalSelected) ? globalSelected : []) {
        const clean = String(book || '').trim();
        if (clean) globalSet.add(clean);
    }

    const exclusiveBooks = [];
    const sharedBooks = [];
    const missingCandidates = [];
    for (const book of candidateBooks) {
        if (knownSet.size > 0 && !knownSet.has(book)) {
            missingCandidates.push(book);
            continue;
        }
        if (survivingPrimary.has(book) || survivingExtra.has(book) || globalSet.has(book)) {
            sharedBooks.push(book);
        } else {
            exclusiveBooks.push(book);
        }
    }
    return { exclusiveBooks, sharedBooks, missingCandidates };
}

/**
 * Parse a CSS color string (#hex, rgb/rgba, CSS4 space syntax, or transparent) into { r, g, b, a }.
 */
export function parseCssColor(raw) {
    if (typeof raw !== 'string') return null;
    const s = raw.trim().toLowerCase();
    if (!s) return null;
    if (s === 'transparent') return { r: 0, g: 0, b: 0, a: 0 };

    const hexMatch = s.match(/^#([0-9a-f]{3}|[0-9a-f]{4}|[0-9a-f]{6}|[0-9a-f]{8})$/i);
    if (hexMatch) {
        const h = hexMatch[1];
        if (h.length === 3 || h.length === 4) {
            return {
                r: Number.parseInt(h[0] + h[0], 16),
                g: Number.parseInt(h[1] + h[1], 16),
                b: Number.parseInt(h[2] + h[2], 16),
                a: h.length === 4 ? Number.parseInt(h[3] + h[3], 16) / 255 : 1,
            };
        }
        return {
            r: Number.parseInt(h.slice(0, 2), 16),
            g: Number.parseInt(h.slice(2, 4), 16),
            b: Number.parseInt(h.slice(4, 6), 16),
            a: h.length === 8 ? Number.parseInt(h.slice(6, 8), 16) / 255 : 1,
        };
    }

    const rgbMatch = s.match(
        /^rgba?\(\s*([\d.]+%?)\s*[\s,]\s*([\d.]+%?)\s*[\s,]\s*([\d.]+%?)(?:\s*[,/]\s*([\d.]+%?))?\s*\)$/,
    );
    if (!rgbMatch) return null;
    const ch = token => (
        token.endsWith('%')
            ? Math.min(255, Math.max(0, Math.round((Number.parseFloat(token) / 100) * 255)))
            : Math.min(255, Math.max(0, Math.round(Number.parseFloat(token))))
    );
    const r = ch(rgbMatch[1]);
    const g = ch(rgbMatch[2]);
    const b = ch(rgbMatch[3]);
    let a = 1;
    if (rgbMatch[4] !== undefined) {
        a = rgbMatch[4].endsWith('%') ? Number.parseFloat(rgbMatch[4]) / 100 : Number.parseFloat(rgbMatch[4]);
        if (!Number.isFinite(a)) a = 1;
        a = Math.min(1, Math.max(0, a));
    }
    return [r, g, b].every(Number.isFinite) ? { r, g, b, a } : null;
}

/**
 * Guard bookshelf surfaces against dark-on-black or light-on-white theme mismatches
 * (e.g. light themes / TauriTavern presets that set dark text while leaving --SmartThemeBlurTintColor black,
 * or light/glass themes that leave --SmartThemeBodyColor at ST's default light grey).
 */
export function resolveShelfSurfaceColors({ inkColor = '', panelColor = '', chatTintColor = '', borderColor = '', mutedColor = '', backdropColor = '', isModal = true } = {}) {
    const ink = parseCssColor(inkColor);
    const panel = parseCssColor(panelColor);
    const chat = parseCssColor(chatTintColor);
    const border = parseCssColor(borderColor);
    const muted = parseCssColor(mutedColor);
    const backdrop = parseCssColor(backdropColor);
    if (!ink || ink.a <= 0.25) return { overridden: false };

    const lum = c => (0.299 * c.r + 0.587 * c.g + 0.114 * c.b) / 255;
    const inkLum = lum(ink);
    const inkIsDark = inkLum < 0.45;
    const inkIsLight = inkLum >= 0.55;
    if (!inkIsDark && !inkIsLight) return { overridden: false };

    const panelAlpha = panel ? panel.a : 0;
    const panelLum = panel ? lum(panel) : 0;
    const panelOpaque = Boolean(panel && panelAlpha >= 0.45);
    const chatOpaque = Boolean(chat && chat.a >= 0.45);
    const backdropOpaque = Boolean(backdrop && backdrop.a >= 0.35);

    const buildLightPanel = (src = null) => {
        const useSrc = Boolean(src && lum(src) >= 0.62);
        const panelOut = useSrc ? `rgba(${src.r}, ${src.g}, ${src.b}, 0.96)` : 'rgba(247, 245, 240, 0.97)';
        const insetOut = useSrc
            ? `rgba(${Math.max(0, src.r - 12)}, ${Math.max(0, src.g - 12)}, ${Math.max(0, src.b - 12)}, 0.96)`
            : 'rgba(236, 232, 224, 0.96)';
        return { panelOut, insetOut };
    };
    const darkLineIfNeeded = () => (!border || border.a < 0.12 || lum(border) > 0.85 ? 'rgba(35, 38, 46, 0.18)' : '');
    const darkMutedIfNeeded = () => (!muted || muted.a < 0.25 || lum(muted) > 0.72 ? 'rgba(68, 72, 82, 0.78)' : '');
    const lightLineIfNeeded = () => (!border || border.a < 0.12 || lum(border) < 0.18 ? 'rgba(255, 255, 255, 0.16)' : '');
    const lightMutedIfNeeded = () => (!muted || muted.a < 0.25 || lum(muted) < 0.32 ? 'rgba(205, 210, 220, 0.76)' : '');

    if (inkIsDark) {
        // Opaque dark panel behind dark text (e.g. TauriTavern black BlurTintColor on light theme)
        if (panelOpaque && panelLum < 0.55) {
            const { panelOut, insetOut } = buildLightPanel(chatOpaque ? chat : backdropOpaque ? backdrop : null);
            return {
                overridden: true,
                tone: 'light',
                panel: panelOut,
                inset: insetOut,
                ink: '',
                line: darkLineIfNeeded(),
                muted: darkMutedIfNeeded(),
            };
        }
        // Translucent / transparent BlurTintColor: preserve native glass look on main shelf unless page backdrop is dark;
        // modals still get a readable light paper surface so text doesn't bleed into cards underneath.
        if (!panelOpaque) {
            const backdropIsDark = Boolean((chatOpaque && lum(chat) < 0.45) || (!chatOpaque && backdropOpaque && lum(backdrop) < 0.45));
            if (!isModal && !backdropIsDark) return { overridden: false };
            const lightSource = chatOpaque && lum(chat) >= 0.62
                ? chat
                : backdropOpaque && lum(backdrop) >= 0.62
                    ? backdrop
                    : panel && panelAlpha > 0.02 && panelLum >= 0.62
                        ? panel
                        : null;
            const { panelOut, insetOut } = buildLightPanel(lightSource);
            return {
                overridden: true,
                tone: 'light',
                panel: panelOut,
                inset: insetOut,
                ink: '',
                line: darkLineIfNeeded(),
                muted: darkMutedIfNeeded(),
            };
        }
        return { overridden: false };
    }

    // inkIsLight: be very careful NOT to paint light/glass themes dark just because --SmartThemeBodyColor stayed at ST's default light grey!
    const darkContext = Boolean(
        (chatOpaque && lum(chat) <= 0.42) ||
        (!chatOpaque && backdropOpaque && lum(backdrop) <= 0.42),
    );
    const lightContext = Boolean(
        (chatOpaque && lum(chat) >= 0.62) ||
        (!chatOpaque && backdropOpaque && lum(backdrop) >= 0.62),
    );
    const lightPanelHint = Boolean(panel && panelAlpha > 0.02 && panelLum >= 0.62);
    const darkBorderHint = Boolean(border && border.a >= 0.25 && lum(border) < 0.45);

    if (panelOpaque) {
        if (panelLum <= 0.58) return { overridden: false };
        // Opaque light panel + light text:
        // If chat/backdrop is genuinely dark, this is a dark theme with broken white BlurTintColor -> rescue to dark surface.
        if (darkContext) {
            const useChat = Boolean(chatOpaque && lum(chat) <= 0.42);
            const panelOut = useChat ? `rgba(${chat.r}, ${chat.g}, ${chat.b}, 0.96)` : 'rgba(24, 26, 32, 0.96)';
            const insetOut = useChat
                ? `rgba(${Math.min(255, chat.r + 10)}, ${Math.min(255, chat.g + 10)}, ${Math.min(255, chat.b + 10)}, 0.96)`
                : 'rgba(34, 37, 46, 0.96)';
            return {
                overridden: true,
                tone: 'dark',
                panel: panelOut,
                inset: insetOut,
                ink: '',
                line: lightLineIfNeeded(),
                muted: lightMutedIfNeeded(),
            };
        }
        // Otherwise it's a light theme whose author left --SmartThemeBodyColor light -> KEEP the light panel and rescue ink to dark!
        return {
            overridden: true,
            tone: 'light',
            panel: '',
            inset: '',
            ink: '#242730',
            line: darkLineIfNeeded(),
            muted: darkMutedIfNeeded(),
        };
    }

    // Translucent / transparent BlurTintColor with light ink:
    if (!isModal) {
        // On main bookshelf: NEVER slap solid charcoal onto a translucent/glass theme.
        // Only rescue text color to dark if the underlying chat/page backdrop itself is opaque light.
        if (lightContext) {
            return {
                overridden: true,
                tone: 'light',
                panel: '',
                inset: '',
                ink: '#242730',
                line: darkLineIfNeeded(),
                muted: darkMutedIfNeeded(),
            };
        }
        return { overridden: false };
    }

    // Modal popup with translucent / transparent BlurTintColor needs an opaque backing matching the theme's true tone.
    if (!darkContext && (lightContext || lightPanelHint || darkBorderHint)) {
        const lightSource = chatOpaque && lum(chat) >= 0.62
            ? chat
            : backdropOpaque && lum(backdrop) >= 0.62
                ? backdrop
                : lightPanelHint
                    ? panel
                    : null;
        const { panelOut, insetOut } = buildLightPanel(lightSource);
        return {
            overridden: true,
            tone: 'light',
            panel: panelOut,
            inset: insetOut,
            ink: '#242730',
            line: darkLineIfNeeded(),
            muted: darkMutedIfNeeded(),
        };
    }

    const useChat = Boolean(chatOpaque && lum(chat) <= 0.42);
    const panelOut = useChat ? `rgba(${chat.r}, ${chat.g}, ${chat.b}, 0.96)` : 'rgba(24, 26, 32, 0.96)';
    const insetOut = useChat
        ? `rgba(${Math.min(255, chat.r + 10)}, ${Math.min(255, chat.g + 10)}, ${Math.min(255, chat.b + 10)}, 0.96)`
        : 'rgba(34, 37, 46, 0.96)';
    return {
        overridden: true,
        tone: 'dark',
        panel: panelOut,
        inset: insetOut,
        ink: '',
        line: lightLineIfNeeded(),
        muted: lightMutedIfNeeded(),
    };
}

/**
 * Enhance SillyTavern's native multi-persona selection popup ("Select Persona" / "Persona Connections")
 * by showing each persona's note (title) and name directly underneath its avatar thumbnail.
 * Idempotent across Yantai plugins via `data-yt-persona-popup-notes="1"`.
 */
export function enhanceNativePersonaSelectionPopups(rootNode = globalThis.document, context = null, { notePrefix = '' } = {}) {
    if (!rootNode || typeof rootNode !== 'object') return 0;
    const doc = rootNode.ownerDocument || (rootNode.nodeType === 9 ? rootNode : globalThis.document);
    if (!doc || typeof doc.createElement !== 'function') return 0;

    const lists = [];
    const pushUnique = el => {
        if (el && !lists.includes(el)) lists.push(el);
    };
    if (rootNode.classList?.contains?.('persona-list') && rootNode.closest?.('.popup')) {
        pushUnique(rootNode);
    }
    if (typeof rootNode.querySelectorAll === 'function') {
        const isPopup = Boolean(rootNode.classList?.contains?.('popup'));
        const selector = isPopup ? '.persona-list' : '.popup .persona-list';
        for (const el of rootNode.querySelectorAll(selector)) pushUnique(el);
    }
    if (!lists.length) return 0;

    const ctx = context || globalThis.SillyTavern?.getContext?.() || {};
    const powerUser = ctx?.powerUserSettings || {};
    const personasMap = powerUser.personas && typeof powerUser.personas === 'object' ? powerUser.personas : {};
    const descMap = powerUser.persona_descriptions && typeof powerUser.persona_descriptions === 'object' ? powerUser.persona_descriptions : {};
    const labelPrefix = notePrefix || (getActiveLang() === 'en' ? 'Note: ' : '备注：');

    let enhancedCount = 0;
    for (const list of lists) {
        if (list.dataset?.ytPersonaPopupNotes === '1') continue;
        const avatars = typeof list.querySelectorAll === 'function'
            ? [...list.querySelectorAll('.avatar[data-type="persona"][data-pid]')]
            : [];
        if (!avatars.length) continue;

        if (list.dataset) list.dataset.ytPersonaPopupNotes = '1';
        list.classList?.add?.('ytps-native-persona-picker-list');

        for (const avatar of avatars) {
            if (!avatar?.parentNode || avatar.parentNode.classList?.contains?.('ytps-popup-persona-item')) continue;
            const pid = String(avatar.dataset?.pid || avatar.getAttribute?.('data-pid') || '').trim();
            if (!pid) continue;
            const name = String(personasMap[pid] || avatar.querySelector?.('img')?.getAttribute?.('alt') || '').trim();
            const note = String(descMap[pid]?.title || '').trim();
            if (!name && !note) continue;

            if (note) {
                const curTitle = String(avatar.title || '');
                if (!curTitle.includes(note)) {
                    avatar.title = curTitle ? `${curTitle}\n${labelPrefix}${note}` : `${name || pid}\n${labelPrefix}${note}`;
                }
            }

            const item = doc.createElement('div');
            item.className = 'ytps-popup-persona-item';
            const caption = doc.createElement('div');
            const hasDistinctNote = Boolean(note && note !== name);
            caption.className = 'ytps-popup-persona-caption' + (hasDistinctNote ? '' : ' is-name-only');
            caption.title = hasDistinctNote ? (name ? `${note} (${name})` : note) : (name || note);

            if (hasDistinctNote) {
                const noteEl = doc.createElement('span');
                noteEl.className = 'ytps-popup-persona-note';
                noteEl.textContent = note;
                caption.appendChild(noteEl);
                if (name) {
                    const nameEl = doc.createElement('span');
                    nameEl.className = 'ytps-popup-persona-name';
                    nameEl.textContent = name;
                    caption.appendChild(nameEl);
                }
            } else {
                const nameEl = doc.createElement('span');
                nameEl.className = 'ytps-popup-persona-name';
                nameEl.textContent = name || note;
                caption.appendChild(nameEl);
            }

            caption.addEventListener?.('click', ev => {
                ev?.stopPropagation?.();
                if (typeof globalThis.MouseEvent === 'function' && typeof avatar.dispatchEvent === 'function') {
                    avatar.dispatchEvent(new globalThis.MouseEvent('click', {
                        bubbles: true,
                        cancelable: true,
                        shiftKey: Boolean(ev?.shiftKey),
                    }));
                } else {
                    avatar.click?.();
                }
            });

            avatar.parentNode.insertBefore(item, avatar);
            item.appendChild(avatar);
            item.appendChild(caption);
            enhancedCount += 1;
        }
    }
    return enhancedCount;
}
