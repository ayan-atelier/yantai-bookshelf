import { MODULE, DEFAULT_CROP, DEFAULT_APPEARANCE, normalizeAppearance, fileStem, avatarStem, extractCharacterPrimaryWorld, classifyExclusiveWorldBooks, parseCssColor, resolveShelfSurfaceColors, enhanceNativePersonaSelectionPopups, entityKey, aliasKey, bounded, timestamp, normalizeRows, mergeDetails, displayChatName, entitiesFromContext, isFavorite, isPinned, filterEntities, SORT_OPTION_IDS, getSortLabel, normalizeSort, createArchiveCache, switchNativeChat, createNativeChat, deleteNativeChat, selectedEntityMatches, createBusyLockController } from './core.js';
import { PAGE_SIZES, pageSize, pageWindow, filterFolder, attachOrganizer, shelfView, rememberShelfView, archiveFoldersFor, saveArchiveFolder, setArchiveFolderCollapsed, moveArchiveChats, removeArchiveFolder, pruneArchiveChatAssignment, removeEntityArchiveFolders, groupArchiveRows } from './organizer.js';
import { BOOKSHELF_VERSION, DEFAULT_REPOSITORY, createVersionManager } from './versions.js';
import { openVersionDialog } from './version-ui.js';
import { attachHomeLayout } from './layout.js';
import { createCoverThumbnailCache } from './cover-cache.js';
import { t, getActiveLang, syncActiveLang, normalizeLanguagePref, isEn } from './i18n.js';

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
let popupObserver;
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

const SETTINGS_ICON_SVG = '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><line x1="4" y1="7" x2="20" y2="7"/><line x1="4" y1="17" x2="20" y2="17"/><circle cx="9" cy="7" r="2.2" fill="var(--shelf-panel,#14201b)"/><circle cx="15" cy="17" r="2.2" fill="var(--shelf-panel,#14201b)"/></svg>';
const NATIVE_HOME_ICON_SVG = '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 10.5 12 3l9 7.5"/><path d="M5.5 9.5V20h13V9.5"/></svg>';
const TRASH_ICON_SVG = '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="3 6 5 6 21 6"/><path d="M8 6V4a1 1 0 0 1 1-1h6a1 1 0 0 1 1 1v2"/><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/><line x1="10" y1="11" x2="10" y2="17"/><line x1="14" y1="11" x2="14" y2="17"/></svg>';
const ARCHIVE_FOLDER_ICON_SVG = '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 6.5A1.5 1.5 0 0 1 4.5 5h4.3l1.9 2.2h8.8A1.5 1.5 0 0 1 21 8.7v8.8a1.5 1.5 0 0 1-1.5 1.5h-15A1.5 1.5 0 0 1 3 17.5z"/></svg>';

function isStMateInstalled() {
    return Boolean(globalThis[CONTROL_KEY]?.modules?.has?.('st-mate'));
}
function updateSettingsButtonAppearance(btn, isHome = true) {
    if (!btn) return;
    const hideOnHome = Boolean(isHome && isStMateInstalled());
    const label = t('toolbar.settings');
    const tip = t('toolbar.settingsTitle');
    btn.hidden = hideOnHome;
    btn.title = tip;
    btn.setAttribute('aria-label', `${label} — ${tip}`);
    const labelEl = btn.querySelector('.jd-settings-label');
    if (labelEl) labelEl.textContent = label;
}
function syncStandaloneSettingsButtons() {
    for (const shell of shells) {
        updateSettingsButtonAppearance(shell.standaloneSettingsBtn, shell.isHome);
    }
}

