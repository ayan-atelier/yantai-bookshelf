import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { ZH_DICT } from '../locales/zh.js';
import { EN_DICT } from '../locales/en.js';
import {
    BOOKSHELF_DICTS,
    normalizeLanguagePref,
    resolveLanguage,
    syncActiveLang,
    getActiveLang,
    interpolate,
    t,
} from '../i18n.js';
import {
    DEFAULT_APPEARANCE,
    normalizeAppearance,
    avatarStem,
    extractCharacterPrimaryWorld,
    classifyExclusiveWorldBooks,
    parseCssColor,
    resolveShelfSurfaceColors,
    enhanceNativePersonaSelectionPopups,
    createArchiveCache,
    createBusyLockController,
    deleteNativeChat,
    displayChatName,
    entitiesFromContext,
    filterEntities,
    getSortOptions,
    normalizeSort,
} from '../core.js';
import { PAGE_SIZES, pageSize, saveFolder, moveCards, reorderFolder, archiveFoldersFor, archiveFolderOf, saveArchiveFolder, setArchiveFolderCollapsed, moveArchiveChats, removeArchiveFolder, pruneArchiveChatAssignment, removeEntityArchiveFolders, groupArchiveRows } from '../organizer.js';
import { BOOKSHELF_VERSION, compareVersions, repositoryURL, releaseCatalog, validateHelper } from '../versions.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '..');

function extractPlaceholders(str) {
    const names = new Set();
    for (const match of String(str).matchAll(/\{([a-zA-Z0-9_]+)(?:\|[^|{}]*\|[^{}]*)?\}/g)) {
        names.add(match[1]);
    }
    return [...names].sort();
}

test('manifest.json and LICENSE meet SillyTavern official store standards', () => {
    const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, 'manifest.json'), 'utf8'));
    assert.equal(manifest.version, BOOKSHELF_VERSION);
    assert.equal(manifest.author, 'Ayan Atelier');
    assert.equal(manifest.display_name, 'Bookshelf — Character Gallery');
    assert.equal(/[\u4e00-\u9fff]/.test(manifest.display_name), false, 'display_name must be English');
    assert.equal(manifest.homePage, 'https://github.com/ayan-atelier/yantai-bookshelf');
    assert.ok(manifest.description && manifest.description.length >= 20);
    const license = fs.readFileSync(path.join(ROOT, 'LICENSE'), 'utf8');
    assert.match(license, /GNU AFFERO GENERAL PUBLIC LICENSE/);
});

test('i18n dictionaries have 100% key and placeholder parity and zero stray CJK in English', () => {
    const zhKeys = Object.keys(ZH_DICT).sort();
    const enKeys = Object.keys(EN_DICT).sort();
    assert.deepEqual(enKeys, zhKeys, 'EN and ZH dictionary keys must match identically');

    const allowedCjkInEn = new Set(['appearance.language', 'appearance.langZh']);
    for (const key of enKeys) {
        assert.equal(typeof ZH_DICT[key], 'string');
        assert.equal(typeof EN_DICT[key], 'string');
        assert.ok(ZH_DICT[key].trim().length > 0, `ZH empty value for ${key}`);
        assert.ok(EN_DICT[key].trim().length > 0, `EN empty value for ${key}`);

        const zhVars = extractPlaceholders(ZH_DICT[key]);
        const enVars = extractPlaceholders(EN_DICT[key]);
        assert.deepEqual(enVars, zhVars, `Placeholder mismatch for key "${key}": zh=${zhVars} en=${enVars}`);

        if (!allowedCjkInEn.has(key)) {
            assert.equal(/[\u4e00-\u9fff]/.test(EN_DICT[key]), false, `Unexpected CJK in EN_DICT["${key}"]: ${EN_DICT[key]}`);
        }
    }
    assert.equal(Object.keys(BOOKSHELF_DICTS.en).length, enKeys.length);
});

test('i18n interpolation handles plurals and language resolution correctly', () => {
    assert.equal(interpolate('{count} {count|chat|chats}', { count: 0 }), '0 chats');
    assert.equal(interpolate('{count} {count|chat|chats}', { count: 1 }), '1 chat');
    assert.equal(interpolate('{count} {count|chat|chats}', { count: 5 }), '5 chats');
    assert.equal(normalizeLanguagePref('zh-CN'), 'zh');
    assert.equal(normalizeLanguagePref('en-US'), 'en');
    assert.equal(normalizeLanguagePref('anything-else'), 'auto');
    assert.equal(resolveLanguage('auto', { hostLocale: 'zh-cn', ignoreUrlOverride: true }), 'zh');
    assert.equal(resolveLanguage('auto', { hostLocale: 'en-US', ignoreUrlOverride: true }), 'en');
    assert.equal(resolveLanguage('auto', { hostLocale: 'ja-JP', ignoreUrlOverride: true }), 'en');
    assert.equal(resolveLanguage('en', { hostLocale: 'zh-cn', ignoreUrlOverride: true }), 'en');
    assert.equal(resolveLanguage('zh', { hostLocale: 'en-US', ignoreUrlOverride: true }), 'zh');
});

