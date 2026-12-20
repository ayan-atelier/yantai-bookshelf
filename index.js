import { MODULE, DEFAULT_CROP, DEFAULT_APPEARANCE, normalizeAppearance, fileStem, entityKey, aliasKey, bounded, timestamp, normalizeRows, mergeDetails, displayChatName, entitiesFromContext, isFavorite, isPinned, filterEntities, SORT_OPTIONS, normalizeSort, createArchiveCache, switchNativeChat, createNativeChat, deleteNativeChat, selectedEntityMatches } from './core.js';
import { pageSize, pageWindow, filterFolder, attachOrganizer, shelfView, rememberShelfView } from './organizer.js';
import { BOOKSHELF_VERSION, createVersionManager } from './versions.js';
import { openVersionDialog } from './version-ui.js';
import { attachHomeLayout } from './layout.js';
import { createCoverThumbnailCache } from './cover-cache.js';

const appRoot = new URL('../../../../', import.meta.url);
const nativeModuleURL = import.meta.url;
if (nativeModuleURL && typeof document !== 'undefined') {
    try {
        const cssPath = new URL('./style.css', nativeModuleURL).pathname;
        for (const link of document.querySelectorAll('link[rel="stylesheet"]')) {
            const raw = String(link.getAttribute('href') || '');
            if (raw && (raw.includes(cssPath) || /(?:yantai|jingdu)-bookshelf\/style\.css/i.test(raw)) && !raw.includes(`v=${BOOKSHELF_VERSION}`)) {
                link.setAttribute('href', `${raw.split('?')[0]}?v=${encodeURIComponent(BOOKSHELF_VERSION)}`);
            }
        }
    } catch { /* ignore */ }
}
const CONTROL_KEY = Symbol.for('yantai.control.registry.v1');
const ctx = () => globalThis.SillyTavern.getContext();
const url = path => new URL(path, appRoot).href;
const shells = new Set();
const listeners = [];
const requests = new Set();
const counts = new Map();
const pendingCounts = new Map();
const fileCache = createArchiveCache();
const detailCache = createArchiveCache();
const queue = [];
let activeJobs = 0;
let enabledRuntime = false;
let hasAppBooted = false;
let lastBlankRecoverAt = 0;
let opening = false;
let dismissedHome = false;
let preservingHomeDelete = false;
let pendingHomeScrollAnchor = null;
let releaseHomeScrollLock = null;
let observer;
let frame;
let welcomeModule;
let coreModule;
let groupModule;
let worldInfoModule;
let rootHome;
let cardsRevision = 0;
let avatarRevision = 0;
let lastActiveEntityKey = '';
let dialogId = 0;
let characterIndex;
let characterSource;
let characterLength = -1;
let characterRevision = -1;
let versionManager;
let controlModule;
let galleryVisitEpoch = 0;
const visitCoverPicks = new Map();
const coverThumbCache = createCoverThumbnailCache();
let onExternalGalleryUpdated = null;
let onExternalAppearanceUpdated = null;
let onControlRegistryUpdated = null;

function isStMateInstalled() {
    return Boolean(globalThis[CONTROL_KEY]?.modules?.has?.('st-mate'));
}
function syncStandaloneSettingsButtons() {
    const hideStandalone = isStMateInstalled();
    for (const shell of shells) {
        if (shell.standaloneSettingsBtn) {
            shell.standaloneSettingsBtn.hidden = hideStandalone;
        }
    }
}

function settings() {
    const store = ctx().extensionSettings;
    if (!store[MODULE] || typeof store[MODULE] !== 'object') store[MODULE] = {};
    const s = store[MODULE];
    if (typeof s.enabled !== 'boolean') s.enabled = true;
    if (typeof s.hideHomeComposer !== 'boolean') s.hideHomeComposer = true;
    for (const key of ['favorites', 'aliases', 'crops', 'galleries', 'avatarStamps']) if (!s[key] || typeof s[key] !== 'object' || Array.isArray(s[key])) s[key] = {};
    if (typeof s.avatarEpoch !== 'number' || !Number.isFinite(s.avatarEpoch) || s.avatarEpoch < 0) s.avatarEpoch = 0;
    if (!Array.isArray(s.pinned)) s.pinned = [];
    s.sort = normalizeSort(s.sort);
    s.pageSize = pageSize(s.pageSize);
    s.appearance = normalizeAppearance(s.appearance);
    return s;
}
function applyAppearanceToRoot(rootEl, app = settings().appearance) {
    if (!rootEl) return;
    const norm = normalizeAppearance(app);
    rootEl.style.setProperty('--jd-card-radius', `${norm.cardRadius}px`);
    if (norm.desktopCols > 0) rootEl.dataset.jdDesktopCols = String(norm.desktopCols);
    else delete rootEl.dataset.jdDesktopCols;
    if (norm.mobileCols !== 2) rootEl.dataset.jdMobileCols = String(norm.mobileCols);
    else delete rootEl.dataset.jdMobileCols;
    if (norm.coverRatio !== '3:4') rootEl.dataset.jdRatio = norm.coverRatio;
    else delete rootEl.dataset.jdRatio;
    if (norm.toolStyle !== 'pill') rootEl.dataset.jdToolStyle = norm.toolStyle;
    else delete rootEl.dataset.jdToolStyle;
    if (!norm.showSaveCount) rootEl.dataset.jdHideCount = '1';
    else delete rootEl.dataset.jdHideCount;
    if (!norm.showTags) rootEl.dataset.jdHideTags = '1';
    else delete rootEl.dataset.jdHideTags;
    if (!norm.showBottomBar) rootEl.dataset.jdHideBottom = '1';
    else delete rootEl.dataset.jdHideBottom;
    if (norm.directOpenLatest) rootEl.dataset.jdDirectOpen = '1';
    else delete rootEl.dataset.jdDirectOpen;
}
function syncAllShellAppearances({ redrawCards = false } = {}) {
    const app = settings().appearance;
    for (const shell of shells) {
        applyAppearanceToRoot(shell.root, app);
        if (redrawCards) shell.draw();
    }
}
function save() { ctx().saveSettingsDebounced(); }
function registerControlModule() {
    const registry = globalThis[CONTROL_KEY] || (globalThis[CONTROL_KEY] = { version: 1, modules: new Map() });
    if (!(registry.modules instanceof Map)) registry.modules = new Map();
    controlModule = {
        id: 'yantai-bookshelf', label: '角色书架', version: BOOKSHELF_VERSION, schemaVersion: 1, namespace: MODULE,
        inspect() {
            const value = settings();
            const favoriteCount = Object.values(value.favorites || {}).filter(Boolean).length;
            const cropCount = Object.keys(value.crops || {}).length;
            return {
                installed: true, enabled: value.enabled !== false, health: 'ok',
                sources: [{ kind: 'host-settings', namespace: MODULE, scope: 'host', portable: 'partial', readable: true, writable: true }, { kind: 'server-asset', namespace: 'characters', scope: 'server', portable: 'yes', readable: true, writable: false }],
                checks: [{ id: 'settings', label: '书架设置', status: 'ok', detail: `收藏 ${favoriteCount} 项 · 裁切 ${cropCount} 项` }, { id: 'sync', label: '跨设备', status: 'degraded', detail: '设置依赖酒馆扩展设置，尚未启用版本化冲突提示' }],
            };
        },
        getAppearance() {
            return { ...settings().appearance };
        },
        updateAppearance(patch = {}) {
            const s = settings();
            const prev = s.appearance;
            const next = normalizeAppearance(
                patch === null ? DEFAULT_APPEARANCE : { ...prev, ...(patch && typeof patch === 'object' ? patch : {}) },
            );
            s.appearance = next;
            save();
            const toolsChanged =
                prev.showPin !== next.showPin ||
                prev.showFavorite !== next.showFavorite ||
                prev.showCrop !== next.showCrop ||
                prev.showGallery !== next.showGallery ||
                prev.directOpenLatest !== next.directOpenLatest;
            syncAllShellAppearances({ redrawCards: toolsChanged });
            return { ...next };
        },
        async setEnabled(value) {
            const enabled = Boolean(value);
            settings().enabled = enabled;
            dismissedHome = false;
            save();
            updateEnabledUi(enabled);
            if (!enabled) {
                unmountHome();
                document.querySelectorAll('.jd-shelf-dialog[open]').forEach(dialog => dialog.close());
            }
            scheduleHome();
            for (const shell of shells) shell.draw();
            globalThis.dispatchEvent?.(new CustomEvent('yantai:control:updated'));
            return enabled;
        },
    };
    registry.modules.set(controlModule.id, controlModule);
    globalThis.dispatchEvent?.(new CustomEvent('yantai:control:updated'));
}
function unregisterControlModule() {
    const registry = globalThis[CONTROL_KEY];
    if (registry?.modules instanceof Map && registry.modules.get('yantai-bookshelf') === controlModule) registry.modules.delete('yantai-bookshelf');
    globalThis.dispatchEvent?.(new CustomEvent('yantai:control:updated'));
    controlModule = null;
}
function element(tag, className = '', text = '') {
    const el = document.createElement(tag);
    if (className) el.className = className;
    if (text) el.textContent = text;
    return el;
}
function button(text, className, click, title) {
    const el = element('button', className, text); el.type = 'button';
    const clsList = className.split(' ');
    const isPin = clsList.includes('jd-pin');
    const isFav = clsList.includes('jd-favorite');
    const isGal = clsList.includes('jd-gallery');
    if (text === '⌖' || isPin || isFav || isGal) {
        el.textContent = '';
        const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
        svg.setAttribute('viewBox', '0 0 24 24'); svg.setAttribute('width', '16'); svg.setAttribute('height', '16');
        svg.setAttribute('aria-hidden', 'true'); svg.setAttribute('fill', 'none'); svg.setAttribute('stroke', 'currentColor');
        svg.setAttribute('stroke-width', '1.5'); svg.setAttribute('stroke-linecap', 'round'); svg.setAttribute('stroke-linejoin', 'round');
        const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
        path.setAttribute('d', text === '⌖'
            ? 'M6 3v12a3 3 0 0 0 3 3h12M3 6h12a3 3 0 0 1 3 3v12'
            : isGal
                ? 'M4 6a2 2 0 0 1 2-2h12a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6zm4.5 4.5a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3zm11.5 5.5-4.5-4.5-3.5 3.5-2-2L4 19'
                : isFav
                    ? 'M12 3.2l2.7 5.5 6.1.9-4.4 4.3 1 6.1L12 17.1 6.6 20l1-6.1-4.4-4.3 6.1-.9L12 3.2z'
                    : 'M9 3h6v6l3 4v2H6v-2l3-4V3M12 15v6');
        svg.append(path); el.append(svg);
    }
    if (title) { el.title = title; el.setAttribute('aria-label', title); }
    if (click) el.addEventListener('click', click);
    return el;
}
function report(message) {
    for (const shell of shells) shell.notice.textContent = message;
    const top = [...document.querySelectorAll('.jd-shelf-dialog[open] .jd-shelf-notice')].at(-1);
    if (top) top.textContent = message;
    if (globalThis.toastr && message) globalThis.toastr.info(message, '砚台 · 角色书架');
}
const loadWelcome = () => welcomeModule ||= import(new URL('scripts/welcome-screen.js', appRoot).href);
const loadCore = () => coreModule ||= import(new URL('script.js', appRoot).href);
const loadGroups = () => groupModule ||= import(new URL('scripts/group-chats.js', appRoot).href);
const loadWorldInfo = () => worldInfoModule ||= import(new URL('scripts/world-info.js', appRoot).href).catch(() => null);

async function saveConfirmedSettings() {
    const api = await loadCore(), context = ctx(), types = context.eventTypes || context.event_types;
    if (!api.saveSettings || !types.SETTINGS_UPDATED) throw new Error('当前酒馆无法确认设置已保存，请先更新酒馆。');
    let acknowledged = false;
    const confirmed = () => { acknowledged = true; };
    context.eventSource.on(types.SETTINGS_UPDATED, confirmed);
    try {
        await api.saveSettings();
        if (!acknowledged) throw new Error('书架设置尚未保存成功，已停止操作。请检查酒馆连接。');
    } finally {
        context.eventSource.removeListener ? context.eventSource.removeListener(types.SETTINGS_UPDATED, confirmed) : context.eventSource.off(types.SETTINGS_UPDATED, confirmed);
    }
}
async function prepareVersionChange() {
    const [api, groups] = await Promise.all([loadCore(), loadGroups()]);
    if (opening || api.is_send_press || api.isChatSaving || groups.is_group_generating) throw new Error('酒馆正在生成、打开或保存聊天，请结束后再切换版本。');
    if (hasSelection() && ctx().chat?.length) {
        if (!ctx().saveChat) throw new Error('请先返回酒馆首页，再切换版本。');
        await ctx().saveChat();
    }
}
function showVersionManager() {
    versionManager ||= createVersionManager({
        settings, save, flush: saveConfirmedSettings, context: ctx, apiRoot: appRoot,
        moduleURL: nativeModuleURL,
        helperId: globalThis[Symbol.for('jingdu.bookshelf.helper.runtime')]?.scriptId,
        beforeChange: prepareVersionChange,
    });
    openVersionDialog({ manager: versionManager, element, button, dialog, currentVersion: BOOKSHELF_VERSION,
        notify: report, refresh: async () => { await prepareVersionChange(); await saveConfirmedSettings(); location.reload(); } });
}

function assistantAvatar() {
    const chosen = ctx().accountStorage?.getItem('assistant');
    return chosen && ctx().characters?.some(c => c.avatar === chosen) ? chosen : 'default_Assistant.png';
}
function charFor(entity) {
    const source = ctx().characters || [];
    if (source !== characterSource || source.length !== characterLength || characterRevision !== cardsRevision) {
        characterSource = source; characterLength = source.length; characterRevision = cardsRevision;
        characterIndex = new Map(source.filter(Boolean).map(c => [c.avatar, c]));
    }
    return characterIndex.get(entity.id);
}
function groupFor(entity) { return (ctx().groups || []).find(g => String(g.id) === entity.id); }

async function request(path, body) {
    const controller = new AbortController();
    requests.add(controller);
    const timeout = setTimeout(() => controller.abort(), 30000);
    try {
        const response = await fetch(url(path), { method: 'POST', headers: ctx().getRequestHeaders(), body: JSON.stringify(body), signal: controller.signal, cache: 'no-store' });
        if (!response.ok) throw new Error(`读取失败（HTTP ${response.status}）`);
        return await response.json();
    } catch (error) {
        if (error.name === 'AbortError') throw new Error('读取存档超时，可以稍后重试');
        throw error;
    } finally { clearTimeout(timeout); requests.delete(controller); }
}

async function readFiles(entity) {
    if (entity.kind === 'assistant') return [];
    if (entity.kind === 'group') {
        const group = groupFor(entity);
        if (!group) throw new Error('这个群聊已不在角色列表中，请刷新书架');
        return [...new Set(group.chats || [])].map(name => ({ name: fileStem(name), date: 0, messages: null }));
    }
    const character = charFor(entity);
    if (!character) throw new Error('这张角色卡已被移动或改名，请刷新书架');
    let data;
    try {
        data = await request('api/characters/chats', { avatar_url: entity.id, simple: true });
    } catch (error) {
        try {
            data = await request('api/characters/chats', { avatar_url: entity.id });
        } catch {
            if (/Unexpected IPC byte response/i.test(String(error?.message || error))) {
                const activeChat = fileStem(character.chat);
                if (activeChat && (character.chat_size > 0 || timestamp(character.date_last_chat) > 0 || selectedEntityMatches(ctx(), entity))) {
                    return [{ name: activeChat, date: timestamp(character.date_last_chat), messages: null, fallback: true }];
                }
                const emptyFallback = [];
                emptyFallback.fallback = true;
                return emptyFallback;
            }
            throw error;
        }
    }
    // Native 1.18.0 returns {error:true} when a new character has no chat folder.
    // Accept it only when native character metadata independently says no chats.
    if (data?.error === true && !(Number(character.chat_size) > 0) && !timestamp(character.date_last_chat)) return [];
    return normalizeRows(data);
}
async function readDetails(entity, files) {
    const data = entity.kind === 'group'
        ? await request('api/chats/search', { group_id: groupFor(entity)?.id ?? entity.id, query: '' })
        : await request('api/characters/chats', { avatar_url: entity.id });
    return mergeDetails(files, normalizeRows(data));
}

