import { fileStem, NO_TAGS, isTagScope, tagFromScope, tagScope } from './core.js';
import { t, getActiveLang } from './i18n.js';

/* Flat, display-only folders. Character files and chat metadata stay with ST. */
export const PAGE_SIZES = [24, 36, 48, 60];
export const pageSize = value => {
    const n = Number(value);
    if (PAGE_SIZES.includes(n)) return n;
    if (n === 40) return 48;
    return 24;
};
export function pageWindow(items, page, size) {
    size = pageSize(size);
    const pages = Math.max(1, Math.ceil(items.length / size));
    const current = Math.max(0, Math.min(pages - 1, Math.trunc(Number(page)) || 0));
    return { page: current, pages, items: items.slice(current * size, (current + 1) * size) };
}
export function organization(settings) {
    if (!settings.organizer || typeof settings.organizer !== 'object' || Array.isArray(settings.organizer)) settings.organizer = {};
    const data = settings.organizer;
    if (!Array.isArray(data.folders)) data.folders = [];
    if (!data.assignments || typeof data.assignments !== 'object' || Array.isArray(data.assignments)) data.assignments = {};
    return data;
}
export function foldersFor(settings) {
    const seen = new Set();
    return organization(settings).folders.filter(folder => {
        if (!folder || typeof folder.id !== 'string' || !folder.id.startsWith('folder:') || typeof folder.name !== 'string' || !folder.name.trim() || seen.has(folder.id)) return false;
        seen.add(folder.id); return true;
    });
}
// A small account setting, shared by the homepage and popup. Searches are temporary.
export function shelfView(settings, value = settings.viewState) {
    value = value && typeof value === 'object' ? value : {};
    const valid = value.scope === 'all' || value.scope === 'unfiled' || isTagScope(value.scope) || foldersFor(settings).some(f => f.id === value.scope);
    return {
        scope: valid ? value.scope : 'all',
        filter: value.filter === 'favorites' ? 'favorites' : 'all',
        page: valid && Number.isSafeInteger(value.page) && value.page >= 0 ? value.page : 0,
    };
}
export function rememberShelfView(settings, value) {
    const next = shelfView(settings, value), old = settings.viewState;
    if (old && next.scope === old.scope && next.filter === old.filter && next.page === old.page) return false;
    settings.viewState = next;
    return true;
}
export function folderOf(entity, settings, ids = new Set(foldersFor(settings).map(f => f.id))) {
    const id = organization(settings).assignments[entity.key];
    return !entity.assistant && ids.has(id) ? id : '';
}
export function filterFolder(entities, scope, settings) {
    if (isTagScope(scope)) {
        const tag = tagFromScope(scope);
        return entities.filter(entity => {
            if (entity.assistant) return false;
            const tags = Array.isArray(entity.tags) ? entity.tags : [];
            return tag === NO_TAGS ? tags.length === 0 : tags.includes(tag);
        });
    }
    if (scope === 'all') return entities;
    const ids = new Set(foldersFor(settings).map(f => f.id));
    return entities.filter(entity => !entity.assistant && folderOf(entity, settings, ids) === (scope === 'unfiled' ? '' : scope));
}
export function saveFolder(settings, name, id = null) {
    name = String(name).trim();
    if (!name || [...name].length > 40) throw new Error(t('organizer.errNameLength'));
    const folders = foldersFor(settings);
    if (folders.some(f => f.id !== id && f.name.toLocaleLowerCase() === name.toLocaleLowerCase())) throw new Error(t('organizer.errNameDuplicate'));
    const data = organization(settings);
    if (id) {
        const folder = data.folders.find(f => f.id === id);
        if (!folder) throw new Error(t('organizer.errNotFound'));
        folder.name = name; return id;
    }
    id = `folder:${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
    data.folders.push({ id, name }); return id;
}
export function moveCards(settings, keys, target, entities) {
    const data = organization(settings);
    if (target && !foldersFor(settings).some(f => f.id === target)) throw new Error(t('organizer.errNotFound'));
    let moved = 0;
    for (const key of new Set(keys)) {
        const entity = entities.get(key);
        if (!entity || entity.assistant) continue;
        if (target) data.assignments[key] = target;
        else delete data.assignments[key];
        moved++;
    }
    return moved;
}
export function removeFolder(settings, id) {
    const data = organization(settings);
    data.folders = data.folders.filter(f => f.id !== id);
    for (const [key, value] of Object.entries(data.assignments)) if (value === id) delete data.assignments[key];
}
export function reorderFolder(settings, id, targetIndex) {
    const folders = foldersFor(settings);
    const fromIndex = folders.findIndex(f => f.id === id);
    const rawTarget = Number(targetIndex);
    if (fromIndex < 0 || folders.length < 2 || !Number.isFinite(rawTarget)) return false;
    const toIndex = Math.max(0, Math.min(folders.length - 1, Math.trunc(rawTarget)));
    if (toIndex === fromIndex) return false;
    const next = [...folders];
    const [moved] = next.splice(fromIndex, 1);
    next.splice(toIndex, 0, moved);
    organization(settings).folders = next;
    return true;
}
export function moveFolder(settings, id, delta) {
    const folders = foldersFor(settings);
    const index = folders.findIndex(f => f.id === id);
    const step = Number(delta);
    if (index < 0 || !Number.isFinite(step) || step === 0) return false;
    return reorderFolder(settings, id, index + Math.trunc(step));
}

/* Per-character chat archive folders (display-only; never touches native .jsonl files). */
function archiveStoreRoot(settings, create = false) {
    if (!settings || typeof settings !== 'object') return null;
    if (!settings.archiveFolders || typeof settings.archiveFolders !== 'object' || Array.isArray(settings.archiveFolders)) {
        if (!create) return null;
        settings.archiveFolders = {};
    }
    return settings.archiveFolders;
}
function archiveBucket(settings, entityKey, create = false) {
    const key = String(entityKey || '').trim();
    if (!key) return null;
    const root = archiveStoreRoot(settings, create);
    if (!root) return null;
    let bucket = root[key];
    if (!bucket || typeof bucket !== 'object' || Array.isArray(bucket)) {
        if (!create) return null;
        bucket = { folders: [], assignments: {} };
        root[key] = bucket;
    }
    if (!Array.isArray(bucket.folders)) bucket.folders = [];
    if (!bucket.assignments || typeof bucket.assignments !== 'object' || Array.isArray(bucket.assignments)) bucket.assignments = {};
    return bucket;
}
export function archiveFoldersFor(settings, entityKey) {
    const bucket = archiveBucket(settings, entityKey, false);
    if (!bucket) return [];
    const seen = new Set();
    return bucket.folders.filter(folder => {
        if (!folder || typeof folder.id !== 'string' || !folder.id.startsWith('afolder:') || typeof folder.name !== 'string' || !folder.name.trim() || seen.has(folder.id)) return false;
        seen.add(folder.id);
        return true;
    }).map(folder => ({ id: folder.id, name: folder.name.trim(), collapsed: folder.collapsed !== false }));
}
export function archiveFolderOf(settings, entityKey, chatName, validIds = null) {
    const bucket = archiveBucket(settings, entityKey, false);
    if (!bucket) return '';
    const stem = fileStem(chatName);
    if (!stem) return '';
    const id = bucket.assignments[stem];
    if (typeof id !== 'string' || !id) return '';
    const allowed = validIds || new Set(archiveFoldersFor(settings, entityKey).map(f => f.id));
    return allowed.has(id) ? id : '';
}
export function saveArchiveFolder(settings, entityKey, name, id = null) {
    name = String(name ?? '').trim();
    if (!name || [...name].length > 40) throw new Error(t('organizer.errNameLength'));
    const folders = archiveFoldersFor(settings, entityKey);
    if (folders.some(f => f.id !== id && f.name.toLocaleLowerCase() === name.toLocaleLowerCase())) throw new Error(t('organizer.errNameDuplicate'));
    const bucket = archiveBucket(settings, entityKey, true);
    if (id) {
        const target = bucket.folders.find(f => f && f.id === id);
        if (!target) throw new Error(t('organizer.errNotFound'));
        target.name = name;
        return id;
    }
    const nextId = `afolder:${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
    bucket.folders.push({ id: nextId, name, collapsed: true });
    return nextId;
}
export function setArchiveFolderCollapsed(settings, entityKey, folderId, collapsed) {
    const bucket = archiveBucket(settings, entityKey, false);
    if (!bucket) return false;
    const target = bucket.folders.find(f => f && f.id === folderId);
    if (!target) return false;
    target.collapsed = Boolean(collapsed);
    return true;
}
export function moveArchiveChats(settings, entityKey, chatNames, targetFolderId = '') {
    const target = String(targetFolderId || '');
    if (target && !archiveFoldersFor(settings, entityKey).some(f => f.id === target)) {
        throw new Error(t('organizer.errNotFound'));
    }
    const bucket = archiveBucket(settings, entityKey, Boolean(target));
    if (!bucket) return 0;
    let moved = 0;
    for (const rawName of new Set(chatNames || [])) {
        const stem = fileStem(rawName);
        if (!stem) continue;
        if (target) {
            bucket.assignments[stem] = target;
            moved++;
        } else if (Object.prototype.hasOwnProperty.call(bucket.assignments, stem)) {
            delete bucket.assignments[stem];
            moved++;
        }
    }
    if (!bucket.folders.length && !Object.keys(bucket.assignments).length) {
        const root = archiveStoreRoot(settings, false);
        if (root) delete root[entityKey];
    }
    return moved;
}
export function removeArchiveFolder(settings, entityKey, folderId) {
    const bucket = archiveBucket(settings, entityKey, false);
    if (!bucket) return false;
    const before = bucket.folders.length;
    bucket.folders = bucket.folders.filter(f => f && f.id !== folderId);
    for (const [stem, fid] of Object.entries(bucket.assignments)) {
        if (fid === folderId) delete bucket.assignments[stem];
    }
    if (!bucket.folders.length && !Object.keys(bucket.assignments).length) {
        const root = archiveStoreRoot(settings, false);
        if (root) delete root[entityKey];
    }
    return bucket.folders.length !== before;
}
export function pruneArchiveChatAssignment(settings, entityKey, chatName) {
    const bucket = archiveBucket(settings, entityKey, false);
    if (!bucket) return false;
    const stem = fileStem(chatName);
    if (!stem || !Object.prototype.hasOwnProperty.call(bucket.assignments, stem)) return false;
    delete bucket.assignments[stem];
    if (!bucket.folders.length && !Object.keys(bucket.assignments).length) {
        const root = archiveStoreRoot(settings, false);
        if (root) delete root[entityKey];
    }
    return true;
}
export function removeEntityArchiveFolders(settings, entityKey) {
    const root = archiveStoreRoot(settings, false);
    if (!root || !entityKey || !Object.prototype.hasOwnProperty.call(root, entityKey)) return false;
    delete root[entityKey];
    return true;
}
export function groupArchiveRows(rows, settings, entityKey) {
    const list = Array.isArray(rows) ? rows : [];
    const folders = archiveFoldersFor(settings, entityKey);
    if (!folders.length) {
        return { unfiled: list, folders: [] };
    }
    const validIds = new Set(folders.map(f => f.id));
    const byFolder = new Map(folders.map(f => [f.id, []]));
    const unfiled = [];
    for (const row of list) {
        const fid = archiveFolderOf(settings, entityKey, row?.name, validIds);
        if (fid && byFolder.has(fid)) byFolder.get(fid).push(row);
        else unfiled.push(row);
    }
    return {
        unfiled,
        folders: folders.map(folder => ({ folder, rows: byFolder.get(folder.id) || [] })),
    };
}

export function attachOrganizer({ shell, settings, save, redraw, element, button, dialog, onBatchDelete = null }) {
    const control = element('div', 'jd-folder-control');
    const menu = element('div', 'jd-folder-menu'); menu.hidden = true;
    menu.setAttribute('role', 'group'); menu.setAttribute('aria-label', t('organizer.foldersAria'));
    const toggle = button(`${t('organizer.all')} ▾`, 'jd-tab jd-folder-toggle', () => menu.hidden ? open() : close(true), t('organizer.toggleTitle'));
    toggle.setAttribute('aria-expanded', 'false');
    control.append(toggle, menu);
    shell.scope ??= 'all'; shell.selected = new Set(); shell.organizing = false;
    let dragKeys = [], disposed = false, tagsExpanded = false;
    const holds = new Set();
    const isCoarsePointer = () => Boolean(globalThis.matchMedia?.('(hover: none) and (pointer: coarse)')?.matches);
    const outside = event => { if (!control.contains(event.target)) close(); };
    function close(focus = false) {
        menu.hidden = true; toggle.setAttribute('aria-expanded', 'false');
        document.removeEventListener('pointerdown', outside, true);
        if (focus && toggle.isConnected) toggle.focus({ preventScroll: true });
    }
    function open(focus = true) {
        tagsExpanded = isTagScope(shell.scope);
        renderMenu(); menu.hidden = false; toggle.setAttribute('aria-expanded', 'true');
        document.addEventListener('pointerdown', outside, true);
        if (focus) menu.querySelector('button')?.focus({ preventScroll: true });
    }
    control.addEventListener('keydown', event => {
        if (event.key === 'Escape' && !menu.hidden) { event.preventDefault(); event.stopPropagation(); close(true); }
        if (event.key === 'Tab' && !menu.hidden) { close(true); return; }
        if (event.target === toggle && event.key === 'ArrowDown') { event.preventDefault(); open(); }
        if (!menu.hidden && ['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key) && event.target !== toggle) {
            event.preventDefault(); const options = [...menu.querySelectorAll('button')].filter(btn => !btn.closest('[hidden]')); const current = options.indexOf(document.activeElement);
            const next = event.key === 'Home' ? 0 : event.key === 'End' ? options.length - 1 : (current + (event.key === 'ArrowDown' ? 1 : -1) + options.length) % options.length;
            options[next]?.focus({ preventScroll: true });
        }
    });
    // WebKit can blur an option before tapping another, with no relatedTarget.
    // That is not evidence of leaving the menu: let the ensuing click complete.
    // Outside pointerdown and keyboard Tab/Escape still dismiss it explicitly.
    control.addEventListener('focusout', event => {
        if (event.relatedTarget && !control.contains(event.relatedTarget) && !dragKeys.length) close();
    });
    toggle.addEventListener('dragenter', () => { if (dragKeys.length && menu.hidden) open(false); });
    toggle.addEventListener('dragover', event => { if (dragKeys.length) event.preventDefault(); });
    function commitMove(keys, target) {
        try {
            const count = moveCards(settings(), keys, target, shell.entities);
            const name = foldersFor(settings()).find(f => f.id === target)?.name || t('organizer.unfiled');
            save(); shell.selected.clear(); redraw();
            shell.notice.textContent = t('organizer.movedNotice', { count, name });
        } catch (error) { shell.notice.textContent = error.message; }
    }
    function addDrop(target, folderId) {
        target.addEventListener('dragover', event => {
            if (!dragKeys.length) return;
            event.preventDefault(); event.dataTransfer.dropEffect = 'move'; target.classList.add('jd-drop-target');
        });
        target.addEventListener('dragleave', () => target.classList.remove('jd-drop-target'));
        target.addEventListener('drop', event => {
            if (!dragKeys.length) return;
            event.preventDefault(); event.stopPropagation(); target.classList.remove('jd-drop-target');
            const keys = dragKeys; dragKeys = []; close(); commitMove(keys, folderId);
        });
    }
    function editFolder(folder = null, after = null) {
        close();
        const { modal, body, notice } = dialog(folder ? t('organizer.renameFolder') : t('organizer.newFolder').replace(/^[+＋]\s*/, ''));
        const input = element('input', 'jd-input'); input.type = 'text'; input.maxLength = 80; input.value = folder?.name || '';
        input.placeholder = t('organizer.folderNamePlaceholder'); input.setAttribute('aria-label', t('organizer.folderNamePlaceholder'));
        const commit = () => {
            try {
                const id = saveFolder(settings(), input.value, folder?.id);
                save(); modal.close(); redraw(); after?.(id);
            } catch (error) { notice.textContent = error.message; input.focus(); }
        };
        input.addEventListener('keydown', event => { if (event.key === 'Enter' && !event.isComposing) { event.preventDefault(); commit(); } });
        body.append(input, button(t('organizer.saveFolder'), 'jd-primary-button', commit)); input.focus();
    }
    function deleteFolder(folder) {
        close();
        const { modal, body } = dialog(t('organizer.deleteFolder'));
        body.append(element('p', 'jd-dialog-intro', t('organizer.deleteFolderConfirm', { name: folder.name })));
        const actions = element('div', 'jd-delete-actions');
        const cancel = button(t('common.cancel'), 'jd-secondary-button', () => modal.close());
        actions.append(cancel, button(t('organizer.deleteFolder'), 'jd-primary-button', () => {
            removeFolder(settings(), folder.id); save(); modal.close(); redraw();
        }));
        body.append(actions); cancel.focus();
    }
    function sortFoldersDialog() {
        close();
        const { modal, body } = dialog(t('organizer.sortFolders'));
        body.append(element('p', 'jd-dialog-intro', t('organizer.sortFoldersIntro')));
        const list = element('div', 'jd-folder-sort-list');
        list.setAttribute('role', 'list');
        let changed = false;
        let dragFolderId = '';
        const counts = new Map();
        const validIds = new Set(foldersFor(settings()).map(f => f.id));
        for (const entity of shell.entities.values()) {
            if (entity.assistant) continue;
            const fid = folderOf(entity, settings(), validIds);
            if (fid) counts.set(fid, (counts.get(fid) || 0) + 1);
        }
        const clearDropHints = () => {
            for (const el of list.querySelectorAll('.jd-folder-sort-over-top,.jd-folder-sort-over-bottom')) {
                el.classList.remove('jd-folder-sort-over-top', 'jd-folder-sort-over-bottom');
            }
        };
        const commitReorder = (id, targetIndex, focusId = '', focusAction = '') => {
            if (!reorderFolder(settings(), id, targetIndex)) return;
            changed = true;
            save();
            renderRows(focusId, focusAction);
        };
        const renderRows = (focusId = '', focusAction = '') => {
            list.replaceChildren();
            const folders = foldersFor(settings());
            folders.forEach((folder, index) => {
                const row = element('div', 'jd-folder-sort-row');
                row.setAttribute('role', 'listitem');
                row.dataset.folderId = folder.id;
                row.draggable = !isCoarsePointer();
                row.addEventListener('pointerdown', event => {
                    row.draggable = event.pointerType === 'mouse' && !event.target?.closest?.('button');
                }, { passive: true });
                row.addEventListener('dragstart', event => {
                    if (!row.draggable || !event.dataTransfer) { event.preventDefault(); return; }
                    dragFolderId = folder.id;
                    event.dataTransfer.setData('application/x-yantai-folder', folder.id);
                    event.dataTransfer.effectAllowed = 'move';
                    row.classList.add('jd-dragging');
                });
                row.addEventListener('dragend', () => {
                    dragFolderId = '';
                    row.classList.remove('jd-dragging');
                    clearDropHints();
                });
                row.addEventListener('dragover', event => {
                    if (!dragFolderId || dragFolderId === folder.id) return;
                    event.preventDefault();
                    event.dataTransfer.dropEffect = 'move';
                    clearDropHints();
                    const rect = row.getBoundingClientRect();
                    const after = event.clientY >= rect.top + rect.height / 2;
                    row.classList.add(after ? 'jd-folder-sort-over-bottom' : 'jd-folder-sort-over-top');
                });
                row.addEventListener('dragleave', event => {
                    if (!row.contains(event.relatedTarget)) {
                        row.classList.remove('jd-folder-sort-over-top', 'jd-folder-sort-over-bottom');
                    }
                });
                row.addEventListener('drop', event => {
                    if (!dragFolderId || dragFolderId === folder.id) return;
                    event.preventDefault();
                    event.stopPropagation();
                    const sourceId = dragFolderId;
                    const after = row.classList.contains('jd-folder-sort-over-bottom');
                    dragFolderId = '';
                    clearDropHints();
                    const current = foldersFor(settings());
                    const fromIdx = current.findIndex(f => f.id === sourceId);
                    const overIdx = current.findIndex(f => f.id === folder.id);
                    if (fromIdx < 0 || overIdx < 0) return;
                    let targetIndex = after ? overIdx + 1 : overIdx;
                    if (fromIdx < targetIndex) targetIndex -= 1;
                    commitReorder(sourceId, targetIndex);
                });

                const grip = element('span', 'jd-folder-sort-grip', '⋮⋮');
                grip.setAttribute('aria-hidden', 'true');
                const meta = element('div', 'jd-folder-sort-meta');
                const nameEl = element('span', 'jd-folder-sort-name', folder.name);
                const countEl = element('span', 'jd-folder-sort-count', t('organizer.folderCount', { count: counts.get(folder.id) || 0 }));
                meta.append(nameEl, countEl);

                const controls = element('div', 'jd-folder-sort-controls');
                const topBtn = button(t('organizer.moveTop'), 'jd-folder-sort-btn jd-folder-sort-top', () => commitReorder(folder.id, 0, folder.id, 'down'), t('organizer.moveTopTitle', { name: folder.name }));
                topBtn.dataset.action = 'top';
                topBtn.disabled = index === 0;
                const upBtn = button('↑', 'jd-folder-sort-btn', () => commitReorder(folder.id, index - 1, folder.id, index - 1 === 0 ? 'down' : 'up'), t('organizer.moveUpTitle', { name: folder.name }));
                upBtn.dataset.action = 'up';
                upBtn.disabled = index === 0;
                const downBtn = button('↓', 'jd-folder-sort-btn', () => commitReorder(folder.id, index + 1, folder.id, index + 1 === folders.length - 1 ? 'up' : 'down'), t('organizer.moveDownTitle', { name: folder.name }));
                downBtn.dataset.action = 'down';
                downBtn.disabled = index === folders.length - 1;
                controls.append(topBtn, upBtn, downBtn);
                row.append(grip, meta, controls);
                list.append(row);

                if (focusId === folder.id && focusAction) {
                    const target = controls.querySelector(`button[data-action="${focusAction}"]:not(:disabled)`) || controls.querySelector('button:not(:disabled)');
                    target?.focus({ preventScroll: true });
                }
            });
        };
        renderRows();
        const footer = element('div', 'jd-delete-actions');
        footer.append(button(t('common.done'), 'jd-primary-button', () => modal.close()));
        body.append(list, footer);
        modal.addEventListener('close', () => { if (changed) redraw(); });
    }
    function renderMenu() {
        menu.replaceChildren();
        const customFolders = foldersFor(settings());
        for (const folder of [{ id: 'all', name: t('organizer.all') }, { id: 'unfiled', name: t('organizer.unfiled') }, ...customFolders]) {
            const option = button(folder.name, 'jd-folder-option', () => {
                shell.scope = folder.id; shell.page = 0; close(true); shell.draw(); shell.remember();
            });
            option.dataset.folder = folder.id; option.setAttribute('aria-pressed', String(folder.id === shell.scope));
            if (folder.id !== 'all') addDrop(option, folder.id === 'unfiled' ? '' : folder.id);
            menu.append(option);
        }
        const actions = element('div', 'jd-folder-actions');
        actions.append(button(t('organizer.newFolder'), 'jd-folder-option', () => editFolder()));
        if (customFolders.length >= 2) actions.append(button(t('organizer.sortFolders'), 'jd-folder-option', () => sortFoldersDialog()));
        const current = customFolders.find(f => f.id === shell.scope);
        if (current) actions.append(button(t('organizer.renameFolder'), 'jd-folder-option', () => editFolder(current)), button(t('organizer.deleteFolder'), 'jd-folder-option', () => deleteFolder(current)));
        menu.append(actions);
        const tagged = new Set(); let hasNoTags = false;
        for (const entity of shell.entities.values()) {
            if (entity.assistant) continue;
            const tags = Array.isArray(entity.tags) ? entity.tags.filter(Boolean) : [];
            if (!tags.length) hasNoTags = true;
            for (const tag of tags) tagged.add(String(tag));
        }
        const tagNames = [...tagged].sort((a, b) => a.localeCompare(b, getActiveLang() === 'zh' ? 'zh-CN' : 'en', { numeric: true }));
        if (tagNames.length || hasNoTags) {
            const tagSection = element('div', 'jd-tag-section');
            const tagList = element('div', 'jd-tag-list');
            const syncTagList = () => {
                tagList.replaceChildren();
                tagList.hidden = !tagsExpanded;
                tagList.style.display = tagsExpanded ? '' : 'none';
                if (!tagsExpanded) return;
                for (const tag of tagNames) {
                    const id = tagScope(tag);
                    const option = button(`#${tag}`, 'jd-folder-option jd-tag-option', () => {
                        shell.scope = id; shell.page = 0; close(true); shell.draw(); shell.remember();
                    });
                    option.dataset.tag = tag; option.setAttribute('aria-pressed', String(id === shell.scope));
                    option.tabIndex = -1;
                    tagList.append(option);
                }
                if (hasNoTags) {
                    const id = tagScope(NO_TAGS);
                    const option = button(t('organizer.untagged'), 'jd-folder-option jd-tag-option', () => {
                        shell.scope = id; shell.page = 0; close(true); shell.draw(); shell.remember();
                    });
                    option.dataset.tag = NO_TAGS; option.setAttribute('aria-pressed', String(id === shell.scope));
                    option.tabIndex = -1;
                    tagList.append(option);
                }
            };
            const tagToggle = button(tagsExpanded ? t('organizer.tagFilterExpanded') : t('organizer.tagFilterCollapsed'), 'jd-folder-option jd-tag-toggle', () => {
                tagsExpanded = !tagsExpanded;
                tagToggle.textContent = tagsExpanded ? t('organizer.tagFilterExpanded') : t('organizer.tagFilterCollapsed');
                tagToggle.setAttribute('aria-expanded', String(tagsExpanded));
                syncTagList();
            }, t('organizer.tagFilterTitle'));
            tagToggle.setAttribute('aria-expanded', String(tagsExpanded));
            syncTagList();
            tagSection.append(tagToggle, tagList);
            menu.append(tagSection);
        }
        // Match the sort menu's explicit focusability, including action buttons.
        for (const option of menu.querySelectorAll('button')) option.tabIndex = -1;
    }
    function moveDialog() {
        const keys = [...shell.selected];
        if (!keys.length) return;
        const { modal, body } = dialog(t('organizer.moveDialogTitle', { count: keys.length }));
        const list = element('div', 'jd-move-list');
        for (const folder of [{ id: '', name: t('organizer.unfiled') }, ...foldersFor(settings())]) {
            list.append(button(folder.name, 'jd-folder-option', () => { modal.close(); commitMove(keys, folder.id); }));
        }
        list.append(button(t('organizer.newFolder'), 'jd-folder-option', () => {
            modal.close(); editFolder(null, id => commitMove(keys, id));
        }));
        body.append(list);
    }
    const organize = button(t('organizer.organize'), 'jd-text-button jd-organize', () => {
        shell.organizing = !shell.organizing; if (!shell.organizing) shell.selected.clear(); sync();
    });
    const bar = element('div', 'jd-organizer-bar'); bar.hidden = true;
    const selectedLabel = element('span', 'jd-selected-count'); selectedLabel.setAttribute('role', 'status');
    const selectPage = button(t('organizer.selectPage'), 'jd-text-button', () => {
        const keys = [...shell.visible.keys()].filter(key => !shell.entities.get(key)?.assistant);
        const allSelected = keys.every(key => shell.selected.has(key));
        for (const key of keys) allSelected ? shell.selected.delete(key) : shell.selected.add(key);
        sync();
    });
    const move = button(t('organizer.moveTo'), 'jd-text-button jd-move-selected', moveDialog);
    const delBtn = typeof onBatchDelete === 'function'
        ? button(t('organizer.deleteBtn'), 'jd-text-button jd-delete-selected', () => {
            const keys = [...shell.selected];
            if (keys.length) void onBatchDelete(keys, shell);
        }, t('organizer.deleteBtnEmptyTitle'))
        : null;
    const done = button(t('common.done'), 'jd-text-button', () => { shell.organizing = false; shell.selected.clear(); sync(); });
    if (delBtn) bar.append(selectedLabel, selectPage, move, delBtn, done);
    else bar.append(selectedLabel, selectPage, move, done);
    function sync() {
        for (const key of shell.selected) if (!shell.entities.has(key) || shell.entities.get(key).assistant) shell.selected.delete(key);
        const folders = foldersFor(settings());
        const validTag = isTagScope(shell.scope) && [...shell.entities.values()].some(entity => {
            if (entity.assistant) return false;
            const tags = Array.isArray(entity.tags) ? entity.tags.filter(Boolean) : [];
            return tagFromScope(shell.scope) === NO_TAGS ? tags.length === 0 : tags.includes(tagFromScope(shell.scope));
        });
        if (shell.scope !== 'all' && shell.scope !== 'unfiled' && !validTag && !folders.some(f => f.id === shell.scope)) {
            shell.scope = 'all'; shell.page = 0; shell.remember();
        }
        const tagScopeActive = isTagScope(shell.scope);
        const tag = tagScopeActive ? tagFromScope(shell.scope) : '';
        const name = shell.scope === 'all' ? t('organizer.all')
            : shell.scope === 'unfiled' ? t('organizer.unfiled')
                : tagScopeActive ? (tag === NO_TAGS ? t('organizer.untagged') : `#${tag || t('organizer.untagged')}`)
                    : folders.find(f => f.id === shell.scope)?.name || t('organizer.all');
        menu.setAttribute('aria-label', t('organizer.foldersAria'));
        toggle.textContent = name + ' ▾';
        toggle.title = tagScopeActive ? t('organizer.toggleScopeTagTitle', { name }) : t('organizer.toggleScopeFolderTitle', { name });
        bar.hidden = !shell.organizing; organize.textContent = shell.organizing ? t('organizer.exitOrganize') : t('organizer.organize');
        organize.setAttribute('aria-pressed', String(shell.organizing));
        shell.root.classList.toggle('jd-organizing', shell.organizing);
        selectedLabel.textContent = t('organizer.selectedCount', { count: shell.selected.size });
        move.textContent = t('organizer.moveTo');
        done.textContent = t('common.done');
        move.disabled = !shell.selected.size;
        if (delBtn) {
            const deletableCount = [...shell.selected].filter(key => {
                const entity = shell.entities.get(key);
                return Boolean(entity && entity.kind === 'char' && !entity.assistant);
            }).length;
            delBtn.disabled = deletableCount === 0;
            delBtn.textContent = deletableCount > 0 ? t('organizer.deleteBtnCount', { count: deletableCount }) : t('organizer.deleteBtn');
            delBtn.title = deletableCount > 0
                ? t('organizer.deleteBtnTitle', { count: deletableCount })
                : t('organizer.deleteBtnEmptyTitle');
        }
        const pageKeys = [...shell.visible.keys()].filter(key => !shell.entities.get(key)?.assistant);
        selectPage.textContent = pageKeys.length && pageKeys.every(key => shell.selected.has(key)) ? t('organizer.deselectPage') : t('organizer.selectPage');
        for (const [key, item] of shell.visible) {
            const chosen = shell.selected.has(key);
            item.classList.toggle('jd-selected', chosen);
            const entityName = shell.entities.get(key)?.name || '';
            const select = item.querySelector('.jd-select-card');
            if (select) {
                select.setAttribute('aria-checked', String(chosen));
                select.textContent = chosen ? '✓' : '';
                const selectAria = t('organizer.selectCardAria', { name: entityName });
                select.title = selectAria;
                select.setAttribute('aria-label', selectAria);
            }
            const main = item.querySelector('.jd-open-card');
            if (main) main.setAttribute('aria-label', shell.organizing ? t('organizer.selectCardAria', { name: entityName }) : t('card.openAria', { name: entityName }));
        }
    }
    function select(entity) {
        if (entity.assistant) return;
        shell.selected.has(entity.key) ? shell.selected.delete(entity.key) : shell.selected.add(entity.key); sync();
    }
    function decorateCard(item, main, entity) {
        if (entity.assistant) return;
        const checkbox = button('', 'jd-select-card', () => select(entity), t('organizer.selectCardAria', { name: entity.name }));
        checkbox.setAttribute('role', 'checkbox'); checkbox.setAttribute('aria-checked', 'false'); item.append(checkbox);
        let timer, pointer, suppressUntil = 0;
        const cancelHold = () => { clearTimeout(timer); timer = null; holds.delete(cancelHold); };
        main.addEventListener('click', event => {
            if (performance.now() < suppressUntil) { event.preventDefault(); event.stopImmediatePropagation(); return; }
            if (shell.organizing) { event.preventDefault(); event.stopImmediatePropagation(); select(entity); }
        }, true);
        main.addEventListener('pointerdown', event => {
            if (event.pointerType === 'mouse') {
                main.draggable = true;
                return;
            }
            // Touch / pen pointers on Android WebView (TauriTavern) fight with HTML5 draggable="true" during vertical scrolling.
            main.draggable = false;
            if (event.pointerType !== 'touch' || !event.isPrimary) return;
            cancelHold(); pointer = { x: event.clientX, y: event.clientY }; holds.add(cancelHold);
            timer = setTimeout(() => {
                cancelHold(); if (disposed || !item.isConnected) return;
                shell.organizing = true; shell.selected.add(entity.key); suppressUntil = Infinity; sync();
            }, 500);
        }, { passive: true });
        main.addEventListener('pointermove', event => { if (pointer && Math.hypot(event.clientX - pointer.x, event.clientY - pointer.y) > 10) cancelHold(); }, { passive: true });
        for (const type of ['pointerup', 'pointercancel', 'pointerleave']) main.addEventListener(type, () => {
            cancelHold(); pointer = null; if (suppressUntil === Infinity) suppressUntil = performance.now() + 700;
        }, { passive: true });
        main.addEventListener('contextmenu', event => { if (timer || shell.organizing) event.preventDefault(); });
        main.draggable = !isCoarsePointer();
        main.querySelectorAll('img').forEach(img => { img.draggable = false; });
        main.addEventListener('dragstart', event => {
            if (!main.draggable) { event.preventDefault(); return; }
            cancelHold(); if (!event.dataTransfer) return;
            dragKeys = shell.selected.has(entity.key) ? [...shell.selected] : [entity.key];
            event.dataTransfer.setData('application/x-yantai-cards', 'internal'); event.dataTransfer.effectAllowed = 'move';
            item.classList.add('jd-dragging');
        });
        main.addEventListener('dragend', () => { dragKeys = []; item.classList.remove('jd-dragging'); close(); });
    }
    return { control, organize, bar, sync, decorateCard,
        beforeDraw() { for (const cancel of holds) cancel(); sync(); },
        dispose() { disposed = true; close(); for (const cancel of holds) cancel(); shell.selected.clear(); dragKeys = []; },
    };
}
