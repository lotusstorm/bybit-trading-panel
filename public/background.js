const BYBIT_URL_FILTERS = ['*://bybit.com/*', '*://*.bybit.com/*'];

const logBackgroundError = (context, error) => {
  console.error(`[Background] ${context}:`, error);
};

// Handle side panel opening on extension icon click.
chrome.sidePanel
  .setPanelBehavior({ openPanelOnActionClick: true })
  .catch((error) => logBackgroundError('Error setting panel behavior', error));

const enableSidePanelForTab = async (tabId) => {
  try {
    await chrome.sidePanel.setOptions({
      tabId,
      path: 'index.html',
      enabled: true
    });
  } catch (error) {
    logBackgroundError(`Error enabling side panel for tab ${tabId}`, error);
  }
};

// Keep the side panel available on Bybit tabs without requesting broad tabs access.
chrome.tabs.onUpdated.addListener(
  (tabId) => {
    void enableSidePanelForTab(tabId);
  },
  { urls: BYBIT_URL_FILTERS }
);
