import { NO_TAGS, isTagScope, tagFromScope, tagScope } from './core.js';

/* Flat, display-only folders. Character files and chat metadata stay with ST. */
export const PAGE_SIZES = [20, 40];
export const pageSize = value => PAGE_SIZES.includes(Number(value)) ? Number(value) : 20;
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
    if (!name || [...name].length > 40) throw new Error('文件夹名称请填写 1—40 个字。');
    const folders = foldersFor(settings);
    if (folders.some(f => f.id !== id && f.name.toLocaleLowerCase() === name.toLocaleLowerCase())) throw new Error('已经有同名文件夹了。');
    const data = organization(settings);
    if (id) {
        const folder = data.folders.find(f => f.id === id);
        if (!folder) throw new Error('文件夹已不存在，请重新选择。');
        folder.name = name; return id;
    }
    id = `folder:${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
    data.folders.push({ id, name }); return id;
}
export function moveCards(settings, keys, target, entities) {
    const data = organization(settings);
    if (target && !foldersFor(settings).some(f => f.id === target)) throw new Error('文件夹已不存在，请重新选择。');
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

export function attachOrganizer({ shell, settings, save, redraw, element, button, dialog, onBatchDelete = null }) {
    const control = element('div', 'jd-folder-control');
    const menu = element('div', 'jd-folder-menu'); menu.hidden = true;
    menu.setAttribute('role', 'group'); menu.setAttribute('aria-label', '角色文件夹');
    const toggle = button('全部 ▾', 'jd-tab jd-folder-toggle', () => menu.hidden ? open() : close(true), '筛选文件夹，也可将角色卡拖到这里');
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
            const name = foldersFor(settings()).find(f => f.id === target)?.name || '未分类';
            save(); shell.selected.clear(); redraw();
            shell.notice.textContent = `已将 ${count} 张卡移至「${name}」。`;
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
        const { modal, body, notice } = dialog(folder ? '重命名文件夹' : '新建文件夹');
        const input = element('input', 'jd-input'); input.type = 'text'; input.maxLength = 80; input.value = folder?.name || '';
        input.placeholder = '文件夹名称'; input.setAttribute('aria-label', '文件夹名称');
        const commit = () => {
            try {
                const id = saveFolder(settings(), input.value, folder?.id);
                save(); modal.close(); redraw(); after?.(id);
            } catch (error) { notice.textContent = error.message; input.focus(); }
        };
        input.addEventListener('keydown', event => { if (event.key === 'Enter' && !event.isComposing) { event.preventDefault(); commit(); } });
        body.append(input, button('保存文件夹', 'jd-primary-button', commit)); input.focus();
    }
    function deleteFolder(folder) {
        close();
        const { modal, body } = dialog('删除文件夹');
        body.append(element('p', 'jd-dialog-intro', `删除「${folder.name}」后，里面的卡片会回到未分类。角色卡和聊天存档都会保留。`));
        const actions = element('div', 'jd-delete-actions');
        const cancel = button('取消', 'jd-secondary-button', () => modal.close());
        actions.append(cancel, button('删除文件夹', 'jd-primary-button', () => {
            removeFolder(settings(), folder.id); save(); modal.close(); redraw();
        }));
        body.append(actions); cancel.focus();
    }
    function sortFoldersDialog() {
        close();
        const { modal, body } = dialog('排序文件夹');
        body.append(element('p', 'jd-dialog-intro', '调整文件夹在菜单与移动列表中的显示顺序；桌面端可拖动，改动自动保存。'));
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
                const countEl = element('span', 'jd-folder-sort-count', `${counts.get(folder.id) || 0} 张`);
                meta.append(nameEl, countEl);

                const controls = element('div', 'jd-folder-sort-controls');
                const topBtn = button('置顶', 'jd-folder-sort-btn jd-folder-sort-top', () => commitReorder(folder.id, 0, folder.id, 'down'), `将「${folder.name}」移到最前`);
                topBtn.dataset.action = 'top';
                topBtn.disabled = index === 0;
                const upBtn = button('↑', 'jd-folder-sort-btn', () => commitReorder(folder.id, index - 1, folder.id, index - 1 === 0 ? 'down' : 'up'), `上移「${folder.name}」`);
                upBtn.dataset.action = 'up';
                upBtn.disabled = index === 0;
                const downBtn = button('↓', 'jd-folder-sort-btn', () => commitReorder(folder.id, index + 1, folder.id, index + 1 === folders.length - 1 ? 'up' : 'down'), `下移「${folder.name}」`);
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
        footer.append(button('完成', 'jd-primary-button', () => modal.close()));
        body.append(list, footer);
        modal.addEventListener('close', () => { if (changed) redraw(); });
    }
    function renderMenu() {
        menu.replaceChildren();
        const customFolders = foldersFor(settings());
        for (const folder of [{ id: 'all', name: '全部' }, { id: 'unfiled', name: '未分类' }, ...customFolders]) {
            const option = button(folder.name, 'jd-folder-option', () => {
                shell.scope = folder.id; shell.page = 0; close(true); shell.draw(); shell.remember();
            });
            option.dataset.folder = folder.id; option.setAttribute('aria-pressed', String(folder.id === shell.scope));
            if (folder.id !== 'all') addDrop(option, folder.id === 'unfiled' ? '' : folder.id);
            menu.append(option);
        }
        const actions = element('div', 'jd-folder-actions');
        actions.append(button('＋ 新建文件夹', 'jd-folder-option', () => editFolder()));
        if (customFolders.length >= 2) actions.append(button('排序文件夹', 'jd-folder-option', () => sortFoldersDialog()));
        const current = customFolders.find(f => f.id === shell.scope);
        if (current) actions.append(button('重命名文件夹', 'jd-folder-option', () => editFolder(current)), button('删除文件夹', 'jd-folder-option', () => deleteFolder(current)));
        menu.append(actions);
        const tagged = new Set(); let hasNoTags = false;
        for (const entity of shell.entities.values()) {
            if (entity.assistant) continue;
            const tags = Array.isArray(entity.tags) ? entity.tags.filter(Boolean) : [];
            if (!tags.length) hasNoTags = true;
            for (const tag of tags) tagged.add(String(tag));
        }
        const tagNames = [...tagged].sort((a, b) => a.localeCompare(b, 'zh-CN', { numeric: true }));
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
                    const option = button('无标签', 'jd-folder-option jd-tag-option', () => {
                        shell.scope = id; shell.page = 0; close(true); shell.draw(); shell.remember();
                    });
                    option.dataset.tag = NO_TAGS; option.setAttribute('aria-pressed', String(id === shell.scope));
                    option.tabIndex = -1;
                    tagList.append(option);
                }
            };
            const tagToggle = button(tagsExpanded ? '标签筛选 ▾' : '标签筛选 ▸', 'jd-folder-option jd-tag-toggle', () => {
                tagsExpanded = !tagsExpanded;
                tagToggle.textContent = tagsExpanded ? '标签筛选 ▾' : '标签筛选 ▸';
                tagToggle.setAttribute('aria-expanded', String(tagsExpanded));
                syncTagList();
            }, '按酒馆标签临时筛选，不会移动角色卡');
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
        const { modal, body } = dialog(`移动 ${keys.length} 张卡`);
        const list = element('div', 'jd-move-list');
        for (const folder of [{ id: '', name: '未分类' }, ...foldersFor(settings())]) {
            list.append(button(folder.name, 'jd-folder-option', () => { modal.close(); commitMove(keys, folder.id); }));
        }
        list.append(button('＋ 新建文件夹', 'jd-folder-option', () => {
            modal.close(); editFolder(null, id => commitMove(keys, id));
        }));
        body.append(list);
    }
    const organize = button('整理', 'jd-text-button jd-organize', () => {
        shell.organizing = !shell.organizing; if (!shell.organizing) shell.selected.clear(); sync();
    });
    const bar = element('div', 'jd-organizer-bar'); bar.hidden = true;
    const selectedLabel = element('span', 'jd-selected-count'); selectedLabel.setAttribute('role', 'status');
    const selectPage = button('全选本页', 'jd-text-button', () => {
        const keys = [...shell.visible.keys()].filter(key => !shell.entities.get(key)?.assistant);
        const allSelected = keys.every(key => shell.selected.has(key));
        for (const key of keys) allSelected ? shell.selected.delete(key) : shell.selected.add(key);
        sync();
    });
    const move = button('移至…', 'jd-text-button jd-move-selected', moveDialog);
    const delBtn = typeof onBatchDelete === 'function'
        ? button('删除', 'jd-text-button jd-delete-selected', () => {
            const keys = [...shell.selected];
            if (keys.length) void onBatchDelete(keys, shell);
        }, '批量删除已选的单人角色卡')
        : null;
    const done = button('完成', 'jd-text-button', () => { shell.organizing = false; shell.selected.clear(); sync(); });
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
        const name = shell.scope === 'all' ? '全部'
            : shell.scope === 'unfiled' ? '未分类'
                : tagScopeActive ? (tag === NO_TAGS ? '无标签' : `#${tag || '无标签'}`)
                    : folders.find(f => f.id === shell.scope)?.name || '全部';
        toggle.textContent = name + ' ▾'; toggle.title = tagScopeActive ? `${name} · 仅筛选，不会移动角色卡` : name + ' · 筛选文件夹，也可拖入卡片';
        bar.hidden = !shell.organizing; organize.textContent = shell.organizing ? '退出整理' : '整理';
        organize.setAttribute('aria-pressed', String(shell.organizing));
        shell.root.classList.toggle('jd-organizing', shell.organizing);
        selectedLabel.textContent = `已选 ${shell.selected.size} 张`;
        move.disabled = !shell.selected.size;
        if (delBtn) {
            const deletableCount = [...shell.selected].filter(key => {
                const entity = shell.entities.get(key);
                return Boolean(entity && entity.kind === 'char' && !entity.assistant);
            }).length;
            delBtn.disabled = deletableCount === 0;
            delBtn.textContent = deletableCount > 0 ? `删除 (${deletableCount})` : '删除';
            delBtn.title = deletableCount > 0
                ? `批量删除已选的 ${deletableCount} 张单人角色卡`
                : '请选择单人角色卡以批量删除（群聊暂不支持在此批量删除）';
        }
        const pageKeys = [...shell.visible.keys()].filter(key => !shell.entities.get(key)?.assistant);
        selectPage.textContent = pageKeys.length && pageKeys.every(key => shell.selected.has(key)) ? '取消本页' : '全选本页';
        for (const [key, item] of shell.visible) {
            const chosen = shell.selected.has(key);
            item.classList.toggle('jd-selected', chosen);
            item.querySelector('.jd-select-card')?.setAttribute('aria-checked', String(chosen));
            const select = item.querySelector('.jd-select-card'); if (select) select.textContent = chosen ? '✓' : '';
            const main = item.querySelector('.jd-open-card');
            if (main) main.setAttribute('aria-label', `${shell.organizing ? '选择' : '打开'}${shell.entities.get(key)?.name || ''}`);
        }
    }
    function select(entity) {
        if (entity.assistant) return;
        shell.selected.has(entity.key) ? shell.selected.delete(entity.key) : shell.selected.add(entity.key); sync();
    }
    function decorateCard(item, main, entity) {
        if (entity.assistant) return;
        const checkbox = button('', 'jd-select-card', () => select(entity), `选择${entity.name}`);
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
