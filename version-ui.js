/* Keep release controls in the extension settings, away from the bookshelf toolbar. */
import { t } from './i18n.js';

export function openVersionDialog({ manager, element, button, dialog, currentVersion, notify, refresh }) {
    const { modal, body, notice } = dialog(t('version.dialogTitle'));
    body.append(element('p', 'jd-dialog-intro', t('version.current', { version: currentVersion })));
    let checked = null;
    const actions = element('div', 'jd-version-actions');
    const details = element('p', 'jd-version-notes');
    const inputs = [];
    if (manager.mode === 'helper') {
        const label = element('label', 'jd-version-source');
        label.append(element('span', '', t('version.repoLabel')));
        const input = element('input', 'jd-input'); input.type = 'url'; input.value = manager.repository;
        input.placeholder = t('version.repoPlaceholder'); input.setAttribute('aria-label', t('version.repoAria'));
        const store = button(t('version.saveRepo'), 'jd-secondary-button', () => {
            try { input.value = manager.setRepository(input.value); checked = null; sync(); notice.textContent = t('version.repoSaved'); }
            catch (error) { notice.textContent = error.message; }
        });
        label.append(input, store); body.append(label); inputs.push(input, store);
    }
    const check = button(t('version.check'), 'jd-secondary-button', async () => {
        await run(async () => {
            checked = await manager.check();
            details.textContent = checked.latest ? `v${checked.latest.version}\n${checked.latest.notes}` : checked.unavailableLatest ? t('version.unavailableLatest') : t('version.upToDate');
            notice.textContent = checked.previous ? t('version.canRollback', { version: checked.previous.version }) : t('version.noRollback');
        });
    });
    const update = button(t('version.updateLatest'), 'jd-primary-button', () => confirm(checked?.latest));
    const rollback = button(t('version.rollbackPrev'), 'jd-secondary-button', () => confirm(checked?.previous));
    const reload = button(t('version.reloadSt'), 'jd-primary-button', async () => {
        try { await refresh(); } catch (error) { notice.textContent = error.message; }
    });
    actions.append(check, update, rollback, reload); body.append(actions, details);
    body.append(element('small', 'jd-version-help', t('version.help')));
    function sync() {
        actions.setAttribute('aria-busy', String(manager.busy));
        for (const input of inputs) input.disabled = manager.busy || manager.reloadNeeded;
        check.disabled = manager.busy || manager.reloadNeeded;
        update.disabled = manager.busy || manager.reloadNeeded || !checked?.latest;
        rollback.disabled = manager.busy || manager.reloadNeeded || !checked?.previous;
        update.textContent = checked?.latest ? t('version.updateTo', { version: checked.latest.version }) : t('version.updateLatest');
        rollback.textContent = checked?.previous ? t('version.rollbackTo', { version: checked.previous.version }) : t('version.rollbackPrev');
        reload.hidden = !manager.reloadNeeded;
    }
    async function run(action) {
        notice.textContent = t('version.working');
        const promise = action(); sync();
        try { await promise; }
        catch (error) { notice.textContent = error.message; if (!modal.isConnected) notify(error.message); }
        finally { sync(); }
    }
    function confirm(target) {
        if (!target || manager.busy || manager.reloadNeeded) return;
        const prompt = dialog(t('version.confirmTitle', { version: target.version }));
        prompt.body.append(element('p', 'jd-dialog-intro', target.notes || t('version.confirmDefaultNote')));
        prompt.body.append(element('p', 'jd-dialog-intro', t('version.confirmBackupNote')));
        if (target.version === '1.4.0') prompt.body.append(element('p', 'jd-dialog-intro', t('version.confirm140Note')));
        const row = element('div', 'jd-version-actions');
        const cancel = button(t('common.cancel'), 'jd-secondary-button', () => prompt.modal.close());
        row.append(cancel, button(t('version.confirmBtn'), 'jd-primary-button', () => {
            prompt.modal.close();
            void run(async () => {
                const version = await manager.apply(checked, target);
                notice.textContent = t('version.switchedNotice', { version });
                if (!modal.isConnected) notify(notice.textContent);
            });
        }));
        prompt.body.append(row); cancel.focus();
    }
    sync();
}
