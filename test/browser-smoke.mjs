/**
 * Bookshelf (yantai-bookshelf) · Zero-dependency Headless Chrome Bilingual & Layout Smoke Test (~4s)
 *
 * Verifies in real Chromium/Blink:
 * 1. Zero runtime JS errors or missing asset 404s.
 * 2. Desktop EN (`1440x900`, Vanilla Dark Lite theme):
 *    - Bookshelf mounts on `#chat` replacing `.welcomePanel`
 *    - Prominent Settings button (`.jd-standalone-settings`) is visible in toolbar alongside `ST Home`
 *    - Long English character names wrap cleanly to 2 lines with equal row card heights
 *    - Chat Archives modal displays previews, counts, timestamps, and controls in clean English
 *    - Bookshelf Settings dialog switches `1:1 Square` / `3:4 Portrait`, displays Language switcher & GitHub link
 *    - Organize mode activates sticky organizer bar & multi-select controls
 *    - ZERO leaked CJK characters in visible UI (except intentional `Language / 语言` and `简体中文` picker)
 *    - ZERO horizontal overflow
 * 3. Mobile EN (`390x844`):
 *    - 2-column portrait grid, Settings visible, compact icon-only `ST Home` under 480px
 *    - ZERO horizontal overflow, ZERO leaked CJK characters
 * 4. Live Language Switch (`en -> zh -> en`):
 *    - Updates toolbar, Extensions drawer, Extensions menu, and open Settings dialog live with zero reload
 * 5. Companion (`st-mate`) Interop & Modal Mode:
 *    - When `st-mate` is registered in `Symbol.for('yantai.control.registry.v1')`, `.jd-standalone-settings`
 *      yields on the home screen (`hidden === true`) so Mate's frameless Settings button stays clean and sole
 *    - Modal mode (`openShelf` during active chat) renders the clean frameless Settings button
 * 6. Desktop ZH (`1440x900`, `?jdb_lang=zh`):
 *    - 100% Chinese UI preserved with 22px single-line card headings
 *
 * Optional: pass `--screenshots=<dir>` to save 2x Retina PNG captures for README & visual inspection.
 */

import assert from 'node:assert/strict';
import { BOOKSHELF_VERSION } from '../versions.js';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PLUGIN_ROOT = path.resolve(__dirname, '..');

const MIME_TYPES = Object.freeze({
    '.html': 'text/html; charset=utf-8',
    '.js': 'application/javascript; charset=utf-8',
    '.mjs': 'application/javascript; charset=utf-8',
    '.css': 'text/css; charset=utf-8',
    '.json': 'application/json; charset=utf-8',
    '.svg': 'image/svg+xml; charset=utf-8',
});

function parseScreenshotArg() {
    const arg = process.argv.find(a => a.startsWith('--screenshots='));
    return arg ? path.resolve(arg.slice('--screenshots='.length)) : '';
}