async function readDeletionFiles(entity) {
    if (entity.kind !== 'group') return readFiles(entity);
    const groups = await request('api/groups/all', {});
    if (!Array.isArray(groups)) throw new Error('群聊列表暂未读取');
    const remote = groups.find(g => String(g.id) === String(entity.id));
    const local = groupFor(entity);
    if (!remote || !local || !Array.isArray(remote.chats)) throw new Error('群聊已不存在，请刷新书架');
    local.chats = [...remote.chats]; local.chat_id = remote.chat_id;
    return [...new Set(remote.chats)].map(name => ({ name: fileStem(name), date: 0, messages: null }));
}

function activeEntityKeyFromContext() {
    const c = ctx();
    if (c?.groupId !== undefined && c.groupId !== null && c.groupId !== '') return entityKey('group', String(c.groupId));
    const avatar = c?.characterId !== undefined && c.characterId !== null && c.characterId !== '' ? c.characters?.[c.characterId]?.avatar : '';
    return typeof avatar === 'string' && avatar ? entityKey('char', avatar) : '';
}
function invalidateEntityArchive(key) {
    if (!key) return;
    counts.delete(key);
    fileCache.delete?.(key);
    detailCache.delete?.(key);
}
function entityAvatarStamp(entity) {
    if (!entity || entity.kind !== 'char') return avatarRevision;
    const s = settings();
    const per = Number(s.avatarStamps?.[entity.key]) || 0;
    const epoch = Number(s.avatarEpoch) || 0;
    return Math.max(per, epoch, avatarRevision);
}
function nextPersistentStamp(prev = 0) {
    const now = Date.now();
    return now > prev ? now : prev + 1;
}
function invalidateArchiveData({ bumpAvatars = false, entityKey: targetKey = '', entityId = '', persistAvatars = false } = {}) {
    cardsRevision++;
    if (bumpAvatars) {
        avatarRevision++;
        const cleanId = typeof entityId === 'string' && entityId.trim()
            ? entityId.trim()
            : typeof targetKey === 'string' && targetKey.startsWith('char:')
                ? targetKey.slice(5).trim()
                : '';
        const cleanKey = typeof targetKey === 'string' && targetKey.trim()
            ? targetKey.trim()
            : cleanId ? entityKey('char', cleanId) : '';
        if (cleanId) {
            if (persistAvatars && cleanKey) {
                const s = settings();
                const prev = Number(s.avatarStamps[cleanKey]) || 0;
                s.avatarStamps[cleanKey] = nextPersistentStamp(prev);
                save();
            }
            void coverThumbCache.deleteEntityCache(cleanId);
        } else {
            if (persistAvatars) {
                const s = settings();
                s.avatarEpoch = nextPersistentStamp(Number(s.avatarEpoch) || 0);
                save();
            }
            void coverThumbCache.clearAllCache();
        }
    }
    counts.clear(); fileCache.clear(); detailCache.clear();
}
function getFiles(entity, options) {
    return fileCache.load(entity.key, () => readFiles(entity), options);
}
function getDetails(entity, files) {
    return detailCache.load(entity.key, () => readDetails(entity, files)).then(details => mergeDetails(files, details));
}

function pump() {
    while (activeJobs < 3 && queue.length) {
        const task = queue.shift(); activeJobs++;
        task().finally(() => { activeJobs--; pump(); });
    }
}
function loadCount(entity, force = false) {
    if (!force && counts.has(entity.key)) return Promise.resolve(counts.get(entity.key));
    const revision = cardsRevision;
    const jobKey = `${revision}:${entity.key}`;
    if (pendingCounts.has(jobKey)) return pendingCounts.get(jobKey);
    const result = new Promise(resolve => {
        queue.push(async () => {
            let value = null;
            const needed = [...shells].some(view => view.visible.has(entity.key) || (normalizeSort(settings().sort) === 'count' && view.countTargets?.has(entity.key)));
            if (revision !== cardsRevision || !enabledRuntime || !needed) { pendingCounts.delete(jobKey); resolve(undefined); return; }
            try { value = (await getFiles(entity)).length; if (revision === cardsRevision) counts.set(entity.key, value); }
            catch { if (revision === cardsRevision) counts.set(entity.key, null); /* Unknown is not zero. */ }
            finally { pendingCounts.delete(jobKey); resolve(revision === cardsRevision ? value : undefined); }
        });
    });
    pendingCounts.set(jobKey, result); pump(); return result;
}

function dateLabel(value, relative = true) {
    const time = timestamp(value);
    if (!time) return '尚未游玩';
    const date = new Date(time);
    const delta = Date.now() - time;
    if (relative && delta >= 0 && delta < 86400000) {
        if (delta < 60000) return '刚刚玩过';
        if (delta < 3600000) return `${Math.floor(delta / 60000)} 分钟前`;
        return `${Math.floor(delta / 3600000)} 小时前`;
    }
    return new Intl.DateTimeFormat('zh-CN', { year: 'numeric', month: '2-digit', day: '2-digit', ...(relative ? {} : { hour: '2-digit', minute: '2-digit' }) }).format(date);
}
function imageSource(entity) {
    if (entity.kind === 'char') return entity.id && entity.id !== 'none' ? url(`characters/${encodeURIComponent(entity.id)}`) : '';
    if (entity.kind === 'group' && typeof entity.avatar === 'string' && entity.avatar !== 'none') {
        try { const parsed = new URL(entity.avatar, appRoot); if (['http:', 'https:'].includes(parsed.protocol) || entity.avatar.startsWith('data:image/')) return parsed.href; } catch {}
    }
    return '';
}
function resolveSafeGalleryHref(rawUrl) {
    if (typeof rawUrl !== 'string' || !rawUrl.trim()) return '';
    const trimmed = rawUrl.trim().replace(/\\/g, '/');
    if (/^(?:javascript|data|vbscript):/i.test(trimmed)) return '';
    try {
        const parsed = new URL(trimmed.startsWith('/') ? trimmed.slice(1) : trimmed, appRoot);
        if (parsed.protocol === 'http:' || parsed.protocol === 'https:') return parsed.href;
    } catch {}
    return '';
}

function resolveEntityCoverChoice(entity) {
    const s = settings();
    const baseSrc = imageSource(entity);
    const baseCrop = s.crops[entity.key] || DEFAULT_CROP;
    const stamp = entityAvatarStamp(entity);
    const primary = baseSrc
        ? {
            id: 'primary',
            src: entity.kind === 'char' ? `${baseSrc}${baseSrc.includes('?') ? '&' : '?'}yantai=${stamp}` : baseSrc,
            crop: `${bounded(baseCrop.x, 50)}% ${bounded(baseCrop.y, 25)}%`,
            fallbackSrc: '',
        }
        : null;

    if (entity.kind !== 'char') return primary;

    const gal = s.galleries?.[entity.key];
    const rawItems = Array.isArray(gal?.items) ? gal.items : [];
    if (rawItems.length === 0) return primary;

    const pool = primary ? [primary] : [];
    for (const it of rawItems) {
        if (!it || typeof it !== 'object') continue;
        const href = resolveSafeGalleryHref(it.url);
        if (!href) continue;
        pool.push({
            id: String(it.id || href),
            src: href,
            crop: `${bounded(it.x, 50)}% ${bounded(it.y, 25)}%`,
            fallbackSrc: primary?.src || '',
        });
    }
    if (pool.length <= 1) return pool[0] || null;

    if (gal?.randomCover) {
        const cacheKey = `${galleryVisitEpoch}:${entity.key}:${pool.length}`;
        let idx = visitCoverPicks.get(cacheKey);
        if (idx === undefined || idx < 0 || idx >= pool.length) {
            idx = Math.floor(Math.random() * pool.length);
            visitCoverPicks.set(cacheKey, idx);
        }
        return pool[idx];
    }

    if (typeof gal?.selectedId === 'string' && gal.selectedId && gal.selectedId !== 'primary') {
        const matched = pool.find(item => item.id === gal.selectedId);
        if (matched) return matched;
    }
    return pool[0];
}

function cover(entity, className = 'jd-cover') {
    const box = element('div', className);
    const fallback = element('span', 'jd-cover-letter', entity.assistant ? 'ST' : [...entity.name][0] || '书');
    fallback.setAttribute('aria-hidden', 'true'); box.append(fallback);
    const chosen = resolveEntityCoverChoice(entity);
    if (chosen?.src) {
        const img = element('img'); img.alt = '';
        img.setAttribute('data-th-color-preserve', '1');
        img.loading = 'lazy'; img.decoding = 'async'; img.style.objectPosition = chosen.crop;
        const charMeta = entity.kind === 'char' ? charFor(entity) : null;
        box.append(img);
        coverThumbCache.attachCoverImage(img, {
            entity,
            chosenSrc: chosen.src,
            fallbackSrc: chosen.fallbackSrc || '',
            baseHref: appRoot.href,
            avatarRevision: entityAvatarStamp(entity),
            dataSize: Number(charMeta?.data_size) || 0,
        });
    }
    return box;
}

function dialog(title, wide = false) {
    const modal = element('dialog', `jd-shelf-dialog${wide ? ' jd-shelf-wide' : ''}`);
    const head = element('header', 'jd-dialog-head');
    const heading = element('h2', '', title); heading.id = `jd-heading-${++dialogId}`;
    modal.setAttribute('aria-labelledby', heading.id);
    const close = button('×', 'jd-icon-button', () => modal.close(), '关闭');
    head.append(heading, close);
    const body = element('div', 'jd-dialog-body');
    const notice = element('p', 'jd-shelf-notice'); notice.setAttribute('role', 'status');
    modal.append(head, body, notice); document.body.append(modal);
    const priorFocus = document.activeElement;
    modal.addEventListener('close', () => { modal.remove(); if (priorFocus?.isConnected) priorFocus.focus({ preventScroll: true }); });
    modal.addEventListener('click', event => {
        if (event.target !== modal) return;
        const rect = modal.getBoundingClientRect();
        if (event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom) modal.close();
    });
    modal.showModal();
    return { modal, body, notice };
}

function setBusy(value) {
    opening = value;
    document.querySelectorAll('.jd-open-card,.jd-open-chat,.jd-open-native,.jd-new-chat,.jd-delete-chat,.jd-edit-alias,.jd-add-character,.jd-delete-character,.jd-delete-selected,.jd-replace-avatar,#jd-bookshelf-settings button').forEach(el => { el.disabled = value; });
    document.getElementById('jd-bookshelf-open')?.setAttribute('aria-disabled', String(value));
}
async function safeAction(action) {
    if (opening) return;
    for (const shell of shells) shell.notice.textContent = '';
    document.querySelectorAll('.jd-shelf-dialog .jd-shelf-notice').forEach(el => { el.textContent = ''; });
    setBusy(true);
    try { await action(); }
    catch (error) { console.warn('[砚台书架]', error); report(error.message || '暂时未能打开，请重试或使用原生入口'); }
    finally { setBusy(false); }
}

// Always call the native selectors, which own saving, metadata, lore bindings,
// regex activation and CHAT_CHANGED notifications used by other extensions.
async function openNative(entity, filename = null) {
    releaseHomeScrollLock?.();
    await switchNativeChat({ context: ctx, entity, filename, api: await loadCore(), groups: await loadGroups(), openAssistant: async () => (await loadWelcome()).openPermanentAssistantChat() });
    document.querySelectorAll('.jd-shelf-dialog[open]').forEach(d => d.close());
    unmountHome(); invalidateEntityArchive(entity.key);
    lastActiveEntityKey = entity.key;
}

function choose(entity) {
    if (opening) return;
    if (entity.kind === 'assistant') return safeAction(() => openNative(entity));
    if (settings().appearance.directOpenLatest) return safeAction(() => openNative(entity));
    showArchives(entity, fileCache.peek(entity.key));
}
async function newChat(entity) {
    const revision = cardsRevision;
    const charMeta = entity.kind === 'char' ? charFor(entity) : null;
    // SillyTavern/TauriTavern populates charMeta.chat with a placeholder "<name> - <timestamp>" upon card import even with 0 saved chats.
    // Only chat_size > 0 or date_last_chat > 0 indicates real chat history on disk.
    const hasMetadataHistory = Boolean(
        charMeta && (Number(charMeta.chat_size) > 0 || timestamp(charMeta.date_last_chat) > 0),
    );
    let files;
    let filesConfirmed = false;
    try {
        files = await getFiles(entity, { fresh: true });
        filesConfirmed = !files?.fallback;
    } catch {
        const activeChat = charMeta && (hasMetadataHistory || selectedEntityMatches(ctx(), entity))
            ? fileStem(charMeta.chat)
            : '';
        files = activeChat ? [{ name: activeChat }] : [];
    }
    if (!enabledRuntime || revision !== cardsRevision) throw new Error('聊天或角色列表已经变化，请重新选择。');
    // Selecting a genuinely never-played character already creates its first greeting.
    // Reuse that fresh story when listing confirmed 0 archives (or fallback listing with 0 metadata history)
    // and the opened chat has no prior conversation.
    // Note: multi-greeting cards store alternate_greetings in chat[0].swipes, so swipes.length > 1 on floor 0 is still a fresh greeting!
    const confirmedZeroArchives = filesConfirmed && !files.length;
    const fallbackLooksNeverPlayed = !filesConfirmed && !files.length && !hasMetadataHistory;
    if ((confirmedZeroArchives || fallbackLooksNeverPlayed) && !selectedEntityMatches(ctx(), entity)) {
        await openNative(entity);
        const loadedChat = ctx().chat;
        const openedExistingStory = Array.isArray(loadedChat) && (
            loadedChat.length > 1 ||
            (loadedChat.length === 1 && Boolean(loadedChat[0]?.is_user))
        );
        if (!openedExistingStory) return;
    }
    releaseHomeScrollLock?.();
    await createNativeChat({ context: ctx, entity, api: await loadCore(), groups: await loadGroups(), openAssistant: async () => (await loadWelcome()).openPermanentAssistantChat() });
    document.querySelectorAll('.jd-shelf-dialog[open]').forEach(d => d.close());
    unmountHome(); invalidateEntityArchive(entity.key);
    lastActiveEntityKey = entity.key;
}

function updateCounts(key, count) {
    if (count === undefined) return;
    for (const shell of shells) {
        const item = shell.visible.get(key);
        if (!item) continue;
        const badge = item.querySelector('.jd-save-count');
        if (badge) badge.textContent = count === null ? '查看存档' : count ? `${count} 个存档` : '开始新故事';
        const action = item.querySelector('.jd-card-action');
        if (action) action.textContent = settings().appearance.directOpenLatest ? '续聊 ↗' : '查看存档 ↗';
    }
}

function captureHomeScrollAnchor() {
    const chatEl = document.getElementById('chat');
    const docEl = document.scrollingElement || document.documentElement;
    return {
        chatTop: chatEl ? Math.max(0, chatEl.scrollTop || 0) : 0,
        docTop: docEl ? Math.max(0, docEl.scrollTop || 0) : Math.max(0, globalThis.scrollY || 0),
    };
}

function applyHomeScrollAnchor(anchor) {
    if (!anchor) return;
    const chatEl = document.getElementById('chat');
    if (chatEl && rootHome?.root?.isConnected && Math.abs((chatEl.scrollTop || 0) - anchor.chatTop) > 1) {
        chatEl.scrollTop = anchor.chatTop;
    }
    const docEl = document.scrollingElement || document.documentElement;
    if (docEl && Math.abs((docEl.scrollTop || 0) - anchor.docTop) > 1) {
        docEl.scrollTop = anchor.docTop;
    }
}