function settings() {
    const store = ctx().extensionSettings;
    if (!store[MODULE] || typeof store[MODULE] !== 'object') store[MODULE] = {};
    const s = store[MODULE];
    if (typeof s.enabled !== 'boolean') s.enabled = true;
    if (typeof s.hideHomeComposer !== 'boolean') s.hideHomeComposer = true;
    s.language = normalizeLanguagePref(s.language);
    for (const key of ['favorites', 'aliases', 'crops', 'galleries', 'avatarStamps', 'archiveFolders']) if (!s[key] || typeof s[key] !== 'object' || Array.isArray(s[key])) s[key] = {};
    if (typeof s.avatarEpoch !== 'number' || !Number.isFinite(s.avatarEpoch) || s.avatarEpoch < 0) s.avatarEpoch = 0;
    if (!Array.isArray(s.pinned)) s.pinned = [];
    s.sort = normalizeSort(s.sort);
    s.pageSize = pageSize(s.pageSize);
    s.appearance = normalizeAppearance(s.appearance);
    return s;
}
function readHostThemeColor(varName, fallbackStyleProp = '') {
    if (typeof getComputedStyle !== 'function' || !document?.documentElement) return '';
    const raw = String(getComputedStyle(document.documentElement).getPropertyValue(varName) || '').trim();
    if (raw && parseCssColor(raw)) return raw;
    if (raw && document.body) {
        const probe = document.createElement('div');
        probe.setAttribute('aria-hidden', 'true');
        probe.style.cssText = `position:fixed;top:0;left:0;width:0;height:0;visibility:hidden;pointer-events:none;background-color:var(${varName});`;
        document.body.appendChild(probe);
        try {
            const resolved = String(getComputedStyle(probe).backgroundColor || '').trim();
            if (resolved && parseCssColor(resolved)) return resolved;
        } finally {
            probe.remove();
        }
    }
    if (fallbackStyleProp && document.body) {
        return String(getComputedStyle(document.body)[fallbackStyleProp] || '').trim();
    }
    return raw;
}
function readHostBackdropColor() {
    if (typeof getComputedStyle !== 'function' || !document) return '';
    for (const el of [document.getElementById('chat'), document.getElementById('sheld'), document.body, document.documentElement]) {
        if (!el) continue;
        const bg = String(getComputedStyle(el).backgroundColor || '').trim();
        const parsed = parseCssColor(bg);
        if (parsed && parsed.a >= 0.35) return bg;
    }
    return '';
}
function applySafeShelfSurface(targetEl) {
    if (!targetEl?.style) return;
    const isModal = Boolean(targetEl.classList?.contains?.('jd-shelf-dialog'));
    const surface = resolveShelfSurfaceColors({
        inkColor: readHostThemeColor('--SmartThemeBodyColor', 'color'),
        panelColor: readHostThemeColor('--SmartThemeBlurTintColor'),
        chatTintColor: readHostThemeColor('--SmartThemeChatTintColor'),
        borderColor: readHostThemeColor('--SmartThemeBorderColor'),
        mutedColor: readHostThemeColor('--SmartThemeEmColor'),
        backdropColor: readHostBackdropColor(),
        isModal,
    });
    if (surface.overridden) {
        if (surface.panel) targetEl.style.setProperty('--shelf-panel', surface.panel);
        else targetEl.style.removeProperty('--shelf-panel');
        if (surface.inset) targetEl.style.setProperty('--shelf-inset', surface.inset);
        else targetEl.style.removeProperty('--shelf-inset');
        if (surface.ink) targetEl.style.setProperty('--shelf-ink', surface.ink);
        else targetEl.style.removeProperty('--shelf-ink');
        if (surface.line) targetEl.style.setProperty('--shelf-line', surface.line);
        else targetEl.style.removeProperty('--shelf-line');
        if (surface.muted) targetEl.style.setProperty('--shelf-muted', surface.muted);
        else targetEl.style.removeProperty('--shelf-muted');
    } else {
        targetEl.style.removeProperty('--shelf-panel');
        targetEl.style.removeProperty('--shelf-inset');
        targetEl.style.removeProperty('--shelf-ink');
        targetEl.style.removeProperty('--shelf-line');
        targetEl.style.removeProperty('--shelf-muted');
    }
}
function syncAllShelfSurfaces() {
    for (const shell of shells) applySafeShelfSurface(shell.root);
    for (const dlg of document.querySelectorAll('.jd-shelf-dialog')) applySafeShelfSurface(dlg);
}
function applyAppearanceToRoot(rootEl, app = settings().appearance) {
    if (!rootEl) return;
    applySafeShelfSurface(rootEl);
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
    for (const dlg of document.querySelectorAll('.jd-shelf-dialog')) applySafeShelfSurface(dlg);
}
function save() { ctx().saveSettingsDebounced(); }
function registerControlModule() {
    const registry = globalThis[CONTROL_KEY] || (globalThis[CONTROL_KEY] = { version: 1, modules: new Map() });
    if (!(registry.modules instanceof Map)) registry.modules = new Map();
    controlModule = {
        id: 'yantai-bookshelf', label: t('control.label'), version: BOOKSHELF_VERSION, schemaVersion: 1, namespace: MODULE,
        inspect() {
            const value = settings();
            const favoriteCount = Object.values(value.favorites || {}).filter(Boolean).length;
            const cropCount = Object.keys(value.crops || {}).length;
            return {
                installed: true, enabled: value.enabled !== false, health: 'ok',
                sources: [{ kind: 'host-settings', namespace: MODULE, scope: 'host', portable: 'partial', readable: true, writable: true }, { kind: 'server-asset', namespace: 'characters', scope: 'server', portable: 'yes', readable: true, writable: false }],
                checks: [{ id: 'settings', label: t('control.settingsCheck'), status: 'ok', detail: t('control.settingsDetail', { favorites: favoriteCount, crops: cropCount }) }, { id: 'sync', label: t('control.syncCheck'), status: 'degraded', detail: t('control.syncDetail') }],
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
                prev.directOpenLatest !== next.directOpenLatest ||
                prev.floatNewImports !== next.floatNewImports;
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
    if (globalThis.toastr && message) globalThis.toastr.info(message, t('brand.name'));
}
const loadWelcome = () => welcomeModule ||= import(new URL('scripts/welcome-screen.js', appRoot).href);
const loadCore = () => coreModule ||= import(new URL('script.js', appRoot).href);
const loadGroups = () => groupModule ||= import(new URL('scripts/group-chats.js', appRoot).href);
const loadWorldInfo = () => {
    if (worldInfoModule) return worldInfoModule;
    worldInfoModule = import(new URL('scripts/world-info.js', appRoot).href).catch(() => {
        worldInfoModule = null;
        return null;
    });
    return worldInfoModule;
};

async function saveConfirmedSettings() {
    const api = await loadCore(), context = ctx(), types = context.eventTypes || context.event_types;
    if (!api.saveSettings || !types.SETTINGS_UPDATED) throw new Error(t('err.settingsSaveUnsupported'));
    let acknowledged = false;
    const confirmed = () => { acknowledged = true; };
    context.eventSource.on(types.SETTINGS_UPDATED, confirmed);
    try {
        await api.saveSettings();
        if (!acknowledged) throw new Error(t('err.settingsSaveUnconfirmed'));
    } finally {
        context.eventSource.removeListener ? context.eventSource.removeListener(types.SETTINGS_UPDATED, confirmed) : context.eventSource.off(types.SETTINGS_UPDATED, confirmed);
    }
}
async function prepareVersionChange() {
    const [api, groups] = await Promise.all([loadCore(), loadGroups()]);
    if (opening || api.is_send_press || api.isChatSaving || groups.is_group_generating) throw new Error(t('err.versionBusyHost'));
    if (hasSelection() && ctx().chat?.length) {
        if (!ctx().saveChat) throw new Error(t('err.versionReturnHome'));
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
function entityForKey(key) {
    return entitiesFromContext(ctx(), assistantAvatar()).find(item => item.key === key) || null;
}

async function request(path, body) {
    const controller = new AbortController();
    requests.add(controller);
    const timeout = setTimeout(() => controller.abort(), 30000);
    try {
        const response = await fetch(url(path), { method: 'POST', headers: ctx().getRequestHeaders(), body: JSON.stringify(body), signal: controller.signal, cache: 'no-store' });
        if (!response.ok) throw new Error(t('err.httpRead', { status: response.status }));
        return await response.json();
    } catch (error) {
        if (error.name === 'AbortError') throw new Error(t('err.readTimeout'));
        throw error;
    } finally { clearTimeout(timeout); requests.delete(controller); }
}

async function readFiles(entity) {
    if (entity.kind === 'assistant') return [];
    if (entity.kind === 'group') {
        const group = groupFor(entity);
        if (!group) throw new Error(t('err.groupMissing'));
        return [...new Set(group.chats || [])].map(name => ({ name: fileStem(name), date: 0, messages: null }));
    }
    const character = charFor(entity);
    if (!character) throw new Error(t('err.charMoved'));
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
    if (!Array.isArray(groups)) throw new Error(t('err.groupListUnread'));
    const remote = groups.find(g => String(g.id) === String(entity.id));
    const local = groupFor(entity);
    if (!remote || !local || !Array.isArray(remote.chats)) throw new Error(t('err.groupGone'));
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
    if (!time) return t('date.never');
    const date = new Date(time);
    const delta = Date.now() - time;
    if (relative && delta >= 0 && delta < 86400000) {
        if (delta < 60000) return t('date.justNow');
        if (delta < 3600000) return t('date.minutesAgo', { n: Math.floor(delta / 60000) });
        return t('date.hoursAgo', { n: Math.floor(delta / 3600000) });
    }
    if (isEn()) {
        const sameYear = date.getFullYear() === new Date().getFullYear();
        const opts = relative
            ? (sameYear ? { month: 'short', day: 'numeric' } : { month: 'short', day: 'numeric', year: 'numeric' })
            : { year: 'numeric', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false };
        return new Intl.DateTimeFormat('en-US', opts).format(date);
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
function thumbnailSource(entity, stamp = 0) {
    if (entity?.kind !== 'char' || !entity.id || entity.id === 'none') return '';
    const base = url(`thumbnail?type=avatar&file=${encodeURIComponent(entity.id)}`);
    return stamp ? `${base}&yantai=${stamp}` : base;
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
    const thumbFallback = thumbnailSource(entity, stamp);
    const primary = baseSrc
        ? {
            id: 'primary',
            src: entity.kind === 'char' ? `${baseSrc}${baseSrc.includes('?') ? '&' : '?'}yantai=${stamp}` : baseSrc,
            crop: `${bounded(baseCrop.x, 50)}% ${bounded(baseCrop.y, 25)}%`,
            fallbackSrc: thumbFallback,
            thumbnailFallbackSrc: thumbFallback,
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
            fallbackSrc: primary?.src || thumbFallback,
            thumbnailFallbackSrc: thumbFallback,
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
    const fallback = element('span', 'jd-cover-letter', entity.assistant ? 'ST' : [...entity.name][0] || t('brand.coverFallback'));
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
            thumbnailFallbackSrc: chosen.thumbnailFallbackSrc || '',
            baseHref: appRoot.href,
            avatarRevision: entityAvatarStamp(entity),
            dataSize: Number(charMeta?.data_size) || 0,
        });
    }
    return box;
}

function dialog(title, wide = false) {
    const modal = element('dialog', `jd-shelf-dialog${wide ? ' jd-shelf-wide' : ''}`);
    modal.dataset.jdLang = getActiveLang();
    applySafeShelfSurface(modal);
    const head = element('header', 'jd-dialog-head');
    const heading = element('h2', '', title); heading.id = `jd-heading-${++dialogId}`;
    modal.setAttribute('aria-labelledby', heading.id);
    const close = button('×', 'jd-icon-button', () => modal.close(), t('common.close'));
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
    return { modal, body, notice, heading, close };
}

function applyBusyUi(value) {
    opening = Boolean(value);
    document.querySelectorAll('.jd-open-card,.jd-open-chat,.jd-open-native,.jd-new-chat,.jd-delete-chat,.jd-edit-alias,.jd-add-character,.jd-delete-character,.jd-delete-selected,.jd-replace-avatar,#jd-bookshelf-settings button').forEach(el => { el.disabled = opening; });
    document.getElementById('jd-bookshelf-open')?.setAttribute('aria-disabled', String(opening));
}
const busyLock = createBusyLockController({
    onChange: value => applyBusyUi(value),
    isHostSaving: () => Boolean(coreModule?.isChatSaving),
    isInChat: () => hasSelection(),
});
function beginBusy(kind = 'mutate') {
    return busyLock.begin(kind);
}
function endBusy(token = null) {
    busyLock.end(token);
}
async function safeAction(action, { kind = 'open' } = {}) {
    if (opening) {
        busyLock.clearStaleOpen({ force: !hasSelection() && Boolean(rootHome?.root?.isConnected) });
    }
    if (opening) return;
    for (const shell of shells) shell.notice.textContent = '';
    document.querySelectorAll('.jd-shelf-dialog .jd-shelf-notice').forEach(el => { el.textContent = ''; });
    const busyToken = beginBusy(kind);
    try { await action(); }
    catch (error) { console.warn('[Bookshelf]', error); report(error.message || t('err.openFallback')); }
    finally { endBusy(busyToken); }
}

// Always call the native selectors, which own saving, metadata, lore bindings,
// regex activation and CHAT_CHANGED notifications used by other extensions.
async function openNative(entity, filename = null) {
    releaseHomeScrollLock?.();
    const wasHomeMounted = Boolean(rootHome?.root?.isConnected);
    // 先立即收起存档弹窗并让出聊天区，避免大体积聊天记录（数 MB）在切卡/跑脚本期间把弹窗冻在屏幕正中挡住已出现的正文或原生提示框
    document.querySelectorAll('.jd-shelf-dialog[open]').forEach(d => d.close());
    unmountHome();
    try {
        await switchNativeChat({ context: ctx, entity, filename, api: await loadCore(), groups: await loadGroups(), openAssistant: async () => (await loadWelcome()).openPermanentAssistantChat() });
    } catch (error) {
        if (wasHomeMounted && !hasSelection()) {
            reconcileHome();
        }
        throw error;
    }
    invalidateEntityArchive(entity.key);
    lastActiveEntityKey = entity.key;
}

function choose(entity) {
    if (opening) {
        busyLock.clearStaleOpen({ force: !hasSelection() && Boolean(rootHome?.root?.isConnected) });
    }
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
    if (!enabledRuntime || revision !== cardsRevision) throw new Error(t('err.listChanged'));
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
    const wasHomeMounted = Boolean(rootHome?.root?.isConnected);
    document.querySelectorAll('.jd-shelf-dialog[open]').forEach(d => d.close());
    unmountHome();
    try {
        await createNativeChat({ context: ctx, entity, api: await loadCore(), groups: await loadGroups(), openAssistant: async () => (await loadWelcome()).openPermanentAssistantChat() });
    } catch (error) {
        if (wasHomeMounted && !hasSelection()) {
            reconcileHome();
        }
        throw error;
    }
    invalidateEntityArchive(entity.key);
    lastActiveEntityKey = entity.key;
}

function updateCounts(key, count) {
    if (count === undefined) return;
    for (const shell of shells) {
        const item = shell.visible.get(key);
        if (!item) continue;
        const badge = item.querySelector('.jd-save-count');
        if (badge) badge.textContent = count === null ? t('card.viewChats') : count ? t('card.chatCount', { count }) : t('card.startNew');
        const action = item.querySelector('.jd-card-action');
        if (action) action.textContent = settings().appearance.directOpenLatest ? t('card.actionContinue') : t('card.actionChats');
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
    let revision = cardsRevision;
    const isDialogAlive = () => enabledRuntime && modal.isConnected && modal.open && Boolean(entityForKey(entity.key));
    const current = () => isDialogAlive() && revision === cardsRevision;
    const top = element('div', 'jd-archive-toolbar');
    const sub = element('p', 'jd-dialog-intro', t('archive.loading'));
    const topActions = element('div', 'jd-archive-toolbar-actions');
    let rows = cached === undefined ? null : mergeDetails(cached, []);
    let detailsState = 'loading', requestId = 0;
    let organizing = false;
    const selected = new Set();

    const organizeBtn = button(t('archive.organize'), 'jd-text-button jd-archive-organize', () => {
        organizing = !organizing;
        if (!organizing) selected.clear();
        draw();
    }, t('archive.organizeTitle'));
    const add = button(t('archive.newChat'), 'jd-text-button jd-new-chat', () => {
        safeAction(() => newChat(entity));
    }, t('archive.newChatTitle', { name: entity.name }));
    add.disabled = opening;
    topActions.append(organizeBtn, add);
    top.append(sub, topActions);

    const orgBar = element('div', 'jd-organizer-bar jd-archive-org-bar');
    orgBar.hidden = true;
    const selectedLabel = element('span', 'jd-selected-count');
    selectedLabel.setAttribute('role', 'status');
    const selectQuickBtn = button(t('archive.selectUnfiled'), 'jd-text-button', () => {
        if (!rows || !rows.length) return;
        const grouped = groupArchiveRows(rows, settings(), entity.key);
        const targetPool = grouped.folders.length && grouped.unfiled.length ? grouped.unfiled : rows;
        const names = targetPool.map(r => r.name);
        const allPicked = names.length > 0 && names.every(n => selected.has(n));
        for (const n of names) allPicked ? selected.delete(n) : selected.add(n);
        draw();
    });
    const moveBtn = button(t('archive.moveToFolder'), 'jd-text-button jd-move-selected', () => openMoveDialog());
    const newFolderBtn = button(t('archive.newFolder'), 'jd-text-button', () => editArchiveFolder(null));
    const deleteSelectedBtn = button(t('archive.deleteSelected'), 'jd-text-button jd-delete-selected', () => confirmDeleteSelected());
    const doneOrgBtn = button(t('common.done'), 'jd-text-button', () => {
        organizing = false;
        selected.clear();
        draw();
    });
    orgBar.append(selectedLabel, selectQuickBtn, moveBtn, newFolderBtn, deleteSelectedBtn, doneOrgBtn);

    const list = element('div', 'jd-save-list'); body.append(top, orgBar, list);

    const editArchiveFolder = (folder = null, after = null) => {
        const titleText = folder ? t('archive.renameFolder') : t('archive.newFolder').replace(/^[+＋]\s*/, '');
        const { modal: fModal, body: fBody, notice: fNotice } = dialog(titleText);
        const input = element('input', 'jd-input');
        input.type = 'text'; input.maxLength = 80; input.value = folder?.name || '';
        input.placeholder = t('archive.folderNamePlaceholder');
        input.setAttribute('aria-label', t('archive.folderNamePlaceholder'));
        const commit = () => {
            try {
                const id = saveArchiveFolder(settings(), entity.key, input.value, folder?.id || null);
                save();
                fModal.close();
                if (after) after(id);
                else draw();
            } catch (error) {
                fNotice.textContent = error.message;
                input.focus();
            }
        };
        input.addEventListener('keydown', event => { if (event.key === 'Enter' && !event.isComposing) { event.preventDefault(); commit(); } });
        fBody.append(input, button(t('organizer.saveFolder'), 'jd-primary-button', commit));
        input.focus();
    };

    const applyDeletedFiles = (nextFiles, { keepOrganizing = false } = {}) => {
        revision = cardsRevision;
        if (Array.isArray(nextFiles)) {
            rows = mergeDetails(nextFiles, rows || []);
            if (!keepOrganizing || rows.length === 0) {
                organizing = false;
                selected.clear();
            }
            fileCache.set(entity.key, nextFiles);
            const missingDetails = rows.some(r => r.messages == null || r.preview === undefined);
            detailsState = missingDetails && rows.length ? 'loading' : 'ready';
            draw();
            if (missingDetails && rows.length) {
                const id = ++requestId;
                getDetails(entity, nextFiles).then(details => {
                    if (isDialogAlive() && id === requestId) { rows = details; detailsState = 'ready'; draw(); }
                }).catch(() => {
                    if (isDialogAlive() && id === requestId) { detailsState = 'error'; draw(); }
                });
            }
        } else {
            if (!keepOrganizing) {
                organizing = false;
                selected.clear();
            }
            void load(true);
        }
    };

    const confirmDeleteSelected = () => {
        if (opening || !isDialogAlive() || !selected.size || !rows?.length) return;
        const chosenRows = rows.filter(r => selected.has(r.name));
        if (!chosenRows.length) return;
        const { modal: dModal, body: dBody, notice: dNotice } = dialog(t('archive.batchDeleteTitle', { count: chosenRows.length }));
        dModal.classList.add('jd-delete-dialog');

        const chips = element('div', 'jd-batch-delete-list');
        const previewLimit = 8;
        for (const row of chosenRows.slice(0, previewLimit)) {
            chips.append(element('span', 'jd-batch-delete-chip', displayChatName(entity, row, settings().aliases)));
        }
        if (chosenRows.length > previewLimit) {
            chips.append(element('span', 'jd-batch-delete-chip jd-batch-delete-more', t('archive.batchDeleteMore', { count: chosenRows.length - previewLimit })));
        }
        dBody.append(chips);
        dBody.append(element('p', 'jd-dialog-intro', t('archive.batchDeleteWarning')));

        const activeStem = selectedEntityMatches(ctx(), entity) ? fileStem(ctx().getCurrentChatId()) : '';
        const hasActive = Boolean(activeStem && chosenRows.some(r => r.name === activeStem));
        if (hasActive) {
            dBody.append(element('p', 'jd-dialog-intro', t('archive.batchDeleteActiveWarning')));
        }

        const location = () => JSON.stringify([ctx().groupId ?? null, ctx().characters?.[ctx().characterId]?.avatar ?? null, ctx().getCurrentChatId() ?? null]);
        const originalLocation = location();
        let pending = false;
        const cancel = button(t('common.cancel'), 'jd-secondary-button', () => dModal.close());
        const commit = button(t('archive.batchDeleteConfirm', { count: chosenRows.length }), 'jd-primary-button jd-delete-confirm', async () => {
            if (pending || opening) return;
            pending = true; const busyToken = beginBusy('delete'); dNotice.textContent = '';
            cancel.disabled = commit.disabled = true;
            const closeBtn = dModal.querySelector('.jd-dialog-head button');
            if (closeBtn) closeBtn.disabled = true;

            const ordered = [
                ...chosenRows.filter(r => r.name !== activeStem),
                ...chosenRows.filter(r => r.name === activeStem),
            ];
            let deletedCount = 0;
            let closedCurrent = false;
            let latestFiles = null;
            const failedNames = [];
            try {
                const api = await loadCore();
                const groups = await loadGroups();
                const s = settings();
                for (let i = 0; i < ordered.length; i += 1) {
                    const row = ordered[i];
                    commit.textContent = t('archive.batchDeleting', { done: i + 1, total: ordered.length });
                    try {
                        const result = await deleteNativeChat({
                            context: ctx,
                            entity,
                            filename: row.name,
                            api,
                            groups,
                            listFiles: readDeletionFiles,
                            isCurrent: () => isDialogAlive() && dModal.open,
                            isEnabled: () => enabledRuntime,
                        });
                        delete s.aliases[aliasKey(entity.key, row.name)];
                        pruneArchiveChatAssignment(s, entity.key, row.name);
                        selected.delete(row.name);
                        deletedCount += 1;
                        if (result.closedCurrent) closedCurrent = true;
                        if (Array.isArray(result.files)) latestFiles = result.files;
                    } catch {
                        failedNames.push(displayChatName(entity, row, s.aliases));
                    }
                }
                if (deletedCount > 0) {
                    save();
                    invalidateArchiveData();
                    if (Array.isArray(latestFiles)) {
                        counts.set(entity.key, latestFiles.length);
                        updateCounts(entity.key, latestFiles.length);
                    }
                    for (const shell of shells) shell.draw();
                }
                const samePlace = closedCurrent ? !hasSelection() : location() === originalLocation;
                if (enabledRuntime && samePlace) {
                    const scrollTop = modal.scrollTop;
                    dModal.close();
                    if (modal.isConnected && modal.open) {
                        applyDeletedFiles(latestFiles, { keepOrganizing: true });
                        modal.scrollTop = scrollTop;
                    } else {
                        const next = entityForKey(entity.key);
                        if (next) {
                            showArchives(next, Array.isArray(latestFiles) ? latestFiles : undefined);
                            const updated = [...document.querySelectorAll('.jd-archives-dialog[open]')].find(d => d.dataset.entity === entity.key);
                            if (updated) updated.scrollTop = scrollTop;
                        }
                    }
                    if (failedNames.length > 0) {
                        globalThis.toastr?.warning(
                            t('archive.batchDeletePartialToast', { deleted: deletedCount, failed: failedNames.length }),
                            t('brand.name'),
                        );
                    } else if (deletedCount > 0) {
                        globalThis.toastr?.success(
                            t('archive.batchDeleteDoneToast', { count: deletedCount }),
                            t('brand.name'),
                        );
                    }
                }
            } catch (error) {
                dNotice.textContent = error?.message || t('deleteChat.failedFallback');
            } finally {
                pending = false; endBusy(busyToken);
                cancel.disabled = commit.disabled = false;
                if (closeBtn) closeBtn.disabled = false;
                commit.textContent = t('archive.batchDeleteConfirm', { count: chosenRows.length });
            }
        });
        dModal.addEventListener('cancel', event => { if (pending) event.preventDefault(); });
        dModal.addEventListener('click', event => { if (pending && event.target === dModal) event.stopImmediatePropagation(); }, true);
        const actions = element('div', 'jd-delete-actions');
        actions.append(cancel, commit);
        dBody.append(actions);
        cancel.focus();
    };

    const confirmDeleteArchiveFolder = folder => {
        const { modal: dModal, body: dBody } = dialog(t('archive.deleteFolder'));
        dBody.append(element('p', 'jd-dialog-intro', t('archive.deleteFolderConfirm', { name: folder.name })));
        const actions = element('div', 'jd-delete-actions');
        const cancel = button(t('common.cancel'), 'jd-secondary-button', () => dModal.close());
        actions.append(cancel, button(t('archive.deleteFolder'), 'jd-primary-button', () => {
            removeArchiveFolder(settings(), entity.key, folder.id);
            save();
            dModal.close();
            draw();
        }));
        dBody.append(actions);
        cancel.focus();
    };

    const commitArchiveMove = (chatNames, targetId) => {
        try {
            const count = moveArchiveChats(settings(), entity.key, chatNames, targetId);
            save();
            selected.clear();
            const targetName = archiveFoldersFor(settings(), entity.key).find(f => f.id === targetId)?.name || '';
            notice.textContent = targetId
                ? t('archive.movedNotice', { count, name: targetName })
                : t('archive.unfiledNotice', { count });
            draw();
        } catch (error) {
            notice.textContent = error.message;
        }
    };

    const openMoveDialog = () => {
        const names = [...selected];
        if (!names.length) return;
        const { modal: mModal, body: mBody } = dialog(t('archive.moveDialogTitle', { count: names.length }));
        const mList = element('div', 'jd-move-list');
        mList.append(button(t('archive.unfiledTarget'), 'jd-folder-option', () => {
            mModal.close();
            commitArchiveMove(names, '');
        }));
        for (const folder of archiveFoldersFor(settings(), entity.key)) {
            mList.append(button(folder.name, 'jd-folder-option', () => {
                mModal.close();
                commitArchiveMove(names, folder.id);
            }));
        }
        mList.append(button(t('archive.newFolderAndMove'), 'jd-folder-option', () => {
            mModal.close();
            editArchiveFolder(null, id => commitArchiveMove(names, id));
        }));
        mBody.append(mList);
    };

    const buildSaveRow = (row, activeName) => {
        const item = element('div', 'jd-save-row'); item.dataset.filename = row.name;
        const chosen = organizing && selected.has(row.name);
        if (chosen) item.classList.add('jd-selected');
        const label = displayChatName(entity, row, settings().aliases);
        const togglePick = () => {
            selected.has(row.name) ? selected.delete(row.name) : selected.add(row.name);
            draw();
        };
        if (organizing) {
            const check = button(chosen ? '✓' : '', 'jd-save-select', togglePick, t('archive.selectChatAria', { name: label }));
            check.setAttribute('role', 'checkbox');
            check.setAttribute('aria-checked', String(chosen));
            item.append(check);
        }
        const main = button('', 'jd-open-chat', () => {
            if (organizing) { togglePick(); return; }
            safeAction(async () => {
                if (row.fallback) {
                    await openNative(entity);
                    return;
                }
                await openNative(entity, row.name);
            });
        });
        main.title = row.name; main.disabled = opening && !organizing;
        if (organizing) main.setAttribute('aria-label', t('archive.selectChatAria', { name: label }));
        const title = element('strong', '', label);
        const detail = element('small', '', [row.date ? dateLabel(row.date, false) : timestamp(row.name) ? dateLabel(timestamp(row.name), false) : t('date.unknown'), row.messages == null ? '' : t('archive.messagesCount', { count: row.messages }), row.size || ''].filter(Boolean).join(' · '));
        const previewText = row.preview || (detailsState === 'loading' ? t('archive.previewLoading') : row.preview === '' ? t('archive.previewBlank') : t('archive.previewUnavailable'));
        const preview = element('span', `jd-save-preview${row.preview ? '' : ' jd-preview-empty'}`, previewText);
        if (row.preview) preview.title = row.preview;
        main.append(title, detail, preview);
        item.append(main);
        if (!organizing) {
            const tools = element('div', 'jd-save-tools');
            const edit = button('✎', 'jd-icon-button jd-edit-alias', () => editAlias(entity, row, draw), t('archive.editAliasTitle'));
            const remove = button('', 'jd-icon-button jd-delete-chat', () => confirmDelete(entity, row, modal, isDialogAlive, files => applyDeletedFiles(files, { keepOrganizing: false })), t('archive.deleteChatTitle'));
            remove.innerHTML = TRASH_ICON_SVG; edit.disabled = remove.disabled = opening;
            tools.append(edit, remove); item.append(tools);
        }
        if (activeName === row.name && !organizing) main.focus({ preventScroll: true });
        return item;
    };

    const draw = () => {
        const activeName = document.activeElement?.closest('.jd-save-row')?.dataset.filename;
        const prevScroll = modal.scrollTop;
        list.replaceChildren();
        const folders = archiveFoldersFor(settings(), entity.key);
        if (rows === null) {
            sub.textContent = t('archive.loading');
            organizeBtn.disabled = true;
            orgBar.hidden = true;
            modal.classList.remove('jd-archive-organizing');
            list.append(element('p', 'jd-loading', t('archive.loadingDetail')));
            return;
        }
        const liveNames = new Set(rows.map(r => r.name));
        for (const name of [...selected]) if (!liveNames.has(name)) selected.delete(name);
        sub.textContent = folders.length
            ? t('archive.countSubWithFolders', { count: rows.length, folders: folders.length })
            : t('archive.countSub', { count: rows.length });
        organizeBtn.disabled = opening || (!rows.length && !folders.length);
        organizeBtn.textContent = organizing ? t('archive.exitOrganize') : t('archive.organize');
        organizeBtn.setAttribute('aria-pressed', String(organizing));
        modal.classList.toggle('jd-archive-organizing', organizing);
        orgBar.hidden = !organizing;

        const grouped = groupArchiveRows(rows, settings(), entity.key);
        if (organizing) {
            selectedLabel.textContent = t('organizer.selectedCount', { count: selected.size });
            moveBtn.disabled = selected.size === 0;
            deleteSelectedBtn.disabled = selected.size === 0 || opening;
            const useUnfiledQuick = grouped.folders.length > 0 && grouped.unfiled.length > 0;
            const quickPool = useUnfiledQuick ? grouped.unfiled : rows;
            const allQuickSelected = quickPool.length > 0 && quickPool.every(r => selected.has(r.name));
            selectQuickBtn.disabled = quickPool.length === 0;
            selectQuickBtn.textContent = useUnfiledQuick
                ? (allQuickSelected ? t('archive.deselectUnfiled') : t('archive.selectUnfiled'))
                : (allQuickSelected ? t('archive.deselectAll') : t('archive.selectAll'));
        }

        if (!rows.length && !grouped.folders.length) {
            list.append(element('p', 'jd-empty', t('archive.empty')));
            return;
        }
        for (const row of grouped.unfiled) {
            list.append(buildSaveRow(row, activeName));
        }
        for (const { folder, rows: folderRows } of grouped.folders) {
            const section = element('section', `jd-archive-folder${folder.collapsed ? '' : ' is-open'}`);
            section.dataset.folderId = folder.id;
            const head = element('div', 'jd-archive-folder-head');
            const toggleBtn = button('', 'jd-archive-folder-toggle', () => {
                setArchiveFolderCollapsed(settings(), entity.key, folder.id, !folder.collapsed);
                save();
                draw();
            }, t('archive.toggleFolderAria', { name: folder.name, count: folderRows.length }));
            toggleBtn.setAttribute('aria-expanded', String(!folder.collapsed));
            const chevron = element('span', 'jd-archive-folder-chevron', folder.collapsed ? '▸' : '▾');
            chevron.setAttribute('aria-hidden', 'true');
            const icon = element('span', 'jd-archive-folder-icon');
            icon.innerHTML = ARCHIVE_FOLDER_ICON_SVG;
            const titleEl = element('span', 'jd-archive-folder-name', folder.name);
            const countEl = element('span', 'jd-archive-folder-count', String(folderRows.length));
            toggleBtn.append(chevron, icon, titleEl, countEl);
            const fTools = element('div', 'jd-archive-folder-tools');
            const renameBtn = button('✎', 'jd-icon-button jd-archive-folder-btn', () => editArchiveFolder(folder), t('archive.renameFolder'));
            const delBtn = button('', 'jd-icon-button jd-archive-folder-btn', () => confirmDeleteArchiveFolder(folder), t('archive.deleteFolder'));
            delBtn.innerHTML = TRASH_ICON_SVG;
            fTools.append(renameBtn, delBtn);
            head.append(toggleBtn, fTools);
            section.append(head);
            if (!folder.collapsed) {
                const fBody = element('div', 'jd-archive-folder-body');
                if (!folderRows.length) {
                    fBody.append(element('p', 'jd-archive-folder-empty', t('archive.folderEmpty')));
                } else {
                    for (const row of folderRows) fBody.append(buildSaveRow(row, activeName));
                }
                section.append(fBody);
            }
            list.append(section);
        }
        if (prevScroll > 0) modal.scrollTop = prevScroll;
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
                if (current() && id === requestId) { detailsState = 'error'; draw(); notice.textContent = t('archive.previewError'); }
            });
        } catch (error) {
            if (current() && id === requestId) {
                sub.textContent = rows === null ? t('archive.listFailedSub') : sub.textContent;
                if (rows === null) {
                    list.replaceChildren(button(t('archive.openCurrentDirect'), 'jd-primary-button jd-open-native', () => {
                        safeAction(() => openNative(entity));
                    }));
                }
                notice.textContent = t('archive.loadErrorNotice', { error: error.message || t('common.failed') });
            }
        }
    };
    const foot = element('div', 'jd-dialog-footer');
    foot.append(button(t('archive.refreshList'), 'jd-text-button', () => { detailCache.clear(); load(true); }));
    foot.append(button(t('archive.manageNative'), 'jd-text-button jd-open-native', () => {
        safeAction(async () => {
            await openNative(entity);
            const api = await loadCore();
            if (typeof api.displayPastChats === 'function') await api.displayPastChats();
        });
    }));
    if (entity.kind === 'char') {
        const remove = button('', 'jd-icon-button jd-delete-character', () => deleteCharacterFromShelf(entity, modal, openedHomeAnchor), t('archive.deleteCharTitle', { name: entity.name }));
        remove.innerHTML = TRASH_ICON_SVG; remove.disabled = opening; foot.append(remove);
    }
    body.append(foot); draw(); void load();
}

function confirmDelete(entity, row, archive, isAlive, onDeleted = null) {
    if (opening || !isAlive()) return;
    const { modal, body, notice } = dialog(t('deleteChat.title'));
    modal.classList.add('jd-delete-dialog');
    const name = displayChatName(entity, row, settings().aliases);
    const label = element('strong', 'jd-delete-name', name);
    const info = element('p', 'jd-dialog-intro', [entity.name, row.date ? dateLabel(row.date, false) : '', row.messages == null ? '' : t('archive.messagesCount', { count: row.messages })].filter(Boolean).join(' · '));
    body.append(label, info);
    if (name !== row.name) body.append(element('p', 'jd-delete-file', t('deleteChat.originalFile', { name: row.name })));
    body.append(element('p', 'jd-dialog-intro', t('deleteChat.warning')));
    const wasActive = selectedEntityMatches(ctx(), entity) && fileStem(ctx().getCurrentChatId()) === row.name;
    if (wasActive) body.append(element('p', 'jd-dialog-intro', t('deleteChat.activeWarning')));
    const location = () => JSON.stringify([ctx().groupId ?? null, ctx().characters?.[ctx().characterId]?.avatar ?? null, ctx().getCurrentChatId() ?? null]);
    const originalLocation = location();
    let pending = false;
    const cancel = button(t('common.cancel'), 'jd-secondary-button', () => modal.close());
    const commit = button(t('deleteChat.confirm'), 'jd-primary-button jd-delete-confirm', async () => {
        if (pending || opening) return;
        pending = true; const busyToken = beginBusy('delete'); notice.textContent = '';
        cancel.disabled = commit.disabled = true;
        const close = modal.querySelector('.jd-dialog-head button'); close.disabled = true;
        commit.textContent = t('deleteChat.deleting');
        try {
            const result = await deleteNativeChat({ context: ctx, entity, filename: row.name, api: await loadCore(), groups: await loadGroups(), listFiles: readDeletionFiles, isCurrent: () => isAlive() && modal.open, isEnabled: () => enabledRuntime });
            const s = settings(); delete s.aliases[aliasKey(entity.key, row.name)]; pruneArchiveChatAssignment(s, entity.key, row.name); save();
            invalidateArchiveData(); counts.set(entity.key, result.files.length);
            for (const shell of shells) shell.draw(); updateCounts(entity.key, result.files.length);
            const samePlace = result.closedCurrent ? !hasSelection() : location() === originalLocation;
            if (enabledRuntime && samePlace) {
                const scrollTop = archive.scrollTop;
                modal.close();
                if (archive.isConnected && archive.open && typeof onDeleted === 'function') {
                    onDeleted(result.files);
                    archive.scrollTop = scrollTop;
                } else {
                    if (archive.open) archive.close();
                    const next = entityForKey(entity.key);
                    if (next) {
                        showArchives(next, result.files);
                        const updated = [...document.querySelectorAll('.jd-archives-dialog[open]')].find(d => d.dataset.entity === entity.key);
                        if (updated) updated.scrollTop = scrollTop;
                    }
                }
                globalThis.toastr?.success(t('deleteChat.deletedToast'), t('brand.name'));
            }
        } catch (error) {
            const message = error.message || t('deleteChat.failedFallback');
            if (enabledRuntime) {
                if (!modal.isConnected && wasActive && !hasSelection()) {
                    const next = entityForKey(entity.key); if (next) showArchives(next);
                }
                report(message);
            }
        } finally {
            pending = false; endBusy(busyToken); cancel.disabled = commit.disabled = close.disabled = false; commit.textContent = t('deleteChat.confirm');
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

function collectKnownWorldNames(c, wiMod) {
    const knownNames = [];
    const pushName = raw => {
        const clean = typeof raw === 'string' ? raw.trim() : '';
        if (clean && !knownNames.includes(clean)) knownNames.push(clean);
    };
    if (Array.isArray(wiMod?.world_names)) {
        for (const n of wiMod.world_names) pushName(n);
    }
    if (typeof c?.getWorldInfoNames === 'function') {
        try {
            for (const n of c.getWorldInfoNames() || []) pushName(n);
        } catch {}
    }
    if (Array.isArray(c?.worldNames)) {
        for (const n of c.worldNames) pushName(n);
    }
    if (typeof document !== 'undefined') {
        for (const id of ['world_info', 'world_editor_select']) {
            const sel = document.getElementById(id);
            if (!sel?.options) continue;
            for (const opt of sel.options) {
                const txt = String(opt?.textContent || '').trim();
                if (opt?.value !== '' && txt) pushName(txt);
            }
        }
    }
    return knownNames;
}

function readHostCharLore(c, wiMod) {
    if (Array.isArray(wiMod?.world_info?.charLore)) return wiMod.world_info.charLore;
    if (Array.isArray(c?.worldInfo?.charLore)) return c.worldInfo.charLore;
    return [];
}

function readHostGlobalSelectedWorlds(c, wiMod) {
    if (Array.isArray(wiMod?.selected_world_info)) return wiMod.selected_world_info;
    if (Array.isArray(c?.worldInfo?.globalSelect)) return c.worldInfo.globalSelect;
    return [];
}

async function fetchCharacterPrimaryWorldFallback(avatar, c) {
    const cleanAvatar = String(avatar || '').trim();
    if (!cleanAvatar || !c || typeof c.getRequestHeaders !== 'function') return '';
    try {
        const res = await fetch(url('api/characters/get'), {
            method: 'POST',
            headers: c.getRequestHeaders(),
            body: JSON.stringify({ avatar_url: cleanAvatar }),
            cache: 'no-store',
        });
        if (!res.ok) return '';
        const data = await res.json().catch(() => null);
        return extractCharacterPrimaryWorld(data);
    } catch {
        return '';
    }
}

async function inspectExclusiveWorldBooksForEntities(charEntities, c, api, wiMod) {
    const targets = (Array.isArray(charEntities) ? charEntities : []).filter(e => e && e.kind === 'char' && e.id);
    if (!c || !targets.length) {
        return { exclusiveBooks: [], sharedBooks: [], extraWorldByAvatar: new Map() };
    }

    const extraWorldByAvatar = new Map();
    const needServerFetch = [];

    for (const entity of targets) {
        const listNow = Array.isArray(c.characters) ? c.characters : [];
        const chid = listNow.findIndex(item => item && item.avatar === entity.id);
        if (chid >= 0 && listNow[chid]?.shallow && typeof api?.unshallowCharacter === 'function') {
            await api.unshallowCharacter(chid).catch(() => {});
        }
        const refreshedList = Array.isArray(c.characters) ? c.characters : [];
        const charObj = refreshedList.find(item => item && item.avatar === entity.id) || charFor(entity);
        const primaryWorld = extractCharacterPrimaryWorld(charObj);
        if (primaryWorld) {
            extraWorldByAvatar.set(entity.id, primaryWorld);
        } else {
            needServerFetch.push(entity.id);
        }
    }

    if (needServerFetch.length > 0) {
        const concurrency = Math.min(4, needServerFetch.length);
        let cursor = 0;
        await Promise.all(Array.from({ length: concurrency }, async () => {
            while (cursor < needServerFetch.length) {
                const avatar = needServerFetch[cursor++];
                const fallbackWorld = await fetchCharacterPrimaryWorldFallback(avatar, c);
                if (fallbackWorld) extraWorldByAvatar.set(avatar, fallbackWorld);
            }
        }));
    }

    const runClassify = () => classifyExclusiveWorldBooks({
        targetAvatars: targets.map(e => e.id),
        characters: Array.isArray(c.characters) ? c.characters : [],
        extraWorldByAvatar,
        charLore: readHostCharLore(c, wiMod),
        globalSelected: readHostGlobalSelectedWorlds(c, wiMod),
        knownNames: collectKnownWorldNames(c, wiMod),
    });

    let diag = runClassify();
    if (diag.missingCandidates.length > 0 && typeof wiMod?.updateWorldInfoList === 'function') {
        await wiMod.updateWorldInfoList().catch(() => {});
        diag = runClassify();
    }

    return {
        exclusiveBooks: diag.exclusiveBooks,
        sharedBooks: diag.sharedBooks,
        extraWorldByAvatar,
    };
}

function clearStaleHostCharacterFormAfterDelete(avatar = '', worldName = '') {
    const targetAvatar = String(avatar || '').trim();
    const targetWorlds = new Set(
        (Array.isArray(worldName) ? worldName : [worldName]).map(v => String(v || '').trim()).filter(Boolean),
    );
    const avatarEl = document.getElementById('avatar_url_pole');
    const worldEl = document.getElementById('character_world');
    const curAvatar = String(avatarEl?.value || '').trim();
    const curWorld = String(worldEl?.value || '').trim();
    const matchedAvatar = Boolean(targetAvatar && curAvatar === targetAvatar);
    const matchedWorld = Boolean(curWorld && targetWorlds.has(curWorld));
    if (worldEl && (matchedAvatar || matchedWorld)) {
        // 静默清空酒馆隐藏表单中已删角色残留的主世界书引用，避免后续删书或第三方 CHARACTER_DELETED 脚本触发 saveCharacterDebounced 复活紫色问号卡
        worldEl.value = '';
    }
    if (avatarEl && matchedAvatar) {
        avatarEl.value = '';
    }
}

function pruneWorldFromHostCharLore(target, c, wiMod) {
    const cleanTarget = String(target || '').trim();
    if (!cleanTarget) return;
    const wiObj = wiMod?.world_info || c?.worldInfo;
    if (!Array.isArray(wiObj?.charLore)) return;
    let changed = false;
    for (let i = wiObj.charLore.length - 1; i >= 0; i--) {
        const entry = wiObj.charLore[i];
        if (!Array.isArray(entry?.extraBooks) || !entry.extraBooks.includes(cleanTarget)) continue;
        const next = entry.extraBooks.filter(name => String(name || '').trim() !== cleanTarget);
        if (next.length === 0) wiObj.charLore.splice(i, 1);
        else entry.extraBooks = next;
        changed = true;
    }
    if (changed) c?.saveSettingsDebounced?.();
}

async function deleteExclusiveWorldBookSafe(worldName, c, wiMod) {
    const target = String(worldName || '').trim();
    if (!target) return false;
    clearStaleHostCharacterFormAfterDelete('', target);
    // 若已被第三方脚本或原生删卡流程提前删掉，则清理残留附加绑定后直接视为已完成
    if (Array.isArray(wiMod?.world_names) && !wiMod.world_names.includes(target)) {
        pruneWorldFromHostCharLore(target, c, wiMod);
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
            pruneWorldFromHostCharLore(target, c, wiMod);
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
            if (ok !== false) {
                pruneWorldFromHostCharLore(target, c, wiMod);
                return true;
            }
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
        report(t('deleteChar.noNativePopup'));
        return;
    }
    if (!popupModule.Popup?.show?.confirm) {
        report(t('deleteChar.noNativePopup'));
        return;
    }
    const c = ctx();
    const worldDiag = await inspectExclusiveWorldBooksForEntities([entity], c, api, wiMod);
    const baseConfirmHtml = await templateModule.renderTemplateAsync('deleteConfirm');
    let confirmHtml = baseConfirmHtml;
    if (worldDiag.exclusiveBooks.length === 1) {
        confirmHtml += `<label for="jd_del_world_checkbox" class="checkbox_label justifyCenter" style="margin-top:8px;"><input type="checkbox" id="jd_del_world_checkbox" /><small>${escapeHtmlText(t('deleteChar.exclusiveWorldCheck', { world: worldDiag.exclusiveBooks[0] }))}</small></label>`;
    } else if (worldDiag.exclusiveBooks.length > 1) {
        const previewBooks = worldDiag.exclusiveBooks.slice(0, 3).map(n => t('batchDelete.bookQuote', { name: n })).join(t('batchDelete.listSep'));
        const labelText = worldDiag.exclusiveBooks.length > 3
            ? t('deleteChar.exclusiveWorldsCheckMore', { books: previewBooks, count: worldDiag.exclusiveBooks.length })
            : t('deleteChar.exclusiveWorldsCheck', { books: previewBooks, count: worldDiag.exclusiveBooks.length });
        confirmHtml += `<label for="jd_del_world_checkbox" class="checkbox_label justifyCenter" style="margin-top:8px;"><input type="checkbox" id="jd_del_world_checkbox" /><small>${escapeHtmlText(labelText)}</small></label>`;
    }
    if (worldDiag.sharedBooks.length === 1) {
        confirmHtml += `<div style="margin-top:8px;font-size:12px;opacity:0.75;text-align:center;">${escapeHtmlText(t('deleteChar.sharedWorldNote', { world: worldDiag.sharedBooks[0] }))}</div>`;
    } else if (worldDiag.sharedBooks.length > 1) {
        confirmHtml += `<div style="margin-top:8px;font-size:12px;opacity:0.75;text-align:center;">${escapeHtmlText(t('deleteChar.sharedWorldsNote', { count: worldDiag.sharedBooks.length }))}</div>`;
    }

    let deleteChats = false;
    let deleteWorld = false;
    const confirmed = await popupModule.Popup.show.confirm(t('deleteChar.title'), confirmHtml, {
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
        delete s.crops[entity.key];
        delete s.galleries[entity.key];
        s.pinned = s.pinned.filter(k => k !== entity.key);
        if (s.organizer?.assignments && typeof s.organizer.assignments === 'object') {
            delete s.organizer.assignments[entity.key];
        }
        removeEntityArchiveFolders(s, entity.key);
        save();
    };

    const deleteSelectedExclusiveWorlds = async () => {
        const deletedWorlds = [];
        if (!deleteWorld || !worldDiag.exclusiveBooks.length) return deletedWorlds;
        for (const bookName of worldDiag.exclusiveBooks) {
            const ok = await deleteExclusiveWorldBookSafe(bookName, c, wiMod);
            if (ok) deletedWorlds.push(bookName);
        }
        return deletedWorlds;
    };
    const formatDeleteToast = deletedWorlds => (
        deletedWorlds.length === 1
            ? t('deleteChar.deletedWithWorld', { world: deletedWorlds[0] })
            : deletedWorlds.length > 1
                ? t('deleteChar.deletedWithWorlds', { count: deletedWorlds.length })
                : t('deleteChar.deleted')
    );

    // 非当前正在聊的角色卡（含书架首页直接删卡）：直调后端删除接口，绝不走原生 deleteCharacter 里的 closeCurrentChat()，
    // 彻底避免清空 #chat、卸载书架 DOM、反复等待重载导致的卡顿和删卡后白屏问题。
    if (!isActiveCard) {
        pendingHomeScrollAnchor = wasOnHomeShelf ? savedHomeAnchor : null;
        const busyToken = beginBusy('delete');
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
            if (!response.ok) throw new Error(t('deleteChar.httpError', { status: response.status }));
            clearStaleHostCharacterFormAfterDelete(entity.id, [
                ...worldDiag.exclusiveBooks,
                extractCharacterPrimaryWorld(deletedCharSnapshot),
                worldDiag.extraWorldByAvatar.get(entity.id) || '',
            ]);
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
            const deletedWorlds = await deleteSelectedExclusiveWorlds();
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
            globalThis.toastr?.success(formatDeleteToast(deletedWorlds), t('brand.name'));
        } catch (error) {
            pendingHomeScrollAnchor = null;
            reconcileHome();
            report(error.message || t('deleteChar.failedFallback'));
        } finally {
            endBusy(busyToken);
        }
        return;
    }

    if (typeof api.deleteCharacter !== 'function') {
        report(t('deleteChar.noNativeApi'));
        return;
    }
    if (wasOnHomeShelf) preservingHomeDelete = true;
    pendingHomeScrollAnchor = savedHomeAnchor;
    const activeDeleteBusyToken = beginBusy('delete');
    try {
        const deleted = await api.deleteCharacter(entity.id, { deleteChats });
        if (!deleted) throw new Error(t('deleteChar.busyError'));
        clearStaleHostCharacterFormAfterDelete(entity.id, [
            ...worldDiag.exclusiveBooks,
            worldDiag.extraWorldByAvatar.get(entity.id) || '',
        ]);
        const deletedWorlds = await deleteSelectedExclusiveWorlds();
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
        globalThis.toastr?.success(formatDeleteToast(deletedWorlds), t('brand.name'));
    } catch (error) {
        preservingHomeDelete = false;
        pendingHomeScrollAnchor = null;
        reconcileHome();
        report(error.message || t('deleteChar.failedFallback'));
    } finally {
        preservingHomeDelete = false;
        endBusy(activeDeleteBusyToken);
    }
}

async function batchDeleteCharactersFromShelf(selectedKeys, shell) {
    if (opening || !Array.isArray(selectedKeys) || !selectedKeys.length) return;
    const entities = selectedKeys.map(key => shell?.entities?.get?.(key)).filter(Boolean);
    const charTargets = entities.filter(entity => entity.kind === 'char' && !entity.assistant);
    const skippedGroups = entities.filter(entity => entity.kind === 'group');
    if (!charTargets.length) {
        if (shell?.notice) shell.notice.textContent = t('batchDelete.charsOnlyNotice');
        return;
    }

    const preConfirmAnchor = rootHome?.root?.isConnected ? captureHomeScrollAnchor() : null;
    let api, wiMod;
    try {
        [api, wiMod] = await Promise.all([loadCore(), loadWorldInfo().catch(() => null)]);
    } catch {
        report(t('batchDelete.apiUnavailable'));
        return;
    }

    const c = ctx();
    const { exclusiveBooks, sharedBooks, extraWorldByAvatar } = await inspectExclusiveWorldBooksForEntities(charTargets, c, api, wiMod);

    const { modal, body, notice } = dialog(t('batchDelete.title', { count: charTargets.length }));
    modal.classList.add('jd-delete-dialog');
    body.append(element('p', 'jd-dialog-intro', t('batchDelete.intro', { count: charTargets.length })));

    const previewWrap = element('div', 'jd-batch-delete-list');
    const maxPreview = 8;
    for (const entity of charTargets.slice(0, maxPreview)) {
        previewWrap.append(element('span', 'jd-batch-delete-chip', entity.name || entity.id));
    }
    if (charTargets.length > maxPreview) {
        previewWrap.append(element('span', 'jd-batch-delete-chip jd-batch-delete-more', t('batchDelete.moreChip', { count: charTargets.length - maxPreview })));
    }
    body.append(previewWrap);

    if (skippedGroups.length > 0) {
        body.append(element('p', 'jd-batch-delete-note', t('batchDelete.skippedGroups', { count: skippedGroups.length })));
    }

    const chatsCheckWrap = element('label', 'jd-batch-delete-check');
    const chatsCheck = element('input', '');
    chatsCheck.type = 'checkbox';
    chatsCheck.id = 'jd-batch-del-chats';
    chatsCheckWrap.append(chatsCheck, element('span', '', t('batchDelete.deleteChats')));
    body.append(chatsCheckWrap);

    let worldsCheck = null;
    if (exclusiveBooks.length > 0) {
        const worldWrap = element('label', 'jd-batch-delete-check');
        worldsCheck = element('input', '');
        worldsCheck.type = 'checkbox';
        worldsCheck.id = 'jd-batch-del-worlds';
        const previewBooks = exclusiveBooks.slice(0, 3).map(n => t('batchDelete.bookQuote', { name: n })).join(t('batchDelete.listSep'));
        const worldText = exclusiveBooks.length > 3
            ? t('batchDelete.deleteWorldsMore', { books: previewBooks, count: exclusiveBooks.length })
            : t('batchDelete.deleteWorlds', { books: previewBooks, count: exclusiveBooks.length });
        worldWrap.append(worldsCheck, element('span', '', worldText));
        body.append(worldWrap);
    }
    if (sharedBooks.length > 0) {
        body.append(element('p', 'jd-batch-delete-note', t('batchDelete.sharedWorldsNote', { count: sharedBooks.length })));
    }

    let running = false;
    const cancel = button(t('common.cancel'), 'jd-secondary-button', () => { if (!running) modal.close(); });
    const commit = button(t('batchDelete.confirmBtn', { count: charTargets.length }), 'jd-primary-button jd-delete-confirm', async () => {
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
        const batchBusyToken = beginBusy('delete');
        const succeeded = [];
        const failed = [];
        let deletedActiveCard = false;

        try {
            const s = settings();
            for (let i = 0; i < charTargets.length; i++) {
                const entity = charTargets[i];
                commit.textContent = t('batchDelete.progress', { current: i + 1, total: charTargets.length });
                try {
                    const isActiveCard = activeEntityKeyFromContext() === entity.key;
                    const deletedChid = Array.isArray(c.characters)
                        ? c.characters.findIndex(item => item && item.avatar === entity.id)
                        : -1;
                    const deletedCharSnapshot = (deletedChid >= 0 && c.characters?.[deletedChid]) || charFor(entity) || { avatar: entity.id, name: entity.name };
                    const cardWorldName = extractCharacterPrimaryWorld(deletedCharSnapshot) || extraWorldByAvatar.get(entity.id) || '';

                    if (isActiveCard && typeof api.deleteCharacter === 'function') {
                        if (wasOnHomeShelf) preservingHomeDelete = true;
                        const ok = await api.deleteCharacter(entity.id, { deleteChats });
                        if (!ok) throw new Error(t('batchDelete.busyActive'));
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
                    delete s.crops[entity.key];
                    delete s.galleries[entity.key];
                    s.pinned = s.pinned.filter(k => k !== entity.key);
                    if (s.organizer?.assignments && typeof s.organizer.assignments === 'object') {
                        delete s.organizer.assignments[entity.key];
                    }
                    removeEntityArchiveFolders(s, entity.key);
                    shell?.selected?.delete?.(entity.key);
                    succeeded.push(entity);
                } catch (err) {
                    failed.push(t('batchDelete.errItem', { name: entity.name || entity.id, reason: err?.message || t('common.failed') }));
                }
            }

            let deletedWorldsCount = 0;
            if (deleteWorlds && succeeded.length > 0 && exclusiveBooks.length > 0) {
                const succeededAvatars = new Set(succeeded.map(e => e.id));
                const succeededStems = new Set([...succeededAvatars].map(id => avatarStem(id)).filter(Boolean));
                const listNow = Array.isArray(c.characters) ? c.characters : [];
                const charLoreNow = readHostCharLore(c, wiMod);
                const globalNow = new Set(readHostGlobalSelectedWorlds(c, wiMod).map(b => String(b || '').trim()).filter(Boolean));
                for (const bookName of exclusiveBooks) {
                    const stillByChar = listNow.some(
                        ch => ch && !succeededAvatars.has(ch.avatar) && extractCharacterPrimaryWorld(ch) === bookName,
                    );
                    const stillByExtra = charLoreNow.some(entry => {
                        if (!entry || typeof entry.name !== 'string') return false;
                        const cleanName = entry.name.trim();
                        if (!cleanName || succeededAvatars.has(cleanName) || succeededStems.has(cleanName)) return false;
                        return Array.isArray(entry.extraBooks) && entry.extraBooks.some(b => String(b || '').trim() === bookName);
                    });
                    if (stillByChar || stillByExtra || globalNow.has(bookName)) continue;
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
                        ? t('batchDelete.doneWithWorlds', { chars: succeeded.length, worlds: deletedWorldsCount })
                        : t('batchDelete.doneChars', { chars: succeeded.length }),
                );
            }
            if (failed.length > 0) {
                summaryParts.push(t('batchDelete.failedPart', { count: failed.length, items: failed.slice(0, 3).join(t('batchDelete.listSep')) }));
            }
            const summaryText = summaryParts.join(t('batchDelete.summarySep')) || t('batchDelete.noneDeleted');
            if (shell?.notice) shell.notice.textContent = summaryText;
            if (succeeded.length > 0 && failed.length === 0) {
                globalThis.toastr?.success(summaryText, t('brand.name'));
            } else if (failed.length > 0) {
                globalThis.toastr?.warning(summaryText, t('brand.name'));
            }
        } catch (error) {
            preservingHomeDelete = false;
            pendingHomeScrollAnchor = null;
            notice.textContent = error?.message || t('batchDelete.failedFallback');
            cancel.disabled = false;
            commit.disabled = false;
            commit.textContent = t('batchDelete.confirmBtn', { count: charTargets.length });
            running = false;
        } finally {
            endBusy(batchBusyToken);
        }
    });

    const actions = element('div', 'jd-delete-actions');
    actions.append(cancel, commit);
    body.append(actions);
    cancel.focus();
}

function editAlias(entity, row, refresh) {
    const { modal, body } = dialog(t('alias.title'));
    const input = element('input', 'jd-input'); input.type = 'text'; input.maxLength = 90;
    input.value = settings().aliases[aliasKey(entity.key, row.name)] || '';
    input.placeholder = displayChatName(entity, row, {}); input.setAttribute('aria-label', t('alias.title'));
    const help = element('p', 'jd-dialog-intro', t('alias.help'));
    const commit = () => {
        const s = settings(); const key = aliasKey(entity.key, row.name);
        if (input.value.trim()) s.aliases[key] = input.value.trim(); else delete s.aliases[key];
        save(); refresh(); modal.close();
    };
    input.addEventListener('keydown', e => { if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); commit(); } });
    body.append(help, input, button(t('alias.save'), 'jd-primary-button', commit)); input.focus();
}

function editCrop(entity) {
    const { modal, body } = dialog(t('crop.title'));
    const image = cover(entity, 'jd-cover jd-crop-preview');
    body.append(image, element('p', 'jd-dialog-intro', t('crop.intro')));
    const current = settings().crops[entity.key] || DEFAULT_CROP;
    const values = { x: bounded(current.x, 50), y: bounded(current.y, 25) };
    for (const [key, title] of [['x', t('crop.axisX')], ['y', t('crop.axisY')]]) {
        const label = element('label', 'jd-crop-label'); label.append(element('span', '', title));
        const range = element('input'); range.type = 'range'; range.min = '0'; range.max = '100'; range.value = String(values[key]);
        range.addEventListener('input', () => { values[key] = Number(range.value); const img = image.querySelector('img'); if (img) img.style.objectPosition = `${values.x}% ${values.y}%`; });
        label.append(range); body.append(label);
    }
    const replaceInput = element('input'); replaceInput.type = 'file'; replaceInput.accept = 'image/*'; replaceInput.hidden = true;
    const replace = button(t('crop.replaceBtn'), 'jd-text-button jd-replace-avatar', () => replaceInput.click(), t('crop.replaceTitle'));
    replaceInput.addEventListener('change', () => {
        const file = replaceInput.files?.[0]; replaceInput.value = '';
        if (!file) return;
        safeAction(async () => {
            await replaceCharacterAvatar(entity, file);
            modal.close();
            globalThis.toastr?.success(t('crop.replacedToast'), t('brand.name'));
        }, { kind: 'mutate' });
    });
    const coverActions = element('div', 'jd-cover-actions'); coverActions.append(replace, replaceInput);
    body.append(coverActions, button(t('crop.save'), 'jd-primary-button', () => { settings().crops[entity.key] = values; save(); for (const shell of shells) shell.draw(); modal.close(); }));
}

async function replaceCharacterAvatar(entity, file) {
    if (entity.kind !== 'char') throw new Error(t('crop.errCharOnly'));
    if (entity.id === 'none') throw new Error(t('crop.errNoFile'));
    if (!file.type?.startsWith('image/')) throw new Error(t('crop.errImageOnly'));
    const api = await loadCore();
    const form = new FormData(); form.append('avatar', file, file.name); form.append('avatar_url', entity.id);
    const response = await fetch(url('api/characters/edit-avatar'), {
        method: 'POST', headers: api.getRequestHeaders?.({ omitContentType: true }) || ctx().getRequestHeaders?.({ omitContentType: true }) || {}, body: form, cache: 'no-cache',
    });
    if (!response.ok) throw new Error(t('crop.errNoApi'));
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
    if (!patch.preserveVisitPick) {
        for (const k of [...visitCoverPicks.keys()]) {
            if (k.includes(`:${entity.key}:`)) visitCoverPicks.delete(k);
        }
        if (nextRandom && typeof patch.previewCoverId === 'string' && patch.previewCoverId) {
            const hasPrimary = Boolean(imageSource(entity));
            const validIds = [
                ...(hasPrimary ? ['primary'] : []),
                ...nextItems.filter(it => Boolean(resolveSafeGalleryHref(it?.url))).map(it => String(it.id || resolveSafeGalleryHref(it.url))),
            ];
            const pickedIdx = validIds.indexOf(patch.previewCoverId);
            if (pickedIdx >= 0 && validIds.length > 1) {
                visitCoverPicks.set(`${galleryVisitEpoch}:${entity.key}:${validIds.length}`, pickedIdx);
            }
        }
    }
    for (const view of shells) view.draw();
    globalThis.dispatchEvent?.(new CustomEvent('yantai:bookshelf:gallery-updated', { detail: { entityKey: entity.key, bumpAvatars: false, source: 'bookshelf-self' } }));
    return readEntityGalleryState(entity);
}

function editCoverGallery(entity) {
    if (entity.kind !== 'char' || entity.id === 'none') return;
    const { modal, body } = dialog(t('gallery.title', { name: entity.name }));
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
                if (!res.ok) throw new Error(t('gallery.errUploadHttp', { status: res.status }));
                const payload = await res.json();
                const relPath = typeof payload?.path === 'string' ? payload.path.trim().replace(/\\/g, '/') : '';
                if (!relPath) throw new Error(t('gallery.errNoPath'));
                const entry = { id: `cov_${stamp}`, url: relPath, x: 50, y: 25 };
                nextItems.push(entry);
                activeCoverId = entry.id;
                addedCount += 1;
            }
            if (addedCount === 0) {
                report(t('gallery.errFull'));
                return;
            }
            const autoRandom = state.items.length === 0 && addedCount > 0 ? true : state.randomCover;
            writeEntityGalleryState(entity, {
                items: nextItems,
                randomCover: autoRandom,
                selectedId: autoRandom ? state.selectedId : activeCoverId,
                previewCoverId: activeCoverId,
            });
            globalThis.toastr?.success(
                autoRandom ? t('gallery.uploadedAutoRandom', { count: addedCount }) : t('gallery.uploadedToast', { count: addedCount }),
                t('brand.name'),
            );
        } catch (err) {
            report(err?.message || t('gallery.errUploadFallback'));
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

        const intro = element('p', 'jd-dialog-intro', t('gallery.intro'));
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
        randomLabel.append(randomCheck, element('span', '', t('gallery.randomLabel', { total })));

        const addBtn = button(uploading ? t('gallery.uploading') : t('gallery.uploadBtn'), 'jd-primary-button jd-gallery-upload-btn', () => uploadInput.click());
        addBtn.disabled = uploading || state.items.length >= 24;
        bar.append(randomLabel, addBtn, uploadInput);

        const grid = element('div', 'jd-gallery-grid');
        const baseSrc = imageSource(entity);
        const makeThumb = ({ id, src, x, y, badge, removable }) => {
            const tile = element('div', `jd-gallery-tile${activeCoverId === id ? ' is-active' : ''}`);
            const pickBtn = button('', 'jd-gallery-pick', () => {
                activeCoverId = id;
                writeEntityGalleryState(entity, { selectedId: id, previewCoverId: id });
                renderGalleryModal();
            }, t('gallery.selectTitle', { badge }));
            const img = element('img');
            img.src = src;
            img.alt = '';
            img.setAttribute('data-th-color-preserve', '1');
            img.style.objectPosition = `${x}% ${y}%`;
            if (id === 'primary') {
                const thumbFallback = thumbnailSource(entity, entityAvatarStamp(entity));
                if (thumbFallback) {
                    img.addEventListener('error', () => {
                        if (img.dataset.jdThumbTried) return;
                        img.dataset.jdThumbTried = '1';
                        img.src = thumbFallback;
                    });
                }
            }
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
                }, t('gallery.removeTitle'));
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
                badge: t('gallery.primaryBadge'),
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
                badge: t('gallery.altBadge', { n: idx + 1 }),
                removable: true,
            }));
        });

        const activeItem = activeCoverId === 'primary' ? null : state.items.find(it => it.id === activeCoverId);
        const curPos = activeItem ? { x: activeItem.x, y: activeItem.y } : { ...state.primaryCrop };
        const cropBox = element('div', 'jd-gallery-crop');
        cropBox.append(element('small', 'jd-gallery-crop-title', activeItem ? t('gallery.cropTitleAlt') : t('gallery.cropTitlePrimary')));
        for (const [axis, labelText] of [['x', t('crop.axisX')], ['y', t('crop.axisY')]]) {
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
                    writeEntityGalleryState(entity, { items: updated, preserveVisitPick: true });
                } else {
                    writeEntityGalleryState(entity, { primaryCrop: { x: curPos.x, y: curPos.y }, preserveVisitPick: true });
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
    }, app.directOpenLatest && !entity.assistant ? t('card.continueAria', { name: entity.name }) : t('card.openAria', { name: entity.name })); main.disabled = opening;
    const image = cover(entity); const count = element('span', 'jd-save-count');
    count.textContent = entity.kind === 'assistant' ? t('card.assistantBadge') : Number.isFinite(counts.get(entity.key)) ? (counts.get(entity.key) ? t('card.chatCount', { count: counts.get(entity.key) }) : t('card.startNew')) : t('card.viewChats');
    if (app.directOpenLatest && entity.kind !== 'assistant') count.title = t('card.badgeDirectTitle');
    image.append(count);
    const text = element('div', 'jd-card-body');
    const name = element('h3', '', entity.name); name.title = entity.name;
    const tags = element('p', 'jd-card-tags', entity.assistant ? t('entity.assistantCardTags') : entity.tags.slice(0, 2).join(' / ') || (entity.kind === 'group' ? t('entity.groupStory') : t('entity.charStory')));
    const bottom = element('div', 'jd-card-bottom');
    bottom.append(element('small', 'jd-last-played', entity.assistant ? t('entity.assistantName') : dateLabel(entity.last)), element('span', 'jd-card-action', app.directOpenLatest && !entity.assistant ? t('card.actionContinue') : t('card.actionOpen')));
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
            shell.notice.textContent = wasPinned ? t('card.unpinnedNotice', { name: entity.name }) : t('card.pinnedNotice', { name: entity.name });
            [...shell.grid.children].find(card => card.dataset.key === entity.key)?.querySelector('.jd-pin')?.focus({ preventScroll: true });
        }, pinned ? t('card.unpin', { name: entity.name }) : t('card.pin', { name: entity.name }));
        pin.setAttribute('aria-pressed', String(pinned));
        actions.append(pin);
    }
    if (app.showFavorite) {
        const favorite = button('', 'jd-icon-button jd-favorite', () => {
            settings().favorites[entity.key] = !isFavorite(entity, settings()); save(); for (const view of shells) view.draw();
        }, t('card.favorite', { name: entity.name }));
        favorite.setAttribute('aria-pressed', String(isFavorite(entity, s))); actions.append(favorite);
    }
    if (app.showCrop && entity.kind === 'char') {
        const cropBtn = button('⌖', 'jd-icon-button jd-crop', () => editCrop(entity), t('card.cropTitle', { name: entity.name }));
        actions.append(cropBtn);
    }
    if (app.showGallery && entity.kind === 'char' && entity.id !== 'none') {
        const galCount = Array.isArray(s.galleries?.[entity.key]?.items) ? s.galleries[entity.key].items.length : 0;
        const galBtn = button('', 'jd-icon-button jd-gallery', () => editCoverGallery(entity), galCount > 0 ? t('card.galleryTitleCount', { count: galCount + 1 }) : t('card.galleryTitleEmpty'));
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
    const root = element('section', 'jd-bookshelf');
    root.dataset.jdLang = getActiveLang();
    root.setAttribute('aria-label', t('toolbar.ariaLabel'));
    applyAppearanceToRoot(root);
    const toolbar = element('div', 'jd-shelf-toolbar');
    const navigation = element('div', 'jd-shelf-navigation');
    const tabs = element('div', 'jd-tabs'); tabs.setAttribute('role', 'group'); tabs.setAttribute('aria-label', t('toolbar.filterGroup'));
    const search = element('input', 'jd-input jd-search'); search.type = 'search'; search.placeholder = t('toolbar.searchPlaceholder'); search.setAttribute('aria-label', t('toolbar.searchAria'));
    const sortControl = element('div', 'jd-sort-control');
    const sortMenu = element('div', 'jd-sort-menu'); sortMenu.id = `jd-bookshelf-sort-${++dialogId}`;
    sortMenu.setAttribute('role', 'menu'); sortMenu.setAttribute('aria-label', t('sort.ariaLabel')); sortMenu.hidden = true;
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
    const sort = button(t('sort.label'), 'jd-tab jd-sort-toggle', () => sortMenu.hidden ? openSort() : closeSort(true));
    sort.setAttribute('aria-haspopup', 'menu'); sort.setAttribute('aria-expanded', 'false'); sort.setAttribute('aria-controls', sortMenu.id);
    for (const value of SORT_OPTION_IDS) {
        const option = button('', 'jd-sort-option', () => {
            closeSort(true);
            if (normalizeSort(settings().sort) === value) return;
            settings().sort = value; save();
            for (const view of shells) { view.page = 0; view.draw(); }
            shell.remember();
        });
        const labelSpan = element('span', 'jd-sort-option-label', getSortLabel(value));
        const mark = element('span', 'jd-sort-mark', '✓'); mark.setAttribute('aria-hidden', 'true');
        option.append(labelSpan, mark); option.dataset.sort = value;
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

    const endGroup = element('div', 'jd-toolbar-end');
    const standaloneSettingsBtn = button('', 'jd-tab jd-standalone-settings', openAppearanceDialog, t('toolbar.settingsTitle'));
    const settingsIcon = element('span', 'jd-btn-icon');
    settingsIcon.setAttribute('aria-hidden', 'true');
    settingsIcon.innerHTML = SETTINGS_ICON_SVG;
    const settingsLabel = element('span', 'jd-settings-label', '');
    standaloneSettingsBtn.append(settingsIcon, settingsLabel);
    updateSettingsButtonAppearance(standaloneSettingsBtn, isHome);
    endGroup.append(standaloneSettingsBtn);

    let nativeHomeBtn = null;
    if (isHome) {
        nativeHomeBtn = button('', 'jd-tab jd-native-home', () => { dismissedHome = true; reconcileHome(); }, t('toolbar.nativeHomeTitle'));
        const homeIcon = element('span', 'jd-btn-icon jd-native-home-icon');
        homeIcon.setAttribute('aria-hidden', 'true');
        homeIcon.innerHTML = NATIVE_HOME_ICON_SVG;
        const homeLabel = element('span', 'jd-native-home-label', t('toolbar.nativeHome'));
        nativeHomeBtn.append(homeIcon, homeLabel);
        endGroup.append(nativeHomeBtn);
    }
    toolbar.append(endGroup);
    toolbar.append(search);
    const info = element('div', 'jd-shelf-info'); const tally = element('span', 'jd-card-tally');
    const refresh = button('', 'jd-text-button jd-refresh-btn', () => { galleryVisitEpoch += 1; visitCoverPicks.clear(); invalidateArchiveData({ bumpAvatars: true, persistAvatars: true }); for (const view of shells) view.draw(); }, t('toolbar.refreshTitle'));
    refresh.innerHTML = '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 12a9 9 0 0 1-15.3 6.4L3 16"/><path d="M3 20v-4h4"/><path d="M3 12a9 9 0 0 1 15.3-6.4L21 8"/><path d="M21 4v4h-4"/></svg>';
    const sortStatus = element('span', 'jd-sort-status'); sortStatus.setAttribute('role', 'status');
    const addCharacter = button('', 'jd-add-character', openNativeCharacterImporter, t('toolbar.importTitle'));
    addCharacter.innerHTML = '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/><polyline points="14 3 14 8 19 8"/><line x1="12" y1="11" x2="12" y2="17"/><line x1="9" y1="14" x2="15" y2="14"/></svg>';
    const notice = element('p', 'jd-shelf-notice'); notice.setAttribute('role', 'status');
    const grid = element('div', 'jd-story-grid');
    const pager = element('nav', 'jd-pager'); pager.setAttribute('aria-label', t('pager.ariaLabel'));
    const shell = { root, grid, notice, standaloneSettingsBtn, isHome, ...shelfView(settings()), query: '', sortRun: 0,
        entities: new Map(), visible: new Map(), countTargets: new Set(), visibility: null, dispose: null, draw: null, refreshLanguage: null };
    shell.remember = () => {
        shell.viewTouched = true;
        if (rememberShelfView(settings(), { scope: shell.scope, filter: shell.filter, page: shell.query ? 0 : shell.page })) save();
    };
    shell.organizer = attachOrganizer({ shell, settings, save, element, button, dialog,
        onBatchDelete: (keys, viewShell) => batchDeleteCharactersFromShelf(keys, viewShell),
        redraw: () => { for (const view of shells) view.draw(); } });
    tabs.append(shell.organizer.control);
    const favoriteTab = button(t('toolbar.favorites'), 'jd-tab', () => { shell.filter = shell.filter === 'favorites' ? 'all' : 'favorites'; shell.page = 0; shell.draw(); shell.remember(); });
    favoriteTab.dataset.filter = 'favorites'; tabs.append(favoriteTab);
    info.append(tally, addCharacter, sortStatus, shell.organizer.organize, refresh);
    const pageLabel = element('span', 'jd-page-label'); pageLabel.setAttribute('aria-live', 'polite');
    const turnPage = delta => {
        releaseHomeScrollLock?.();
        shell.page += delta; shell.draw(); if (!shell.query) shell.remember();
        if (isHome) document.getElementById('chat').scrollTop = 0;
        else root.scrollIntoView({ block: 'start', behavior: 'instant' });
    };
    const previous = button(t('pager.prev'), 'jd-text-button', () => turnPage(-1));
    const next = button(t('pager.next'), 'jd-text-button', () => turnPage(1));
    const sizeLabel = element('label', 'jd-page-size-label');
    const size = element('select', 'jd-page-size'); size.setAttribute('aria-label', t('pager.sizeAria'));
    const sizeOptions = PAGE_SIZES.map(value => {
        const option = element('option', '', t('pager.sizeOption', { count: value }));
        option.value = String(value);
        size.append(option);
        return [value, option];
    });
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
    shell.refreshLanguage = () => {
        root.dataset.jdLang = getActiveLang();
        root.setAttribute('aria-label', t('toolbar.ariaLabel'));
        tabs.setAttribute('aria-label', t('toolbar.filterGroup'));
        search.placeholder = t('toolbar.searchPlaceholder');
        search.setAttribute('aria-label', t('toolbar.searchAria'));
        sort.textContent = t('sort.label');
        sortMenu.setAttribute('aria-label', t('sort.ariaLabel'));
        for (const [value, option] of sortItems) {
            const lbl = option.querySelector('.jd-sort-option-label');
            if (lbl) lbl.textContent = getSortLabel(value);
        }
        favoriteTab.textContent = t('toolbar.favorites');
        updateSettingsButtonAppearance(standaloneSettingsBtn, isHome);
        if (nativeHomeBtn && nativeHomeBtn.dataset.stmMode !== 'active') {
            let homeLbl = nativeHomeBtn.querySelector('.jd-native-home-label');
            if (!homeLbl) {
                nativeHomeBtn.replaceChildren();
                const homeIcon = element('span', 'jd-btn-icon jd-native-home-icon');
                homeIcon.setAttribute('aria-hidden', 'true');
                homeIcon.innerHTML = NATIVE_HOME_ICON_SVG;
                homeLbl = element('span', 'jd-native-home-label', t('toolbar.nativeHome'));
                nativeHomeBtn.append(homeIcon, homeLbl);
            } else {
                homeLbl.textContent = t('toolbar.nativeHome');
            }
            nativeHomeBtn.title = t('toolbar.nativeHomeTitle');
            nativeHomeBtn.setAttribute('aria-label', t('toolbar.nativeHomeTitle'));
        }
        refresh.title = t('toolbar.refreshTitle');
        refresh.setAttribute('aria-label', t('toolbar.refreshTitle'));
        if (addCharacter.dataset.stmMode !== 'active') {
            addCharacter.title = t('toolbar.importTitle');
            addCharacter.setAttribute('aria-label', t('toolbar.importTitle'));
        }
        pager.setAttribute('aria-label', t('pager.ariaLabel'));
        previous.textContent = t('pager.prev');
        next.textContent = t('pager.next');
        size.setAttribute('aria-label', t('pager.sizeAria'));
        for (const [value, option] of sizeOptions) option.textContent = t('pager.sizeOption', { count: value });
        shell.draw();
    };
    shell.draw = () => {
        const all = entitiesFromContext(ctx(), assistantAvatar());
        shell.entities = new Map(all.map(entity => [entity.key, entity]));
        shell.organizer.beforeDraw();
        const chosen = filterEntities(filterFolder(all, shell.scope, settings()), shell.query, shell.filter, settings(), counts);
        const renderPage = ordered => {
            shell.visibility?.disconnect();
            const window = pageWindow(ordered, shell.page, settings().pageSize); shell.page = window.page;
            shell.visible.clear(); grid.replaceChildren(...window.items.map(entity => card(entity, shell)));
            if (!chosen.length) grid.append(element('p', 'jd-empty', shell.filter === 'favorites' ? t('empty.favorites') : shell.scope === 'all' ? t('empty.all') : t('empty.folder')));
            for (const entity of window.items) if (counts.has(entity.key)) updateCounts(entity.key, counts.get(entity.key));
            pageLabel.textContent = `${window.page + 1} / ${window.pages}`;
            previous.disabled = window.page === 0; next.disabled = window.page + 1 >= window.pages;
            size.value = String(settings().pageSize); pager.hidden = !chosen.length;
            shell.organizer.sync();
        };
        const characterCount = chosen.filter(e => e.kind === 'char' && !e.assistant).length;
        const groupCount = chosen.filter(e => e.kind === 'group').length;
        tally.textContent = `${t('toolbar.tally', { chars: characterCount })}${groupCount ? t('toolbar.tallyGroups', { groups: groupCount }) : ''}${shell.query ? t('toolbar.tallySearch') : ''}`;
        favoriteTab.setAttribute('aria-pressed', String(shell.filter === 'favorites'));
        const activeSort = normalizeSort(settings().sort);
        sort.title = t('sort.currentTitle', { label: getSortLabel(activeSort) });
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
                sortStatus.textContent = unknown ? t('sort.unknownCount', { count: unknown }) : '';
            };
            if (missing.length) {
                sortStatus.textContent = t('sort.counting');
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
            entry = button('', 'menu_button menu_button_icon', restoreHome, t('brand.shelfReturnTitle'));
            entry.id = 'jd-bookshelf-return';
            const icon = element('i', 'fa-solid fa-book-open');
            icon.setAttribute('aria-hidden', 'true');
            entry.append(icon, element('span', '', t('brand.shelfReturn')));
        }
        // Share the native welcome shortcuts row; keep its other controls intact.
        const shortcuts = welcome.querySelector('.welcomeShortcuts') || welcome.querySelector('.welcomeHeader') || welcome;
        if (entry.parentElement !== shortcuts) shortcuts.append(entry);
    } else returnButton?.remove();
    if (!eligible || dismissedHome) { unmountHome(); return; }
    busyLock.clearStaleOpen({ force: true });
    if (rootHome?.root.isConnected) {
        syncHomeComposerClass(true);
        if (!opening) applyBusyUi(false);
        return;
    }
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
    else report(t('drawer.noImporter'));
}
function applyLanguageChange(nextPref) {
    const normalized = normalizeLanguagePref(nextPref);
    const s = settings();
    if (s.language !== normalized) {
        s.language = normalized;
        save();
    }
    const lang = syncActiveLang(s.language, { ignoreUrlOverride: true });
    if (controlModule) controlModule.label = t('control.label');
    for (const dlg of document.querySelectorAll('.jd-shelf-dialog')) {
        dlg.dataset.jdLang = lang;
    }
    const menuEntry = document.getElementById('jd-bookshelf-open');
    if (menuEntry) {
        const span = menuEntry.querySelector('span');
        if (span) span.textContent = t('brand.short');
    }
    const retBtn = document.getElementById('jd-bookshelf-return');
    if (retBtn) {
        retBtn.title = t('brand.shelfReturnTitle');
        retBtn.setAttribute('aria-label', t('brand.shelfReturnTitle'));
        const span = retBtn.querySelector('span');
        if (span) span.textContent = t('brand.shelfReturn');
    }
    renderSettingsDrawer();
    for (const shell of shells) {
        if (shell.refreshLanguage) shell.refreshLanguage();
        else shell.draw();
    }
}
function createGithubLink() {
    const link = element('a', 'jd-github-link', t('appearance.githubLink', { version: BOOKSHELF_VERSION }));
    link.href = DEFAULT_REPOSITORY;
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    link.title = t('appearance.githubTitle');
    return link;
}
function openAppearanceDialog() {
    const { modal, body, heading, close } = dialog(t('appearance.title'));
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
            prev.directOpenLatest !== next.directOpenLatest ||
            prev.floatNewImports !== next.floatNewImports;
        syncAllShellAppearances({ redrawCards: toolsChanged });
        renderDialog();
    };

    const renderDialog = () => {
        modal.dataset.jdLang = getActiveLang();
        heading.textContent = t('appearance.title');
        close.title = t('common.close');
        close.setAttribute('aria-label', t('common.close'));
        body.replaceChildren();
        const s = settings();
        const app = s.appearance;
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
            element('div', 'jd-app-subhead', t('appearance.secLayout')),
            makeOptRow(t('appearance.mobileCols'), 'mobileCols', [[2, t('appearance.mobileCols2')], [3, t('appearance.mobileCols3')]]),
            makeOptRow(t('appearance.desktopCols'), 'desktopCols', [[0, t('appearance.desktopAuto')], [3, t('appearance.desktopColN', { n: 3 })], [4, t('appearance.desktopColN', { n: 4 })], [5, t('appearance.desktopColN', { n: 5 })], [6, t('appearance.desktopColN', { n: 6 })]]),
            makeOptRow(t('appearance.coverRatio'), 'coverRatio', [['3:4', t('appearance.ratio34')], ['1:1', t('appearance.ratio11')]]),
            makeOptRow(t('appearance.cardRadius'), 'cardRadius', [[0, t('appearance.radius0')], [5, t('appearance.radius5')], [10, t('appearance.radius10')], [16, t('appearance.radius16')]]),
        );

        const secTools = element('div', 'jd-app-section');
        secTools.append(
            element('div', 'jd-app-subhead', t('appearance.secTools')),
            makeOptRow(t('appearance.toolStyle'), 'toolStyle', [['pill', t('appearance.toolPill')], ['bare', t('appearance.toolBare')], ['mini', t('appearance.toolMini')]]),
            makeToggleRow(t('appearance.showPin'), 'showPin', t('appearance.showPinHint')),
            makeToggleRow(t('appearance.showFavorite'), 'showFavorite', t('appearance.showFavoriteHint')),
            makeToggleRow(t('appearance.showCrop'), 'showCrop', t('appearance.showCropHint')),
            makeToggleRow(t('appearance.showGallery'), 'showGallery', t('appearance.showGalleryHint')),
        );

        const secMeta = element('div', 'jd-app-section');
        secMeta.append(
            element('div', 'jd-app-subhead', t('appearance.secMeta')),
            makeToggleRow(t('appearance.showSaveCount'), 'showSaveCount'),
            makeToggleRow(t('appearance.showTags'), 'showTags'),
            makeToggleRow(t('appearance.showBottomBar'), 'showBottomBar', t('appearance.showBottomBarHint')),
        );

        const langRow = element('div', 'jd-app-row');
        langRow.append(element('span', 'jd-app-label', t('appearance.language')));
        const langPills = element('div', 'jd-app-pills');
        for (const [val, labelText] of [['auto', t('appearance.langAuto')], ['zh', t('appearance.langZh')], ['en', t('appearance.langEn')]]) {
            const active = s.language === val;
            const btn = button(labelText, `jd-app-pill${active ? ' is-active' : ''}`, () => {
                applyLanguageChange(val);
                renderDialog();
            });
            btn.dataset.langPref = val;
            btn.setAttribute('aria-pressed', String(active));
            langPills.append(btn);
        }
        langRow.append(langPills);

        const secBehavior = element('div', 'jd-app-section');
        secBehavior.append(
            element('div', 'jd-app-subhead', t('appearance.secBehavior')),
            makeToggleRow(t('appearance.directOpen'), 'directOpenLatest', t('appearance.directOpenHint')),
            makeToggleRow(t('appearance.floatNewImports'), 'floatNewImports', t('appearance.floatNewImportsHint')),
            langRow,
        );

        const foot = element('div', 'jd-dialog-footer jd-app-footer');
        const footMeta = element('div', 'jd-app-foot-meta');
        footMeta.append(element('small', 'jd-app-foot-note', t('appearance.footNote')), createGithubLink());
        foot.append(footMeta);
        const footBtns = element('div', 'jd-app-foot-buttons');
        if (isCustom) {
            footBtns.append(button(t('common.resetDefault'), 'jd-secondary-button jd-app-reset', () => applyPatch(null)));
        }
        footBtns.append(button(t('common.done'), 'jd-primary-button jd-app-done', () => modal.close()));
        foot.append(footBtns);

        body.append(secLayout, secTools, secMeta, secBehavior, foot);
    };

    renderDialog();
}