function findBrowserExecutable() {
    const envBin = process.env.STM_SMOKE_CHROME || process.env.CHROME_PATH || '';
    const candidates = [
        envBin,
        'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
        'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
        'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
        'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
        '/usr/bin/google-chrome',
        '/usr/bin/chromium',
        '/usr/bin/chromium-browser',
        '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    ].filter(Boolean);
    for (const p of candidates) {
        try {
            if (fs.existsSync(p)) return p;
        } catch {
            // ignore
        }
    }
    return '';
}

function buildPortraitSvg(key) {
    const themes = {
        'elena.png': { bg1: '#1c2434', bg2: '#394b63', accent: '#d8b47c', glow: '#7ca2c8', motif: 'spire', monogram: 'ER' },
        'seraphina.png': { bg1: '#231c30', bg2: '#46335c', accent: '#e3c088', glow: '#9f82c9', motif: 'moon', monogram: 'SV' },
        'julian.png': { bg1: '#1d2722', bg2: '#364d42', accent: '#d4a36a', glow: '#78a38d', motif: 'lantern', monogram: 'JM' },
        'kaelen.png': { bg1: '#2b1e1c', bg2: '#5c3b34', accent: '#e6b88a', glow: '#c47b60', motif: 'ember', monogram: 'KV' },
        'lyra.png': { bg1: '#19262e', bg2: '#2f5260', accent: '#e8d0a0', glow: '#7ec4cf', motif: 'stars', monogram: 'LN' },
        'alchemist.png': { bg1: '#242019', bg2: '#4f422f', accent: '#e2be76', glow: '#b89452', motif: 'rings', monogram: 'CA' },
        'marcus.png': { bg1: '#1f232b', bg2: '#3d4554', accent: '#c9b38c', glow: '#8b99b0', motif: 'arch', monogram: 'MV' },
    };
    const p = themes[key] || themes['elena.png'];
    return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 600 800" width="600" height="800">
  <defs>
    <linearGradient id="bg" x1="0" y1="0" x2="0.8" y2="1">
      <stop offset="0%" stop-color="${p.bg1}"/>
      <stop offset="100%" stop-color="${p.bg2}"/>
    </linearGradient>
    <radialGradient id="halo" cx="50%" cy="32%" r="48%">
      <stop offset="0%" stop-color="${p.glow}" stop-opacity="0.42"/>
      <stop offset="100%" stop-color="${p.bg1}" stop-opacity="0"/>
    </radialGradient>
    <linearGradient id="vignette" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0%" stop-color="#000" stop-opacity="0.06"/>
      <stop offset="68%" stop-color="#000" stop-opacity="0.04"/>
      <stop offset="100%" stop-color="#000" stop-opacity="0.48"/>
    </linearGradient>
  </defs>
  <rect width="600" height="800" fill="url(#bg)"/>
  <rect width="600" height="800" fill="url(#halo)"/>
  <circle cx="300" cy="260" r="158" fill="none" stroke="${p.accent}" stroke-opacity="0.28" stroke-width="1.5"/>
  <circle cx="300" cy="260" r="126" fill="none" stroke="${p.accent}" stroke-opacity="0.16" stroke-width="1"/>
  <path d="M160 660 C175 495 235 430 300 430 C365 430 425 495 440 660 L440 800 L160 800 Z" fill="#101318" fill-opacity="0.62"/>
  <circle cx="300" cy="295" r="82" fill="#141821" fill-opacity="0.68" stroke="${p.accent}" stroke-opacity="0.35" stroke-width="1.5"/>
  <path d="M232 458 Q300 508 368 458" fill="none" stroke="${p.accent}" stroke-opacity="0.5" stroke-width="2"/>
  <circle cx="132" cy="148" r="2.5" fill="${p.accent}" fill-opacity="0.7"/>
  <circle cx="478" cy="186" r="3" fill="${p.accent}" fill-opacity="0.55"/>
  <circle cx="442" cy="112" r="2" fill="#fff" fill-opacity="0.45"/>
  <circle cx="176" cy="212" r="1.8" fill="#fff" fill-opacity="0.4"/>
  <text x="300" y="314" text-anchor="middle" font-family="Georgia, serif" font-size="52" letter-spacing="6" fill="${p.accent}" fill-opacity="0.88">${p.monogram}</text>
  <rect width="600" height="800" fill="url(#vignette)"/>
</svg>`;
}

function buildHarnessHtml({ hostLang = 'en', theme = 'dark' } = {}) {
    const isLight = theme === 'light';
    const now = Date.now();
    const chars = hostLang === 'zh'
        ? [
            { name: '沈清秋', avatar: 'elena.png', date_last_chat: now - 18 * 60 * 1000, date_added: now - 10 * 86400000, fav: true },
            { name: '林知夏', avatar: 'seraphina.png', date_last_chat: now - 3 * 3600000, date_added: now - 8 * 86400000, fav: true },
            { name: '陆宴之', avatar: 'julian.png', date_last_chat: now - 2 * 86400000, date_added: now - 6 * 86400000, fav: false },
            { name: '顾长风', avatar: 'kaelen.png', date_last_chat: now - 5 * 86400000, date_added: now - 4 * 86400000, fav: false },
            { name: '江晚照', avatar: 'lyra.png', date_last_chat: 0, date_added: now - 2 * 86400000, fav: false },
        ]
        : [
            { name: 'Commander Elena Rostova — Iron Spire', avatar: 'elena.png', date_last_chat: now - 18 * 60 * 1000, date_added: now - 12 * 86400000, fav: true },
            { name: 'Seraphina Vance, Arcane Archivist', avatar: 'seraphina.png', date_last_chat: now - 3 * 3600000, date_added: now - 10 * 86400000, fav: true },
            { name: 'Dr. Julian Mercer', avatar: 'julian.png', date_last_chat: now - 2 * 86400000, date_added: now - 8 * 86400000, fav: false },
            { name: 'Kaelen of the Ashen Vale', avatar: 'kaelen.png', date_last_chat: now - 5 * 86400000, date_added: now - 6 * 86400000, fav: false },
            { name: 'Lyra', avatar: 'lyra.png', date_last_chat: now - 9 * 86400000, date_added: now - 4 * 86400000, fav: true },
            { name: 'The Clockwork Alchemist of Bellwether', avatar: 'alchemist.png', date_last_chat: 0, date_added: now - 2 * 86400000, fav: false },
            { name: 'Marcus Vale', avatar: 'marcus.png', date_last_chat: now - 14 * 86400000, date_added: now - 1 * 86400000, fav: false },
        ];
    const tags = hostLang === 'zh'
        ? [{ id: '1', name: '古风' }, { id: '2', name: '慢热' }, { id: '3', name: '悬疑' }]
        : [{ id: '1', name: 'Fantasy' }, { id: '2', name: 'Slow Burn' }, { id: '3', name: 'Mystery' }, { id: '4', name: 'Sci-Fi' }];
    const tagMap = {
        'elena.png': ['4', '2'],
        'seraphina.png': ['1', '3'],
        'julian.png': ['3'],
        'kaelen.png': ['1', '2'],
        'lyra.png': ['1'],
        'alchemist.png': ['1', '3'],
        'marcus.png': ['4'],
    };

    return `<!DOCTYPE html>
<html lang="${hostLang}">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>Bookshelf Smoke Harness</title>
  <link rel="stylesheet" href="/scripts/extensions/third-party/yantai-bookshelf/style.css">
  <style>
    :root {
      --SmartThemeBodyColor: ${isLight ? '#23201c' : 'rgb(220, 220, 210)'};
      --SmartThemeEmColor: ${isLight ? '#6e665c' : 'rgb(145, 145, 145)'};
      --SmartThemeUnderlineColor: ${isLight ? '#8a6b43' : 'rgb(206, 174, 122)'};
      --SmartThemeBlurTintColor: ${isLight ? 'rgba(248, 245, 240, 0.98)' : 'rgba(23, 23, 23, 0.96)'};
      --SmartThemeBorderColor: ${isLight ? 'rgba(216, 210, 200, 1)' : 'rgba(0, 0, 0, 1)'};
      --SmartThemeChatTintColor: ${isLight ? 'rgba(238, 233, 225, 0.9)' : 'rgba(34, 34, 34, 0.9)'};
      --mainFontFamily: ${hostLang === 'zh' ? '"Noto Serif SC", "Songti SC", Georgia, serif' : '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif'};
    }
    * { box-sizing: border-box; }
    html, body {
      margin: 0;
      padding: 0;
      width: 100%;
      height: 100%;
      background: ${isLight ? '#f3efe8' : '#121212'};
      color: var(--SmartThemeBodyColor);
      font-family: var(--mainFontFamily);
      overflow-x: hidden;
    }
    #sheld {
      width: 100%;
      height: 100vh;
      display: flex;
      flex-direction: column;
    }
    #chat {
      flex: 1 1 auto;
      min-height: 0;
      overflow-y: auto;
      display: flex;
      flex-direction: column;
    }
    #form_sheld {
      height: 52px;
      border-top: 1px solid #333;
      background: #1c1c1c;
      display: flex;
      align-items: center;
      padding: 0 16px;
      font-size: 13px;
      color: #888;
    }
    .welcomePanel {
      padding: 40px;
      text-align: center;
    }
    .welcomeShortcuts { display: flex; gap: 8px; justify-content: center; margin-top: 12px; }
    .menu_button {
      display: inline-flex; align-items: center; gap: 6px; padding: 6px 10px;
      border: 1px solid rgba(180,180,180,.28); border-radius: 5px;
      background: rgba(255,255,255,.06); color: inherit; cursor: pointer; font-size: 13px;
    }
    #extensions_settings2, #extensionsMenu {
      position: fixed; left: -9999px; top: 0; width: 320px;
    }
    .inline-drawer-header { display: flex; justify-content: space-between; align-items: center; padding: 6px 8px; cursor: pointer; }
    .checkbox_label { display: flex; align-items: center; gap: 8px; margin: 6px 0; font-size: 13px; }
  </style>