function lockHomeScrollPosition(anchor, durationMs = 1100) {
    releaseHomeScrollLock?.();
    if (!anchor) return;
    pendingHomeScrollAnchor = anchor;
    applyHomeScrollAnchor(anchor);

    const timers = [];
    const frames = [];
    const chatEl = document.getElementById('chat');
    let stopped = false;

    const enforce = () => {
        if (stopped || !enabledRuntime || hasSelection()) return;
        applyHomeScrollAnchor(anchor);
    };
    const cancel = () => {
        if (stopped) return;
        stopped = true;
        if (pendingHomeScrollAnchor === anchor) pendingHomeScrollAnchor = null;
        for (const id of timers) clearTimeout(id);
        for (const id of frames) cancelAnimationFrame(id);
        chatEl?.removeEventListener('scroll', onScroll);
        globalThis.removeEventListener?.('scroll', onScroll);
        for (const evt of ['wheel', 'touchstart', 'touchmove', 'pointerdown']) {
            globalThis.removeEventListener?.(evt, onUserInteract, { capture: true });
        }
        globalThis.removeEventListener?.('keydown', onKeyInteract, true);
        if (releaseHomeScrollLock === cancel) releaseHomeScrollLock = null;
    };
    const onScroll = () => {
        if (stopped) return;
        enforce();
    };
    const onUserInteract = () => cancel();
    const onKeyInteract = event => {
        if (['ArrowUp', 'ArrowDown', 'PageUp', 'PageDown', 'Home', 'End', ' '].includes(event.key)) {
            cancel();
        }
    };

    chatEl?.addEventListener('scroll', onScroll, { passive: true });
    globalThis.addEventListener?.('scroll', onScroll, { passive: true });
    for (const evt of ['wheel', 'touchstart', 'touchmove', 'pointerdown']) {
        globalThis.addEventListener?.(evt, onUserInteract, { capture: true, passive: true });
    }
    globalThis.addEventListener?.('keydown', onKeyInteract, true);

    if (typeof requestAnimationFrame === 'function') {
        const f1 = requestAnimationFrame(() => {
            enforce();
            const f2 = requestAnimationFrame(enforce);
            frames.push(f2);
        });
        frames.push(f1);
    }
    for (const wait of [0, 40, 120, 240, 420, 700, durationMs]) {
        timers.push(setTimeout(() => {
            enforce();
            if (wait >= durationMs) cancel();
        }, wait));
    }
    releaseHomeScrollLock = cancel;
}

function showArchives(entity, cached) {
    const existing = [...document.querySelectorAll('.jd-archives-dialog[open]')].find(d => d.dataset.entity === entity.key);
    if (existing) { existing.querySelector('.jd-dialog-head button')?.focus(); return; }
    const openedHomeAnchor = rootHome?.root?.isConnected ? captureHomeScrollAnchor() : null;
    const { modal, body, notice } = dialog(entity.name);
    modal.classList.add('jd-archives-dialog'); modal.dataset.entity = entity.key;
    const revision = cardsRevision;
    const current = () => enabledRuntime && revision === cardsRevision && modal.isConnected && modal.open;
    const top = element('div', 'jd-archive-toolbar');
    const sub = element('p', 'jd-dialog-intro', '正在读取存档…');
    const add = button('＋ 新聊天', 'jd-text-button jd-new-chat', () => {
        safeAction(() => newChat(entity));
    }, `为${entity.name}新建聊天`);
    add.disabled = opening;
    top.append(sub, add);
    const list = element('div', 'jd-save-list'); body.append(top, list);
    let rows = cached === undefined ? null : mergeDetails(cached, []);
    let detailsState = 'loading', requestId = 0;
    const draw = () => {
        const activeName = document.activeElement?.closest('.jd-save-row')?.dataset.filename;
        list.replaceChildren();
        sub.textContent = rows === null ? '正在读取存档…' : `${rows.length} 个存档 · 最近游玩的排在前面`;
        if (rows === null) { list.append(element('p', 'jd-loading', '正在读取存档列表，可以随时关闭。')); return; }
        if (!rows.length) list.append(element('p', 'jd-empty', '还没有存档，点「＋ 新聊天」开始。'));
        for (const row of rows) {
            const item = element('div', 'jd-save-row'); item.dataset.filename = row.name;
            const main = button('', 'jd-open-chat', () => {
                safeAction(async () => {
                    if (row.fallback) {
                        await openNative(entity);
                        return;
                    }
                    await openNative(entity, row.name);
                });
            });
            main.title = row.name; main.disabled = opening;
            const title = element('strong', '', displayChatName(entity, row, settings().aliases));
            const detail = element('small', '', [row.date ? dateLabel(row.date, false) : timestamp(row.name) ? dateLabel(timestamp(row.name), false) : '日期未知', row.messages == null ? '' : `${row.messages} 条消息`, row.size || ''].filter(Boolean).join(' · '));
            const previewText = row.preview || (detailsState === 'loading' ? '正在读取聊天片段…' : row.preview === '' ? '该条消息暂无可显示的正文。' : '聊天片段暂未读取，可直接打开存档。');
            const preview = element('span', `jd-save-preview${row.preview ? '' : ' jd-preview-empty'}`, previewText);
            if (row.preview) preview.title = row.preview;
            main.append(title, detail, preview);
            const tools = element('div', 'jd-save-tools');
            const edit = button('✎', 'jd-icon-button jd-edit-alias', () => editAlias(entity, row, draw), '修改显示名');
            const remove = button('', 'jd-icon-button jd-delete-chat', () => confirmDelete(entity, row, modal, current), '删除这份存档');
            const icon = element('i', 'fa-solid fa-trash-can'); icon.setAttribute('aria-hidden', 'true');
            remove.append(icon); edit.disabled = remove.disabled = opening;
            tools.append(edit, remove); item.append(main, tools); list.append(item);
            if (activeName === row.name) main.focus({ preventScroll: true });
        }
    };
    const load = async (fresh = false) => {
        const id = ++requestId;
        try {
            const files = await getFiles(entity, { fresh });
            if (!current() || id !== requestId) return;
            counts.set(entity.key, files.length); updateCounts(entity.key, files.length);
            rows = mergeDetails(files, rows || []); detailsState = 'loading'; notice.textContent = ''; draw();
            if (!files.length) return;
            // Previews can be slow on long chats; filenames are already usable.
            getDetails(entity, files).then(details => {
                if (current() && id === requestId) { rows = details; detailsState = 'ready'; draw(); }
            }).catch(() => {
                if (current() && id === requestId) { detailsState = 'error'; draw(); notice.textContent = '聊天片段暂未读取，仍可直接打开存档，或点「刷新列表」重试。'; }
            });
        } catch (error) {
            if (current() && id === requestId) {
                sub.textContent = rows === null ? '存档列表暂未读取' : sub.textContent;
                if (rows === null) {
                    list.replaceChildren(button('直接打开当前聊天 ↗', 'jd-primary-button jd-open-native', () => {
                        safeAction(() => openNative(entity));
                    }));
                }
                notice.textContent = `${error.message || '读取失败'}，可直接打开当前聊天或点「刷新列表」重试。`;
            }
        }
    };
    const foot = element('div', 'jd-dialog-footer');
    foot.append(button('刷新列表', 'jd-text-button', () => { detailCache.clear(); load(true); }));
    foot.append(button('在原生界面管理存档', 'jd-text-button jd-open-native', () => {
        safeAction(async () => {
            await openNative(entity);
            const api = await loadCore();
            if (typeof api.displayPastChats === 'function') await api.displayPastChats();
        });
    }));
    if (entity.kind === 'char') {
        const remove = button('', 'jd-icon-button jd-delete-character', () => deleteCharacterFromShelf(entity, modal, openedHomeAnchor), `删除角色卡「${entity.name}」`);
        const icon = element('i', 'fa-solid fa-trash-can'); icon.setAttribute('aria-hidden', 'true');
        remove.append(icon); remove.disabled = opening; foot.append(remove);
    }
    body.append(foot); draw(); void load();
}

function confirmDelete(entity, row, archive, current) {
    if (opening || !current()) return;
    const { modal, body, notice } = dialog('删除这份存档？');
    modal.classList.add('jd-delete-dialog');
    const name = displayChatName(entity, row, settings().aliases);
    const label = element('strong', 'jd-delete-name', name);
    const info = element('p', 'jd-dialog-intro', [entity.name, row.date ? dateLabel(row.date, false) : '', row.messages == null ? '' : `${row.messages} 条消息`].filter(Boolean).join(' · '));
    body.append(label, info);
    if (name !== row.name) body.append(element('p', 'jd-delete-file', `原文件名：${row.name}`));
    body.append(element('p', 'jd-dialog-intro', '删除后无法在书架恢复。角色卡和其他存档会保留。'));
    const wasActive = selectedEntityMatches(ctx(), entity) && fileStem(ctx().getCurrentChatId()) === row.name;
    if (wasActive) body.append(element('p', 'jd-dialog-intro', '这是正在打开的存档，确认后会先退出当前聊天。'));
    const location = () => JSON.stringify([ctx().groupId ?? null, ctx().characters?.[ctx().characterId]?.avatar ?? null, ctx().getCurrentChatId() ?? null]);
    const originalLocation = location();
    let pending = false;
    const cancel = button('取消', 'jd-secondary-button', () => modal.close());
    const commit = button('删除存档', 'jd-primary-button jd-delete-confirm', async () => {
        if (pending || opening) return;
        pending = true; setBusy(true); notice.textContent = '';
        cancel.disabled = commit.disabled = true;
        const close = modal.querySelector('.jd-dialog-head button'); close.disabled = true;
        commit.textContent = '正在删除…';
        try {
            const result = await deleteNativeChat({ context: ctx, entity, filename: row.name, api: await loadCore(), groups: await loadGroups(), listFiles: readDeletionFiles, isCurrent: () => current() && modal.open, isEnabled: () => enabledRuntime });
            const s = settings(); delete s.aliases[aliasKey(entity.key, row.name)]; save();
            invalidateArchiveData(); counts.set(entity.key, result.files.length);
            for (const shell of shells) shell.draw(); updateCounts(entity.key, result.files.length);
            const samePlace = result.closedCurrent ? !hasSelection() : location() === originalLocation;
            if (enabledRuntime && samePlace) {
                const scrollTop = archive.scrollTop;
                modal.close(); archive.close();
                const next = entityForKey(entity.key);
                if (next) {
                    showArchives(next, result.files);
                    const updated = [...document.querySelectorAll('.jd-archives-dialog[open]')].find(d => d.dataset.entity === entity.key);
                    if (updated) updated.scrollTop = scrollTop;
                }
                globalThis.toastr?.success('已删除这份存档。', '砚台 · 角色书架');
            }
        } catch (error) {
            const message = error.message || '删除未完成，请刷新列表检查';
            if (enabledRuntime) {
                if (!modal.isConnected && wasActive && !hasSelection()) {
                    const next = entityForKey(entity.key); if (next) showArchives(next);
                }
                report(message);
            }
        } finally {
            pending = false; setBusy(false); cancel.disabled = commit.disabled = close.disabled = false; commit.textContent = '删除存档';
        }
    });
    modal.addEventListener('cancel', event => { if (pending) event.preventDefault(); });
    modal.addEventListener('click', event => { if (pending && event.target === modal) event.stopImmediatePropagation(); }, true);
    const actions = element('div', 'jd-delete-actions'); actions.append(cancel, commit); body.append(actions); cancel.focus();
}

