const configureSidePanel = async () => {
  try {
    await chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true });
  } catch (error) {
    console.error('[Background] Error setting panel behavior:', error);
  }
};

// Open the side panel automatically when clicking the extension toolbar icon.
void configureSidePanel();
chrome.runtime.onInstalled.addListener(() => {
  void configureSidePanel();
});
chrome.runtime.onStartup.addListener(() => {
  void configureSidePanel();
});