</head>
<body>
  <div id="sheld">
    <div id="chat">
      <div class="welcomePanel">
        <div class="welcomeHeader">Welcome to SillyTavern</div>
        <div class="welcomeShortcuts"></div>
      </div>
    </div>
    <div id="form_sheld">Message input disabled on welcome screen</div>
  </div>
  <div id="extensions_settings2"></div>
  <div id="extensionsMenu"></div>
  <button id="character_import_button" type="button" hidden></button>

  <script>
    localStorage.setItem('language', ${JSON.stringify(hostLang)});
    window.__jdbErrors = [];
    window.__jdbToasts = [];
    window.addEventListener('error', (e) => window.__jdbErrors.push('error: ' + (e.message || String(e))));
    window.addEventListener('unhandledrejection', (e) => window.__jdbErrors.push('rejection: ' + (e.reason?.message || String(e.reason))));
    window.toastr = {
      info(m, title) { window.__jdbToasts.push({ type: 'info', m, title }); },
      success(m, title) { window.__jdbToasts.push({ type: 'success', m, title }); },
      warning(m, title) { window.__jdbToasts.push({ type: 'warning', m, title }); },
      error(m, title) { window.__jdbToasts.push({ type: 'error', m, title }); },
    };

    const listeners = new Map();
    const mockCtx = {
      characterId: undefined,
      groupId: null,
      chat: [],
      characters: ${JSON.stringify(chars)},
      groups: [
        { id: 'grp_tavern', name: ${JSON.stringify(hostLang === 'zh' ? '夜雨小馆' : 'The Lantern & Compass')}, chats: ['grp_chat_1', 'grp_chat_2'], date_last_chat: ${now - 4 * 3600000}, date_added: ${now - 7 * 86400000}, fav: false },
      ],
      tags: ${JSON.stringify(tags)},
      tagMap: ${JSON.stringify(tagMap)},
      extensionSettings: {
        jingdu_bookshelf: {
          enabled: true,
          hideHomeComposer: true,
          pinned: ['char:elena.png'],
          favorites: { 'char:elena.png': true, 'char:seraphina.png': true },
          aliases: {
            '["char:elena.png","Elena - 2026-12-20@19h15m"]': ${JSON.stringify(hostLang === 'zh' ? '星台夜谈 · 支线二' : 'Observatory Rooftop · Storm Route')},
          },
          organizer: {
            folders: [
              { id: 'folder:f1', name: ${JSON.stringify(hostLang === 'zh' ? '常玩主线' : 'Active Stories')} },
              { id: 'folder:f2', name: ${JSON.stringify(hostLang === 'zh' ? '奇幻世界' : 'Fantasy Worlds')} },
            ],
            assignments: {
              'char:elena.png': 'folder:f1',
              'char:seraphina.png': 'folder:f2',
            },
          },
        },
      },
      accountStorage: { getItem: () => null },
      getRequestHeaders: () => ({ 'Content-Type': 'application/json' }),
      getCurrentChatId: () => '',
      saveSettingsDebounced: () => {},
      selectCharacterById: async (idx) => { mockCtx.characterId = idx; },
      openCharacterChat: async () => {},
      openGroupChat: async () => {},
      eventTypes: {
        APP_READY: 'app_ready',
        CHAT_CHANGED: 'chat_changed',
        CHARACTER_EDITED: 'character_edited',
        CHARACTERS_IMPORTED: 'characters_imported',
        CHARACTER_DELETED: 'character_deleted',
        CHARACTER_DUPLICATED: 'character_duplicated',
        CHAT_DELETED: 'chat_deleted',
        GROUP_CHAT_DELETED: 'group_chat_deleted',
        CHAT_RENAMED: 'chat_renamed',
        CHAT_CREATED: 'chat_created',
        SETTINGS_UPDATED: 'settings_updated',
      },
      eventSource: {
        on(evt, fn) {
          if (!listeners.has(evt)) listeners.set(evt, new Set());
          listeners.get(evt).add(fn);
        },
        removeListener(evt, fn) { listeners.get(evt)?.delete(fn); },
        off(evt, fn) { listeners.get(evt)?.delete(fn); },
        emit(evt, ...args) { for (const fn of listeners.get(evt) || []) fn(...args); },
      },
    };
    window.SillyTavern = { getContext: () => mockCtx };
    window.__mockCtx = mockCtx;
  </script>
  <script type="module" src="/scripts/extensions/third-party/yantai-bookshelf/index.js"></script>