function escapeHtmlText(value) {
    return String(value ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;');
}

async function inspectExclusivePrimaryWorldBook(entity, c, api, wiMod) {
    const empty = { worldName: '', exists: false, exclusive: false };
    if (!c || !entity || entity.kind !== 'char') return empty;
    const list = Array.isArray(c.characters) ? c.characters : [];
    const chid = list.findIndex(item => item && item.avatar === entity.id);
    if (chid >= 0 && list[chid]?.shallow && list[chid]?.data?.extensions === undefined && typeof api?.unshallowCharacter === 'function') {
        await api.unshallowCharacter(chid).catch(() => {});
    }
    const charObj = (chid >= 0 ? list[chid] : null) || charFor(entity);
    const rawWorld = String(charObj?.data?.extensions?.world || '').trim();
    if (!rawWorld) return empty;

    const knownNames = [];
    if (Array.isArray(wiMod?.world_names)) {
        for (const n of wiMod.world_names) {
            const clean = typeof n === 'string' ? n.trim() : '';
            if (clean && !knownNames.includes(clean)) knownNames.push(clean);
        }
    }
    if (!knownNames.length && typeof c.getWorldInfoNames === 'function') {
        try {
            for (const n of c.getWorldInfoNames() || []) {
                const clean = typeof n === 'string' ? n.trim() : '';
                if (clean && !knownNames.includes(clean)) knownNames.push(clean);
            }
        } catch {}
    }
    if (!knownNames.length) {
        const sel = document.getElementById('world_info') || document.getElementById('world_editor_select');
        if (sel?.options) {
            for (const opt of sel.options) {
                const txt = String(opt?.textContent || '').trim();
                if (opt?.value !== '' && txt && !knownNames.includes(txt)) knownNames.push(txt);
            }
        }
    }

    const exists = knownNames.length === 0 ? true : knownNames.includes(rawWorld);
    if (!exists) return { worldName: rawWorld, exists: false, exclusive: false };

    const sharedByOtherChar = list.some(
        other => other && other.avatar !== entity.id && String(other?.data?.extensions?.world || '').trim() === rawWorld,
    );
    const selfStem = fileStem(entity.id);
    const rawCharLore =
        (Array.isArray(wiMod?.world_info?.charLore) && wiMod.world_info.charLore) ||
        (Array.isArray(c.worldInfo?.charLore) && c.worldInfo.charLore) ||
        [];
    const sharedByExtraLore = rawCharLore.some(entry => {
        if (!entry || typeof entry.name !== 'string') return false;
        if (entry.name === selfStem || entry.name === entity.id) return false;
        return Array.isArray(entry.extraBooks) && entry.extraBooks.some(b => String(b || '').trim() === rawWorld);
    });
    const globalSelected =
        (Array.isArray(wiMod?.selected_world_info) && wiMod.selected_world_info) ||
        (Array.isArray(c.worldInfo?.globalSelect) && c.worldInfo.globalSelect) ||
        [];
    const isGlobal = globalSelected.some(b => String(b || '').trim() === rawWorld);

    return {
        worldName: rawWorld,
        exists: true,
        exclusive: !sharedByOtherChar && !sharedByExtraLore && !isGlobal,
    };
}

function clearStaleHostCharacterFormAfterDelete(avatar = '', worldName = '') {
    const targetAvatar = String(avatar || '').trim();
    const targetWorld = String(worldName || '').trim();
    const avatarEl = document.getElementById('avatar_url_pole');
    const worldEl = document.getElementById('character_world');
    const curAvatar = String(avatarEl?.value || '').trim();
    const curWorld = String(worldEl?.value || '').trim();
    const matchedAvatar = Boolean(targetAvatar && curAvatar === targetAvatar);
    const matchedWorld = Boolean(targetWorld && curWorld === targetWorld);
    if (worldEl && (matchedAvatar || matchedWorld)) {
        // 静默清空酒馆隐藏表单中已删角色残留的主世界书引用，避免后续删书或第三方 CHARACTER_DELETED 脚本触发 saveCharacterDebounced 复活紫色问号卡
        worldEl.value = '';
    }
    if (avatarEl && matchedAvatar) {
        avatarEl.value = '';
    }
}

async function deleteExclusiveWorldBookSafe(worldName, c, wiMod) {
    const target = String(worldName || '').trim();
    if (!target) return false;
    clearStaleHostCharacterFormAfterDelete('', target);
    // 若已被第三方脚本或原生删卡流程提前删掉，则直接视为已完成
    if (Array.isArray(wiMod?.world_names) && !wiMod.world_names.includes(target)) {
        return true;
    }
    // 优先直调后端删除接口 + 轻量同步列表，避开酒馆原生 deleteWorldInfo() 触发 saveCharacterDebounced() 回调 /api/characters/edit 招魂重写已删角色卡
    try {
        const res = await fetch(url('api/worldinfo/delete'), {
            method: 'POST',
            headers: c.getRequestHeaders(),
            body: JSON.stringify({ name: target }),
            cache: 'no-store',
        });
        if (res.ok) {
            try { wiMod?.worldInfoCache?.delete?.(target); } catch {}
            if (Array.isArray(wiMod?.selected_world_info)) {
                const sIdx = wiMod.selected_world_info.indexOf(target);
                if (sIdx >= 0) {
                    wiMod.selected_world_info.splice(sIdx, 1);
                    c?.saveSettingsDebounced?.();
                }
            }
            if (typeof wiMod?.updateWorldInfoList === 'function') {
                await wiMod.updateWorldInfoList().catch(() => {});
            } else if (Array.isArray(wiMod?.world_names)) {
                const idx = wiMod.world_names.indexOf(target);
                if (idx >= 0) wiMod.world_names.splice(idx, 1);
            }
            return true;
        }
    } catch {}
    try {
        if (typeof wiMod?.deleteWorldInfo === 'function') {
            clearStaleHostCharacterFormAfterDelete('', target);
            const ok = await wiMod.deleteWorldInfo(target);
            if (ok !== false) return true;
        }
    } catch {}
    return false;
}

async function deleteCharacterFromShelf(entity, archive, initialHomeAnchor = null) {
    if (opening || entity.kind !== 'char' || !archive?.open) return;
    const preConfirmAnchor = rootHome?.root?.isConnected ? captureHomeScrollAnchor() : initialHomeAnchor;
    let api, popupModule, templateModule, wiMod;
    try {
        [api, popupModule, templateModule, wiMod] = await Promise.all([
            loadCore(),
            import(new URL('scripts/popup.js', appRoot).href),
            import(new URL('scripts/templates.js', appRoot).href),
            loadWorldInfo(),
        ]);
    } catch {
        report('当前酒馆没有找到原生角色删除弹窗，请从酒馆角色管理中删除。');
        return;
    }
    if (!popupModule.Popup?.show?.confirm) {
        report('当前酒馆没有找到原生角色删除弹窗，请从酒馆角色管理中删除。');
        return;
    }
    const c = ctx();
    const worldDiag = await inspectExclusivePrimaryWorldBook(entity, c, api, wiMod);
    const baseConfirmHtml = await templateModule.renderTemplateAsync('deleteConfirm');
    let confirmHtml = baseConfirmHtml;
    if (worldDiag.exists) {
        const safeWorldLabel = escapeHtmlText(worldDiag.worldName);
        if (worldDiag.exclusive) {
            confirmHtml += `<label for="jd_del_world_checkbox" class="checkbox_label justifyCenter" style="margin-top:8px;"><input type="checkbox" id="jd_del_world_checkbox" /><small>同时删除该卡专属主世界书《${safeWorldLabel}》</small></label>`;
        } else {
            confirmHtml += `<div style="margin-top:8px;font-size:12px;opacity:0.75;text-align:center;">主世界书《${safeWorldLabel}》仍被其他角色或全局使用，本次保留不删</div>`;
        }
    }

    let deleteChats = false;
    let deleteWorld = false;
    const confirmed = await popupModule.Popup.show.confirm('删除角色？', confirmHtml, {
        onClose: () => {
            deleteChats = !!document.querySelector('#del_char_checkbox')?.checked;
            deleteWorld = !!document.querySelector('#jd_del_world_checkbox')?.checked;
        },
    });
    if (!confirmed) return;

    const isActiveCard = activeEntityKeyFromContext() === entity.key;
    const wasOnHomeShelf = Boolean(rootHome?.root?.isConnected || preConfirmAnchor);
    const liveAnchor = rootHome?.root?.isConnected ? captureHomeScrollAnchor() : null;
    const savedHomeAnchor = wasOnHomeShelf
        ? {
            chatTop: Math.max(liveAnchor?.chatTop ?? 0, preConfirmAnchor?.chatTop ?? 0, initialHomeAnchor?.chatTop ?? 0),
            docTop: Math.max(liveAnchor?.docTop ?? 0, preConfirmAnchor?.docTop ?? 0, initialHomeAnchor?.docTop ?? 0),
        }
        : { chatTop: 0, docTop: 0 };

    const cleanupLocalBookshelfRefs = () => {
        const s = settings();
        delete s.favorites[entity.key];
        s.pinned = s.pinned.filter(k => k !== entity.key);
        if (s.organizer?.assignments && typeof s.organizer.assignments === 'object') {
            delete s.organizer.assignments[entity.key];
        }
        save();
    };

    // 非当前正在聊的角色卡（含书架首页直接删卡）：直调后端删除接口，绝不走原生 deleteCharacter 里的 closeCurrentChat()，
    // 彻底避免清空 #chat、卸载书架 DOM、反复等待重载导致的卡顿和删卡后白屏问题。
    if (!isActiveCard) {
        pendingHomeScrollAnchor = wasOnHomeShelf ? savedHomeAnchor : null;
        setBusy(true);
        try {
            // 删除前先对浅加载角色卡执行 unshallowCharacter，确保 CHARACTER_DELETED 事件携带完整的 data.extensions.world，
            // 让「删除角色卡时删除绑定的主要世界书」等第三方监听脚本能拿到主世界书名并照常联动删除。
            const deletedChid = Array.isArray(c.characters) ? c.characters.findIndex(item => item && item.avatar === entity.id) : -1;
            if (deletedChid >= 0 && c.characters[deletedChid]?.shallow && typeof api.unshallowCharacter === 'function') {
                await api.unshallowCharacter(deletedChid).catch(() => {});
            }
            const deletedCharSnapshot = (deletedChid >= 0 && c.characters?.[deletedChid]) || charFor(entity) || { avatar: entity.id, name: entity.name };
            const response = await fetch(url('api/characters/delete'), {
                method: 'POST',
                headers: c.getRequestHeaders(),
                body: JSON.stringify({ avatar_url: entity.id, delete_chats: deleteChats }),
                cache: 'no-store',
            });
            if (!response.ok) throw new Error(`角色卡删除失败（HTTP ${response.status}）`);
            clearStaleHostCharacterFormAfterDelete(
                entity.id,
                worldDiag.worldName || deletedCharSnapshot?.data?.extensions?.world || '',
            );
            if (c.tagMap && typeof c.tagMap === 'object' && entity.id in c.tagMap) {
                delete c.tagMap[entity.id];
            }
            const evtTypes = c.eventTypes || c.event_types;
            if (evtTypes?.CHARACTER_DELETED && typeof c.eventSource?.emit === 'function') {
                try {
                    await c.eventSource.emit(evtTypes.CHARACTER_DELETED, {
                        id: deletedChid >= 0 ? deletedChid : undefined,
                        character: deletedCharSnapshot,
                    });
                } catch {
                    // ignore listener errors from third-party plugins
                }
            }
            let worldDeleted = false;
            if (deleteWorld && worldDiag.exclusive && worldDiag.worldName) {
                worldDeleted = await deleteExclusiveWorldBookSafe(worldDiag.worldName, c, wiMod);
            }
            if (!hasSelection() && deletedChid >= 0 && Array.isArray(c.characters)) {
                c.characters.splice(deletedChid, 1);
            }
            cleanupLocalBookshelfRefs();
            invalidateArchiveData();
            if (archive?.open) archive.close();
            for (const shell of shells) shell.draw();
            if (enabledRuntime && settings().enabled && !hasSelection() && rootHome?.root?.isConnected) {
                rootHome.root.querySelector('.jd-search')?.blur?.();
                lockHomeScrollPosition(savedHomeAnchor);
            } else {
                pendingHomeScrollAnchor = null;
            }
            if (typeof c.getCharacters === 'function') {
                await c.getCharacters().catch(() => {});
                invalidateArchiveData();
                for (const shell of shells) shell.draw();
            }
            reconcileHome();
            globalThis.toastr?.success(
                worldDeleted ? `已删除角色卡与专属世界书「${worldDiag.worldName}」。` : '已删除角色卡。',
                '砚台 · 角色书架',
            );
        } catch (error) {
            pendingHomeScrollAnchor = null;
            reconcileHome();
            report(error.message || '角色卡删除失败，请刷新后重试。');
        } finally {
            setBusy(false);
        }
        return;
    }

    if (typeof api.deleteCharacter !== 'function') {
        report('当前酒馆没有找到原生角色删除接口，请从酒馆角色管理中删除。');
        return;
    }
    if (wasOnHomeShelf) preservingHomeDelete = true;
    pendingHomeScrollAnchor = savedHomeAnchor;
    setBusy(true);
    try {
        const deleted = await api.deleteCharacter(entity.id, { deleteChats });
        if (!deleted) throw new Error('角色卡未删除，可能有正在保存的聊天。');
        clearStaleHostCharacterFormAfterDelete(entity.id, worldDiag.worldName || '');
        let worldDeleted = false;
        if (deleteWorld && worldDiag.exclusive && worldDiag.worldName) {
            worldDeleted = await deleteExclusiveWorldBookSafe(worldDiag.worldName, c, wiMod);
        }
        preservingHomeDelete = false;
        dismissedHome = false;
        cleanupLocalBookshelfRefs();
        invalidateArchiveData();
        if (enabledRuntime && settings().enabled && !hasSelection() && !document.querySelector('#chat .welcomePanel')) {
            await recoverFromSafetyChat({ restoreAnchor: savedHomeAnchor, allowEmptyChat: true });
        } else {
            reconcileHome();
        }
        for (const shell of shells) shell.draw();
        if (archive?.open) archive.close();
        if (enabledRuntime && settings().enabled && !hasSelection() && rootHome?.root?.isConnected) {
            rootHome.root.querySelector('.jd-search')?.blur?.();
            lockHomeScrollPosition(savedHomeAnchor);
        } else {
            pendingHomeScrollAnchor = null;
        }
        for (const delay of [160, 480]) {
            setTimeout(() => {
                if (!enabledRuntime || !settings().enabled || dismissedHome || hasSelection()) return;
                if (!rootHome?.root?.isConnected) {
                    reconcileHome();
                }
            }, delay);
        }
        globalThis.toastr?.success(
            worldDeleted ? `已删除角色卡与专属世界书「${worldDiag.worldName}」。` : '已删除角色卡。',
            '砚台 · 角色书架',
        );
    } catch (error) {
        preservingHomeDelete = false;
        pendingHomeScrollAnchor = null;
        reconcileHome();
        report(error.message || '角色卡删除失败，请刷新后重试。');
    } finally {
        preservingHomeDelete = false;
        setBusy(false);
    }
}

async function inspectExclusiveWorldBooksForBatch(charEntities, c, api, wiMod) {
    const list = Array.isArray(c?.characters) ? c.characters : [];
    const deletingAvatars = new Set(charEntities.map(e => e.id).filter(Boolean));
    const deletingStems = new Set([...deletingAvatars].map(id => fileStem(id)));

    const knownNames = [];
    if (Array.isArray(wiMod?.world_names)) {
        for (const n of wiMod.world_names) {
            const clean = typeof n === 'string' ? n.trim() : '';
            if (clean && !knownNames.includes(clean)) knownNames.push(clean);
        }
    }
    if (!knownNames.length && typeof c?.getWorldInfoNames === 'function') {
        try {
            for (const n of c.getWorldInfoNames() || []) {
                const clean = typeof n === 'string' ? n.trim() : '';
                if (clean && !knownNames.includes(clean)) knownNames.push(clean);
            }
        } catch {}
    }
    if (!knownNames.length) {
        const sel = document.getElementById('world_info') || document.getElementById('world_editor_select');
        if (sel?.options) {
            for (const opt of sel.options) {
                const txt = String(opt?.textContent || '').trim();
                if (opt?.value !== '' && txt && !knownNames.includes(txt)) knownNames.push(txt);
            }
        }
    }

    const rawCharLore =
        (Array.isArray(wiMod?.world_info?.charLore) && wiMod.world_info.charLore) ||
        (Array.isArray(c?.worldInfo?.charLore) && c.worldInfo.charLore) ||
        [];
    const globalSelected =
        (Array.isArray(wiMod?.selected_world_info) && wiMod.selected_world_info) ||
        (Array.isArray(c?.worldInfo?.globalSelect) && c.worldInfo.globalSelect) ||
        [];

    const candidateBooks = new Set();
    for (const entity of charEntities) {
        const chid = list.findIndex(item => item && item.avatar === entity.id);
        if (chid >= 0 && list[chid]?.shallow && typeof api?.unshallowCharacter === 'function') {
            await api.unshallowCharacter(chid).catch(() => {});
        }
        const charObj = (chid >= 0 ? list[chid] : null) || charFor(entity);
        const rawWorld = String(charObj?.data?.extensions?.world || '').trim();
        if (!rawWorld) continue;
        if (knownNames.length > 0 && !knownNames.includes(rawWorld)) continue;
        candidateBooks.add(rawWorld);
    }

    const exclusiveBooks = [];
    const sharedBooks = [];
    for (const bookName of candidateBooks) {
        const sharedByRemainingChar = list.some(
            other => other && !deletingAvatars.has(other.avatar) && String(other?.data?.extensions?.world || '').trim() === bookName,
        );
        const sharedByRemainingExtra = rawCharLore.some(entry => {
            if (!entry || typeof entry.name !== 'string') return false;
            if (deletingAvatars.has(entry.name) || deletingStems.has(entry.name)) return false;
            return Array.isArray(entry.extraBooks) && entry.extraBooks.some(b => String(b || '').trim() === bookName);
        });
        const isGlobal = globalSelected.some(b => String(b || '').trim() === bookName);
        if (!sharedByRemainingChar && !sharedByRemainingExtra && !isGlobal) {
            exclusiveBooks.push(bookName);
        } else {
            sharedBooks.push(bookName);
        }
    }
    return { exclusiveBooks, sharedBooks };
}

async function batchDeleteCharactersFromShelf(selectedKeys, shell) {
    if (opening || !Array.isArray(selectedKeys) || !selectedKeys.length) return;
    const entities = selectedKeys.map(key => shell?.entities?.get?.(key)).filter(Boolean);
    const charTargets = entities.filter(entity => entity.kind === 'char' && !entity.assistant);
    const skippedGroups = entities.filter(entity => entity.kind === 'group');
    if (!charTargets.length) {
        if (shell?.notice) shell.notice.textContent = '当前仅支持批量删除单人角色卡（群聊请前往酒馆群聊面板删除）。';
        return;
    }

    const preConfirmAnchor = rootHome?.root?.isConnected ? captureHomeScrollAnchor() : null;
    let api, wiMod;
    try {
        [api, wiMod] = await Promise.all([loadCore(), loadWorldInfo().catch(() => null)]);
    } catch {
        report('当前酒馆接口暂不可用，请刷新后重试。');
        return;
    }

    const c = ctx();
    const { exclusiveBooks, sharedBooks } = await inspectExclusiveWorldBooksForBatch(charTargets, c, api, wiMod);

    const { modal, body, notice } = dialog(`批量删除 ${charTargets.length} 张角色卡`);
    modal.classList.add('jd-delete-dialog');
    body.append(element('p', 'jd-dialog-intro', '删除后无法撤销，请确认不再需要以下角色卡：'));

    const previewWrap = element('div', 'jd-batch-delete-list');
    const maxPreview = 8;
    for (const entity of charTargets.slice(0, maxPreview)) {
        previewWrap.append(element('span', 'jd-batch-delete-chip', entity.name || entity.id));
    }
    if (charTargets.length > maxPreview) {
        previewWrap.append(element('span', 'jd-batch-delete-chip jd-batch-delete-more', `+ 其余 ${charTargets.length - maxPreview} 张`));
    }
    body.append(previewWrap);

    if (skippedGroups.length > 0) {
        body.append(element('p', 'jd-batch-delete-note', `已自动跳过 ${skippedGroups.length} 个群聊（本次仅删除单人角色卡）。`));
    }

    const chatsCheckWrap = element('label', 'jd-batch-delete-check');
    const chatsCheck = element('input', '');
    chatsCheck.type = 'checkbox';
    chatsCheck.id = 'jd-batch-del-chats';
    chatsCheckWrap.append(chatsCheck, element('span', '', '同时删除这些角色卡的聊天记录'));
    body.append(chatsCheckWrap);

    let worldsCheck = null;
    if (exclusiveBooks.length > 0) {
        const worldWrap = element('label', 'jd-batch-delete-check');
        worldsCheck = element('input', '');
        worldsCheck.type = 'checkbox';
        worldsCheck.id = 'jd-batch-del-worlds';
        const previewBooks = exclusiveBooks.slice(0, 3).map(n => `《${n}》`).join('、');
        const suffix = exclusiveBooks.length > 3 ? ` 等 ${exclusiveBooks.length} 本` : `（共 ${exclusiveBooks.length} 本）`;
        worldWrap.append(worldsCheck, element('span', '', `同时删除专属主世界书 ${previewBooks}${suffix}`));
        body.append(worldWrap);
    }
    if (sharedBooks.length > 0) {
        body.append(element('p', 'jd-batch-delete-note', `另有 ${sharedBooks.length} 本主世界书仍被其他角色或全局使用，本次保留不删。`));
    }

    let running = false;
    const cancel = button('取消', 'jd-secondary-button', () => { if (!running) modal.close(); });
    const commit = button(`确认删除 (${charTargets.length})`, 'jd-primary-button jd-delete-confirm', async () => {
        if (running) return;
        running = true;
        cancel.disabled = true;
        commit.disabled = true;
        const deleteChats = Boolean(chatsCheck.checked);
        const deleteWorlds = Boolean(worldsCheck?.checked);

        const wasOnHomeShelf = Boolean(rootHome?.root?.isConnected || preConfirmAnchor);
        const liveAnchor = rootHome?.root?.isConnected ? captureHomeScrollAnchor() : null;
        const savedHomeAnchor = wasOnHomeShelf
            ? {
                chatTop: Math.max(liveAnchor?.chatTop ?? 0, preConfirmAnchor?.chatTop ?? 0),
                docTop: Math.max(liveAnchor?.docTop ?? 0, preConfirmAnchor?.docTop ?? 0),
            }
            : { chatTop: 0, docTop: 0 };

        pendingHomeScrollAnchor = wasOnHomeShelf ? savedHomeAnchor : null;
        setBusy(true);
        const succeeded = [];
        const failed = [];
        let deletedActiveCard = false;

        try {
            const s = settings();
            for (let i = 0; i < charTargets.length; i++) {
                const entity = charTargets[i];
                commit.textContent = `正在删除 (${i + 1}/${charTargets.length})…`;
                try {
                    const isActiveCard = activeEntityKeyFromContext() === entity.key;
                    const deletedChid = Array.isArray(c.characters)
                        ? c.characters.findIndex(item => item && item.avatar === entity.id)
                        : -1;
                    const deletedCharSnapshot = (deletedChid >= 0 && c.characters?.[deletedChid]) || charFor(entity) || { avatar: entity.id, name: entity.name };
                    const cardWorldName = String(deletedCharSnapshot?.data?.extensions?.world || '').trim();

                    if (isActiveCard && typeof api.deleteCharacter === 'function') {
                        if (wasOnHomeShelf) preservingHomeDelete = true;
                        const ok = await api.deleteCharacter(entity.id, { deleteChats });
                        if (!ok) throw new Error('当前角色卡正忙，未能删除');
                        deletedActiveCard = true;
                        clearStaleHostCharacterFormAfterDelete(entity.id, cardWorldName);
                    } else {
                        const response = await fetch(url('api/characters/delete'), {
                            method: 'POST',
                            headers: c.getRequestHeaders(),
                            body: JSON.stringify({ avatar_url: entity.id, delete_chats: deleteChats }),
                            cache: 'no-store',
                        });
                        if (!response.ok) throw new Error(`HTTP ${response.status}`);
                        clearStaleHostCharacterFormAfterDelete(entity.id, cardWorldName);
                        if (c.tagMap && typeof c.tagMap === 'object' && entity.id in c.tagMap) {
                            delete c.tagMap[entity.id];
                        }
                        const evtTypes = c.eventTypes || c.event_types;
                        if (evtTypes?.CHARACTER_DELETED && typeof c.eventSource?.emit === 'function') {
                            try {
                                await c.eventSource.emit(evtTypes.CHARACTER_DELETED, {
                                    id: deletedChid >= 0 ? deletedChid : undefined,
                                    character: deletedCharSnapshot,
                                });
                            } catch {}
                        }
                        if (!hasSelection() && deletedChid >= 0 && Array.isArray(c.characters)) {
                            c.characters.splice(deletedChid, 1);
                        }
                    }

                    delete s.favorites[entity.key];
                    s.pinned = s.pinned.filter(k => k !== entity.key);
                    if (s.organizer?.assignments && typeof s.organizer.assignments === 'object') {
                        delete s.organizer.assignments[entity.key];
                    }
                    shell?.selected?.delete?.(entity.key);
                    succeeded.push(entity);
                } catch (err) {
                    failed.push(`${entity.name || entity.id}（${err?.message || '失败'}）`);
                }
            }

            let deletedWorldsCount = 0;
            if (deleteWorlds && succeeded.length > 0 && exclusiveBooks.length > 0) {
                const succeededAvatars = new Set(succeeded.map(e => e.id));
                const listNow = Array.isArray(c.characters) ? c.characters : [];
                for (const bookName of exclusiveBooks) {
                    const stillReferenced = listNow.some(
                        ch => ch && !succeededAvatars.has(ch.avatar) && String(ch?.data?.extensions?.world || '').trim() === bookName,
                    );
                    if (stillReferenced) continue;
                    const ok = await deleteExclusiveWorldBookSafe(bookName, c, wiMod);
                    if (ok) deletedWorldsCount += 1;
                }
            }

            if (succeeded.length > 0) {
                save();
                invalidateArchiveData();
            }
            if (deletedActiveCard) {
                preservingHomeDelete = false;
                dismissedHome = false;
            }
            if (typeof c.getCharacters === 'function') {
                await c.getCharacters().catch(() => {});
                invalidateArchiveData();
            }
            if (failed.length === 0 && shell) {
                shell.selected.clear();
                shell.organizing = false;
            }
            if (modal.open) modal.close();

            if (deletedActiveCard && enabledRuntime && settings().enabled && !hasSelection() && !document.querySelector('#chat .welcomePanel')) {
                await recoverFromSafetyChat({ restoreAnchor: savedHomeAnchor, allowEmptyChat: true });
            } else {
                reconcileHome();
            }
            for (const view of shells) view.draw();
            if (enabledRuntime && settings().enabled && !hasSelection() && rootHome?.root?.isConnected) {
                rootHome.root.querySelector('.jd-search')?.blur?.();
                lockHomeScrollPosition(savedHomeAnchor);
            } else {
                pendingHomeScrollAnchor = null;
            }

            const summaryParts = [];
            if (succeeded.length > 0) {
                summaryParts.push(
                    deletedWorldsCount > 0
                        ? `已批量删除 ${succeeded.length} 张角色卡与 ${deletedWorldsCount} 本专属世界书`
                        : `已批量删除 ${succeeded.length} 张角色卡`,
                );
            }
            if (failed.length > 0) {
                summaryParts.push(`${failed.length} 张未删除：${failed.slice(0, 3).join('、')}`);
            }
            const summaryText = summaryParts.join('；') || '未删除任何角色卡。';
            if (shell?.notice) shell.notice.textContent = summaryText;
            if (succeeded.length > 0 && failed.length === 0) {
                globalThis.toastr?.success(summaryText, '砚台 · 角色书架');
            } else if (failed.length > 0) {
                globalThis.toastr?.warning(summaryText, '砚台 · 角色书架');
            }
        } catch (error) {
            preservingHomeDelete = false;
            pendingHomeScrollAnchor = null;
            notice.textContent = error?.message || '批量删除失败，请刷新后重试。';
            cancel.disabled = false;
            commit.disabled = false;
            commit.textContent = `确认删除 (${charTargets.length})`;
            running = false;
        } finally {
            setBusy(false);
        }
    });

    const actions = element('div', 'jd-delete-actions');
    actions.append(cancel, commit);
    body.append(actions);
    cancel.focus();
}

function editAlias(entity, row, refresh) {
    const { modal, body } = dialog('存档显示名');
    const input = element('input', 'jd-input'); input.type = 'text'; input.maxLength = 90;
    input.value = settings().aliases[aliasKey(entity.key, row.name)] || '';
    input.placeholder = displayChatName(entity, row, {}); input.setAttribute('aria-label', '存档显示名');
    const help = element('p', 'jd-dialog-intro', '给这一段故事取个容易认的名字。留空可恢复原名。');
    const commit = () => {
        const s = settings(); const key = aliasKey(entity.key, row.name);
        if (input.value.trim()) s.aliases[key] = input.value.trim(); else delete s.aliases[key];
        save(); refresh(); modal.close();
    };
    input.addEventListener('keydown', e => { if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); commit(); } });
    body.append(help, input, button('保存显示名', 'jd-primary-button', commit)); input.focus();
}