test('core helpers honor active language for display names, entities, and sorting', () => {
    syncActiveLang('en', { ignoreUrlOverride: true });
    assert.equal(getActiveLang(), 'en');
    assert.equal(displayChatName({ key: 'char:a.png', name: 'Elena' }, { name: 'Elena - Branch #4' }, {}), 'Branch #4');
    assert.equal(displayChatName({ key: 'char:a.png', name: 'Elena' }, { name: 'Elena - 2026-12-18@14h30m - imported' }, {}), '2026-12-18 · 14:30 · Imported');
    assert.equal(displayChatName({ key: 'char:a.png', name: 'Elena' }, { name: '' }, {}), 'Untitled chat');

    const enEntities = entitiesFromContext({
        characters: [
            { avatar: 'z.png', name: 'Zara', chat_size: 50000 },
            { avatar: 'a.png', name: 'Aria', chat_size: 200 },
            { avatar: 'm.png', name: 'Mina', chat_size: 0 },
        ],
        groups: [{ id: 'g1', name: '' }],
        tags: [],
        tagMap: {},
    }, 'default_Assistant.png');
    assert.equal(enEntities.find(e => e.kind === 'group')?.name, 'Group Chat');
    assert.equal(enEntities.find(e => e.assistant)?.name, 'Assistant');

    const sortedEn = filterEntities(enEntities, '', 'all', { sort: 'name', pinned: [], favorites: {} });
    assert.deepEqual(sortedEn.filter(e => e.kind === 'char').map(e => e.name), ['Aria', 'Mina', 'Zara']);
    assert.equal(getSortOptions().find(([id]) => id === 'name')?.[1], 'Name (A–Z)');

    const byChatDesc = filterEntities(enEntities, '', 'all', { sort: 'chatSize', pinned: [], favorites: {} });
    assert.deepEqual(byChatDesc.filter(e => e.kind === 'char').map(e => e.name), ['Zara', 'Aria', 'Mina']);
    const byChatAsc = filterEntities(enEntities, '', 'all', { sort: 'chatSizeAsc', pinned: [], favorites: {} });
    assert.deepEqual(byChatAsc.filter(e => e.kind === 'char').map(e => e.name), ['Mina', 'Aria', 'Zara']);

    // Default 'recent' sort stays strictly by last chat time (never hijacked by migrated/newer date_added),
    // while opt-in appearance.floatNewImports floats only unchatted new imports without overriding chatted cards
    const recentEntities = entitiesFromContext({
        characters: [
            { avatar: 'old-chat.png', name: 'OldChat', date_last_chat: 1700000100000, date_added: 1700000800000 },
            { avatar: 'newer-chat.png', name: 'NewerChat', date_last_chat: 1700000200000, date_added: 1700000000000 },
            { avatar: 'fresh-import.png', name: 'FreshImport', date_last_chat: 0, date_added: 1700000500000 },
            { avatar: 'pinned-old.png', name: 'PinnedOld', date_last_chat: 1690000000000, date_added: 1690000000000 },
            { avatar: 'sec-added.png', name: 'SecAdded', date_last_chat: 0, date_added: 1700000300 },
        ],
        groups: [],
        tags: [],
        tagMap: {},
    }, 'default_Assistant.png');
    const sortedPureRecent = filterEntities(recentEntities, '', 'all', { sort: 'recent', pinned: ['char:pinned-old.png'], favorites: {}, appearance: { floatNewImports: false } });
    assert.deepEqual(
        sortedPureRecent.filter(e => e.kind === 'char').map(e => e.name),
        ['PinnedOld', 'NewerChat', 'OldChat', 'FreshImport', 'SecAdded'],
    );
    const sortedFloatNew = filterEntities(recentEntities, '', 'all', { sort: 'recent', pinned: ['char:pinned-old.png'], favorites: {}, appearance: { floatNewImports: true } });
    assert.deepEqual(
        sortedFloatNew.filter(e => e.kind === 'char').map(e => e.name),
        ['PinnedOld', 'FreshImport', 'SecAdded', 'NewerChat', 'OldChat'],
    );

    syncActiveLang('zh', { ignoreUrlOverride: true });
    assert.equal(displayChatName({ key: 'char:a.png', name: '林知夏' }, { name: '林知夏 - Branch #4' }, {}), '分支 4');
    const zhEntities = entitiesFromContext({ characters: [], groups: [{ id: 'g1', name: '' }], tags: [], tagMap: {} }, 'default_Assistant.png');
    assert.equal(zhEntities.find(e => e.kind === 'group')?.name, '群聊');
    assert.equal(zhEntities.find(e => e.assistant)?.name, '酒馆助手');
    assert.equal(t('sort.name'), '名称排序');
});