</body>
</html>`;
}

function startMockServer() {
    const missingAssets = [];
    const now = Date.now();
    const chatsByAvatar = {
        'elena.png': [
            {
                file_name: 'Elena - 2026-12-20@19h15m.jsonl',
                last_mes: now - 18 * 60 * 1000,
                chat_items: 84,
                file_size: '142 KB',
                mes: 'Rain drummed against the iron shutters as Commander Rostova unrolled the battered sector chart across the brass console. "If the relay goes dark before dawn, we hold the ridge alone."',
            },
            {
                file_name: 'Elena - Branch #2.jsonl',
                last_mes: now - 26 * 3600000,
                chat_items: 42,
                file_size: '78 KB',
                mes: 'She paused by the northern battlement, watching the signal flares dissolve into low winter fog before turning back with a faint, reluctant smile.',
            },
            {
                file_name: 'Commander Elena Rostova — Iron Spire - 2026-12-10@11h05m.jsonl',
                last_mes: now - 9 * 86400000,
                chat_items: 19,
                file_size: '34 KB',
                mes: 'First briefing inside the Iron Spire command hall. Lantern smoke curled toward the vaulted ceiling while the courier waited for orders.',
            },
        ],
        'seraphina.png': [
            {
                file_name: 'Seraphina - 2026-12-20@14h10m.jsonl',
                last_mes: now - 3 * 3600000,
                chat_items: 51,
                file_size: '96 KB',
                mes: 'Candles flickered along the mahogany gallery as Seraphina lifted the wax seal from the forbidden index.',
            },
            {
                file_name: 'Seraphina - 2026-12-12@21h40m.jsonl',
                last_mes: now - 7 * 86400000,
                chat_items: 16,
                file_size: '28 KB',
                mes: 'Late-night tea among stacked grimoires while thunder rolled across the observatory dome.',
            },
        ],
        'julian.png': [
            {
                file_name: 'Julian - 2026-12-18@22h30m.jsonl',
                last_mes: now - 2 * 86400000,
                chat_items: 27,
                file_size: '52 KB',
                mes: 'The clinic smelled of cedarwood and rain; Julian set down his fountain pen and looked over his spectacles.',
            },
        ],
        'kaelen.png': [
            { file_name: 'Kaelen - 2026-12-15@16h00m.jsonl', last_mes: now - 5 * 86400000, chat_items: 33, file_size: '61 KB', mes: 'Embers drifted over the canyon camp as Kaelen sharpened his blade in silence.' },
            { file_name: 'Kaelen - 2026-12-08@09h20m.jsonl', last_mes: now - 12 * 86400000, chat_items: 11, file_size: '21 KB', mes: 'Dawn broke pale over the obsidian trail.' },
            { file_name: 'Kaelen - Branch #1.jsonl', last_mes: now - 13 * 86400000, chat_items: 14, file_size: '24 KB', mes: 'An alternate crossing at the silver ford.' },
            { file_name: 'Kaelen - 2026-12-01@20h00m.jsonl', last_mes: now - 19 * 86400000, chat_items: 9, file_size: '16 KB', mes: 'First meeting at the border outpost.' },
        ],
        'lyra.png': [
            { file_name: 'Lyra - 2026-12-11@18h45m.jsonl', last_mes: now - 9 * 86400000, chat_items: 22, file_size: '41 KB', mes: 'Starlight spilled across the harbor pier as Lyra tuned her lute.' },
        ],
        'alchemist.png': [],
        'marcus.png': [
            { file_name: 'Marcus - 2026-12-06@10h00m.jsonl', last_mes: now - 14 * 86400000, chat_items: 8, file_size: '15 KB', mes: 'The orbital elevator hummed softly beneath the observation deck.' },
        ],
    };

    const server = http.createServer((req, res) => {
        const parsed = new URL(req.url || '/', 'http://127.0.0.1');
        const pathname = decodeURIComponent(parsed.pathname);

        if (pathname === '/' || pathname === '/smoke.html') {
            const hostLang = parsed.searchParams.get('host_lang') || 'en';
            const theme = parsed.searchParams.get('theme') || 'dark';
            res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
            res.end(buildHarnessHtml({ hostLang, theme }));
            return;
        }

        if (pathname.startsWith('/scripts/extensions/third-party/yantai-bookshelf/')) {
            const rel = pathname.slice('/scripts/extensions/third-party/yantai-bookshelf/'.length);
            const abs = path.resolve(PLUGIN_ROOT, rel);
            if (!abs.startsWith(PLUGIN_ROOT) || !fs.existsSync(abs) || fs.statSync(abs).isDirectory()) {
                missingAssets.push(pathname);
                res.writeHead(404);
                res.end('Not found');
                return;
            }
            const ext = path.extname(abs).toLowerCase();
            res.writeHead(200, { 'Content-Type': MIME_TYPES[ext] || 'application/octet-stream' });
            fs.createReadStream(abs).pipe(res);
            return;
        }

        if (pathname.startsWith('/characters/') || pathname.startsWith('/user/images/_yantai_covers/')) {
            const file = path.basename(pathname);
            res.writeHead(200, { 'Content-Type': 'image/svg+xml; charset=utf-8' });
            res.end(buildPortraitSvg(file));
            return;
        }

        if (pathname === '/api/images/upload' && req.method === 'POST') {
            let body = '';
            req.on('data', chunk => { body += chunk; });
            req.on('end', () => {
                let parsedBody = {};
                try { parsedBody = JSON.parse(body || '{}'); } catch {}
                const fname = String(parsedBody.filename || 'alt') + '.' + String(parsedBody.format || 'png');
                res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
                res.end(JSON.stringify({ path: `/user/images/_yantai_covers/${fname}` }));
            });
            return;
        }

        if (pathname === '/api/images/delete' && req.method === 'POST') {
            res.writeHead(200);
            res.end('OK');
            return;
        }

        if (pathname === '/api/characters/chats' && req.method === 'POST') {
            let body = '';
            req.on('data', chunk => { body += chunk; });
            req.on('end', () => {
                let parsedBody = {};
                try { parsedBody = JSON.parse(body || '{}'); } catch {}
                const rows = chatsByAvatar[parsedBody.avatar_url] || [];
                const payload = parsedBody.simple
                    ? rows.map(r => ({ file_name: r.file_name, last_mes: r.last_mes }))
                    : rows;
                res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
                res.end(JSON.stringify(payload));
            });
            return;
        }

        if (pathname === '/api/chats/search' && req.method === 'POST') {
            res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
            res.end(JSON.stringify([
                { file_name: 'grp_chat_1.jsonl', last_mes: now - 4 * 3600000, chat_items: 35, file_size: '64 KB', mes: 'Warm hearthlight greeted everyone at the Lantern & Compass.' },
                { file_name: 'grp_chat_2.jsonl', last_mes: now - 3 * 86400000, chat_items: 12, file_size: '22 KB', mes: 'A storm pinned the travelers indoors overnight.' },
            ]));
            return;
        }

        if (pathname === '/script.js') {
            res.writeHead(200, { 'Content-Type': 'application/javascript; charset=utf-8' });
            res.end(`export const is_send_press = false; export const isChatSaving = false; export function setActiveCharacter() {} export function setActiveGroup() {} export async function saveSettings() {}`);
            return;
        }
        if (pathname === '/scripts/welcome-screen.js') {
            res.writeHead(200, { 'Content-Type': 'application/javascript; charset=utf-8' });
            res.end(`export async function openPermanentAssistantChat() {} export async function openWelcomeScreen() {}`);
            return;
        }
        if (pathname === '/scripts/group-chats.js') {
            res.writeHead(200, { 'Content-Type': 'application/javascript; charset=utf-8' });
            res.end(`export const is_group_generating = false; export async function openGroupById() {}`);
            return;
        }
        if (pathname === '/scripts/world-info.js') {
            res.writeHead(200, { 'Content-Type': 'application/javascript; charset=utf-8' });
            res.end(`export const world_names = [];`);
            return;
        }
        if (pathname === '/favicon.ico') {
            res.writeHead(204);
            res.end();
            return;
        }

        missingAssets.push(pathname);
        res.writeHead(404);
        res.end('Not found');
    });

    return new Promise((resolve, reject) => {
        server.on('error', reject);
        server.listen(0, '127.0.0.1', () => {
            const addr = server.address();
            resolve({
                baseUrl: `http://127.0.0.1:${addr.port}`,
                missingAssets,
                close: () => new Promise(r => server.close(() => r())),
            });
        });
    });
}