function editCrop(entity) {
    const { modal, body } = dialog('调整封面');
    const image = cover(entity, 'jd-cover jd-crop-preview');
    body.append(image, element('p', 'jd-dialog-intro', '移动画面，让人物留在合适的位置。'));
    const current = settings().crops[entity.key] || DEFAULT_CROP;
    const values = { x: bounded(current.x, 50), y: bounded(current.y, 25) };
    for (const [key, title] of [['x', '左右位置'], ['y', '上下位置']]) {
        const label = element('label', 'jd-crop-label'); label.append(element('span', '', title));
        const range = element('input'); range.type = 'range'; range.min = '0'; range.max = '100'; range.value = String(values[key]);
        range.addEventListener('input', () => { values[key] = Number(range.value); const img = image.querySelector('img'); if (img) img.style.objectPosition = `${values.x}% ${values.y}%`; });
        label.append(range); body.append(label);
    }
    const replaceInput = element('input'); replaceInput.type = 'file'; replaceInput.accept = 'image/*'; replaceInput.hidden = true;
    const replace = button('更换角色卡封面', 'jd-text-button jd-replace-avatar', () => replaceInput.click(), '替换酒馆原始角色卡图片，角色设定和存档会保留');
    replaceInput.addEventListener('change', () => {
        const file = replaceInput.files?.[0]; replaceInput.value = '';
        if (!file) return;
        safeAction(async () => {
            await replaceCharacterAvatar(entity, file);
            modal.close();
            globalThis.toastr?.success('已更换角色卡封面。', '砚台 · 角色书架');
        });
    });
    const coverActions = element('div', 'jd-cover-actions'); coverActions.append(replace, replaceInput);
    body.append(coverActions, button('保存封面位置', 'jd-primary-button', () => { settings().crops[entity.key] = values; save(); for (const shell of shells) shell.draw(); modal.close(); }));
}

async function replaceCharacterAvatar(entity, file) {
    if (entity.kind !== 'char') throw new Error('只有角色卡支持更换原始封面。');
    if (entity.id === 'none') throw new Error('这张卡没有原始角色文件，请先在酒馆原生编辑页添加封面。');
    if (!file.type?.startsWith('image/')) throw new Error('请选择图片文件。');
    const api = await loadCore();
    const form = new FormData(); form.append('avatar', file, file.name); form.append('avatar_url', entity.id);
    const response = await fetch(url('api/characters/edit-avatar'), {
        method: 'POST', headers: api.getRequestHeaders?.({ omitContentType: true }) || ctx().getRequestHeaders?.({ omitContentType: true }) || {}, body: form, cache: 'no-cache',
    });
    if (!response.ok) throw new Error('当前酒馆未提供换封面接口，请使用原生角色编辑页。');
    invalidateArchiveData({ bumpAvatars: true, entityKey: entity.key, entityId: entity.id, persistAvatars: true });
    for (const shell of shells) shell.draw();
}

async function fileToCompressedCoverPayload(file) {
    const mime = String(file?.type || '').toLowerCase();
    const isGif = mime === 'image/gif' || /\.gif$/i.test(String(file?.name || ''));
    if (!isGif && typeof globalThis.createImageBitmap === 'function' && typeof document?.createElement === 'function') {
        try {
            const bitmap = await globalThis.createImageBitmap(file);
            const maxSide = 1440;
            const ratio = Math.min(1, maxSide / Math.max(bitmap.width || 1, bitmap.height || 1));
            const w = Math.max(1, Math.round(bitmap.width * ratio));
            const h = Math.max(1, Math.round(bitmap.height * ratio));
            const canvas = document.createElement('canvas');
            canvas.width = w; canvas.height = h;
            const ctx2d = canvas.getContext?.('2d');
            if (ctx2d) {
                ctx2d.drawImage(bitmap, 0, 0, w, h);
                bitmap.close?.();
                const dataUrl = canvas.toDataURL('image/webp', 0.88);
                if (typeof dataUrl === 'string' && dataUrl.startsWith('data:image/webp;base64,')) {
                    return { base64: dataUrl.slice('data:image/webp;base64,'.length), format: 'webp' };
                }
            } else {
                bitmap.close?.();
            }
        } catch {
            // fallback to raw bytes
        }
    }
    const buf = await file.arrayBuffer();
    const bytes = new Uint8Array(buf);
    let binary = '';
    for (let i = 0; i < bytes.length; i += 0x8000) {
        binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    }
    const base64 = globalThis.btoa(binary);
    const extMatch = String(file?.name || '').match(/\.([a-z0-9]+)$/i);
    const rawExt = extMatch ? extMatch[1].toLowerCase() : '';
    const format = ['webp', 'png', 'jpg', 'jpeg', 'gif'].includes(rawExt)
        ? (rawExt === 'jpeg' ? 'jpg' : rawExt)
        : (mime.includes('png') ? 'png' : mime.includes('gif') ? 'gif' : mime.includes('webp') ? 'webp' : 'jpg');
    return { base64, format };
}

function readEntityGalleryState(entity) {
    const s = settings();
    const rawCrop = s.crops[entity.key] || DEFAULT_CROP;
    const rawGal = s.galleries[entity.key] || {};
    const rawItems = Array.isArray(rawGal.items) ? rawGal.items : [];
    const items = [];
    const seen = new Set();
    for (let i = 0; i < rawItems.length && items.length < 24; i += 1) {
        const it = rawItems[i];
        if (!it || typeof it !== 'object' || typeof it.url !== 'string' || !it.url.trim()) continue;
        const id = String(it.id || `cov_${i + 1}`).trim().slice(0, 64);
        if (!id || id === 'primary' || seen.has(id)) continue;
        seen.add(id);
        items.push({ id, url: it.url.trim().slice(0, 500), x: bounded(it.x, 50), y: bounded(it.y, 25) });
    }
    const rawSel = typeof rawGal.selectedId === 'string' ? rawGal.selectedId.trim() : 'primary';
    const selectedId = rawSel !== 'primary' && items.some(it => it.id === rawSel) ? rawSel : 'primary';
    return {
        primaryCrop: { x: bounded(rawCrop.x, 50), y: bounded(rawCrop.y, 25) },
        randomCover: Boolean(rawGal.randomCover),
        selectedId,
        items,
    };
}

