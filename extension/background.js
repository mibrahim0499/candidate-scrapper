// Background service worker for JobToday Scraper Extension

// Listen for extension installation
chrome.runtime.onInstalled.addListener((details) => {
    if (details.reason === 'install') {
        // On first install, onboarding will appear in popup when user clicks extension icon
        // No need to open a separate tab
    }
});

// Handle messages from popup or content scripts
chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
    if (request.action === 'getConfig') {
        chrome.storage.local.get(['config'], (result) => {
            sendResponse({ config: result.config });
        });
        return true; // Will respond asynchronously
    }
    
    if (request.action === 'updateConfig') {
        chrome.storage.local.set({ config: request.config }, () => {
            sendResponse({ success: true });
        });
        return true;
    }
});

// Update badge when scraping is active
async function updateBadge() {
    try {
        const result = await chrome.storage.local.get(['config']);
        const config = result.config;
        
        if (!config || !config.backendUrl) {
            chrome.action.setBadgeText({ text: '' });
            return;
        }

        const response = await fetch(`${config.backendUrl}/status`);
        const data = await response.json();
        
        if (data.status === 'running') {
            chrome.action.setBadgeText({ text: '●' });
            chrome.action.setBadgeBackgroundColor({ color: '#2196F3' });
        } else if (data.status === 'success') {
            chrome.action.setBadgeText({ text: '✓' });
            chrome.action.setBadgeBackgroundColor({ color: '#4CAF50' });
        } else if (data.status === 'error') {
            chrome.action.setBadgeText({ text: '!' });
            chrome.action.setBadgeBackgroundColor({ color: '#f44336' });
        } else {
            chrome.action.setBadgeText({ text: '' });
        }
    } catch (error) {
        console.error('Error updating badge:', error);
    }
}

// Update badge every 5 seconds
setInterval(updateBadge, 5000);
updateBadge(); // Initial update

