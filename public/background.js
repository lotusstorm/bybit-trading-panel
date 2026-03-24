// Handle side panel opening on extension icon click
chrome.sidePanel
  .setPanelBehavior({ openPanelOnActionClick: true })
  .catch((error) => console.error('[Background] Error setting panel behavior:', error));

// Optional: Open side panel automatically when navigating to bybit.com
chrome.tabs.onUpdated.addListener(async (tabId, info, tab) => {
  if (!tab.url) return;
  const url = new URL(tab.url);
  // Matches all bybit domains
  if (url.origin.includes('bybit.com')) {
    await chrome.sidePanel.setOptions({
      tabId,
      path: 'index.html',
      enabled: true
    });
  } else {
    // Disable side panel for other domains if desired
    await chrome.sidePanel.setOptions({
      tabId,
      enabled: false
    });
  }
});