function writeEntityGalleryState(entity, patch = {}) {
    const s = settings();
    const prev = readEntityGalleryState(entity);
    const nextPrimaryCrop = patch.primaryCrop
        ? { x: bounded(patch.primaryCrop.x, prev.primaryCrop.x), y: bounded(patch.primaryCrop.y, prev.primaryCrop.y) }
        : prev.primaryCrop;
    const nextItems = Array.isArray(patch.items) ? patch.items.slice(0, 24) : prev.items;
    const reqSel = typeof patch.selectedId === 'string' ? patch.selectedId : prev.selectedId;
    const nextSel = reqSel !== 'primary' && nextItems.some(it => it.id === reqSel) ? reqSel : 'primary';
    const nextRandom = typeof patch.randomCover === 'boolean' ? patch.randomCover : prev.randomCover;
    s.crops[entity.key] = nextPrimaryCrop;
    s.galleries[entity.key] = { randomCover: nextRandom, selectedId: nextSel, items: nextItems };
    save();
    visitCoverPicks.clear();
    for (const view of shells) view.draw();
    globalThis.dispatchEvent?.(new CustomEvent('yantai:bookshelf:gallery-updated', { detail: { entityKey: entity.key, bumpAvatars: false } }));
    return readEntityGalleryState(entity);
}

function editCoverGallery(entity) {
    if (entity.kind !== 'char' || entity.id === 'none') return;
    const { modal, body } = dialog(`多封面图库 · ${entity.name}`);
    let activeCoverId = readEntityGalleryState(entity).selectedId;
    let uploading = false;

    const uploadInput = element('input');
    uploadInput.type = 'file';
    uploadInput.accept = 'image/*';
    uploadInput.multiple = true;
    uploadInput.hidden = true;

    const handleUploadFiles = async files => {
        const list = Array.from(files || []).filter(Boolean);
        if (!list.length || uploading) return;
        uploading = true;
        renderGalleryModal();
        try {
            const state = readEntityGalleryState(entity);
            const nextItems = [...state.items];
            const headers = { 'Content-Type': 'application/json', ...(ctx().getRequestHeaders?.() || {}) };
            const stem = String(entity.id || 'char').replace(/\.[^.]+$/, '').replace(/[^a-zA-Z0-9\u4e00-\u9fa5_-]/g, '_').slice(0, 32) || 'char';
            let addedCount = 0;
            for (let i = 0; i < list.length && nextItems.length < 24; i += 1) {
                const { base64, format } = await fileToCompressedCoverPayload(list[i]);
                const stamp = `${Date.now()}_${i + 1}`;
                const res = await fetch(url('api/images/upload'), {
                    method: 'POST', headers,
                    body: JSON.stringify({ image: base64, format, ch_name: '_yantai_covers', filename: `${stem}_${stamp}` }),
                });
                if (!res.ok) throw new Error(`上传立绘失败（HTTP ${res.status}）`);
                const payload = await res.json();
                const relPath = typeof payload?.path === 'string' ? payload.path.trim().replace(/\\/g, '/') : '';
                if (!relPath) throw new Error('服务端未返回有效图片路径');
                const entry = { id: `cov_${stamp}`, url: relPath, x: 50, y: 25 };
                nextItems.push(entry);
                activeCoverId = entry.id;
                addedCount += 1;
            }
            if (addedCount === 0) {
                report('当前图库已满（最多 24 张）或未能读取所选图片。');
                return;
            }
            const autoRandom = state.items.length === 0 && addedCount > 0 ? true : state.randomCover;
            writeEntityGalleryState(entity, {
                items: nextItems,
                randomCover: autoRandom,
                selectedId: autoRandom ? state.selectedId : activeCoverId,
            });
            globalThis.toastr?.success(`已上传 ${addedCount} 张封面立绘${autoRandom ? '（已自动开启回首页随机轮换）' : ''}`, '砚台 · 角色书架');
        } catch (err) {
            report(err?.message || '上传封面失败');
        } finally {
            uploading = false;
            renderGalleryModal();
        }
    };

    uploadInput.addEventListener('change', () => {
        // 必须先拷贝为普通数组再清空 input.value，否则浏览器会就地清空实时 FileList 导致静默空传
        const files = Array.from(uploadInput.files || []);
        uploadInput.value = '';
        void handleUploadFiles(files);
    });

    const renderGalleryModal = () => {
        body.replaceChildren();
        const state = readEntityGalleryState(entity);
        if (activeCoverId !== 'primary' && !state.items.some(it => it.id === activeCoverId)) {
            activeCoverId = state.selectedId || 'primary';
        }
        const total = 1 + state.items.length;

        const intro = element('p', 'jd-dialog-intro', '可为当前角色上传多张立绘（与伴侣角色档案互通）；传完后可在书架设置里随时关掉右上角按钮，轮换照常生效。');
        const bar = element('div', 'jd-gallery-bar');
        const randomLabel = element('label', 'jd-gallery-toggle');
        const randomCheck = element('input');
        randomCheck.type = 'checkbox';
        randomCheck.checked = Boolean(state.randomCover);
        randomCheck.disabled = state.items.length === 0;
        randomCheck.addEventListener('change', () => {
            writeEntityGalleryState(entity, { randomCover: randomCheck.checked });
            renderGalleryModal();
        });
        randomLabel.append(randomCheck, element('span', '', `回首页随机轮换（共 ${total} 张）`));

        const addBtn = button(uploading ? '上传中…' : '+ 上传立绘', 'jd-primary-button jd-gallery-upload-btn', () => uploadInput.click());
        addBtn.disabled = uploading || state.items.length >= 24;
        bar.append(randomLabel, addBtn, uploadInput);

        const grid = element('div', 'jd-gallery-grid');
        const baseSrc = imageSource(entity);
        const makeThumb = ({ id, src, x, y, badge, removable }) => {
            const tile = element('div', `jd-gallery-tile${activeCoverId === id ? ' is-active' : ''}`);
            const pickBtn = button('', 'jd-gallery-pick', () => {
                activeCoverId = id;
                writeEntityGalleryState(entity, { selectedId: id });
                renderGalleryModal();
            }, `选择${badge}`);
            const img = element('img');
            img.src = src;
            img.alt = '';
            img.setAttribute('data-th-color-preserve', '1');
            img.style.objectPosition = `${x}% ${y}%`;
            pickBtn.append(img, element('span', 'jd-gallery-badge', badge));
            tile.append(pickBtn);

            if (removable) {
                const delBtn = button('×', 'jd-gallery-del', async evt => {
                    evt.stopPropagation();
                    const cur = readEntityGalleryState(entity);
                    const target = cur.items.find(it => it.id === id);
                    const remaining = cur.items.filter(it => it.id !== id);
                    if (target?.url) {
                        try {
                            await fetch(url('api/images/delete'), {
                                method: 'POST',
                                headers: { 'Content-Type': 'application/json', ...(ctx().getRequestHeaders?.() || {}) },
                                body: JSON.stringify({ path: target.url }),
                            });
                        } catch {
                            // ignore disk delete failure
                        }
                    }
                    if (activeCoverId === id) activeCoverId = 'primary';
                    writeEntityGalleryState(entity, {
                        items: remaining,
                        randomCover: remaining.length === 0 ? false : cur.randomCover,
                        selectedId: cur.selectedId === id ? 'primary' : cur.selectedId,
                    });
                    renderGalleryModal();
                }, '移除此备用封面');
                tile.append(delBtn);
            }
            return tile;
        };

        if (baseSrc) {
            grid.append(makeThumb({
                id: 'primary',
                src: `${baseSrc}${baseSrc.includes('?') ? '&' : '?'}yantai=${entityAvatarStamp(entity)}`,
                x: state.primaryCrop.x,
                y: state.primaryCrop.y,
                badge: '原封面',
                removable: false,
            }));
        }
        state.items.forEach((it, idx) => {
            const href = resolveSafeGalleryHref(it.url);
            if (!href) return;
            grid.append(makeThumb({
                id: it.id,
                src: href,
                x: it.x,
                y: it.y,
                badge: `备用 ${idx + 1}`,
                removable: true,
            }));
        });

        const activeItem = activeCoverId === 'primary' ? null : state.items.find(it => it.id === activeCoverId);
        const curPos = activeItem ? { x: activeItem.x, y: activeItem.y } : { ...state.primaryCrop };
        const cropBox = element('div', 'jd-gallery-crop');
        cropBox.append(element('small', 'jd-gallery-crop-title', `调整「${activeItem ? '当前选中备用图' : '原封面'}」构图焦点`));
        for (const [axis, labelText] of [['x', '左右位置'], ['y', '上下位置']]) {
            const row = element('label', 'jd-crop-label');
            row.append(element('span', '', labelText));
            const range = element('input');
            range.type = 'range'; range.min = '0'; range.max = '100'; range.value = String(curPos[axis]);
            range.addEventListener('input', () => {
                curPos[axis] = Number(range.value);
                const activeTileImg = grid.querySelector('.jd-gallery-tile.is-active img');
                if (activeTileImg) activeTileImg.style.objectPosition = `${curPos.x}% ${curPos.y}%`;
            });
            range.addEventListener('change', () => {
                const latest = readEntityGalleryState(entity);
                if (activeItem) {
                    const updated = latest.items.map(it => it.id === activeItem.id ? { ...it, x: curPos.x, y: curPos.y } : it);
                    writeEntityGalleryState(entity, { items: updated });
                } else {
                    writeEntityGalleryState(entity, { primaryCrop: { x: curPos.x, y: curPos.y } });
                }
            });
            row.append(range);
            cropBox.append(row);
        }

        body.append(intro, bar, grid, cropBox);
    };

    renderGalleryModal();
}

function card(entity, shell) {
    const s = settings();
    const app = s.appearance;
    const item = element('article', `jd-story-card${entity.assistant ? ' jd-assistant-card' : ''}`); item.dataset.key = entity.key;
    const main = button('', 'jd-open-card', event => {
        if (shell.organizing) return;
        if (settings().appearance.directOpenLatest && entity.kind !== 'assistant' && event?.target?.closest?.('.jd-save-count')) {
            showArchives(entity, fileCache.peek(entity.key));
            return;
        }
        choose(entity);
    }, app.directOpenLatest && !entity.assistant ? `继续${entity.name}的最新存档` : `打开${entity.name}`); main.disabled = opening;
    const image = cover(entity); const count = element('span', 'jd-save-count');
    count.textContent = entity.kind === 'assistant' ? '随时开始' : Number.isFinite(counts.get(entity.key)) ? `${counts.get(entity.key)} 个存档` : '查看存档';
    if (app.directOpenLatest && entity.kind !== 'assistant') count.title = '点击查看该角色的存档列表';
    image.append(count);
    const text = element('div', 'jd-card-body');
    const name = element('h3', '', entity.name); name.title = entity.name;
    const tags = element('p', 'jd-card-tags', entity.assistant ? '随手聊聊 · 工具' : entity.tags.slice(0, 2).join(' / ') || (entity.kind === 'group' ? '群像故事' : '角色故事'));
    const bottom = element('div', 'jd-card-bottom');
    bottom.append(element('small', 'jd-last-played', entity.assistant ? '酒馆助手' : dateLabel(entity.last)), element('span', 'jd-card-action', app.directOpenLatest && !entity.assistant ? '续聊 ↗' : '打开 ↗'));
    text.append(name, tags, bottom); main.append(image, text); item.append(main);
    const actions = element('div', 'jd-card-tools');
    if (app.showPin && !entity.assistant) {
        const pinned = isPinned(entity, s);
        const pin = button('', 'jd-icon-button jd-pin', () => {
            const cur = settings();
            const wasPinned = isPinned(entity, cur);
            cur.pinned = cur.pinned.filter(key => key !== entity.key);
            if (!wasPinned) cur.pinned.push(entity.key);
            save();
            for (const view of shells) view.draw();
            shell.notice.textContent = `${entity.name}${wasPinned ? '已取消置顶' : '已置顶'}`;
            [...shell.grid.children].find(card => card.dataset.key === entity.key)?.querySelector('.jd-pin')?.focus({ preventScroll: true });
        }, `${pinned ? '取消置顶' : '置顶'}${entity.name}`);
        pin.setAttribute('aria-pressed', String(pinned));
        actions.append(pin);
    }
    if (app.showFavorite) {
        const favorite = button('', 'jd-icon-button jd-favorite', () => {
            settings().favorites[entity.key] = !isFavorite(entity, settings()); save(); for (const view of shells) view.draw();
        }, `收藏${entity.name}`);
        favorite.setAttribute('aria-pressed', String(isFavorite(entity, s))); actions.append(favorite);
    }
    if (app.showCrop && entity.kind === 'char') {
        const cropBtn = button('⌖', 'jd-icon-button jd-crop', () => editCrop(entity), `调整${entity.name}的封面位置`);
        actions.append(cropBtn);
    }
    if (app.showGallery && entity.kind === 'char' && entity.id !== 'none') {
        const galCount = Array.isArray(s.galleries?.[entity.key]?.items) ? s.galleries[entity.key].items.length : 0;
        const galBtn = button('', 'jd-icon-button jd-gallery', () => editCoverGallery(entity), galCount > 0 ? `多封面图库（共 ${galCount + 1} 张）` : `上传多张封面立绘与轮换`);
        if (galCount > 0) galBtn.setAttribute('aria-pressed', 'true');
        actions.append(galBtn);
    }
    if (actions.children.length > 0) {
        item.append(actions);
    }
    shell.visible.set(entity.key, item);
    shell.organizer.decorateCard(item, main, entity);
    if (entity.kind !== 'assistant') {
        if (shell.visibility) shell.visibility.observe(item);
        else loadCount(entity).then(value => updateCounts(entity.key, value));
    }
    return item;
}

