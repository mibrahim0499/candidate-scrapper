// Popup script for JobToday Scraper Extension

// Shared config between popup.js and onboarding.js
if (typeof window.config === 'undefined') {
    window.config = null;
}
let statusPollInterval = null;
let onboardingActive = false;

// View states
const VIEWS = {
    DASHBOARD: 'dashboard',
    CANDIDATES_LIST: 'candidates_list',
    CANDIDATE_DETAIL: 'candidate_detail'
};

let currentView = VIEWS.DASHBOARD;
let allCandidates = [];
let filteredCandidates = [];
let currentCandidateId = null;

// Initialize popup
document.addEventListener('DOMContentLoaded', async () => {
    await loadConfig();
    setupEventListeners();
    
    if (!window.config) {
        // Show onboarding if no config
        showOnboarding();
    } else {
        // Show main UI if config exists
        showMainUI();
        await checkStatus();
        await loadCandidates(); // Load candidates on startup
        // Start polling for status updates
        statusPollInterval = setInterval(checkStatus, 3000);
    }
});

// Setup event listeners
function setupEventListeners() {
    // Main UI buttons
    const startScrapeBtn = document.getElementById('startScrapeBtn');
    const settingsBtn = document.getElementById('settingsBtn');
    const viewAllBtn = document.getElementById('viewAllBtn');
    const backToDashboardBtn = document.getElementById('backToDashboardBtn');
    const backToListBtn = document.getElementById('backToListBtn');
    const searchInput = document.getElementById('searchInput');
    const filterButtons = document.querySelectorAll('.filter-btn');
    const tabButtons = document.querySelectorAll('.tab-btn');
    
    if (startScrapeBtn) {
        startScrapeBtn.addEventListener('click', startScraping);
    }
    if (settingsBtn) {
        settingsBtn.addEventListener('click', () => {
            showOnboarding();
        });
    }
    if (viewAllBtn) {
        viewAllBtn.addEventListener('click', () => {
            showCandidatesList();
        });
    }
    if (backToDashboardBtn) {
        backToDashboardBtn.addEventListener('click', () => {
            showDashboard();
        });
    }
    if (backToListBtn) {
        backToListBtn.addEventListener('click', () => {
            showCandidatesList();
        });
    }
    if (searchInput) {
        searchInput.addEventListener('input', handleSearch);
    }
    if (filterButtons) {
        filterButtons.forEach(btn => {
            btn.addEventListener('click', (e) => {
                filterButtons.forEach(b => b.classList.remove('active'));
                e.target.classList.add('active');
                handleFilter(e.target.dataset.filter);
            });
        });
    }
    if (tabButtons) {
        tabButtons.forEach(btn => {
            btn.addEventListener('click', (e) => {
                const tabName = e.target.dataset.tab;
                switchTab(tabName);
            });
        });
    }
}

// Show onboarding flow
async function showOnboarding() {
    onboardingActive = true;
    document.getElementById('onboardingContainer').style.display = 'block';
    document.getElementById('mainContainer').style.display = 'none';
    
    // Initialize onboarding if functions exist
    if (typeof initOnboarding === 'function') {
        await initOnboarding();
    }
}

// Show main UI
function showMainUI() {
    onboardingActive = false;
    document.getElementById('onboardingContainer').style.display = 'none';
    document.getElementById('mainContainer').style.display = 'block';
    
    // Stop onboarding status polling if any
    if (statusPollInterval && onboardingActive) {
        clearInterval(statusPollInterval);
        statusPollInterval = null;
    }
    
    // Start status polling for main UI
    if (!statusPollInterval && window.config) {
        statusPollInterval = setInterval(checkStatus, 3000);
    }
    
    // Show dashboard view by default
    showDashboard();
}

// View Management Functions
function showDashboard() {
    currentView = VIEWS.DASHBOARD;
    document.getElementById('dashboardView').style.display = 'block';
    document.getElementById('candidatesListView').style.display = 'none';
    document.getElementById('candidateDetailView').style.display = 'none';
    updateDashboard();
}

