<p align="right">
  <strong>English</strong> · <a href="./README_zh.md">简体中文</a>
</p>

# Bookshelf — Character Gallery

A clean, theme-aware **3:4 portrait & 1:1 square character card gallery** for SillyTavern's home screen — with custom folders, tag filters, chat archive previews, alternate cover galleries, and multi-select organizing.

> **100% local & non-destructive.** Bookshelf never modifies your character files or chat history unless you explicitly delete or replace an avatar, makes zero AI/API calls, and lets you switch back to SillyTavern's vanilla welcome screen in one click.

![Bookshelf Desktop Gallery](assets/preview-gallery.webp)

## Why Bookshelf?

SillyTavern's default character list works great for a handful of cards, but once your library grows past 30–300+ characters, finding a specific card, picking up an older chat branch, or grouping worlds together gets slow.

Bookshelf turns the empty welcome screen into a fast, visual gallery that automatically inherits your active SillyTavern theme colors and fonts — and opens as a modal overlay mid-chat whenever you want to switch characters.

## Features

- **Flexible Gallery Layout (`3:4 Portrait` or `1:1 Square`)**
  - Switch between `3:4 Portrait` and `1:1 Square` covers (great for Chub / square avatars), `Auto` or fixed `3–6` desktop columns, `2` or `3` mobile columns, corner radius, and minimal portrait-wall mode — all live from the toolbar **Settings** button.
  - Adapts automatically to your active SillyTavern UI theme (dark, light, or custom CSS themes).
- **Chat Archive Browser & Previews**
  - Click any character card to see all saved chats sorted by last played, with timestamps, message counts, file sizes, and clean 3-line message previews (HTML/thinking tags stripped).
  - Rename display labels (non-destructive aliases), start a `+ New Chat`, delete chats safely, or toggle **"Click card to resume latest chat directly"** in Settings.
- **Custom Folders, Tag Filters & Sorting**
  - Group characters into display-only folders (drag-and-drop on desktop, reorder folders anytime, or multi-select via **Organize** — long-press a card for 0.5s on mobile). Deleting a folder never touches your characters or chats.
  - Filter temporarily by native SillyTavern tags (including **Untagged**), **Favorites**, search by name/tag, and sort by *Recently played*, *Recently added*, *Oldest first*, *Most chats*, or *Name (A–Z)*.
- **Cover Framing & Alternate Cover Galleries**
  - Adjust each card's `object-position` focal point or replace the card avatar right from the shelf.
  - Upload multiple alternate portraits per character and shuffle covers on each home visit.
- **Built for Large Libraries**
  - Paginated rendering (20 or 40 cards per page), lazy chat counting via `IntersectionObserver`, and a local IndexedDB WebP thumbnail cache (`810×1080`) so 300–1,000+ high-res PNG cards stay smooth and light on mobile memory.
- **Safe Single & Batch Character Deletion**
  - Optionally deletes a character's **exclusive** primary lorebook while automatically protecting any lorebook shared with other characters or active globally.
- **Bilingual UI (English & 简体中文)**
  - Automatically follows your SillyTavern language setting, with an instant live switcher inside Settings and the Extensions drawer.

## Screenshots

### 1:1 Square Grid & Flexible Layouts
Switch live between `3:4 Portrait` and `1:1 Square` covers (ideal for square avatars from Chub or JanitorAI), `3–6` desktop columns, corner radius, and clean portrait-wall mode:

![Bookshelf 1:1 Square Gallery](assets/preview-square.webp)

### Chat Archive Browser
Browse every saved chat for a character with readable 3-line previews, custom display aliases, branch badges, and one-click `+ New Chat`:

![Bookshelf Chat Archive Dialog](assets/preview-archives.webp)

### Multi-Cover Gallery & Shuffle
Upload alternate portraits per character, adjust each cover's focal point live, and shuffle covers automatically whenever you return home:

![Bookshelf Cover Gallery Modal](assets/preview-gallery-modal.webp)

### Live Layout & Appearance Settings
Adjust columns, `3:4` vs `1:1` covers, corner buttons, card metadata, direct-resume behavior, and language with live preview:

![Bookshelf Settings Dialog](assets/preview-settings.webp)

### Mobile Ready
Clean 2-column (or compact 3-column) touch layout with zero horizontal overflow:

<p align="center">
  <img src="assets/preview-mobile.webp" alt="Bookshelf Mobile Layout" width="340" />
</p>

## Installation

**Requirements:** SillyTavern `1.14.0` or newer. Pure frontend extension — no server plugin required.

### Option 1: SillyTavern Extensions Menu (Recommended)
1. Open SillyTavern → **Extensions** (stacked blocks icon) → **Install extension**.
2. Paste the repository URL:
   ```text
   https://github.com/ayan-atelier/yantai-bookshelf
   ```
3. Leave branch/tag blank and click **Install**, then reload SillyTavern.

### Option 2: Git Clone
Clone into your SillyTavern `public/scripts/extensions/third-party/` folder:
```bash
git clone https://github.com/ayan-atelier/yantai-bookshelf.git
```

## Quick Tips

- **Return to Vanilla Home anytime:** Click **ST Home** (or the home icon on narrow phones) in the top-right toolbar. A **Bookshelf** shortcut remains in SillyTavern's welcome shortcuts to jump right back.
- **Open mid-chat:** Click **Extensions Menu (wand icon) → Bookshelf** to browse or switch characters without leaving your current view.
- **Organize on mobile:** Long-press any character card for 0.5 seconds (or tap **Organize**) to enter multi-select mode with a sticky action bar for moving or batch-deleting characters.
- **Keep the bottom composer on Home:** Uncheck *"Hide bottom composer on home screen"* inside **Extensions → Bookshelf — Character Gallery** if you prefer keeping the wand menu visible on the home screen.

## Privacy & Network

- **Zero startup or background requests:** Bookshelf makes no external network requests when SillyTavern loads or while you browse your gallery, folders, or archives.
- **Opt-in update check only:** If you explicitly click **Check for updates** inside the Extensions drawer, Bookshelf reads `versions.json` from `raw.githubusercontent.com` (`credentials: 'omit'`, no user data sent).
- **Local storage only:** Settings, custom folder labels, and display-only chat aliases live inside SillyTavern's `extension_settings`; thumbnail cache stays in your browser's local IndexedDB.

## Development & Tests

Zero build step required. Run the unit tests and headless Chromium smoke checks directly with Node.js (v20+):

```bash
node --test test/bookshelf.test.mjs
node test/browser-smoke.mjs
```

## License

[GNU AGPL-3.0](./LICENSE) — created by [Ayan Atelier](https://github.com/ayan-atelier).