function createShelf(isHome = false) {
    const root = element('section', 'jd-bookshelf'); root.setAttribute('aria-label', '角色书架');
    applyAppearanceToRoot(root);
    const toolbar = element('div', 'jd-shelf-toolbar');
    const navigation = element('div', 'jd-shelf-navigation');
    const tabs = element('div', 'jd-tabs'); tabs.setAttribute('role', 'group'); tabs.setAttribute('aria-label', '筛选角色');
    const search = element('input', 'jd-input jd-search'); search.type = 'search'; search.placeholder = '搜索角色名或标签…'; search.setAttribute('aria-label', '搜索角色名或标签');
    const sortControl = element('div', 'jd-sort-control');
    const sortMenu = element('div', 'jd-sort-menu'); sortMenu.id = `jd-bookshelf-sort-${++dialogId}`;
    sortMenu.setAttribute('role', 'menu'); sortMenu.setAttribute('aria-label', '角色排序'); sortMenu.hidden = true;
    const sortItems = new Map();
    const closeSort = (restoreFocus = false) => {
        sortMenu.hidden = true; sort.setAttribute('aria-expanded', 'false');
        document.removeEventListener('pointerdown', outsideSort, true);
        if (restoreFocus && sort.isConnected) sort.focus({ preventScroll: true });
    };
    const outsideSort = event => { if (!sortControl.contains(event.target)) closeSort(); };
    const openSort = () => {
        sortMenu.hidden = false; sort.setAttribute('aria-expanded', 'true');
        document.addEventListener('pointerdown', outsideSort, true);
        sortItems.get(normalizeSort(settings().sort))?.focus({ preventScroll: true });
    };
    const sort = button('排序', 'jd-tab jd-sort-toggle', () => sortMenu.hidden ? openSort() : closeSort(true));
    sort.setAttribute('aria-haspopup', 'menu'); sort.setAttribute('aria-expanded', 'false'); sort.setAttribute('aria-controls', sortMenu.id);
    for (const [value, label] of SORT_OPTIONS) {
        const option = button('', 'jd-sort-option', () => {
            closeSort(true);
            if (normalizeSort(settings().sort) === value) return;
            settings().sort = value; save();
            for (const view of shells) { view.page = 0; view.draw(); }
            shell.remember();
        });
        const mark = element('span', 'jd-sort-mark', '✓'); mark.setAttribute('aria-hidden', 'true');
        option.append(element('span', '', label), mark); option.dataset.sort = value;
        option.setAttribute('role', 'menuitemradio'); option.tabIndex = -1;
        sortItems.set(value, option); sortMenu.append(option);
    }
    sortControl.addEventListener('keydown', event => {
        if (event.target === sort && ['ArrowDown', 'ArrowUp'].includes(event.key)) {
            event.preventDefault(); event.stopPropagation(); openSort(); return;
        }
        if (sortMenu.hidden) return;
        if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); closeSort(true); return; }
        if (event.key === 'Tab') { closeSort(true); return; }
        if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return;
        event.preventDefault(); event.stopPropagation();
        const options = [...sortItems.values()], current = options.indexOf(document.activeElement);
        const next = event.key === 'Home' ? 0 : event.key === 'End' ? options.length - 1 : (current + (event.key === 'ArrowDown' ? 1 : -1) + options.length) % options.length;
        options[next].focus({ preventScroll: true });
    });
    sortControl.addEventListener('focusout', event => {
        if (event.relatedTarget && !sortControl.contains(event.relatedTarget)) closeSort();
    });
    sortControl.append(sort, sortMenu);
    navigation.append(tabs, sortControl);
    toolbar.append(navigation);
    let standaloneSettingsBtn = null;
    if (isHome) {
        const endGroup = element('div', 'jd-toolbar-end');
        endGroup.append(button('原版首页', 'jd-tab jd-native-home', () => { dismissedHome = true; reconcileHome(); }));
        standaloneSettingsBtn = button('设置', 'jd-tab jd-standalone-settings', openAppearanceDialog, '调整书架每行数量、圆角、右上角按钮与卡片信息显示');
        standaloneSettingsBtn.hidden = isStMateInstalled();
        endGroup.append(standaloneSettingsBtn);
        toolbar.append(endGroup);
    }
    toolbar.append(search);
    const info = element('div', 'jd-shelf-info'); const tally = element('span', 'jd-card-tally');
    const refresh = button('', 'jd-text-button jd-refresh-btn', () => { invalidateArchiveData({ bumpAvatars: true, persistAvatars: true }); for (const view of shells) view.draw(); }, '刷新角色与存档列表');
    refresh.innerHTML = '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 12a9 9 0 0 1-15.3 6.4L3 16"/><path d="M3 20v-4h4"/><path d="M3 12a9 9 0 0 1 15.3-6.4L21 8"/><path d="M21 4v4h-4"/></svg>';
    const sortStatus = element('span', 'jd-sort-status'); sortStatus.setAttribute('role', 'status');
    const addCharacter = button('', 'jd-add-character', openNativeCharacterImporter, '从文件导入角色卡');
    addCharacter.innerHTML = '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/><polyline points="14 3 14 8 19 8"/><line x1="12" y1="11" x2="12" y2="17"/><line x1="9" y1="14" x2="15" y2="14"/></svg>';
    const notice = element('p', 'jd-shelf-notice'); notice.setAttribute('role', 'status');
    const grid = element('div', 'jd-story-grid');
    const pager = element('nav', 'jd-pager'); pager.setAttribute('aria-label', '书架分页');
    const shell = { root, grid, notice, standaloneSettingsBtn, ...shelfView(settings()), query: '', sortRun: 0,
        entities: new Map(), visible: new Map(), countTargets: new Set(), visibility: null, dispose: null, draw: null };
    shell.remember = () => {
        shell.viewTouched = true;
        if (rememberShelfView(settings(), { scope: shell.scope, filter: shell.filter, page: shell.query ? 0 : shell.page })) save();
    };
    shell.organizer = attachOrganizer({ shell, settings, save, element, button, dialog,
        onBatchDelete: (keys, viewShell) => batchDeleteCharactersFromShelf(keys, viewShell),
        redraw: () => { for (const view of shells) view.draw(); } });
    tabs.append(shell.organizer.control);
    const favoriteTab = button('收藏', 'jd-tab', () => { shell.filter = shell.filter === 'favorites' ? 'all' : 'favorites'; shell.page = 0; shell.draw(); shell.remember(); });
    favoriteTab.dataset.filter = 'favorites'; tabs.append(favoriteTab);
    info.append(tally, addCharacter, sortStatus, shell.organizer.organize, refresh);
    const pageLabel = element('span', 'jd-page-label'); pageLabel.setAttribute('aria-live', 'polite');
    const turnPage = delta => {
        releaseHomeScrollLock?.();
        shell.page += delta; shell.draw(); if (!shell.query) shell.remember();
        if (isHome) document.getElementById('chat').scrollTop = 0;
        else root.scrollIntoView({ block: 'start', behavior: 'instant' });
    };
    const previous = button('上一页', 'jd-text-button', () => turnPage(-1));
    const next = button('下一页', 'jd-text-button', () => turnPage(1));
    const sizeLabel = element('label', 'jd-page-size-label');
    const size = element('select', 'jd-page-size'); size.setAttribute('aria-label', '每页卡片数量');
    for (const value of [20, 40]) { const option = element('option', '', `${value} 张 / 页`); option.value = String(value); size.append(option); }
    size.value = String(settings().pageSize);
    size.addEventListener('change', () => {
        settings().pageSize = pageSize(size.value); save();
        for (const view of shells) { view.page = 0; view.draw(); }
        shell.remember();
    });
    sizeLabel.append(size); pager.append(previous, pageLabel, next, sizeLabel);
    root.append(toolbar, info, shell.organizer.bar, notice, grid, pager);
    if ('IntersectionObserver' in window) shell.visibility = new IntersectionObserver(entries => {
        for (const entry of entries) if (entry.isIntersecting) {
            shell.visibility.unobserve(entry.target);
            const key = entry.target.dataset.key;
            // Ignore queued observations from a page that has already been replaced.
            if (shell.visible.get(key) !== entry.target) continue;
            const entity = shell.entities.get(key);
            if (entity) loadCount(entity).then(value => updateCounts(key, value));
        }
    }, { rootMargin: '180px 0px' });
    shell.draw = () => {
        const all = entitiesFromContext(ctx(), assistantAvatar());
        shell.entities = new Map(all.map(entity => [entity.key, entity]));
        shell.organizer.beforeDraw();
        const chosen = filterEntities(filterFolder(all, shell.scope, settings()), shell.query, shell.filter, settings(), counts);
        const renderPage = ordered => {
            shell.visibility?.disconnect();
            const window = pageWindow(ordered, shell.page, settings().pageSize); shell.page = window.page;
            shell.visible.clear(); grid.replaceChildren(...window.items.map(entity => card(entity, shell)));
            if (!chosen.length) grid.append(element('p', 'jd-empty', shell.filter === 'favorites' ? '这里还没有收藏的角色卡。' : shell.scope === 'all' ? '没有找到匹配的角色卡或群聊。' : '这个文件夹里还没有匹配的卡片。点「整理」可批量移入。'));
            for (const entity of window.items) if (counts.has(entity.key)) updateCounts(entity.key, counts.get(entity.key));
            pageLabel.textContent = `${window.page + 1} / ${window.pages}`;
            previous.disabled = window.page === 0; next.disabled = window.page + 1 >= window.pages;
            size.value = String(settings().pageSize); pager.hidden = !chosen.length;
            shell.organizer.sync();
        };
        const characterCount = chosen.filter(e => e.kind === 'char' && !e.assistant).length;
        const groupCount = chosen.filter(e => e.kind === 'group').length;
        tally.textContent = `${characterCount} 张角色卡${groupCount ? ` · ${groupCount} 个群聊` : ''}${shell.query ? ' · 搜索结果' : ''}`;
        favoriteTab.setAttribute('aria-pressed', String(shell.filter === 'favorites'));
        const activeSort = normalizeSort(settings().sort);
        sort.title = `当前排序：${SORT_OPTIONS.find(([value]) => value === activeSort)[1]}`;
        for (const [value, option] of sortItems) option.setAttribute('aria-checked', String(value === activeSort));
        const run = ++shell.sortRun;
        shell.countTargets = new Set(activeSort === 'count' ? chosen.filter(e => !e.assistant).map(e => e.key) : []);
        renderPage(chosen);
        sortStatus.textContent = '';
        if (activeSort === 'count') {
            const targets = chosen.filter(entity => !entity.assistant);
            const missing = targets.filter(entity => !counts.has(entity.key));
            const showUnknown = () => {
                const unknown = targets.filter(entity => !Number.isFinite(counts.get(entity.key))).length;
                sortStatus.textContent = unknown ? `${unknown} 张卡数量未读到，可点刷新重试` : '';
            };
            if (missing.length) {
                sortStatus.textContent = '正在统计存档…';
                const revision = cardsRevision;
                Promise.all(missing.map(entity => loadCount(entity))).then(() => {
                    if (!enabledRuntime || !shells.has(shell) || run !== shell.sortRun || revision !== cardsRevision || normalizeSort(settings().sort) !== 'count') return;
                    renderPage(filterEntities(chosen, '', 'all', settings(), counts)); showUnknown();
                });
            } else showUnknown();
        }
    };
    let searchTimer;
    const scheduleSearch = () => {
        clearTimeout(searchTimer);
        searchTimer = setTimeout(() => {
            shell.query = search.value;
            const saved = shelfView(settings());
            shell.page = !shell.query && saved.scope === shell.scope && saved.filter === shell.filter ? saved.page : 0;
            shell.draw();
        }, 100);
    };
    search.addEventListener('input', event => { if (!event.isComposing) scheduleSearch(); });
    search.addEventListener('compositionend', scheduleSearch);
    shell.dispose = () => { shell.layout?.dispose(); closeSort(); clearTimeout(searchTimer); shell.sortRun++; shell.organizer.dispose(); shell.visibility?.disconnect(); shell.visible.clear(); shell.countTargets.clear(); shells.delete(shell); };
    shells.add(shell); shell.draw(); return shell;
}

function hasSelection() {
    const c = ctx();
    return (c.characterId !== undefined && c.characterId !== null && c.characterId !== '') || (c.groupId !== undefined && c.groupId !== null && c.groupId !== '');
}
function isSafetyChatState() {
    if (hasSelection()) return false;
    const c = ctx();
    if (!Array.isArray(c?.chat) || c.chat.length !== 1) return false;
    const m0 = c.chat[0];
    if (!m0 || !m0.is_system || m0.is_user || m0.extra?.uses_system_ui) return false;
    return m0.name === 'SillyTavern System' || String(m0.force_avatar || '').includes('five.png');
}
function isBlankHomeWithoutWelcome() {
    if (hasSelection() || preservingHomeDelete) return false;
    const chat = document.getElementById('chat');
    if (!chat) return false;
    if (chat.querySelector('.welcomePanel') || chat.querySelector('.mes') || rootHome?.root?.isConnected) return false;
    const c = ctx();
    return !Array.isArray(c?.chat) || c.chat.length === 0;
}
async function recoverFromSafetyChat({ restoreAnchor = null, allowEmptyChat = false } = {}) {
    const targetAnchor = restoreAnchor || pendingHomeScrollAnchor || { chatTop: 0, docTop: 0 };
    if (globalThis.__yantaiSafetyRecoverPromise) {
        await globalThis.__yantaiSafetyRecoverPromise.catch(() => {});
        reconcileHome();
        if (rootHome?.root?.isConnected) lockHomeScrollPosition(targetAnchor);
        return;
    }
    const c = ctx();
    if (!isSafetyChatState() && !allowEmptyChat) {
        return;
    }
    if (Array.isArray(c?.chat) && isSafetyChatState()) {
        c.chat.splice(0, c.chat.length);
    }
    const chatNode = document.getElementById('chat');
    if (chatNode) {
        chatNode.querySelectorAll(':scope > .mes').forEach(el => el.remove());
    }
    const task = (async () => {
        try {
            const [api, welcomeMod] = await Promise.all([loadCore(), loadWelcome()]);
            api?.setCharacterName?.('');
            if (typeof welcomeMod?.openWelcomeScreen === 'function' && !hasSelection()) {
                await welcomeMod.openWelcomeScreen({ force: true });
            }
        } catch {
            // ignore host version mismatch
        }
    })();
    globalThis.__yantaiSafetyRecoverPromise = task;
    try {
        await task;
    } finally {
        if (globalThis.__yantaiSafetyRecoverPromise === task) {
            delete globalThis.__yantaiSafetyRecoverPromise;
        }
    }
    reconcileHome();
    if (rootHome?.root?.isConnected) {
        lockHomeScrollPosition(targetAnchor);
    }
}
function syncHomeComposerClass(active = Boolean(rootHome?.root?.isConnected)) {
    const hide = Boolean(active && settings().hideHomeComposer !== false);
    document.body.classList.toggle('jd-bookshelf-hide-composer', hide);
}
function unmountHome() {
    if (!preservingHomeDelete) {
        document.body.classList.remove('jd-bookshelf-home-active');
        document.body.classList.remove('jd-bookshelf-hide-composer');
    }
    document.getElementById('chat')?.classList.remove('jd-bookshelf-home');
    if (rootHome) { rootHome.dispose(); rootHome.root.remove(); rootHome = null; }
}
function reconcileHome() {
    const chat = document.getElementById('chat');
    const welcome = chat?.querySelector('.welcomePanel');
    if (!welcome && enabledRuntime && settings().enabled && !dismissedHome && !hasSelection()) {
        if (isSafetyChatState()) {
            void recoverFromSafetyChat();
            return;
        }
        if (hasAppBooted && isBlankHomeWithoutWelcome() && Date.now() - lastBlankRecoverAt > 1200) {
            lastBlankRecoverAt = Date.now();
            void recoverFromSafetyChat({ allowEmptyChat: true });
            return;
        }
    }
    const eligible = enabledRuntime && settings().enabled && !hasSelection() && welcome;
    const returnButton = document.getElementById('jd-bookshelf-return');
    if (eligible && dismissedHome) {
        let entry = returnButton;
        if (!entry) {
            entry = button('', 'menu_button menu_button_icon', restoreHome, '返回书架');
            entry.id = 'jd-bookshelf-return';
            const icon = element('i', 'fa-solid fa-book-open');
            icon.setAttribute('aria-hidden', 'true');
            entry.append(icon, element('span', '', '书架'));
        }
        // Share the native welcome shortcuts row; keep its other controls intact.
        const shortcuts = welcome.querySelector('.welcomeShortcuts') || welcome.querySelector('.welcomeHeader') || welcome;
        if (entry.parentElement !== shortcuts) shortcuts.append(entry);
    } else returnButton?.remove();
    if (!eligible || dismissedHome) { unmountHome(); return; }
    if (rootHome?.root.isConnected) { syncHomeComposerClass(true); return; }
    galleryVisitEpoch += 1;
    visitCoverPicks.clear();
    unmountHome(); rootHome = createShelf(true); chat.prepend(rootHome.root);
    chat.classList.add('jd-bookshelf-home'); document.body.classList.add('jd-bookshelf-home-active');
    syncHomeComposerClass(true);
    rootHome.layout = attachHomeLayout(chat, rootHome.root);
    const initialAnchor = pendingHomeScrollAnchor || { chatTop: 0, docTop: 0 };
    chat.scrollTop = initialAnchor.chatTop;
    // 返回书架首页后，酒馆原生可能会异步触发一次滚底或恢复旧对话 scrollTop，把顶部「全部/收藏/排序」工具栏顶出视野；
    // 加一个短时回顶锁（用户一触屏/滚轮立刻释放，绝不抢手），保证每次回书架工具栏都稳稳贴在最上方。
    if (!pendingHomeScrollAnchor) {
        lockHomeScrollPosition(initialAnchor, 900);
    }
}
function scheduleHome() { if (frame || !enabledRuntime) return; frame = requestAnimationFrame(() => { frame = null; reconcileHome(); }); }