function showCandidatesList() {
    currentView = VIEWS.CANDIDATES_LIST;
    document.getElementById('dashboardView').style.display = 'none';
    document.getElementById('candidatesListView').style.display = 'block';
    document.getElementById('candidateDetailView').style.display = 'none';
    renderCandidateCards();
}

// Make function globally accessible for onclick handlers
window.showCandidateDetail = function(candidateId) {
    currentView = VIEWS.CANDIDATE_DETAIL;
    currentCandidateId = candidateId;
    document.getElementById('dashboardView').style.display = 'none';
    document.getElementById('candidatesListView').style.display = 'none';
    document.getElementById('candidateDetailView').style.display = 'block';
    renderCandidateDetail(candidateId);
};

// Load candidates from API
async function loadCandidates() {
    if (!window.config || !window.config.backendUrl) {
        return;
    }
    
    try {
        showLoading(true);
        const response = await fetch(`${window.config.backendUrl}/api/candidates`);
        const data = await response.json();
        
        if (response.ok && data.candidates) {
            allCandidates = data.candidates;
            filteredCandidates = [...allCandidates];
            
            // Update dashboard if visible
            if (currentView === VIEWS.DASHBOARD) {
                updateDashboard();
            } else if (currentView === VIEWS.CANDIDATES_LIST) {
                renderCandidateCards();
            }
        } else {
            console.error('Failed to load candidates:', data.error);
        }
    } catch (error) {
        console.error('Error loading candidates:', error);
        if (currentView === VIEWS.DASHBOARD) {
            const container = document.getElementById('recentCandidatesList');
            if (container) {
                container.innerHTML = '<p style="color: #6b7280; font-size: 14px; text-align: center; padding: 20px;">Unable to load candidates. Please check your backend connection.</p>';
            }
        }
    } finally {
        showLoading(false);
    }
}

// Update dashboard with stats and recent candidates
function updateDashboard() {
    // Calculate stats
    const total = allCandidates.length;
    const withChat = allCandidates.filter(c => 
        c.chat_history && 
        c.chat_history !== 'No chat messages found.' && 
        c.chat_history.trim() !== ''
    ).length;
    
    // Calculate new today (candidates scraped today)
    const today = new Date().toISOString().split('T')[0];
    const newToday = allCandidates.filter(c => {
        // Check if application_date contains today's date
        return c.application_date && c.application_date.includes(today);
    }).length;
    
    // Update stat cards
    const totalEl = document.getElementById('totalCandidates');
    const chatEl = document.getElementById('candidatesWithChat');
    const newEl = document.getElementById('newToday');
    
    if (totalEl) totalEl.textContent = total || '-';
    if (chatEl) chatEl.textContent = withChat || '-';
    if (newEl) newEl.textContent = newToday || '-';
    
    // Show recent candidates (last 5)
    const recent = allCandidates.slice(0, 5);
    renderRecentCandidates(recent);
}

// Render recent candidates preview
function renderRecentCandidates(candidates) {
    const container = document.getElementById('recentCandidatesList');
    if (!container) return;
    
    if (candidates.length === 0) {
        container.innerHTML = '<p style="color: #6b7280; font-size: 14px; text-align: center; padding: 20px;">No candidates yet. Start scraping to see results.</p>';
        return;
    }
    
    container.innerHTML = candidates.map((candidate, idx) => {
        const hasChat = candidate.chat_history && 
                       candidate.chat_history !== 'No chat messages found.' && 
                       candidate.chat_history.trim() !== '';
        
        return `<div class="candidate-card" data-id="${idx}" onclick="showCandidateDetail(${idx})">
                <div class="candidate-card-header">
                    <div>
                        <div class="candidate-name">${escapeHtml(candidate.name || 'Unknown')}</div>
                        <div class="candidate-location">📍 ${escapeHtml(candidate.location || 'N/A')}</div>
                    </div>
                    ${hasChat ? '<div class="chat-indicator has-chat">💬 Chat</div>' : ''}
                </div>
                <div class="candidate-meta">
                    <div class="candidate-phone">📞 ${escapeHtml(candidate.phone || 'N/A')}</div>
                    <div class="candidate-date">📅 ${escapeHtml(candidate.application_date || 'N/A')}</div>
                </div>
            </div>`;
    }).join('');
}