async function launchHeadlessBrowser(chromePath, userDataDir) {
    const args = [
        '--headless=new',
        '--disable-gpu',
        '--no-first-run',
        '--no-default-browser-check',
        '--disable-extensions',
        '--disable-background-networking',
        '--remote-debugging-port=0',
        `--user-data-dir=${userDataDir}`,
        'about:blank',
    ];
    const proc = spawn(chromePath, args, { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
    const wsUrl = await new Promise((resolve, reject) => {
        let stderrBuf = '';
        const timer = setTimeout(() => reject(new Error(`Chrome startup timeout (10s). stderr: ${stderrBuf.slice(-400)}`)), 10000);
        proc.stderr.on('data', chunk => {
            stderrBuf += chunk.toString('utf8');
            const m = stderrBuf.match(/DevTools listening on (ws:\/\/[^\s]+)/);
            if (m) { clearTimeout(timer); resolve(m[1]); }
        });
        proc.once('exit', code => { clearTimeout(timer); reject(new Error(`Chrome exited early (code=${code}). stderr: ${stderrBuf.slice(-400)}`)); });
    });
    const httpDebugOrigin = wsUrl.replace(/^ws:/, 'http:').replace(/\/devtools\/browser\/.*$/, '');
    const listRes = await fetch(`${httpDebugOrigin}/json/list`);
    const targets = await listRes.json();
    const pageTarget = targets.find(t => t.type === 'page' && t.webSocketDebuggerUrl);
    if (!pageTarget) throw new Error('No headless Page Target found');
    return { proc, pageWsUrl: pageTarget.webSocketDebuggerUrl };
}

async function createCdpClient(wsUrl) {
    const ws = new WebSocket(wsUrl);
    await new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error('CDP WebSocket timeout')), 6000);
        ws.addEventListener('open', () => { clearTimeout(timer); resolve(); });
        ws.addEventListener('error', err => { clearTimeout(timer); reject(err); });
    });

    let nextId = 0;
    const pending = new Map();
    ws.addEventListener('message', evt => {
        const msg = JSON.parse(String(evt.data));
        if (msg.id && pending.has(msg.id)) {
            const { resolve, reject, timer } = pending.get(msg.id);
            clearTimeout(timer);
            pending.delete(msg.id);
            if (msg.error) reject(new Error(`CDP ${msg.error.code}: ${msg.error.message}`));
            else resolve(msg.result);
        }
    });

    const send = (method, params = {}, timeoutMs = 6000) =>
        new Promise((resolve, reject) => {
            const id = ++nextId;
            const timer = setTimeout(() => { pending.delete(id); reject(new Error(`CDP timeout (${timeoutMs}ms): ${method}`)); }, timeoutMs);
            pending.set(id, { resolve, reject, timer });
            ws.send(JSON.stringify({ id, method, params }));
        });

    const evalJson = async expression => {
        const res = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
        if (res.exceptionDetails) {
            throw new Error(`Page eval error: ${res.exceptionDetails.exception?.description || res.exceptionDetails.text}`);
        }
        return res.result?.value;
    };

    const navigateAndWait = async (targetUrl, waitExpr = 'Boolean(document.querySelector(".jd-bookshelf .jd-story-card"))') => {
        await send('Page.navigate', { url: targetUrl });
        const deadline = Date.now() + 8000;
        while (Date.now() < deadline) {
            const ready = await evalJson(waitExpr).catch(() => false);
            if (ready) {
                await new Promise(r => setTimeout(r, 220));
                return;
            }
            await new Promise(r => setTimeout(r, 80));
        }
        throw new Error(`Timed out waiting for ${waitExpr} at ${targetUrl}`);
    };

    const capturePng = async (filePath) => {
        const { data } = await send('Page.captureScreenshot', { format: 'png', fromSurface: true }, 8000);
        fs.mkdirSync(path.dirname(filePath), { recursive: true });
        fs.writeFileSync(filePath, Buffer.from(data, 'base64'));
    };

    return { send, evalJson, navigateAndWait, capturePng, close: () => ws.close() };
}

function assertNoCjkLeaks(text, contextLabel) {
    // Allow intentional bilingual language selector labels only.
    const cleaned = String(text || '')
        .replace(/Language\s*\/\s*语言/g, '')
        .replace(/简体中文/g, '');
    const m = cleaned.match(/[\u4e00-\u9fff]+/g);
    assert.equal(m, null, `[${contextLabel}] Leaked CJK text in English mode: ${JSON.stringify(m)}`);
}