test('normalizeAppearance, organizer errors, and versions helpers behave cleanly', () => {
    const def = normalizeAppearance({});
    assert.deepEqual(def, DEFAULT_APPEARANCE);
    const custom = normalizeAppearance({ desktopCols: 5, mobileCols: 3, coverRatio: '1:1', cardRadius: 10, toolStyle: 'bare', directOpenLatest: true });
    assert.equal(custom.desktopCols, 5);
    assert.equal(custom.mobileCols, 3);
    assert.equal(custom.coverRatio, '1:1');
    assert.equal(custom.directOpenLatest, true);
    assert.equal(normalizeSort('bogus'), 'recent');

    syncActiveLang('en', { ignoreUrlOverride: true });
    const s = {};
    assert.throws(() => saveFolder(s, ''), /1–40 characters/);
    const id1 = saveFolder(s, 'Fantasy');
    const id2 = saveFolder(s, 'Sci-Fi');
    assert.throws(() => saveFolder(s, 'fantasy'), /already exists/);
    assert.equal(reorderFolder(s, id2, 0), true);
    assert.equal(s.organizer.folders[0].id, id2);
    const entities = new Map([['char:a.png', { key: 'char:a.png', assistant: false }]]);
    assert.equal(moveCards(s, ['char:a.png'], id1, entities), 1);

    assert.equal(compareVersions('1.6.1', '1.6.0'), 1);
    assert.equal(compareVersions('1.6.0', '1.5.23'), 1);
    assert.equal(repositoryURL('https://github.com/ayan-atelier/yantai-bookshelf.git'), 'https://github.com/ayan-atelier/yantai-bookshelf');
    assert.deepEqual(PAGE_SIZES, [24, 36, 48, 60]);
    for (const cols of [2, 3, 4, 6]) assert.equal(24 % cols, 0);
    for (const cols of [2, 3, 4, 5, 6]) assert.equal(60 % cols, 0);
    assert.equal(pageSize(20), 24);
    assert.equal(pageSize(40), 48);
    assert.equal(pageSize(36), 36);
    assert.equal(pageSize(60), 60);
    assert.equal(pageSize('invalid'), 24);
});

test('classifyExclusiveWorldBooks handles primary, extra charLore, shallow fallback, and shared guards', () => {
    assert.equal(avatarStem('大辰辰皇 V6.png'), '大辰辰皇 V6');
    assert.equal(avatarStem('hero.card.webp'), 'hero.card');
    assert.equal(extractCharacterPrimaryWorld({ data: { extensions: { world: '主书 A' } } }), '主书 A');
    assert.equal(extractCharacterPrimaryWorld({ extensions: { world: '旧版主书' } }), '旧版主书');

    const characters = [
        { avatar: '大辰辰皇 V6.png', data: { extensions: { world: '大辰主书' } } },
        { avatar: '综漫东京.png', shallow: true, data: { extensions: {} } },
        { avatar: '配角卡.png', data: { extensions: { world: '公共主书' } } },
    ];
    const charLore = [
        { name: '大辰辰皇 V6', extraBooks: ['大辰主书', '大辰附加书'] },
        { name: '综漫东京', extraBooks: ['综漫附加书', '共享附加书'] },
        { name: '配角卡', extraBooks: ['共享附加书'] },
    ];
    const knownNames = ['大辰主书', '大辰附加书', '综漫主书', '综漫附加书', '共享附加书', '公共主书', '全局书'];

    // Single card whose own charLore also lists its primary book + an exclusive extra book
    const singleDiag = classifyExclusiveWorldBooks({
        targetAvatars: ['大辰辰皇 V6.png'],
        characters,
        charLore,
        globalSelected: ['全局书'],
        knownNames,
    });
    assert.deepEqual(singleDiag.exclusiveBooks, ['大辰主书', '大辰附加书']);
    assert.deepEqual(singleDiag.sharedBooks, []);
    assert.deepEqual(singleDiag.missingCandidates, []);

    // Shallow card missing world in characters[] resolved via extraWorldByAvatar + charLore extraBooks
    const shallowDiag = classifyExclusiveWorldBooks({
        targetAvatars: ['综漫东京.png'],
        characters,
        extraWorldByAvatar: new Map([['综漫东京.png', '综漫主书']]),
        charLore,
        globalSelected: ['全局书'],
        knownNames,
    });
    assert.deepEqual(shallowDiag.exclusiveBooks, ['综漫主书', '综漫附加书']);
    assert.deepEqual(shallowDiag.sharedBooks, ['共享附加书']);

    // Batch delete including BOTH cards sharing 共享附加书 makes it exclusive!
    const batchDiag = classifyExclusiveWorldBooks({
        targetAvatars: ['综漫东京.png', '配角卡.png'],
        characters,
        extraWorldByAvatar: new Map([['综漫东京.png', '综漫主书']]),
        charLore,
        globalSelected: ['全局书'],
        knownNames,
    });
    assert.deepEqual(batchDiag.exclusiveBooks, ['公共主书', '综漫主书', '综漫附加书', '共享附加书']);
    assert.deepEqual(batchDiag.sharedBooks, []);

    // Stale knownNames reports missingCandidates so caller can trigger updateWorldInfoList()
    const staleDiag = classifyExclusiveWorldBooks({
        targetAvatars: ['大辰辰皇 V6.png'],
        characters,
        charLore: [],
        globalSelected: [],
        knownNames: ['别的世界书'],
    });
    assert.deepEqual(staleDiag.exclusiveBooks, []);
    assert.deepEqual(staleDiag.missingCandidates, ['大辰主书']);
});