// Render all candidate cards
function renderCandidateCards() {
    const container = document.getElementById('candidatesList');
    if (!container) return;
    
    if (filteredCandidates.length === 0) {
        container.innerHTML = '<p style="color: #6b7280; font-size: 14px; text-align: center; padding: 40px;">No candidates found.</p>';
        return;
    }
    
    container.innerHTML = filteredCandidates.map((candidate) => {
        const actualIdx = allCandidates.indexOf(candidate);
        const hasChat = candidate.chat_history && 
                       candidate.chat_history !== 'No chat messages found.' && 
                       candidate.chat_history.trim() !== '';
        
        return `<div class="candidate-card" data-id="${actualIdx}" onclick="showCandidateDetail(${actualIdx})">
                <div class="candidate-card-header">
                    <div>
                        <div class="candidate-name">${escapeHtml(candidate.name || 'Unknown')}</div>
                        <div class="candidate-location">📍 ${escapeHtml(candidate.location || 'N/A')}</div>
                    </div>
                    ${hasChat ? '<div class="chat-indicator has-chat">💬</div>' : ''}
                </div>
                <div class="candidate-meta">
                    <div class="candidate-phone">📞 ${escapeHtml(candidate.phone || 'N/A')}</div>
                    <div class="candidate-date">📅 ${escapeHtml(candidate.application_date || 'N/A')}</div>
                </div>
            </div>`;
    }).join('');
}

// Render candidate detail view
function renderCandidateDetail(candidateId) {
    if (candidateId < 0 || candidateId >= allCandidates.length) {
        return;
    }
    
    const candidate = allCandidates[candidateId];
    if (!candidate) return;
    
    // Update header
    document.getElementById('candidateDetailName').textContent = candidate.name || 'Unknown';
    
    // Overview tab
    document.getElementById('detailPhone').textContent = candidate.phone || 'N/A';
    document.getElementById('detailEmail').textContent = candidate.email || 'N/A';
    document.getElementById('detailLocation').textContent = candidate.location || 'N/A';
    document.getElementById('detailAppDate').textContent = candidate.application_date || 'N/A';
    document.getElementById('detailAbout').textContent = candidate.about || 'N/A';
    document.getElementById('detailLanguages').textContent = candidate.languages || 'N/A';
    document.getElementById('detailCertificates').textContent = candidate.certificates || 'N/A';
    
    // Experience tab
    document.getElementById('detailExperience').textContent = candidate.experience || 'N/A';
    
    // Chat tab
    renderChatHistory(candidate.chat_history, candidate.chat_summary);
    
    // Switch to overview tab by default
    switchTab('overview');
}

// Render chat history in chat bubble interface
function renderChatHistory(chatHistory, chatSummary) {
    const chatContainer = document.getElementById('chatMessages');
    const summaryBox = document.getElementById('chatSummaryBox');
    const chatSummaryText = document.getElementById('chatSummaryText');
    
    if (!chatContainer) return;
    
    if (!chatHistory || chatHistory === 'No chat messages found.' || chatHistory.trim() === '') {
        chatContainer.innerHTML = '<p style="text-align: center; color: #6b7280; padding: 40px;">No chat messages found.</p>';
        if (summaryBox) summaryBox.style.display = 'none';
        return;
    }
    
    // Show summary if available
    if (chatSummary && chatSummary !== 'N/A' && chatSummary !== 'Error generating summary' && chatSummaryText) {
        chatSummaryText.textContent = chatSummary;
        if (summaryBox) summaryBox.style.display = 'block';
    } else {
        if (summaryBox) summaryBox.style.display = 'none';
    }
    
    // Parse and render chat messages
    const messages = parseChatHistory(chatHistory);
    
    if (messages.length === 0) {
        chatContainer.innerHTML = '<p style="text-align: center; color: #6b7280; padding: 40px;">No chat messages found.</p>';
        return;
    }
    
    chatContainer.innerHTML = messages.map(msg => {
        const bubbleClass = msg.sender === 'candidate' ? 'candidate' : 
                           msg.sender === 'recruiter' ? 'recruiter' : 'system';
        const timestamp = msg.timestamp ? `<div class="chat-timestamp">${escapeHtml(msg.timestamp)}</div>` : '';
        const dateSeparator = msg.date && (messages.indexOf(msg) === 0 || messages[messages.indexOf(msg) - 1]?.date !== msg.date) 
            ? `<div class="chat-date-separator">${escapeHtml(msg.date)}</div>` : '';
        
        return `${dateSeparator}<div class="chat-bubble ${bubbleClass}">
                <div>${escapeHtml(msg.message)}</div>
                ${timestamp}
            </div>`;
    }).join('');
    
    // Scroll to bottom
    const chatScrollContainer = document.getElementById('chatContainer');
    setTimeout(() => {
        if (chatScrollContainer) {
            chatScrollContainer.scrollTop = chatScrollContainer.scrollHeight;
        }
    }, 100);
}