async function run() {
    const chromePath = findBrowserExecutable();
    if (!chromePath) {
        console.log('SKIP: No Chrome/Edge executable found for headless smoke test.');
        process.exit(0);
    }

    const screenshotDir = parseScreenshotArg();
    const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'jdb-smoke-'));
    const server = await startMockServer();
    let browser;
    let cdp;

    try {
        browser = await launchHeadlessBrowser(chromePath, userDataDir);
        cdp = await createCdpClient(browser.pageWsUrl);
        await cdp.send('Page.enable');
        await cdp.send('Runtime.enable');

        // === 1. Desktop EN (1440x900, Vanilla Dark Lite) ===
        await cdp.send('Emulation.setDeviceMetricsOverride', {
            width: 1440, height: 900, deviceScaleFactor: screenshotDir ? 2 : 1, mobile: false,
        });
        await cdp.navigateAndWait(`${server.baseUrl}/smoke.html?host_lang=en&jdb_lang=en`);

        // Wait for lazy chat counts to populate
        await new Promise(r => setTimeout(r, 350));

        const desktopEn = await cdp.evalJson(`(() => {
            const shelf = document.querySelector('.jd-bookshelf');
            const settingsBtn = shelf.querySelector('.jd-standalone-settings');
            const nativeHomeBtn = shelf.querySelector('.jd-native-home');
            const cards = [...shelf.querySelectorAll('.jd-story-card')];
            const firstRow = cards.slice(0, 4).map(c => Math.round(c.getBoundingClientRect().height));
            const h3Style = getComputedStyle(cards[0].querySelector('h3'));
            return {
                errors: window.__jdbErrors,
                langAttr: shelf.dataset.jdLang,
                htmlLangAttr: document.documentElement.dataset.jdLang,
                overflow: document.documentElement.scrollWidth > document.documentElement.clientWidth,
                settingsVisible: settingsBtn && !settingsBtn.hidden && settingsBtn.getBoundingClientRect().width > 40,
                settingsText: settingsBtn?.textContent?.trim(),
                nativeHomeText: nativeHomeBtn?.textContent?.trim(),
                cardCount: cards.length,
                firstRowHeights: firstRow,
                h3WhiteSpace: h3Style.whiteSpace,
                h3LineClamp: h3Style.webkitLineClamp,
                visibleText: shelf.innerText,
                drawerText: document.getElementById('jd-bookshelf-settings')?.textContent || '',
                menuText: document.getElementById('jd-bookshelf-open')?.textContent || '',
            };
        })()`);

        assert.deepEqual(desktopEn.errors, [], `JS errors: ${desktopEn.errors}`);
        assert.equal(desktopEn.langAttr, 'en');
        assert.equal(desktopEn.htmlLangAttr, 'en');
        assert.equal(desktopEn.overflow, false, 'Desktop EN must have zero horizontal overflow');
        assert.equal(desktopEn.settingsVisible, true, 'Settings button must be prominently visible');
        assert.equal(desktopEn.settingsText, 'Settings');
        assert.equal(desktopEn.nativeHomeText, 'ST Home');
        assert.equal(desktopEn.h3WhiteSpace, 'normal', 'EN card headings should allow 2-line wrap');
        assert.equal(desktopEn.h3LineClamp, '2', 'EN card headings should clamp at 2 lines');
        const heightSpread = Math.max(...desktopEn.firstRowHeights) - Math.min(...desktopEn.firstRowHeights);
        assert.ok(heightSpread <= 2, `Cards in first row must have equal height, got ${desktopEn.firstRowHeights}`);
        assertNoCjkLeaks(desktopEn.visibleText, 'Desktop EN shelf');
        assertNoCjkLeaks(desktopEn.drawerText, 'Desktop EN drawer');
        assertNoCjkLeaks(desktopEn.menuText, 'Desktop EN menu');

        if (screenshotDir) {
            await cdp.capturePng(path.join(screenshotDir, 'preview-gallery.png'));
        }

        // Open Chat Archives dialog for Commander Elena
        await cdp.evalJson(`document.querySelector('.jd-story-card[data-key="char:elena.png"] .jd-open-card').click()`);
        await new Promise(r => setTimeout(r, 300));
        const archivesEn = await cdp.evalJson(`(() => {
            const dlg = document.querySelector('.jd-archives-dialog[open]');
            return {
                open: Boolean(dlg),
                rowCount: dlg?.querySelectorAll('.jd-save-row').length || 0,
                text: dlg?.innerText || '',
                overflow: dlg ? dlg.scrollWidth > dlg.clientWidth + 2 : true,
            };
        })()`);
        assert.equal(archivesEn.open, true);
        assert.equal(archivesEn.rowCount, 3);
        assert.equal(archivesEn.overflow, false);
        assert.match(archivesEn.text, /3 chats/);
        assert.match(archivesEn.text, /Branch #2/);
        assert.match(archivesEn.text, /\+ New Chat/);
        assertNoCjkLeaks(archivesEn.text, 'Desktop EN archives dialog');

        if (screenshotDir) {
            await cdp.capturePng(path.join(screenshotDir, 'preview-archives.png'));
        }
        await cdp.evalJson(`document.querySelector('.jd-archives-dialog[open]')?.close()`);
        await new Promise(r => setTimeout(r, 100));

        // Open Bookshelf Settings dialog
        await cdp.evalJson(`document.querySelector('.jd-standalone-settings').click()`);
        await new Promise(r => setTimeout(r, 150));
        const settingsEn = await cdp.evalJson(`(() => {
            const dlg = document.querySelector('.jd-shelf-dialog[open]');
            const gh = dlg?.querySelector('.jd-github-link');
            return {
                open: Boolean(dlg),
                title: dlg?.querySelector('h2')?.textContent?.trim(),
                text: dlg?.innerText || '',
                ghHref: gh?.getAttribute('href'),
                ghText: gh?.textContent?.trim(),
            };
        })()`);
        assert.equal(settingsEn.open, true);
        assert.equal(settingsEn.title, 'Bookshelf Settings');
        assert.equal(settingsEn.ghHref, 'https://github.com/ayan-atelier/yantai-bookshelf');
        assert.equal(settingsEn.ghText, `v${BOOKSHELF_VERSION} · GitHub ↗`);
        assertNoCjkLeaks(settingsEn.text, 'Desktop EN settings dialog');

        if (screenshotDir) {
            await cdp.capturePng(path.join(screenshotDir, 'preview-settings.png'));
        }

        // Toggle 1:1 Square ratio live and back to 3:4
        await cdp.evalJson(`(() => {
            const btn = [...document.querySelectorAll('.jd-shelf-dialog[open] .jd-app-pill')].find(b => b.textContent.includes('1:1'));
            btn?.click();
        })()`);
        assert.equal(await cdp.evalJson(`document.querySelector('.jd-bookshelf').dataset.jdRatio`), '1:1');
        await cdp.evalJson(`(() => {
            const btn = [...document.querySelectorAll('.jd-shelf-dialog[open] .jd-app-pill')].find(b => b.textContent.includes('3:4'));
            btn?.click();
        })()`);
        assert.equal(await cdp.evalJson(`document.querySelector('.jd-bookshelf').dataset.jdRatio`), undefined);

        // === 2. Live Language Switch (en -> zh -> en) inside Settings dialog ===
        await cdp.evalJson(`document.querySelector('.jd-shelf-dialog[open] .jd-app-pill[data-lang-pref="zh"]')?.click()`);
        await new Promise(r => setTimeout(r, 120));
        const switchedZh = await cdp.evalJson(`(() => ({
            dlgTitle: document.querySelector('.jd-shelf-dialog[open] h2')?.textContent?.trim(),
            settingsBtn: document.querySelector('.jd-standalone-settings')?.textContent?.trim(),
            nativeHome: document.querySelector('.jd-native-home')?.textContent?.trim(),
            drawerTitle: document.querySelector('#jd-bookshelf-settings .inline-drawer-header b')?.textContent?.trim(),
            menuLabel: document.querySelector('#jd-bookshelf-open span')?.textContent?.trim(),
            htmlLang: document.documentElement.dataset.jdLang,
        }))()`);
        assert.equal(switchedZh.htmlLang, 'zh');
        assert.equal(switchedZh.dlgTitle, '角色书架设置');
        assert.equal(switchedZh.settingsBtn, '设置');
        assert.equal(switchedZh.nativeHome, '原版首页');
        assert.equal(switchedZh.drawerTitle, '砚台 · 角色书架');
        assert.equal(switchedZh.menuLabel, '角色书架');

        // Switch back to EN live
        await cdp.evalJson(`document.querySelector('.jd-shelf-dialog[open] .jd-app-pill[data-lang-pref="en"]')?.click()`);
        await new Promise(r => setTimeout(r, 120));
        const switchedBackEn = await cdp.evalJson(`(() => ({
            dlgTitle: document.querySelector('.jd-shelf-dialog[open] h2')?.textContent?.trim(),
            settingsBtn: document.querySelector('.jd-standalone-settings')?.textContent?.trim(),
            drawerTitle: document.querySelector('#jd-bookshelf-settings .inline-drawer-header b')?.textContent?.trim(),
            shelfText: document.querySelector('.jd-bookshelf')?.innerText || '',
        }))()`);
        assert.equal(switchedBackEn.dlgTitle, 'Bookshelf Settings');
        assert.equal(switchedBackEn.settingsBtn, 'Settings');
        assert.equal(switchedBackEn.drawerTitle, 'Bookshelf — Character Gallery');
        assertNoCjkLeaks(switchedBackEn.shelfText, 'Live switched back to EN');

        await cdp.evalJson(`document.querySelector('.jd-shelf-dialog[open]')?.close()`);

        // === 3. Organize mode ===
        await cdp.evalJson(`document.querySelector('.jd-organize').click()`);
        await cdp.evalJson(`document.querySelector('.jd-story-card[data-key="char:elena.png"] .jd-select-card').click()`);
        const orgState = await cdp.evalJson(`(() => {
            const bar = document.querySelector('.jd-organizer-bar');
            return {
                visible: bar && !bar.hidden,
                text: bar?.innerText || '',
                organizeText: document.querySelector('.jd-organize')?.textContent?.trim(),
            };
        })()`);
        assert.equal(orgState.visible, true);
        assert.equal(orgState.organizeText, 'Done');
        assert.match(orgState.text, /1 selected/);
        assert.match(orgState.text, /Delete \(1\)/);
        assertNoCjkLeaks(orgState.text, 'Organize bar EN');
        await cdp.evalJson(`document.querySelector('.jd-organize').click()`);

        // === 3b. Standalone Cover Gallery & Shuffle (zero dependency on st-mate) ===
        const galleryCheck = await cdp.evalJson(`(async () => {
            // Enable Cover gallery corner button via Settings dialog
            document.querySelector('.jd-standalone-settings').click();
            const checks = [...document.querySelectorAll('.jd-shelf-dialog[open] .jd-app-check')];
            const galToggle = checks.find(l => l.textContent.includes('Cover gallery'))?.querySelector('input');
            if (!galToggle) return { error: 'no gallery setting toggle' };
            galToggle.click();
            document.querySelector('.jd-shelf-dialog[open]')?.close();

            const galBtn = document.querySelector('.jd-story-card[data-key="char:elena.png"] .jd-gallery');
            if (!galBtn) return { error: 'no card gallery button' };
            galBtn.click();
            const dlg = document.querySelector('.jd-shelf-dialog[open]');
            const title = dlg?.querySelector('h2')?.textContent?.trim();
            const fileInput = dlg?.querySelector('input[type="file"]');
            const dt = new DataTransfer();
            const pngBytes = Uint8Array.from([137,80,78,71,13,10,26,10,0,0,0,13,73,72,68,82,0,0,0,1,0,0,0,1,8,2,0,0,0,144,119,83,222,0,0,0,12,73,68,65,84,8,215,99,248,15,0,0,1,1,0,5,24,212,235,0,0,0,0,73,69,78,68,174,66,96,130]);
            dt.items.add(new File([pngBytes], 'alt-elena.png', { type: 'image/png' }));
            fileInput.files = dt.files;
            fileInput.dispatchEvent(new Event('change'));
            await new Promise(r => setTimeout(r, 250));
            const tilesAfterUpload = dlg.querySelectorAll('.jd-gallery-tile').length;
            const randomChecked = dlg.querySelector('.jd-gallery-toggle input')?.checked;
            const cardImgSrcAfterUpload = document.querySelector('.jd-story-card[data-key="char:elena.png"] .jd-cover img')?.src || '';
            const modalText = dlg.innerText;
            // Remove alternate cover cleanly
            dlg.querySelector('.jd-gallery-del')?.click();
            await new Promise(r => setTimeout(r, 150));
            const tilesAfterDelete = dlg.querySelectorAll('.jd-gallery-tile').length;
            dlg.close();
            // Turn gallery button back off
            document.querySelector('.jd-standalone-settings').click();
            const checks2 = [...document.querySelectorAll('.jd-shelf-dialog[open] .jd-app-check')];
            checks2.find(l => l.textContent.includes('Cover gallery'))?.querySelector('input')?.click();
            document.querySelector('.jd-shelf-dialog[open]')?.close();
            return { title, tilesAfterUpload, randomChecked, cardImgSrcAfterUpload, tilesAfterDelete, modalText };
        })()`);
        assert.equal(galleryCheck.error, undefined, galleryCheck.error);
        assert.match(galleryCheck.title, /Cover Gallery/);
        assert.equal(galleryCheck.tilesAfterUpload, 2, 'Should show Original + uploaded Alt 1');
        assert.equal(galleryCheck.randomChecked, true, 'First upload auto-enables shuffle');
        assert.match(galleryCheck.cardImgSrcAfterUpload, /_yantai_covers/, 'Shelf card should immediately preview newly uploaded cover');
        assert.equal(galleryCheck.tilesAfterDelete, 1, 'Deleting alt cover should restore to 1 tile');
        assertNoCjkLeaks(galleryCheck.modalText, 'Cover Gallery modal EN');

        // === 4. Companion (st-mate) Interop + Modal Mode ===
        const mateInterop = await cdp.evalJson(`(async () => {
            const key = Symbol.for('yantai.control.registry.v1');
            window[key].modules.set('st-mate', { id: 'st-mate' });
            window.dispatchEvent(new CustomEvent('yantai:control:updated'));
            const btn = document.querySelector('.jd-standalone-settings');
            const enLabel = btn.textContent.trim();
            const enHidden = btn.hidden;
            const enWidth = btn.getBoundingClientRect().width;
            // Also check modal mode (during active chat)
            window.__mockCtx.characterId = 0;
            window.__mockCtx.eventSource.emit('chat_changed');
            await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
            document.getElementById('jd-bookshelf-open').click();
            const modalSettings = document.querySelector('.jd-shelf-wide .jd-standalone-settings');
            const modalVisible = Boolean(modalSettings && !modalSettings.hidden && modalSettings.getBoundingClientRect().width > 30);
            document.querySelector('.jd-shelf-wide[open]')?.close();
            window.__mockCtx.characterId = undefined;
            window.__mockCtx.eventSource.emit('chat_changed');
            await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
            window[key].modules.delete('st-mate');
            window.dispatchEvent(new CustomEvent('yantai:control:updated'));
            return { enLabel, enHidden, enWidth, modalVisible };
        })()`);
        assert.equal(mateInterop.enHidden, true, 'Home Settings button should yield when SillyTavern Mate is installed');
        assert.equal(mateInterop.modalVisible, true, 'Modal Bookshelf must still show frameless Settings button');

        // === 5. Mobile EN (390x844) ===
        await cdp.send('Emulation.setDeviceMetricsOverride', {
            width: 390, height: 844, deviceScaleFactor: screenshotDir ? 2 : 1, mobile: true,
        });
        await cdp.navigateAndWait(`${server.baseUrl}/smoke.html?host_lang=en&jdb_lang=en`);
        await new Promise(r => setTimeout(r, 300));
        const mobileEn = await cdp.evalJson(`(() => {
            const shelf = document.querySelector('.jd-bookshelf');
            const toolbar = shelf.querySelector('.jd-shelf-toolbar');
            const settingsBtn = shelf.querySelector('.jd-standalone-settings');
            const homeLabel = shelf.querySelector('.jd-native-home-label');
            const assistantCard = shelf.querySelector('.jd-assistant-card .jd-last-played');
            return {
                errors: window.__jdbErrors,
                docOverflow: document.documentElement.scrollWidth > document.documentElement.clientWidth,
                toolbarOverflow: toolbar.scrollWidth > toolbar.clientWidth + 1,
                settingsVisible: settingsBtn && !settingsBtn.hidden && settingsBtn.getBoundingClientRect().width > 40,
                homeLabelCollapsed: getComputedStyle(homeLabel).display === 'none',
                assistantFooterText: assistantCard?.textContent?.trim(),
                visibleText: shelf.innerText,
            };
        })()`);
        assert.deepEqual(mobileEn.errors, []);
        assert.equal(mobileEn.docOverflow, false, 'Mobile EN must have zero document horizontal overflow');
        assert.equal(mobileEn.toolbarOverflow, false, 'Mobile EN toolbar must have zero horizontal overflow');
        assert.equal(mobileEn.settingsVisible, true, 'Mobile EN Settings button must stay visible');
        assert.equal(mobileEn.homeLabelCollapsed, true, 'Mobile EN ST Home label should collapse cleanly to icon under 480px');
        assert.equal(mobileEn.assistantFooterText, 'Assistant');
        assertNoCjkLeaks(mobileEn.visibleText, 'Mobile EN shelf');

        if (screenshotDir) {
            await cdp.capturePng(path.join(screenshotDir, 'preview-mobile.png'));
        }

        // === 6. Desktop ZH (1440x900) — Zero Regression Check ===
        await cdp.send('Emulation.setDeviceMetricsOverride', {
            width: 1440, height: 900, deviceScaleFactor: 1, mobile: false,
        });
        await cdp.navigateAndWait(`${server.baseUrl}/smoke.html?host_lang=zh&jdb_lang=zh`);
        await new Promise(r => setTimeout(r, 250));
        const desktopZh = await cdp.evalJson(`(() => {
            const shelf = document.querySelector('.jd-bookshelf');
            const h3Style = getComputedStyle(shelf.querySelector('.jd-card-body h3'));
            return {
                errors: window.__jdbErrors,
                langAttr: shelf.dataset.jdLang,
                settingsText: shelf.querySelector('.jd-standalone-settings')?.textContent?.trim(),
                nativeHomeText: shelf.querySelector('.jd-native-home')?.textContent?.trim(),
                h3WhiteSpace: h3Style.whiteSpace,
                h3FontSize: h3Style.fontSize,
                drawerTitle: document.querySelector('#jd-bookshelf-settings .inline-drawer-header b')?.textContent?.trim(),
            };
        })()`);
        assert.deepEqual(desktopZh.errors, []);
        assert.equal(desktopZh.langAttr, 'zh');
        assert.equal(desktopZh.settingsText, '设置');
        assert.equal(desktopZh.nativeHomeText, '原版首页');
        assert.equal(desktopZh.h3WhiteSpace, 'nowrap', 'ZH card headings must preserve single-line nowrap');
        assert.equal(desktopZh.h3FontSize, '22px', 'ZH card headings must preserve 22px editorial size');
        assert.equal(desktopZh.drawerTitle, '砚台 · 角色书架');

        assert.deepEqual(server.missingAssets, [], `Missing assets (404): ${server.missingAssets}`);
        console.log('PASS: Bookshelf headless Chrome smoke test (Desktop EN, Archives, Settings, Live EN<->ZH, Organize, Mate Interop, Mobile EN 390px, Desktop ZH)');
    } finally {
        cdp?.close();
        try { browser?.proc?.kill(); } catch {}
        await server.close();
        try { fs.rmSync(userDataDir, { recursive: true, force: true }); } catch {}
    }
}

run().catch(err => {
    console.error('FAIL:', err);
    process.exit(1);
});
