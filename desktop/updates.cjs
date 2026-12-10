'use strict';

function isUpdateRepository(repository) {
  if (typeof repository !== 'string' || repository !== repository.trim()) return false;
  const [owner, name, extra] = repository.split('/');
  return extra === undefined
    && /^[a-z0-9][a-z0-9-]{0,38}$/i.test(owner)
    && typeof name === 'string'
    && /^[a-z0-9._-]{1,100}$/i.test(name)
    && name !== '.' && name !== '..';
}

function startUpdates({ app, autoUpdater, dialog, repository, getStrings,
  platform = process.platform, arch = process.arch }) {
  if (!app.isPackaged || platform !== 'darwin' || !['arm64', 'x64'].includes(arch)
      || !isUpdateRepository(repository)) return null;

  const version = encodeURIComponent(app.getVersion());
  const url = `https://update.electronjs.org/${repository}/darwin-${arch}/${version}`;
  try { autoUpdater.setFeedURL({ url }); }
  catch (error) {
    console.error(`ChatDock update: ${error.message}`);
    return null;
  }

  let inFlight = false;
  let manual = false;
  let downloaded = false;
  let dialogOpen = false;

  async function show(options) {
    if (dialogOpen) return;
    dialogOpen = true;
    try { return await dialog.showMessageBox({ title: 'ChatDock', ...options }); }
    catch (error) { console.error(`ChatDock update: ${error.message}`); }
    finally { dialogOpen = false; }
  }

  async function offerRestart() {
    const labels = getStrings();
    const answer = await show({
      type: 'info',
      message: labels.updateReady,
      detail: labels.updateRestartDetail,
      buttons: [labels.updateLater, labels.updateRestart],
      defaultId: 0,
      cancelId: 0,
    });
    if (answer?.response === 1) {
      try { autoUpdater.quitAndInstall(); }
      catch (error) { onError(error); }
    }
  }

  function onError(error) {
    inFlight = false;
    console.error(`ChatDock update: ${error.message}`);
    if (manual) void show({ type: 'warning', message: getStrings().updateCheckError });
    manual = false;
  }

  autoUpdater.on('error', onError);
  autoUpdater.on('update-not-available', () => {
    inFlight = false;
    if (manual) void show({ type: 'info', message: getStrings().updateCurrent });
    manual = false;
  });
  autoUpdater.on('update-downloaded', () => {
    inFlight = false;
    manual = false;
    downloaded = true;
    void offerRestart();
  });

  function check(userInitiated = false) {
    if (downloaded) {
      if (userInitiated) void offerRestart();
      return;
    }
    if (dialogOpen) return;
    manual ||= userInitiated;
    if (inFlight) return;
    inFlight = true;
    try { autoUpdater.checkForUpdates(); }
    catch (error) { onError(error); }
  }

  const startup = setTimeout(check, 15_000);
  const interval = setInterval(check, 4 * 60 * 60 * 1000);
  startup.unref();
  interval.unref();
  app.once('will-quit', () => {
    clearTimeout(startup);
    clearInterval(interval);
  });
  return () => check(true);
}

module.exports = { isUpdateRepository, startUpdates };