// Parse chat history text into structured messages
function parseChatHistory(chatText) {
    if (!chatText || typeof chatText !== 'string') {
        return [];
    }
    
    const messages = [];
    const lines = chatText.split('\n');
    let currentDate = '';
    
    for (let i = 0; i < lines.length; i++) {
        let line = lines[i].trim();
        if (!line) continue;
        
        // Check for date separator (--- DATE ---)
        const dateMatch = line.match(/^---\s+(.+?)\s+---$/i);
        if (dateMatch) {
            currentDate = dateMatch[1];
            continue;
        }
        
        // Match message format: [timestamp] Sender: message
        const messageMatch = line.match(/^\[([^\]]*)\]\s*(Candidate|Recruiter|System):\s*(.+)$/i);
        if (messageMatch) {
            const [, timestamp, sender, message] = messageMatch;
            const normalizedSender = sender.toLowerCase();
            
            messages.push({
                timestamp: timestamp || '',
                sender: normalizedSender,
                message: message.trim(),
                type: 'text',
                date: currentDate
            });
        } else if (line.startsWith('[') && line.includes(']')) {
            // Handle messages with timestamp but no explicit sender
            const match = line.match(/^\[([^\]]*)\]\s*(.+)$/);
            if (match && match[2].trim()) {
                // Check if next line continues the message
                let fullMessage = match[2].trim();
                while (i + 1 < lines.length && !lines[i + 1].trim().match(/^\[/) && !lines[i + 1].trim().match(/^---/)) {
                    i++;
                    fullMessage += ' ' + lines[i].trim();
                }
                
                messages.push({
                    timestamp: match[1] || '',
                    sender: 'candidate', // Default to candidate
                    message: fullMessage,
                    type: 'text',
                    date: currentDate
                });
            }
        } else if (!line.match(/^---/) && line.length > 0) {
            // Handle lines without brackets (might be continuation or standalone message)
            // Skip if it looks like part of a date header
            if (!line.match(/^\w+day|^\w+,\s+\w+/i)) {
                messages.push({
                    timestamp: '',
                    sender: 'candidate',
                    message: line,
                    type: 'text',
                    date: currentDate
                });
            }
        }
    }
    
    return messages;
}

// Search functionality
function handleSearch(e) {
    const query = e.target.value.toLowerCase().trim();
    const currentFilter = document.querySelector('.filter-btn.active')?.dataset.filter || 'all';
    filterCandidates(query, currentFilter);
}

// Filter functionality
function handleFilter(filter) {
    const searchInput = document.getElementById('searchInput');
    const query = searchInput ? searchInput.value.toLowerCase().trim() : '';
    filterCandidates(query, filter);
}