function restoreHome() {
    releaseHomeScrollLock?.();
    dismissedHome = false;
    reconcileHome();
    if (rootHome?.root.isConnected) {
        document.getElementById('chat').scrollTop = 0;
        rootHome.root.querySelector('.jd-tab')?.focus({ preventScroll: true });
    }
}
function openNativeCharacterImporter() {
    // Reuse the native import button in the user's click stack. This opens
    // the OS file picker without leaving the bookshelf or navigating through
    // the character-management home screen.
    const native = document.getElementById('character_import_button');
    const input = document.getElementById('character_import_file');
    if (native) native.click();
    else if (input) input.click();
    else report('当前酒馆没有找到原生角色卡导入入口。');
}
function openAppearanceDialog() {
    const { modal, body } = dialog('角色书架外观设置');
    const applyPatch = patch => {
        const s = settings();
        const prev = s.appearance;
        const next = normalizeAppearance(patch === null ? DEFAULT_APPEARANCE : { ...prev, ...patch });
        s.appearance = next;
        save();
        const toolsChanged =
            prev.showPin !== next.showPin ||
            prev.showFavorite !== next.showFavorite ||
            prev.showCrop !== next.showCrop ||
            prev.showGallery !== next.showGallery ||
            prev.directOpenLatest !== next.directOpenLatest;
        syncAllShellAppearances({ redrawCards: toolsChanged });
        renderDialog();
    };

    const renderDialog = () => {
        body.replaceChildren();
        const app = settings().appearance;
        const isCustom = Object.keys(DEFAULT_APPEARANCE).some(k => app[k] !== DEFAULT_APPEARANCE[k]);

        const makeOptRow = (title, keyName, options) => {
            const row = element('div', 'jd-app-row');
            row.append(element('span', 'jd-app-label', title));
            const pills = element('div', 'jd-app-pills');
            for (const [val, text] of options) {
                const active = app[keyName] === val;
                const btn = button(text, `jd-app-pill${active ? ' is-active' : ''}`, () => {
                    if (app[keyName] !== val) applyPatch({ [keyName]: val });
                });
                btn.setAttribute('aria-pressed', String(active));
                pills.append(btn);
            }
            row.append(pills);
            return row;
        };

        const makeToggleRow = (title, keyName, hint = '') => {
            const label = element('label', 'jd-app-check');
            const input = element('input');
            input.type = 'checkbox';
            input.checked = Boolean(app[keyName]);
            input.addEventListener('change', () => applyPatch({ [keyName]: input.checked }));
            const copy = element('span', 'jd-app-check-copy');
            copy.append(element('span', 'jd-app-check-title', title));
            if (hint) copy.append(element('small', 'jd-app-check-hint', hint));
            label.append(input, copy);
            return label;
        };

        const secLayout = element('div', 'jd-app-section');
        secLayout.append(
            element('div', 'jd-app-subhead', '卡片尺寸与外观'),
            makeOptRow('手机端每行', 'mobileCols', [[2, '2 列（默认）'], [3, '3 列（小图）']]),
            makeOptRow('电脑端每行', 'desktopCols', [[0, '自动'], [3, '3 列'], [4, '4 列'], [5, '5 列'], [6, '6 列']]),
            makeOptRow('封面比例', 'coverRatio', [['3:4', '3:4 竖版'], ['1:1', '1:1 方形']]),
            makeOptRow('卡片圆角', 'cardRadius', [[0, '直角'], [5, '微圆'], [10, '柔和'], [16, '圆润']]),
        );

        const secTools = element('div', 'jd-app-section');
        secTools.append(
            element('div', 'jd-app-subhead', '封面右上角操作按钮'),
            makeOptRow('按钮样式', 'toolStyle', [['pill', '半透圆底'], ['bare', '极简无底'], ['mini', '小巧无底']]),
            makeToggleRow('置顶按钮', 'showPin', '点一下即可置顶到书架最前'),
            makeToggleRow('收藏按钮', 'showFavorite', '配合顶部「收藏」筛选快速找到常玩角色'),
            makeToggleRow('调整封面（裁剪焦点）', 'showCrop', '拖拽调整构图位置或替换原始角色封面'),
            makeToggleRow('多封面图库与轮换', 'showGallery', '上传多张立绘并开启回首页随机轮换（传完可随时关掉按钮）'),
        );

        const secMeta = element('div', 'jd-app-section');
        secMeta.append(
            element('div', 'jd-app-subhead', '卡片信息显示'),
            makeToggleRow('封面左下角「存档数」', 'showSaveCount'),
            makeToggleRow('角色标签行（Tags）', 'showTags'),
            makeToggleRow('底部时间与「打开」栏', 'showBottomBar', '与标签行一并关闭即可变身极简画册墙'),
        );

        const secBehavior = element('div', 'jd-app-section');
        secBehavior.append(
            element('div', 'jd-app-subhead', '打开方式'),
            makeToggleRow(
                '点击卡片直接进入最新存档',
                'directOpenLatest',
                '默认关闭（先弹出存档列表）；开启后点卡片直接续聊最新存档，想切其他存档时点封面左下角「存档数」即可。',
            ),
        );

        const foot = element('div', 'jd-dialog-footer');
        const note = element('small', 'jd-app-foot-note', '全部修改实时生效，仅调整展示与打开方式，不改动角色卡与存档。');
        foot.append(note);
        if (isCustom) {
            foot.append(button('恢复默认', 'jd-secondary-button jd-app-reset', () => applyPatch(null)));
        }
        foot.append(button('完成', 'jd-primary-button jd-app-done', () => modal.close()));

        body.append(secLayout, secTools, secMeta, secBehavior, foot);
    };

    renderDialog();
}

function openShelf() {
    if (!settings().enabled) {
        report('角色书架已在砚台总库中关闭。可重新开启模块后使用。');
        return;
    }
    if (opening) { report('正在打开存档，请稍候。'); return; }
    if (!hasSelection() && settings().enabled && document.querySelector('#chat .welcomePanel')) { restoreHome(); return; }
    if (rootHome?.root.isConnected) { document.getElementById('chat').scrollTop = 0; rootHome.root.querySelector('.jd-search').focus(); return; }
    const { modal, body } = dialog('角色书架', true);
    const shelf = createShelf(); body.append(shelf.root);
    modal.addEventListener('close', shelf.dispose, { once: true });
}
function updateEnabledUi(value = settings().enabled) {
    const enabled = Boolean(value);
    const entry = document.getElementById('jd-bookshelf-open');
    if (entry) {
        entry.hidden = !enabled;
        entry.setAttribute('aria-disabled', String(!enabled));
    }
    const check = document.getElementById('jd-bookshelf-enabled-check') || document.querySelector('#jd-bookshelf-settings input[type="checkbox"]');
    if (check) check.checked = enabled;
    const hideCheck = document.getElementById('jd-bookshelf-hide-composer-check');
    if (hideCheck) hideCheck.checked = settings().hideHomeComposer !== false;
}
function installControls() {
    if (!document.getElementById('jd-bookshelf-open')) {
        const menu = document.getElementById('extensionsMenu');
        if (menu) {
            const entry = element('div', 'list-group-item flex-container flexGap5 interactable'); entry.id = 'jd-bookshelf-open'; entry.tabIndex = 0; entry.setAttribute('role', 'button'); entry.setAttribute('aria-disabled', String(opening));
            entry.append(element('i', 'fa-solid fa-book-open'), element('span', '', '角色书架'));
            entry.addEventListener('click', openShelf); entry.addEventListener('keydown', e => { if (['Enter', ' '].includes(e.key)) { e.preventDefault(); openShelf(); } }); menu.append(entry);
        }
    }
    const host = document.getElementById('extensions_settings2') || document.getElementById('extensions_settings');
    if (host && !document.getElementById('jd-bookshelf-settings')) {
        const panel = element('div'); panel.id = 'jd-bookshelf-settings';
        const drawer = element('div', 'inline-drawer');
        const header = element('div', 'inline-drawer-toggle inline-drawer-header');
        const icon = element('div', 'inline-drawer-icon fa-solid fa-circle-chevron-down down');
        icon.setAttribute('aria-hidden', 'true');
        header.tabIndex = 0; header.setAttribute('role', 'button');
        header.setAttribute('aria-expanded', 'false'); header.setAttribute('aria-controls', 'jd-bookshelf-settings-content');
        header.append(element('b', '', '砚台 · 角色书架'), icon);
        // Native delegated click handling owns the drawer and its theme styling.
        header.addEventListener('click', () => header.setAttribute('aria-expanded', String(icon.classList.contains('down'))));
        header.addEventListener('keydown', event => {
            if (['Enter', ' '].includes(event.key)) { event.preventDefault(); event.stopPropagation(); header.click(); }
        });
        const content = element('div', 'inline-drawer-content'); content.id = 'jd-bookshelf-settings-content';
        content.append(element('small', 'jd-install-status', `已加载 · V${BOOKSHELF_VERSION} · 配色跟随当前酒馆主题`));
        const label = element('label', 'checkbox_label'); const check = element('input'); check.type = 'checkbox'; check.id = 'jd-bookshelf-enabled-check'; check.checked = settings().enabled;
        check.addEventListener('change', () => { settings().enabled = check.checked; dismissedHome = false; save(); updateEnabledUi(check.checked); scheduleHome(); globalThis.dispatchEvent?.(new CustomEvent('yantai:control:updated', { detail: { id: 'yantai-bookshelf', moduleKey: 'bookshelf', enabled: check.checked, source: 'user' } })); });
        label.append(check, element('span', '', '启用角色书架（首页直接显示）'));
        const hideLabel = element('label', 'checkbox_label'); const hideCheck = element('input'); hideCheck.type = 'checkbox'; hideCheck.id = 'jd-bookshelf-hide-composer-check'; hideCheck.checked = settings().hideHomeComposer !== false;
        hideCheck.addEventListener('change', () => { settings().hideHomeComposer = hideCheck.checked; save(); syncHomeComposerClass(); });
        hideLabel.append(hideCheck, element('span', '', '首页隐藏底部输入栏（取消勾选可在首页用魔法棒）'));
        const actionRow = element('div', 'jd-settings-actions');
        actionRow.append(
            button('打开书架', 'menu_button jd-settings-btn', openShelf, '在当前页面以弹窗方式打开角色书架（适合对话中途速切角色）'),
            button('外观设置', 'menu_button jd-settings-btn jd-appearance-open', openAppearanceDialog, '调整每行卡片数量、圆角、右上角按钮与卡片信息显示'),
            button('版本与更新', 'menu_button jd-settings-btn jd-version-open', showVersionManager, '检查书架更新或一键回退历史版本'),
        );
        content.append(
            label,
            hideLabel,
            actionRow,
            element('small', 'jd-settings-note', '提示：勾上方开关即可用书架接管首页；对话中途点「打开书架」可弹窗速切角色，点「外观设置」可随时调整卡片大小、圆角与右上角按钮。'),
        );
        drawer.append(header, content); panel.append(drawer); host.append(panel);
    }
    updateEnabledUi();
}
export function onEnable() {
    if (enabledRuntime) return;
    enabledRuntime = true;
    registerControlModule();
    const context = ctx(); const types = context.eventTypes || context.event_types;
    const subscribe = (type, fn) => { if (type) { context.eventSource.on(type, fn); listeners.push([type, fn]); } };
    const ready = () => { installControls(); if (!observer && document.getElementById('chat')) { observer = new MutationObserver(scheduleHome); observer.observe(document.getElementById('chat'), { childList: true }); } scheduleHome(); };
    subscribe(types.APP_READY, () => {
        hasAppBooted = true;
        lastActiveEntityKey = activeEntityKeyFromContext();
        ready();
        for (const shell of shells) if (!shell.viewTouched) { Object.assign(shell, shelfView(settings())); shell.draw(); }
    });
    subscribe(types.CHAT_CHANGED, () => {
        dismissedHome = false;
        const nextKey = activeEntityKeyFromContext();
        invalidateEntityArchive(lastActiveEntityKey);
        invalidateEntityArchive(nextKey);
        lastActiveEntityKey = nextKey;
        document.querySelectorAll('.jd-shelf-dialog[open]').forEach(d => d.close());
        scheduleHome();
    });
    for (const type of [types.CHARACTER_EDITED, types.CHARACTERS_IMPORTED]) subscribe(type, payload => {
        const editedAvatar = type === types.CHARACTER_EDITED
            ? (
                payload?.detail?.character?.avatar ||
                payload?.character?.avatar ||
                (typeof payload?.detail?.id === 'number' ? ctx().characters?.[payload.detail.id]?.avatar : '') ||
                ''
            )
            : '';
        invalidateArchiveData({
            bumpAvatars: true,
            entityKey: editedAvatar ? entityKey('char', editedAvatar) : '',
            entityId: editedAvatar,
            persistAvatars: true,
        });
        for (const shell of shells) shell.draw(); scheduleHome();
    });
    for (const type of [types.CHARACTER_DELETED, types.CHARACTER_DUPLICATED, types.CHAT_DELETED, types.GROUP_CHAT_DELETED, types.CHAT_RENAMED, types.CHAT_CREATED]) subscribe(type, () => {
        invalidateArchiveData(); for (const shell of shells) shell.draw(); scheduleHome();
    });
    onExternalGalleryUpdated = event => {
        const bump = Boolean(event?.detail?.bumpAvatars);
        const extKey = typeof event?.detail?.entityKey === 'string' ? event.detail.entityKey : '';
        invalidateArchiveData({ bumpAvatars: bump, entityKey: bump ? extKey : '', persistAvatars: bump });
        visitCoverPicks.clear();
        for (const shell of shells) shell.draw();
    };
    onExternalAppearanceUpdated = () => {
        syncAllShellAppearances({ redrawCards: true });
    };
    onControlRegistryUpdated = () => {
        syncStandaloneSettingsButtons();
    };
    globalThis.addEventListener?.('yantai:bookshelf:gallery-updated', onExternalGalleryUpdated);
    globalThis.addEventListener?.('yantai:bookshelf:appearance-updated', onExternalAppearanceUpdated);
    globalThis.addEventListener?.('yantai:control:updated', onControlRegistryUpdated);
    // Also supports enabling after APP_READY has already fired.
    if (document.querySelector('#chat .welcomePanel') || hasSelection()) {
        hasAppBooted = true;
    }
    lastActiveEntityKey = activeEntityKeyFromContext();
    ready();
}
export function onDisable() {
    enabledRuntime = false;
    releaseHomeScrollLock?.();
    pendingHomeScrollAnchor = null;
    if (onExternalGalleryUpdated) {
        globalThis.removeEventListener?.('yantai:bookshelf:gallery-updated', onExternalGalleryUpdated);
        onExternalGalleryUpdated = null;
    }
    if (onExternalAppearanceUpdated) {
        globalThis.removeEventListener?.('yantai:bookshelf:appearance-updated', onExternalAppearanceUpdated);
        onExternalAppearanceUpdated = null;
    }
    if (onControlRegistryUpdated) {
        globalThis.removeEventListener?.('yantai:control:updated', onControlRegistryUpdated);
        onControlRegistryUpdated = null;
    }
    unregisterControlModule();
    versionManager?.dispose(); versionManager = null;
    for (const request of requests) request.abort(); requests.clear();
    coverThumbCache.dispose();
    invalidateArchiveData();
    const source = ctx().eventSource;
    for (const [type, fn] of listeners.splice(0)) source.removeListener ? source.removeListener(type, fn) : source.off(type, fn);
    observer?.disconnect(); observer = null;
    if (frame) cancelAnimationFrame(frame); frame = null;
    unmountHome(); document.querySelectorAll('.jd-shelf-dialog[open]').forEach(d => d.close());
    document.getElementById('jd-bookshelf-open')?.remove(); document.getElementById('jd-bookshelf-settings')?.remove();
    document.getElementById('jd-bookshelf-return')?.remove();
}
onEnable();
