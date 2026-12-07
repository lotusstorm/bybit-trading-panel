const configureSidePanel = () => {
  chrome.sidePanel
    .setPanelBehavior({ openPanelOnActionClick: true })
    .catch((error) => console.error('[Background] Error setting panel behavior:', error));
};

// Open the side panel automatically when clicking the extension toolbar icon.
configureSidePanel();
chrome.runtime.onInstalled.addListener(configureSidePanel);