function openShelf() {
    if (!settings().enabled) {
        report(t('drawer.disabledReport'));
        return;
    }
    if (opening) {
        busyLock.clearStaleOpen({ force: !hasSelection() });
    }
    if (opening) { report(t('drawer.busyReport')); return; }
    if (!hasSelection() && settings().enabled && document.querySelector('#chat .welcomePanel')) { restoreHome(); return; }
    if (rootHome?.root.isConnected) { document.getElementById('chat').scrollTop = 0; rootHome.root.querySelector('.jd-search').focus(); return; }
    const { modal, body } = dialog(t('brand.short'), true);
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
function renderSettingsDrawer() {
    const panel = document.getElementById('jd-bookshelf-settings');
    if (!panel) return;
    const titleEl = panel.querySelector('.inline-drawer-header > b');
    if (titleEl) titleEl.textContent = t('brand.drawerTitle');
    const content = document.getElementById('jd-bookshelf-settings-content');
    if (!content) return;
    content.replaceChildren();
    const s = settings();
    const statusRow = element('small', 'jd-install-status');
    statusRow.append(element('span', '', t('drawer.status', { version: BOOKSHELF_VERSION })), document.createTextNode(' · '), createGithubLink());
    const label = element('label', 'checkbox_label'); const check = element('input'); check.type = 'checkbox'; check.id = 'jd-bookshelf-enabled-check'; check.checked = s.enabled;
    check.addEventListener('change', () => { settings().enabled = check.checked; dismissedHome = false; save(); updateEnabledUi(check.checked); scheduleHome(); globalThis.dispatchEvent?.(new CustomEvent('yantai:control:updated', { detail: { id: 'yantai-bookshelf', moduleKey: 'bookshelf', enabled: check.checked, source: 'user' } })); });
    label.append(check, element('span', '', t('drawer.enableLabel')));
    const hideLabel = element('label', 'checkbox_label'); const hideCheck = element('input'); hideCheck.type = 'checkbox'; hideCheck.id = 'jd-bookshelf-hide-composer-check'; hideCheck.checked = s.hideHomeComposer !== false;
    hideCheck.addEventListener('change', () => { settings().hideHomeComposer = hideCheck.checked; save(); syncHomeComposerClass(); });
    hideLabel.append(hideCheck, element('span', '', t('drawer.hideComposerLabel')));
    const langRow = element('div', 'jd-drawer-lang-row');
    langRow.append(element('span', 'jd-drawer-lang-label', t('appearance.language')));
    const langBtns = element('div', 'jd-drawer-lang-pills');
    for (const [val, text] of [['auto', t('appearance.langAuto')], ['zh', t('appearance.langZh')], ['en', t('appearance.langEn')]]) {
        const active = s.language === val;
        const btn = button(text, `menu_button jd-drawer-lang-btn${active ? ' is-active' : ''}`, () => applyLanguageChange(val));
        btn.dataset.langPref = val;
        btn.setAttribute('aria-pressed', String(active));
        langBtns.append(btn);
    }
    langRow.append(langBtns);
    const actionRow = element('div', 'jd-settings-actions');
    actionRow.append(
        button(t('drawer.openShelf'), 'menu_button jd-settings-btn', openShelf, t('drawer.openShelfTitle')),
        button(t('drawer.appearance'), 'menu_button jd-settings-btn jd-appearance-open', openAppearanceDialog, t('drawer.appearanceTitle')),
        button(t('drawer.versions'), 'menu_button jd-settings-btn jd-version-open', showVersionManager, t('drawer.versionsTitle')),
    );
    content.append(
        statusRow,
        label,
        hideLabel,
        langRow,
        actionRow,
        element('small', 'jd-settings-note', t('drawer.note')),
    );
    updateEnabledUi();
}
function installControls() {
    if (!document.getElementById('jd-bookshelf-open')) {
        const menu = document.getElementById('extensionsMenu');
        if (menu) {
            const entry = element('div', 'list-group-item flex-container flexGap5 interactable'); entry.id = 'jd-bookshelf-open'; entry.tabIndex = 0; entry.setAttribute('role', 'button'); entry.setAttribute('aria-disabled', String(opening));
            entry.append(element('i', 'fa-solid fa-book-open'), element('span', '', t('brand.short')));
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
        header.append(element('b', '', t('brand.drawerTitle')), icon);
        // Native delegated click handling owns the drawer and its theme styling.
        header.addEventListener('click', () => header.setAttribute('aria-expanded', String(icon.classList.contains('down'))));
        header.addEventListener('keydown', event => {
            if (['Enter', ' '].includes(event.key)) { event.preventDefault(); event.stopPropagation(); header.click(); }
        });
        const content = element('div', 'inline-drawer-content'); content.id = 'jd-bookshelf-settings-content';
        drawer.append(header, content); panel.append(drawer); host.append(panel);
    }
    renderSettingsDrawer();
    updateEnabledUi();
}
export function onEnable() {
    if (enabledRuntime) return;
    enabledRuntime = true;
    syncActiveLang(settings().language);
    registerControlModule();
    const context = ctx(); const types = context.eventTypes || context.event_types;
    const subscribe = (type, fn) => { if (type) { context.eventSource.on(type, fn); listeners.push([type, fn]); } };
    const ready = () => {
        installControls();
        if (!observer && document.getElementById('chat')) {
            observer = new MutationObserver(scheduleHome);
            observer.observe(document.getElementById('chat'), { childList: true });
        }
        if (!popupObserver && document.body && typeof MutationObserver === 'function') {
            popupObserver = new MutationObserver(records => {
                if (!enabledRuntime) return;
                for (const record of records) {
                    for (const node of record.addedNodes) {
                        if (!node || node.nodeType !== 1) continue;
                        if (node.classList?.contains?.('popup') || node.querySelector?.('.popup .persona-list')) {
                            try { enhanceNativePersonaSelectionPopups(node, ctx()); } catch { /* ignore */ }
                        }
                    }
                }
            });
            popupObserver.observe(document.body, { childList: true });
            try { enhanceNativePersonaSelectionPopups(document, ctx()); } catch { /* ignore */ }
        }
        scheduleHome();
    };
    subscribe(types.APP_READY, () => {
        hasAppBooted = true;
        lastActiveEntityKey = activeEntityKeyFromContext();
        ready();
        for (const shell of shells) if (!shell.viewTouched) { Object.assign(shell, shelfView(settings())); shell.draw(); }
    });
    subscribe(types.CHAT_CHANGED, () => {
        dismissedHome = false;
        if (!hasSelection()) {
            busyLock.clearStaleOpen({ force: true });
        }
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
    subscribe(types.THEME_UPDATED || 'theme_updated', syncAllShelfSurfaces);
    subscribe(types.SETTINGS_UPDATED, syncAllShelfSurfaces);
    onExternalGalleryUpdated = event => {
        if (event?.detail?.source === 'bookshelf-self') return;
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
    busyLock.reset();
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
    popupObserver?.disconnect(); popupObserver = null;
    if (frame) cancelAnimationFrame(frame); frame = null;
    unmountHome(); document.querySelectorAll('.jd-shelf-dialog[open]').forEach(d => d.close());
    document.getElementById('jd-bookshelf-open')?.remove(); document.getElementById('jd-bookshelf-settings')?.remove();
    document.getElementById('jd-bookshelf-return')?.remove();
    try { delete document.documentElement?.dataset?.jdLang; } catch {}
}
onEnable();