test('resolveShelfSurfaceColors prevents dark-on-black / light-on-white bookshelf modal collisions', () => {
    assert.deepEqual(parseCssColor('#112233'), { r: 17, g: 34, b: 51, a: 1 });
    assert.deepEqual(parseCssColor('rgba(0, 0, 0, 0)'), { r: 0, g: 0, b: 0, a: 0 });
    assert.deepEqual(parseCssColor('rgb(245 242 236 / 95%)'), { r: 245, g: 242, b: 236, a: 0.95 });

    // Light theme (dark text) with untouched black BlurTintColor -> falls back to clean paper light surface
    const lightBlackCollision = resolveShelfSurfaceColors({
        inkColor: '#22242a',
        panelColor: 'rgba(0, 0, 0, 0.92)',
        chatTintColor: 'rgba(0, 0, 0, 0)',
        borderColor: 'rgba(255, 255, 255, 0.1)',
        isModal: false,
    });
    assert.equal(lightBlackCollision.overridden, true);
    assert.equal(lightBlackCollision.tone, 'light');
    assert.match(lightBlackCollision.panel, /^rgba\(247,\s*245,\s*240/);
    assert.ok(lightBlackCollision.line);

    // Light theme with transparent BlurTintColor but warm paper ChatTintColor:
    // modal adopts ChatTintColor, while main shelf preserves translucent look over light chat surface
    const lightUseChatTintModal = resolveShelfSurfaceColors({
        inkColor: 'rgb(30, 32, 36)',
        panelColor: 'rgba(0, 0, 0, 0)',
        chatTintColor: 'rgba(250, 246, 238, 0.9)',
        isModal: true,
    });
    assert.equal(lightUseChatTintModal.overridden, true);
    assert.equal(lightUseChatTintModal.panel, 'rgba(250, 246, 238, 0.96)');
    assert.equal(
        resolveShelfSurfaceColors({
            inkColor: 'rgb(30, 32, 36)',
            panelColor: 'rgba(255, 255, 255, 0.2)',
            chatTintColor: 'rgba(250, 246, 238, 0.9)',
            isModal: false,
        }).overridden,
        false,
    );

    // Light theme whose author set white BlurTintColor but left ST's default light grey BodyColor:
    // MUST keep the light panel instead of painting the bookshelf dark, and rescue text to crisp dark ink!
    const lightPanelDefaultLightInk = resolveShelfSurfaceColors({
        inkColor: '#e0e0e0',
        panelColor: '#ffffff',
        chatTintColor: 'transparent',
        borderColor: '#4c3328',
        isModal: false,
    });
    assert.equal(lightPanelDefaultLightInk.overridden, true);
    assert.equal(lightPanelDefaultLightInk.tone, 'light');
    assert.equal(lightPanelDefaultLightInk.panel, '');
    assert.equal(lightPanelDefaultLightInk.ink, '#242730');

    // Light/glass theme with translucent white BlurTintColor + dark brown border + default light grey BodyColor:
    // main shelf stays transparent (never painted charcoal!), modal uses clean light surface + dark ink
    assert.equal(
        resolveShelfSurfaceColors({
            inkColor: '#e0e0e0',
            panelColor: 'rgba(255, 255, 255, 0.18)',
            chatTintColor: 'rgba(0, 0, 0, 0)',
            borderColor: '#4c3328',
            isModal: false,
        }).overridden,
        false,
    );
    const lightGlassModal = resolveShelfSurfaceColors({
        inkColor: '#e0e0e0',
        panelColor: 'rgba(255, 255, 255, 0.18)',
        chatTintColor: 'rgba(0, 0, 0, 0)',
        borderColor: '#4c3328',
        isModal: true,
    });
    assert.equal(lightGlassModal.overridden, true);
    assert.equal(lightGlassModal.tone, 'light');
    assert.match(lightGlassModal.panel, /^rgba\(255,\s*255,\s*255/);
    assert.equal(lightGlassModal.ink, '#242730');

    // Dark theme (light text + dark chat tint) with broken white BlurTintColor -> falls back to clean dark surface
    const darkWhiteCollision = resolveShelfSurfaceColors({
        inkColor: '#ece8df',
        panelColor: '#ffffff',
        chatTintColor: 'rgba(18, 22, 28, 0.9)',
        isModal: true,
    });
    assert.equal(darkWhiteCollision.overridden, true);
    assert.equal(darkWhiteCollision.tone, 'dark');
    assert.equal(darkWhiteCollision.panel, 'rgba(18, 22, 28, 0.96)');

    // Dark glass theme (light text + translucent dark BlurTintColor): main shelf stays translucent, modal gets solid dark
    assert.equal(
        resolveShelfSurfaceColors({
            inkColor: '#ece8df',
            panelColor: 'rgba(0, 0, 0, 0.2)',
            chatTintColor: 'rgba(0, 0, 0, 0)',
            isModal: false,
        }).overridden,
        false,
    );
    const darkGlassModal = resolveShelfSurfaceColors({
        inkColor: '#ece8df',
        panelColor: 'rgba(0, 0, 0, 0.2)',
        chatTintColor: 'rgba(0, 0, 0, 0)',
        isModal: true,
    });
    assert.equal(darkGlassModal.overridden, true);
    assert.equal(darkGlassModal.tone, 'dark');
    assert.match(darkGlassModal.panel, /^rgba\(24,\s*26,\s*32/);

    // Well-formed dark or light themes -> zero intervention
    assert.equal(
        resolveShelfSurfaceColors({ inkColor: '#ece8df', panelColor: 'rgba(20, 32, 27, 0.9)' }).overridden,
        false,
    );
    assert.equal(
        resolveShelfSurfaceColors({ inkColor: '#222222', panelColor: 'rgba(248, 246, 242, 0.95)' }).overridden,
        false,
    );
});

test('per-character archive folders group saves cleanly, stay isolated per card, and clean up safely', () => {
    const s = {};
    const charA = 'char:eldran.png';
    const charB = 'char:seraphina.png';
    const rows = [
        { name: '2026-12-27@00h10m', date: 300 },
        { name: '2026-12-26@18h00m', date: 200 },
        { name: '2026-12-20@12h00m', date: 100 },
    ];

    // No folders yet -> all saves stay unfiled in original order
    const initial = groupArchiveRows(rows, s, charA);
    assert.equal(initial.unfiled.length, 3);
    assert.equal(initial.folders.length, 0);

    // Create folder for charA (defaults to collapsed) & verify duplicate name guard
    const f1 = saveArchiveFolder(s, charA, '1.0 测试档');
    assert.ok(f1.startsWith('afolder:'));
    assert.throws(() => saveArchiveFolder(s, charA, '1.0 测试档'));
    // Same folder name on a different character is allowed and isolated
    const fb = saveArchiveFolder(s, charB, '1.0 测试档');
    assert.notEqual(fb, f1);
    assert.equal(archiveFoldersFor(s, charA).length, 1);
    assert.equal(archiveFoldersFor(s, charA)[0].collapsed, true);

    // Batch move two old saves into 1.0 folder (accepts .jsonl suffix cleanly)
    const moved = moveArchiveChats(s, charA, ['2026-12-26@18h00m.jsonl', '2026-12-20@12h00m'], f1);
    assert.equal(moved, 2);
    assert.equal(archiveFolderOf(s, charA, '2026-12-26@18h00m'), f1);

    // Grouping puts latest unfiled 2.0 save on top and old 1.0 saves tucked inside folder
    const grouped = groupArchiveRows(rows, s, charA);
    assert.deepEqual(grouped.unfiled.map(r => r.name), ['2026-12-27@00h10m']);
    assert.equal(grouped.folders.length, 1);
    assert.deepEqual(grouped.folders[0].rows.map(r => r.name), ['2026-12-26@18h00m', '2026-12-20@12h00m']);

    // Expand & rename folder
    assert.equal(setArchiveFolderCollapsed(s, charA, f1, false), true);
    assert.equal(archiveFoldersFor(s, charA)[0].collapsed, false);
    saveArchiveFolder(s, charA, '1.0 归档', f1);
    assert.equal(archiveFoldersFor(s, charA)[0].name, '1.0 归档');

    // Move one save back out & prune a deleted save
    assert.equal(moveArchiveChats(s, charA, ['2026-12-26@18h00m'], ''), 1);
    assert.equal(archiveFolderOf(s, charA, '2026-12-26@18h00m'), '');
    assert.equal(pruneArchiveChatAssignment(s, charA, '2026-12-20@12h00m'), true);

    // Remove folder leaves charB untouched and cleans empty charA bucket
    assert.equal(removeArchiveFolder(s, charA, f1), true);
    assert.equal(archiveFoldersFor(s, charA).length, 0);
    assert.equal(archiveFoldersFor(s, charB).length, 1);
    assert.equal(removeEntityArchiveFolders(s, charB), true);
    assert.equal(archiveFoldersFor(s, charB).length, 0);
});

test('cover thumbnail cache falls back across raw -> thumbnail chain before removing img', async () => {
    const { createCoverThumbnailCache } = await import('../cover-cache.js');
    const cache = createCoverThumbnailCache({ indexedDBImpl: null, urlImpl: null });
    const listeners = new Map();
    let removed = false;
    const img = {
        src: '',
        dataset: {},
        addEventListener(type, fn) {
            if (!listeners.has(type)) listeners.set(type, []);
            listeners.get(type).push(fn);
        },
        remove() {
            removed = true;
        },
    };
    const fireError = () => {
        for (const fn of listeners.get('error') || []) fn();
    };

    cache.attachCoverImage(img, {
        entity: { kind: 'char', id: 'fang.png' },
        chosenSrc: 'http://127.0.0.1:8000/user/images/custom.png',
        fallbackSrc: 'http://127.0.0.1:8000/characters/fang.png?yantai=1',
        thumbnailFallbackSrc: 'http://127.0.0.1:8000/thumbnail?type=avatar&file=fang.png&yantai=1',
        baseHref: 'http://127.0.0.1:8000/',
    });
    assert.equal(img.src, 'http://127.0.0.1:8000/user/images/custom.png');
    assert.equal(removed, false);

    // 1st error -> falls back to primary raw /characters/...
    fireError();
    assert.equal(img.src, 'http://127.0.0.1:8000/characters/fang.png?yantai=1');
    assert.equal(removed, false);

    // 2nd error -> falls back to native /thumbnail?type=avatar&file=...
    fireError();
    assert.equal(img.src, 'http://127.0.0.1:8000/thumbnail?type=avatar&file=fang.png&yantai=1');
    assert.equal(removed, false);

    // 3rd error -> only after every fallback fails should img be removed
    fireError();
    assert.equal(removed, true);
});

test('runtime JS modules keep single-line imports for build_helper.mjs compatibility', () => {
    const files = ['locales/zh.js', 'locales/en.js', 'i18n.js', 'core.js', 'organizer.js', 'versions.js', 'version-ui.js', 'layout.js', 'cover-cache.js', 'index.js'];
    for (const rel of files) {
        const src = fs.readFileSync(path.join(ROOT, rel), 'utf8');
        const lines = src.split(/\r?\n/);
        lines.forEach((line, idx) => {
            if (/^import\s+/.test(line)) {
                assert.match(line, /;\s*$/, `${rel}:${idx + 1} must be a single-line import for build_helper.mjs`);
            }
        });
    }
});

test('versions.json catalog and all release helper bundles pass integrity checks', () => {
    const raw = JSON.parse(fs.readFileSync(path.join(ROOT, 'versions.json'), 'utf8'));
    const catalog = releaseCatalog(raw);
    assert.equal(catalog.latest, BOOKSHELF_VERSION);
    for (const release of catalog.releases) {
        const helperPath = path.join(ROOT, release.helper);
        assert.ok(fs.existsSync(helperPath), `Missing helper bundle: ${release.helper}`);
        const rawText = fs.readFileSync(helperPath, 'utf8');
        const text = process.platform === 'win32' ? rawText.replace(/\r\n/g, '\n') : rawText;
        validateHelper(text, release);
    }
});

test('switchNativeChat skips redundant unshallowCharacter when char.chat already matches target or is not shallow', async () => {
    const { switchNativeChat } = await import('../core.js');
    const entity = { kind: 'char', id: 'fei.png', key: 'char:fei.png' };

    // 1) char.chat already points to targetName ('聊') -> 0 unshallowCharacter calls!
    let unshallowCalls = 0;
    let selectedChat = '';
    const char1 = { avatar: 'fei.png', chat: '聊', shallow: true };
    const ctx1 = {
        characters: [char1],
        characterId: undefined,
        getCurrentChatId: () => selectedChat,
        selectCharacterById: async (_idx, opts) => {
            ctx1.characterId = 0;
            selectedChat = opts?.chatFile || char1.chat;
        },
        openCharacterChat: async name => {
            selectedChat = name;
        },
        saveSettingsDebounced() {},
    };
    await switchNativeChat({
        context: () => ctx1,
        entity,
        filename: '聊.jsonl',
        api: {
            isChatSaving: false,
            async unshallowCharacter() {
                unshallowCalls += 1;
            },
            setActiveCharacter() {},
        },
        groups: {},
    });
    assert.equal(unshallowCalls, 0, 'opening the already-active latest archive should skip redundant unshallowCharacter');
    assert.equal(selectedChat, '聊');

    // 2) shallow card switching to a different branch archive -> still calls unshallowCharacter before pretargeting
    let branchUnshallowCalls = 0;
    let branchSelectedChat = '';
    const char2 = { avatar: 'fei.png', chat: '旧档', shallow: true };
    const ctx2 = {
        characters: [char2],
        characterId: undefined,
        getCurrentChatId: () => branchSelectedChat,
        selectCharacterById: async (_idx, opts) => {
            ctx2.characterId = 0;
            branchSelectedChat = opts?.chatFile || char2.chat;
        },
        openCharacterChat: async name => {
            branchSelectedChat = name;
        },
        saveSettingsDebounced() {},
    };
    await switchNativeChat({
        context: () => ctx2,
        entity,
        filename: '新分支.jsonl',
        api: {
            isChatSaving: false,
            async unshallowCharacter() {
                branchUnshallowCalls += 1;
                char2.shallow = false;
            },
            setActiveCharacter() {},
        },
        groups: {},
    });
    assert.equal(branchUnshallowCalls, 1, 'shallow card switching to a different archive should still unshallow first');
    assert.equal(branchSelectedChat, '新分支');
});

test('createBusyLockController self-heals stale open lock on chat close / home remount / watchdog without touching delete lock', () => {
    let clock = 1000;
    let hostSaving = false;
    let inChat = false;
    const states = [];
    const timers = new Map();
    let nextTimerId = 1;

    const lock = createBusyLockController({
        onChange: (busy, kind) => states.push([busy, kind]),
        isHostSaving: () => hostSaving,
        isInChat: () => inChat,
        openStaleMs: 15000,
        openSavingRecheckMs: 3000,
        openMaxMs: 60000,
        openInChatGraceMs: 4000,
        now: () => clock,
        setTimer: (fn, ms) => {
            const id = nextTimerId++;
            timers.set(id, { fn, due: clock + ms });
            return id;
        },
        clearTimer: id => timers.delete(id),
    });

    // 1) Stale open lock left behind by a hung selectCharacterById/CHAT_CHANGED listener
    const tok1 = lock.begin('open');
    assert.equal(lock.isBusy(), true);
    assert.equal(lock.getKind(), 'open');

    // User closes chat -> CHAT_CHANGED (!hasSelection) or reconcileHome forces clearStaleOpen
    assert.equal(lock.clearStaleOpen({ force: true }), true);
    assert.equal(lock.isBusy(), false);
    assert.deepEqual(states.slice(-2), [[true, 'open'], [false, '']]);

    // Later, a new delete starts; the old hung open promise finally settles and calls end(tok1) -> MUST NOT clear delete lock!
    const tokDel = lock.begin('delete');
    assert.equal(lock.end(tok1), false, 'stale token must never clear a newer lock');
    assert.equal(lock.isBusy(), true);
    assert.equal(lock.getKind(), 'delete');

    // Closing active chat during deleteChat/deleteCharacter must NEVER prematurely release a delete lock
    assert.equal(lock.clearStaleOpen({ force: true }), false, 'force clearStaleOpen must leave delete lock untouched');
    assert.equal(lock.isBusy(), true);
    assert.equal(lock.end(tokDel), true);
    assert.equal(lock.isBusy(), false);

    // 2) Watchdog defers while host is genuinely saving a huge chat, then auto-releases once saving finishes
    lock.begin('open');
    hostSaving = true;
    clock += 15000;
    for (const [id, t] of [...timers.entries()]) {
        if (t.due <= clock) { timers.delete(id); t.fn(); }
    }
    assert.equal(lock.isBusy(), true, 'watchdog should defer while host is still saving');

    hostSaving = false;
    clock += 3000;
    for (const [id, t] of [...timers.entries()]) {
        if (t.due <= clock) { timers.delete(id); t.fn(); }
    }
    assert.equal(lock.isBusy(), false, 'watchdog should auto-release stale open lock once host is idle');

    // 3) Already settled inside a chat for >4s -> opening bookshelf modal recovers stale open lock
    inChat = true;
    lock.begin('open');
    clock += 1000;
    assert.equal(lock.clearStaleOpen({ force: false }), false, 'within grace window keeps open lock');
    clock += 3500;
    assert.equal(lock.clearStaleOpen({ force: false }), true, 'past grace window inside chat clears stale open lock');
    assert.equal(lock.isBusy(), false);
});

test('v1.6.13 archive delete stays inside archive dialog and batch delete survives CHAT_DELETED revision bumps', async () => {
    // 1) Verify index.js defines entityForKey, refreshes archive dialog in place, and guards batch delete with isDialogAlive
    const indexSrc = fs.readFileSync(new URL('../index.js', import.meta.url), 'utf8');
    assert.match(indexSrc, /function entityForKey\s*\(/, 'index.js must define entityForKey so reopen never throws ReferenceError');
    assert.match(indexSrc, /const isDialogAlive\s*=/, 'showArchives must expose isDialogAlive independent of cardsRevision bumps');
    assert.match(indexSrc, /isCurrent:\s*\(\)\s*=>\s*isDialogAlive\(\)\s*&&\s*dModal\.open/, 'batch delete must not abort when its own CHAT_DELETED increments cardsRevision');
    assert.match(indexSrc, /applyDeletedFiles\(latestFiles,\s*\{\s*keepOrganizing:\s*true\s*\}\)/, 'batch delete refreshes archive dialog in place without bouncing back to home');

    // 2) Sequential multi-archive deleteNativeChat loop succeeds across 3 chats even when CHAT_DELETED bumps external revision each time
    let serverFiles = ['chat-1', 'chat-2', 'chat-3', 'chat-4'];
    let externalRevision = 1;
    const listeners = new Map();
    const eventSource = {
        on(type, fn) {
            if (!listeners.has(type)) listeners.set(type, new Set());
            listeners.get(type).add(fn);
        },
        removeListener(type, fn) {
            listeners.get(type)?.delete(fn);
        },
        emit(type, payload) {
            for (const fn of [...(listeners.get(type) || [])]) fn(payload);
        },
    };
    // Simulate bookshelf global CHAT_DELETED listener bumping cardsRevision on every deleted file
    eventSource.on('chat_deleted', () => {
        externalRevision += 1;
    });

    const entity = { kind: 'char', id: 'alice.png', key: 'char:alice.png', name: 'Alice' };
    const hostCtx = {
        characterId: undefined,
        groupId: undefined,
        characters: [{ avatar: 'alice.png', name: 'Alice', chat: 'chat-4' }],
        eventTypes: { CHAT_DELETED: 'chat_deleted' },
        eventSource,
        getCurrentChatId: () => undefined,
    };
    const api = {
        is_send_press: false,
        isChatSaving: false,
        async deleteCharacterChatByName(_chid, filename) {
            serverFiles = serverFiles.filter(name => name !== filename);
            eventSource.emit('chat_deleted', filename);
        },
    };
    const groups = { is_group_generating: false };
    const listFiles = async () => serverFiles.map(name => ({ name, date: 0, messages: null }));

    const dialogOpen = true;
    const deleted = [];
    for (const name of ['chat-1', 'chat-2', 'chat-3']) {
        const res = await deleteNativeChat({
            context: () => hostCtx,
            entity,
            filename: name,
            api,
            groups,
            listFiles,
            isCurrent: () => dialogOpen && hostCtx.characters.some(c => c.avatar === entity.id),
            isEnabled: () => true,
        });
        deleted.push(name);
        assert.equal(res.closedCurrent, false);
    }
    assert.deepEqual(deleted, ['chat-1', 'chat-2', 'chat-3'], 'all 3 selected archives must be deleted sequentially');
    assert.deepEqual(serverFiles, ['chat-4'], 'remaining unselected archive stays intact');
    assert.equal(externalRevision, 4, 'CHAT_DELETED bumped revision after every item without breaking subsequent deletions');

    // 3) Verify createArchiveCache exposes set() used by applyDeletedFiles in-place archive refresh
    const cache = createArchiveCache();
    cache.set('char:alice.png', [{ name: 'chat-4' }]);
    assert.deepEqual(cache.peek('char:alice.png'), [{ name: 'chat-4' }]);
});

test('v1.6.15 enhanceNativePersonaSelectionPopups renders note + name under native multi-persona avatars and deduplicates across Yantai plugins', () => {
    const makeNode = (tagName = 'div', props = {}) => {
        const classSet = new Set(String(props.className || '').split(/\s+/).filter(Boolean));
        const node = {
            tagName: String(tagName).toUpperCase(),
            nodeType: 1,
            dataset: { ...(props.dataset || {}) },
            title: props.title || '',
            textContent: props.textContent || '',
            children: [],
            parentNode: null,
            listeners: new Map(),
            classList: {
                add(...cs) { cs.forEach(c => classSet.add(c)); },
                remove(...cs) { cs.forEach(c => classSet.delete(c)); },
                contains(c) { return classSet.has(c); },
            },
            get className() { return [...classSet].join(' '); },
            set className(v) {
                classSet.clear();
                String(v || '').split(/\s+/).filter(Boolean).forEach(c => classSet.add(c));
            },
            getAttribute(k) {
                if (k === 'data-pid') return this.dataset.pid ?? null;
                if (k === 'data-type') return this.dataset.type ?? null;
                return null;
            },
            appendChild(child) {
                if (child.parentNode && child.parentNode !== this) {
                    const idx = child.parentNode.children.indexOf(child);
                    if (idx >= 0) child.parentNode.children.splice(idx, 1);
                }
                child.parentNode = this;
                this.children.push(child);
                return child;
            },
            insertBefore(newChild, refChild) {
                newChild.parentNode = this;
                const idx = this.children.indexOf(refChild);
                if (idx >= 0) this.children.splice(idx, 0, newChild);
                else this.children.push(newChild);
                return newChild;
            },
            addEventListener(type, fn) {
                if (!this.listeners.has(type)) this.listeners.set(type, []);
                this.listeners.get(type).push(fn);
            },
            dispatchEvent(ev) {
                for (const fn of this.listeners.get(ev.type) || []) fn(ev);
                return true;
            },
            click() { this.dispatchEvent({ type: 'click', shiftKey: false }); },
            closest(sel) {
                let cur = this;
                while (cur) {
                    if (sel === '.popup' && cur.classList.contains('popup')) return cur;
                    cur = cur.parentNode;
                }
                return null;
            },
            querySelector() { return null; },
            querySelectorAll(sel) {
                const out = [];
                const walk = n => {
                    for (const ch of n.children || []) {
                        if (sel === '.persona-list' && ch.classList.contains('persona-list')) out.push(ch);
                        else if (sel === '.popup .persona-list' && ch.classList.contains('persona-list') && ch.closest('.popup')) out.push(ch);
                        else if (sel === '.avatar[data-type="persona"][data-pid]' && ch.classList.contains('avatar') && ch.dataset.type === 'persona' && ch.dataset.pid) out.push(ch);
                        walk(ch);
                    }
                };
                walk(this);
                return out;
            },
        };
        return node;
    };

    const doc = { nodeType: 9, createElement: tag => makeNode(tag) };
    const popup = makeNode('dialog', { className: 'popup' });
    popup.ownerDocument = doc;
    const list = makeNode('div', { className: 'persona-list avatars_inline avatars_multiline' });
    list.ownerDocument = doc;
    popup.appendChild(list);

    const av1 = makeNode('div', { className: 'avatar interactable', dataset: { type: 'persona', pid: 'u1.png', result: '100' }, title: '[Persona] 清砚' });
    const av2 = makeNode('div', { className: 'avatar interactable', dataset: { type: 'persona', pid: 'u2.png', result: '101' }, title: '[Persona] 吐司' });
    av1.ownerDocument = av2.ownerDocument = doc;
    list.appendChild(av1);
    list.appendChild(av2);

    let clicks = 0;
    av1.addEventListener('click', () => { clicks += 1; });

    const fakeCtx = {
        powerUserSettings: {
            personas: { 'u1.png': '清砚', 'u2.png': '吐司' },
            persona_descriptions: { 'u1.png': { title: '古风线' }, 'u2.png': { title: '' } },
        },
    };
    syncActiveLang('zh', { ignoreUrlOverride: true });
    assert.equal(enhanceNativePersonaSelectionPopups(popup, fakeCtx), 2);
    assert.equal(list.dataset.ytPersonaPopupNotes, '1');
    assert.equal(list.children[0].children[1].children[0].textContent, '古风线');
    assert.equal(list.children[0].children[1].children[1].textContent, '清砚');
    assert.equal(list.children[1].children[1].children[0].textContent, '吐司');
    assert.equal(list.children[1].children[1].classList.contains('is-name-only'), true);

    for (const fn of list.children[0].children[1].listeners.get('click') || []) fn({ stopPropagation() {} });
    assert.equal(clicks, 1);

    // Cross-plugin idempotency: already stamped by Persona Studio or Bookshelf -> 0
    assert.equal(enhanceNativePersonaSelectionPopups(popup, fakeCtx), 0);
});