// Filter candidates based on search and filter
function filterCandidates(searchQuery, filter) {
    filteredCandidates = allCandidates.filter(candidate => {
        // Search filter
        if (searchQuery) {
            const searchable = [
                candidate.name || '',
                candidate.phone || '',
                candidate.email || '',
                candidate.location || ''
            ].join(' ').toLowerCase();
            
            if (!searchable.includes(searchQuery)) {
                return false;
            }
        }
        
        // Type filter
        if (filter === 'chat') {
            return candidate.chat_history && 
                   candidate.chat_history !== 'No chat messages found.' && 
                   candidate.chat_history.trim() !== '';
        } else if (filter === 'new') {
            const today = new Date().toISOString().split('T')[0];
            return candidate.application_date && candidate.application_date.includes(today);
        }
        
        return true; // 'all' filter
    });
    
    if (currentView === VIEWS.CANDIDATES_LIST) {
        renderCandidateCards();
    }
}

// Tab switching
function switchTab(tabName) {
    // Update tab buttons
    document.querySelectorAll('.tab-btn').forEach(btn => {
        btn.classList.toggle('active', btn.dataset.tab === tabName);
    });
    
    // Update tab content
    document.querySelectorAll('.tab-content').forEach(content => {
        content.classList.toggle('active', content.id === `${tabName}Tab`);
    });
}

// Helper functions
function escapeHtml(text) {
    if (!text) return '';
    const div = document.createElement('div');
    div.textContent = text;
    return div.innerHTML;
}

function showLoading(show) {
    const indicator = document.getElementById('loadingIndicator');
    if (indicator) {
        indicator.style.display = show ? 'flex' : 'none';
    }
}

// Called after onboarding completes
window.onOnboardingComplete = async function() {
    // Reload config
    await loadConfig();
    // Switch to main UI
    showMainUI();
    // Check initial status
    await checkStatus();
};

// Helper to get config (for easier access)
function getConfig() {
    return window.config;
}

// Load configuration from storage
async function loadConfig() {
    try {
        const result = await chrome.storage.local.get(['config']);
        window.config = result.config || null;
        
        if (window.config) {
            const currentJobId = document.getElementById('currentJobId');
            const currentBackendUrl = document.getElementById('currentBackendUrl');
            const startScrapeBtn = document.getElementById('startScrapeBtn');
            
            if (currentJobId) currentJobId.textContent = window.config.jobId || 'Not set';
            if (currentBackendUrl) currentBackendUrl.textContent = window.config.backendUrl || 'Not set';
            if (startScrapeBtn) {
                startScrapeBtn.disabled = !window.config.backendUrl || !window.config.jobId || !window.config.email || !window.config.password;
            }
        }
        return window.config;
    } catch (error) {
        console.error('Error loading config:', error);
        const errorEl = document.getElementById('errorMessage');
        if (errorEl) {
            errorEl.textContent = 'Failed to load configuration';
            errorEl.classList.add('show');
        }
        return null;
    }
}

// Check scraper status
async function checkStatus() {
    if (!window.config || !window.config.backendUrl) {
        updateStatusIndicator('idle', 'Not configured');
        return;
    }

    try {
        const response = await fetch(`${window.config.backendUrl}/status`);
        const data = await response.json();
        
        updateStatusIndicator(data.status || 'idle', getStatusMessage(data));
        
        if (data.status === 'running') {
            showProgress(data);
        } else if (data.status === 'success' || data.status === 'error') {
            hideProgress();
            if (data.status === 'success') {
                showResults(data);
            }
        } else {
            hideProgress();
        }
    } catch (error) {
        console.error('Error checking status:', error);
        updateStatusIndicator('error', 'Connection error');
    }
}

// Update status indicator
function updateStatusIndicator(status, message) {
    const dot = document.getElementById('statusDot');
    const text = document.getElementById('statusText');
    
    dot.className = `status-dot ${status}`;
    text.textContent = message;
}

// Get status message
function getStatusMessage(data) {
    if (data.status === 'running') {
        return 'Scraping in progress...';
    } else if (data.status === 'success') {
        return 'Last run: Success';
    } else if (data.status === 'error') {
        return 'Last run: Error';
    } else {
        return 'Ready';
    }
}

// Show progress
function showProgress(data) {
    const progressSection = document.getElementById('progressSection');
    const progressFill = document.getElementById('progressFill');
    const progressText = document.getElementById('progressText');
    const progressPercent = document.getElementById('progressPercent');
    const progressDetails = document.getElementById('progressDetails');
    
    if (!progressSection) return;
    
    progressSection.style.display = 'block';
    
    if (data.progress) {
        const processed = data.progress.processed || 0;
        const total = data.progress.total || 0;
        const percent = total > 0 ? Math.round((processed / total) * 100) : 0;
        
        if (progressFill) progressFill.style.width = `${percent}%`;
        if (progressPercent) progressPercent.textContent = `${percent}%`;
        
        const section = data.progress.section || 'Unknown';
        const candidate = data.progress.candidate || 'Processing...';
        
        if (progressText) progressText.textContent = `Processing ${section} section`;
        if (progressDetails) progressDetails.textContent = `Candidate: ${candidate} (${processed}/${total})`;
    } else {
        if (progressFill) progressFill.style.width = '0%';
        if (progressPercent) progressPercent.textContent = '0%';
        if (progressText) progressText.textContent = 'Starting...';
        if (progressDetails) progressDetails.textContent = '';
    }
    
    const startScrapeBtn = document.getElementById('startScrapeBtn');
    if (startScrapeBtn) startScrapeBtn.disabled = true;
}

// Hide progress
function hideProgress() {
    const progressSection = document.getElementById('progressSection');
    if (progressSection) progressSection.style.display = 'none';
    
    const startScrapeBtn = document.getElementById('startScrapeBtn');
    if (startScrapeBtn) startScrapeBtn.disabled = false;
    
    // Reload candidates when scraping completes
    if (currentView === VIEWS.DASHBOARD) {
        loadCandidates();
    }
}

// Show results
function showResults(data) {
    // Reload candidates to show updated data
    loadCandidates();
    
    // Update dashboard stats
    if (currentView === VIEWS.DASHBOARD) {
        updateDashboard();
    }
}

// Start scraping
async function startScraping() {
    if (!window.config || !window.config.backendUrl) {
        showError('Please configure the extension first');
        return;
    }

    try {
        document.getElementById('startScrapeBtn').disabled = true;
        showError(''); // Clear any previous errors
        
        const cfg = window.config;
        const response = await fetch(`${cfg.backendUrl}/trigger-scrape`, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json'
            },
            body: JSON.stringify({
                job_id: cfg.jobId,
                email: cfg.email,
                password: cfg.password,
                airtable_pat: cfg.airtablePat,
                airtable_base_id: cfg.airtableBaseId,
                airtable_table_name: cfg.airtableTableName,
                n8n_webhook_url: cfg.n8nWebhookUrl,
                openai_api_key: cfg.openaiApiKey
            })
        });

        const data = await response.json();
        
        if (response.ok) {
            updateStatusIndicator('running', 'Starting...');
            // Status will update via polling
            // Reload candidates after a delay when scraping completes
            setTimeout(() => {
                if (statusPollInterval) {
                    const checkComplete = setInterval(async () => {
                        const statusResponse = await fetch(`${cfg.backendUrl}/status`);
                        const statusData = await statusResponse.json();
                        if (statusData.status !== 'running') {
                            clearInterval(checkComplete);
                            loadCandidates();
                        }
                    }, 5000);
                }
            }, 10000);
        } else {
            showError(data.message || 'Failed to start scraping');
            const startScrapeBtn = document.getElementById('startScrapeBtn');
            if (startScrapeBtn) startScrapeBtn.disabled = false;
        }
    } catch (error) {
        console.error('Error starting scrape:', error);
        showError('Failed to connect to backend. Please check your backend URL.');
        document.getElementById('startScrapeBtn').disabled = false;
    }
}

// Show error message
function showError(message) {
    const errorEl = document.getElementById('errorMessage');
    if (message) {
        errorEl.textContent = message;
        errorEl.classList.add('show');
    } else {
        errorEl.classList.remove('show');
    }
}

// Cleanup on close
window.addEventListener('beforeunload', () => {
    if (statusPollInterval) {
        clearInterval(statusPollInterval);
    }
});

